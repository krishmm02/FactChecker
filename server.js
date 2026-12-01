import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./src/pipeline.js";
import { warmupEmbeddings } from "./src/semantic.js";
import { warmupNLI } from "./src/nli.js";
import { hasGemini } from "./src/llm.js";
import { REGIONS } from "./src/sources.js";
import { initCache, cacheInfo } from "./src/cache.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set("trust proxy", 1); // behind a reverse proxy (Caddy/Nginx): use the real client IP for rate limits
app.disable("x-powered-by");

// Public-hosting guards: each check is CPU-heavy (two neural models), so run a few at a time and queue the rest.
const MAX_CONCURRENT = +process.env.MAX_CONCURRENT || 2;
const MAX_QUEUE = +process.env.MAX_QUEUE || 20;
const PER_IP_HOUR = +process.env.PER_IP_HOUR || 15;
let running = 0;
const queue = [];
const ipActive = new Map(), ipHits = new Map();
function acquire(onPosition) {
  return new Promise((resolve) => {
    if (running < MAX_CONCURRENT) return running++, resolve();
    const entry = { resolve, onPosition };
    queue.push(entry);
    onPosition(queue.length);
  });
}
function release() {
  const next = queue.shift();
  if (next) next.resolve();
  else running--;
  queue.forEach((e, i) => e.onPosition(i + 1));
}

app.use(express.static(path.join(here, "public"), { maxAge: "1h" }));

let modelsReady = false;
app.get("/healthz", async (_req, res) => res.status(modelsReady ? 200 : 503).json({ ok: modelsReady, running, queued: queue.length, cache: await cacheInfo() }));

app.get("/api/status", (_req, res) => {
  const has = (...k) => k.every((x) => process.env[x]);
  res.json({
    regions: Object.entries(REGIONS).map(([code, r]) => ({ code, label: r.label })),
    connectors: [
      { name: "Local AI models", env: "built in", on: true, why: "MiniLM semantic search + DeBERTa NLI verdict, run on this server (no paid AI APIs)" },
      { name: "News, GDELT, fact-checker sites", env: "no key", on: true, why: "Google News, Bing News, GDELT, Snopes/PolitiFact/AFP…" },
      { name: "Reddit (live)", env: "no key", on: true, why: "newest posts & comments via the Arctic Shift archive" },
      { name: "Google Fact Check", env: "GOOGLE_FACTCHECK_API_KEY", on: has("GOOGLE_FACTCHECK_API_KEY"), why: "fact-check ratings database (free)" },
      { name: "X posts", env: "no key", on: true, why: "tweets embedded in the news articles we read" },
      { name: "Bluesky", env: "BSKY_HANDLE / BSKY_APP_PASSWORD", on: has("BSKY_HANDLE", "BSKY_APP_PASSWORD"), why: "live post search (free account + app password)" },
      { name: "Gemini explanation", env: "GEMINI_API_KEY", on: hasGemini(), why: "optional written explanation (free tier at aistudio.google.com)" },
    ],
  });
});

app.get("/api/check", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 500);
  const region = String(req.query.region || "US").toUpperCase();
  const days = Math.max(0, Math.min(3650, parseInt(req.query.days ?? "30", 10) || 0));
  const fresh = req.query.fresh === "1"; // "Re-check live": skip the verdict and search caches
  if (q.length < 6) return res.status(400).json({ error: "Please describe the claim in a few more words." });
  const ip = req.ip;
  const now = Date.now();
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < 3600_000);
  // the browser uses EventSource, which can't read error bodies, so refusals are sent as stream events
  const refuse = (message) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.end(`data: ${JSON.stringify({ type: "error", message })}

data: {"type":"end"}

`);
  };
  if (ipActive.get(ip)) return refuse("You already have a check running. Please wait for it to finish.");
  if (hits.length >= PER_IP_HOUR) return refuse(`Hourly limit reached (${PER_IP_HOUR} checks). Please try again later.`);
  if (queue.length >= MAX_QUEUE) return refuse("The server is busy right now. Please try again in a few minutes.");
  ipHits.set(ip, [...hits, now]);
  ipActive.set(ip, true);

  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
  let closed = false;
  req.on("close", () => ((closed = true), ipActive.delete(ip)));
  const emit = (ev) => !closed && res.write(`data: ${JSON.stringify(ev)}\n\n`);
  const ping = setInterval(() => !closed && res.write(": ping\n\n"), 15000);
  let acquired = false;
  try {
    await acquire((pos) => emit({ type: "log", msg: `Server busy: you are #${pos} in the queue…` }));
    acquired = true;
    if (closed) return;
    await runCheck(q, region, days, emit, { fresh });
  } catch (e) {
    console.error(e);
    emit({ type: "error", message: e.message || "Something went wrong" });
  } finally {
    if (acquired) release();
    ipActive.delete(ip);
    clearInterval(ping);
    emit({ type: "end" });
    res.end();
  }
});

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0"; // set HOST=127.0.0.1 behind a reverse proxy
await initCache();
const server = app.listen(PORT, HOST, async () => {
  console.log(`\n  ▸ TruthRadar running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log("  ▸ Loading local AI models (first run downloads ~100 MB, then cached)…");
  await Promise.all([warmupEmbeddings(), warmupNLI()]);
  modelsReady = true;
  console.log("  ▸ Models ready.\n");
});

// Clean shutdown on restart/deploy: stop accepting new checks, give running ones a moment, then exit.
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    console.log(`  ▸ ${sig} received, shutting down…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
