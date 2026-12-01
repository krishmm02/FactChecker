// Shared cache: Redis when REDIS_URL is set, otherwise an in-memory LRU (same API, lost on restart).
// Everything here fails open: if Redis is down, a lookup is a miss and a write is skipped. The cache can make
// a check faster, never break it.
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";

const PREFIX = "tr:";
const GZIP_OVER = 2048; // compress values bigger than this (bytes)
export const hashKey = (...parts) => createHash("sha1").update(parts.join("\u0000")).digest("base64url").slice(0, 22);

// ---------------------------------------------------------------- in-memory fallback
class MemoryStore {
  constructor(maxEntries = 5000) {
    this.max = maxEntries;
    this.map = new Map(); // key -> { v, exp }
  }
  async get(k) {
    const e = this.map.get(k);
    if (!e) return null;
    if (e.exp < Date.now()) return this.map.delete(k), null;
    this.map.delete(k); // refresh LRU position
    this.map.set(k, e);
    return e.v;
  }
  async mGet(keys) {
    return Promise.all(keys.map((k) => this.get(k)));
  }
  async set(k, v, ttl) {
    this.map.delete(k);
    this.map.set(k, { v, exp: Date.now() + ttl * 1000 });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
  async mSet(entries, ttl) {
    for (const [k, v] of entries) await this.set(k, v, ttl);
  }
  async lPushTrim(k, v, max, ttl) {
    const list = (await this.get(k)) || [];
    await this.set(k, [v, ...list].slice(0, max), ttl);
  }
  async lRange(k) {
    return (await this.get(k)) || [];
  }
  async info() {
    return { backend: "memory", keys: this.map.size };
  }
}

// ---------------------------------------------------------------- Redis
class RedisStore {
  constructor(client) {
    this.c = client;
  }
  get ready() {
    return this.c.isReady;
  }
  async get(k) {
    return this.ready ? this.c.get(k) : null;
  }
  async mGet(keys) {
    return this.ready && keys.length ? this.c.mGet(keys) : keys.map(() => null);
  }
  async set(k, v, ttl) {
    if (this.ready) await this.c.set(k, v, { EX: ttl });
  }
  async mSet(entries, ttl) {
    if (!this.ready || !entries.length) return;
    const m = this.c.multi();
    for (const [k, v] of entries) m.set(k, v, { EX: ttl });
    await m.exec();
  }
  async lPushTrim(k, v, max, ttl) {
    if (!this.ready) return;
    await this.c.multi().lPush(k, v).lTrim(k, 0, max - 1).expire(k, ttl).exec();
  }
  async lRange(k) {
    return this.ready ? this.c.lRange(k, 0, -1) : [];
  }
  async info() {
    if (!this.ready) return { backend: "redis", connected: false };
    const mem = (await this.c.info("memory")).match(/used_memory_human:(\S+)/)?.[1];
    return { backend: "redis", connected: true, keys: await this.c.dbSize(), memory: mem };
  }
}

let store = new MemoryStore();
let backend = "memory";

export async function initCache() {
  const url = process.env.REDIS_URL;
  if (!url) return console.log("  ▸ Cache: in-memory (set REDIS_URL to use Redis)");
  try {
    const { createClient } = await import("redis");
    const client = createClient({
      url,
      disableOfflineQueue: true, // when Redis is down, fail immediately instead of queueing commands
      socket: { connectTimeout: 3000, reconnectStrategy: (n) => Math.min(n * 500, 10_000) },
    });
    let warned = false;
    client.on("error", (e) => {
      if (!warned) console.warn(`  ▸ Redis error (checks keep working without cache): ${e.message}`);
      warned = true;
    });
    client.on("ready", () => {
      warned = false;
      console.log("  ▸ Cache: Redis connected");
    });
    store = new RedisStore(client);
    backend = "redis";
    await client.connect().catch(() => {}); // keeps reconnecting in the background
  } catch (e) {
    console.warn(`  ▸ Redis unavailable (${e.message}); using in-memory cache`);
  }
}

// values are JSON, gzipped (base64) when large
const encode = (v) => {
  const s = JSON.stringify(v);
  return s.length > GZIP_OVER ? "z:" + gzipSync(s).toString("base64") : "j:" + s;
};
const decode = (s) => {
  if (s == null) return null;
  if (typeof s !== "string") return s; // memory store may hold raw objects (lists)
  try {
    return JSON.parse(s.startsWith("z:") ? gunzipSync(Buffer.from(s.slice(2), "base64")).toString() : s.slice(2));
  } catch {
    return null;
  }
};
const safe = async (fn, fallback) => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

export const cacheGet = (ns, key) => safe(async () => decode(await store.get(PREFIX + ns + ":" + key)), null);
export const cacheSet = (ns, key, value, ttlSec) => safe(() => store.set(PREFIX + ns + ":" + key, encode(value), Math.max(1, Math.round(ttlSec))));
export const cacheMGet = (ns, keys) => safe(async () => (await store.mGet(keys.map((k) => PREFIX + ns + ":" + k))).map(decode), keys.map(() => null));
export const cacheMSet = (ns, entries, ttlSec) => safe(() => store.mSet(entries.map(([k, v]) => [PREFIX + ns + ":" + k, encode(v)]), Math.round(ttlSec)));
export const listPush = (ns, key, value, max, ttlSec) => safe(() => store.lPushTrim(PREFIX + ns + ":" + key, encode(value), max, Math.round(ttlSec)));
export const listAll = (ns, key) => safe(async () => (await store.lRange(PREFIX + ns + ":" + key)).map(decode).filter(Boolean), []);
export const cacheInfo = () => safe(() => store.info(), { backend, connected: false });

/** Memoize an async function's result: same key within ttl -> cached value. Empty results aren't cached. */
export async function cached(ns, key, ttlSec, fn, { keep = (v) => v != null && !(Array.isArray(v) && !v.length) } = {}) {
  const hit = await cacheGet(ns, key);
  if (hit != null) return hit;
  const v = await fn();
  if (keep(v)) await cacheSet(ns, key, v, ttlSec);
  return v;
}
