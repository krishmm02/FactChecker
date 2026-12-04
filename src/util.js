import * as cheerio from "cheerio/slim"; // the full build pulls in its own HTTP client, which we never use
import { JSDOM, VirtualConsole } from "jsdom";

// jsdom (and cheerio's full build) install their own bundled copy of undici as Node's global fetch dispatcher
// when imported. A bug in that copy crashed the whole process on some websites (assert(!this.paused) when a
// server closes the connection mid-response). We only parse HTML with them, so give fetch() back to Node's
// own built-in client: with the slot empty, Node installs its own client on the first fetch().
for (const s of [Symbol.for("undici.globalDispatcher.1"), Symbol.for("undici.globalDispatcher.2")]) if (globalThis[s]) globalThis[s] = undefined;
// Node's built-in client has the same bug (seen on Node 24.19): when a server hangs up while a response is
// paused, it throws assert(!this.paused) from a socket event, outside any request's promise, which would kill
// the process and every check in it. That connection is finished anyway (its request fails or times out on its
// own), so this one error is logged and skipped. Anything else still crashes as usual.
const isUndiciPauseBug = (e) => e?.code === "ERR_ASSERTION" && /undici/.test(e.stack || "") && /paused/.test(`${e.message} ${e.stack}`);
if (!globalThis.__truthradarUndiciGuard) {
  globalThis.__truthradarUndiciGuard = true;
  process.on("uncaughtException", (e, origin) => {
    if (isUndiciPauseBug(e)) return console.warn("[http] ignored a known Node HTTP client bug (server hung up mid-response)");
    console.error(origin === "unhandledRejection" ? "Unhandled rejection:" : "Uncaught exception:", e);
    process.exit(1);
  });
}
import { Readability } from "@mozilla/readability";

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// Wikimedia blocks scripts that pretend to be a browser (HTTP 429), so identify ourselves as a tool, as its policy asks.
export const WIKI_UA = "TruthRadar/1.0 (https://github.com/krishmm02/FactChecker; fact-checking tool)";

/** Wikimedia API call with its required User-Agent; when it is throttling (429/5xx) or slow, wait and try again. */
export async function wikiJson(url, opts = {}) {
  for (let i = 0; ; i++) {
    try {
      return await fetchJson(url, { ...opts, headers: { "User-Agent": WIKI_UA, ...(opts.headers || {}) } });
    } catch (e) {
      if (i >= 2 || (e.status && e.status !== 429 && e.status < 500)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

export class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status}`);
    this.status = status;
    this.url = url;
  }
}

/**
 * Fetch with a hard deadline that covers the WHOLE download (headers + body), and a size cap,
 * so a slow-dripping server can never stall the pipeline.
 */
export async function fetchText(url, { timeout = 12000, headers = {}, method = "GET", body, maxBytes = 3_000_000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(new Error(`timed out after ${timeout / 1000}s`)), timeout);
  try {
    const res = await fetch(url, {
      method,
      body,
      signal: ctrl.signal,
      redirect: "follow",
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", ...headers },
    });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      throw new HttpError(res.status, url);
    }
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (size >= maxBytes) {
        reader.cancel().catch(() => {});
        break;
      }
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    clearTimeout(t);
  }
}

export const fetchJson = async (url, opts) => {
  const text = await fetchText(url, { ...opts, headers: { Accept: "application/json", ...(opts?.headers || {}) } });
  return JSON.parse(text);
};

export function stripHtml(html = "") {
  if (!html) return "";
  const $ = cheerio.load(`<div>${html}</div>`);
  return $("div").first().text().replace(/\s+/g, " ").trim();
}

export function clip(s = "", n = 400) {
  s = String(s).replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

export function domainOf(url = "") {
  try {
    return new URL(url).hostname.replace(/^(www|m|amp)\./, "");
  } catch {
    return "";
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function toDate(d) {
  if (!d) return null;
  if (typeof d === "number") return new Date(d < 1e12 ? d * 1000 : d);
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(d); // GDELT
  const dt = m ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : new Date(d);
  return isNaN(dt) ? null : dt;
}

/** Run async fn over items with limited concurrency. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx], idx);
      } catch {
        out[idx] = undefined;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

const quietConsole = new VirtualConsole(); // swallow page CSS/JS errors

/**
 * Full-article extraction with Mozilla Readability (the engine behind Firefox Reader View).
 * Also collects X/Twitter posts embedded in the article.
 */
export function readArticle(html, url) {
  if (html.length > 1_500_000) html = html.slice(0, 1_500_000);
  const tweets = [];
  try {
    const $ = cheerio.load(html);
    $("blockquote.twitter-tweet, blockquote[class*='twitter']").each((_, el) => {
      const link = $(el).find("a[href*='/status/']").last().attr("href");
      const text = $(el).find("p").first().text().replace(/\s+/g, " ").trim();
      if (link && text.length > 15) {
        const handle = (link.match(/(?:twitter|x)\.com\/([^/]+)\/status/i) || [])[1];
        tweets.push({ text, url: link.replace("twitter.com", "x.com").split("?")[0], handle: handle || "", foundIn: url });
      }
    });
  } catch {}

  let text = "", title = "", byline = "", published = "";
  try {
    const dom = new JSDOM(html, { url, virtualConsole: quietConsole });
    const doc = dom.window.document;
    published =
      doc.querySelector('meta[property="article:published_time"]')?.content ||
      doc.querySelector('meta[name="date"], meta[name="pubdate"], meta[itemprop="datePublished"]')?.content ||
      doc.querySelector("time[datetime]")?.getAttribute("datetime") ||
      "";
    const art = new Readability(doc, { charThreshold: 300 }).parse();
    if (art) {
      text = (art.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
      title = art.title || "";
      byline = art.byline || "";
    }
    dom.window.close();
  } catch {}
  return { text, title, byline, published, tweets };
}

/** Split text into sentences, keeping ones long enough to carry a claim. */
export function sentences(text = "") {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…]["”’)]?)\s+(?=[A-Z0-9"“‘(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 450 && !/cookie|subscribe|newsletter|sign up|all rights reserved|click here|advertisement/i.test(s));
}

// Rough source-credibility tiers. Used for weighting and badges, not as ground truth.
const HIGH = [
  "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "npr.org", "nytimes.com", "wsj.com",
  "washingtonpost.com", "theguardian.com", "ft.com", "bloomberg.com", "economist.com",
  "aljazeera.com", "snopes.com", "politifact.com", "factcheck.org", "fullfact.org", "afp.com",
  "factcheck.afp.com", "thehindu.com", "indianexpress.com", "cnn.com", "abcnews.go.com",
  "cbsnews.com", "nbcnews.com", "latimes.com", "usatoday.com", "time.com", "axios.com",
  "politico.com", "pbs.org", "altnews.in", "boomlive.in", "theverge.com", "variety.com",
  "hollywoodreporter.com", "deadline.com", "cnbc.com", "france24.com", "dw.com", "abc.net.au",
  "cbc.ca", "hindustantimes.com", "timesofindia.indiatimes.com", "ndtv.com", "scmp.com",
  "wikipedia.org", "wikidata.org", "nasa.gov", "who.int", "gov.uk", "leadstories.com", "news.sky.com", "sky.com",
  "independent.co.uk", "telegraph.co.uk", "theatlantic.com", "newsweek.com", "forbes.com",
  "livemint.com", "business-standard.com", "thequint.com", "scroll.in", "theprint.in", "smh.com.au",
];
const LOW = [
  "dailymail.co.uk", "thesun.co.uk", "mirror.co.uk", "express.co.uk", "radaronline.com",
  "dailystar.co.uk", "nationalenquirer.com", "okmagazine.com", "inquisitr.com", "breitbart.com",
  "infowars.com", "thegatewaypundit.com", "naturalnews.com", "intouchweekly.com", "starmagazine.com",
  "msn.com", "yahoo.com",
];

export function credibilityOf(url, kind) {
  if (kind === "forum" || kind === "social") return "crowd";
  if (kind === "factcheck") return "high";
  const d = domainOf(url);
  if (HIGH.some((h) => d === h || d.endsWith("." + h))) return "high";
  if (LOW.some((h) => d === h || d.endsWith("." + h))) return "low";
  if (/\.gov(\.[a-z]{2})?$|\.edu$|\.int$/.test(d)) return "high";
  return "medium";
}
