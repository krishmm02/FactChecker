import { XMLParser } from "fast-xml-parser";
import { fetchText, fetchJson, stripHtml, clip, domainOf, HttpError, sleep, toDate, wikiJson } from "./util.js";
import { wikidataFacts, lookupSpans } from "./wikidata.js";
import { tokenize } from "./semantic.js";
import { subredditsFor } from "./claim.js";

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text" });
const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const txt = (x) => (x == null ? "" : typeof x === "object" ? x["#text"] ?? "" : String(x));

export const REGIONS = {
  US: { label: "United States", short: "US" },
  GB: { label: "United Kingdom", short: "UK" },
  IN: { label: "India", short: "India" },
  AU: { label: "Australia", short: "Australia" },
  CA: { label: "Canada", short: "Canada" },
  NG: { label: "Nigeria", short: "Nigeria" },
  ZA: { label: "South Africa", short: "S. Africa" },
  SG: { label: "Singapore", short: "Singapore" },
  PK: { label: "Pakistan", short: "Pakistan" },
  PH: { label: "Philippines", short: "Philippines" },
  IE: { label: "Ireland", short: "Ireland" },
  NZ: { label: "New Zealand", short: "NZ" },
};

/** Does the text mention enough of the claim's keywords to be on-topic? */
function onTopic(text, plan, min = 2) {
  const toks = new Set(tokenize(text));
  const ents = plan.entities.map((e) => tokenize(e));
  const entHit = !ents.length || ents.some((et) => et.length && et.every((t) => toks.has(t)) || et.some((t) => t.length > 3 && toks.has(t)));
  const kwHits = plan.keywords.filter((k) => k.split(/\s+/).every((p) => toks.has(p))).length;
  return entHit && kwHits >= Math.min(min, plan.keywords.length);
}

// ---------------------------------------------------------------- news

async function googleNews(query, region, days, limit = 25) {
  const r = { US: "US:en", GB: "GB:en", IN: "IN:en", AU: "AU:en", CA: "CA:en", NG: "NG:en", ZA: "ZA:en", SG: "SG:en", PK: "PK:en", PH: "PH:en", IE: "IE:en", NZ: "NZ:en" }[region] || "US:en";
  const [gl] = r.split(":");
  const when = days ? (days >= 365 ? " when:1y" : ` when:${days}d`) : "";
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query + when)}&hl=en-${gl}&gl=${gl}&ceid=${r}`;
  const doc = xml.parse(await fetchText(url));
  return arr(doc?.rss?.channel?.item)
    .slice(0, limit)
    .map((it) => {
      const outlet = txt(it.source) || "";
      let title = txt(it.title);
      if (outlet && title.endsWith(" - " + outlet)) title = title.slice(0, -(outlet.length + 3));
      return {
        title, url: txt(it.link), outletUrl: it.source?.["@_url"] || "", outlet: outlet || "Google News",
        snippet: "", date: txt(it.pubDate), kind: "news", region, needsResolve: true,
      };
    });
}

function bingLink(link) {
  try {
    const u = new URL(link);
    return u.searchParams.get("url") || link;
  } catch {
    return link;
  }
}
async function bingNews(query, region, limit = 25) {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&count=${limit}&setlang=en&cc=${region}`;
  const doc = xml.parse(await fetchText(url));
  return arr(doc?.rss?.channel?.item).map((it) => {
    const link = bingLink(txt(it.link));
    return {
      title: txt(it.title), url: link, snippet: clip(stripHtml(txt(it.description)), 400),
      outlet: txt(it["News:Source"]) || domainOf(link), date: txt(it.pubDate), kind: "news", region,
    };
  });
}

/**
 * Decode a Google News RSS link (news.google.com/rss/articles/<id>) to the publisher's URL, asking Google
 * itself: the article page carries a signature and timestamp, which Google's own redirect lookup
 * (batchexecute "garturlreq") exchanges for the real URL. Works from data-centre hosts where Bing refuses.
 */
export async function decodeGoogleNews(link) {
  const m = /news\.google\.com\/(?:rss\/)?articles\/([^?/#]+)/.exec(link || "");
  if (!m) return null;
  const id = m[1];
  // older links embed the URL directly in the base64 id
  try {
    const raw = Buffer.from(id.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
    const direct = /https?:\/\/[\x21-\x7e]+/.exec(raw);
    if (direct && !raw.includes("AU_yqL")) return direct[0];
  } catch {}
  const page = await fetchText(`https://news.google.com/articles/${id}`, { timeout: 8000 });
  const sig = /data-n-a-sg="([^"]+)"/.exec(page)?.[1], ts = /data-n-a-ts="([^"]+)"/.exec(page)?.[1];
  if (!sig || !ts) return null;
  const inner = JSON.stringify(["garturlreq", [["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, +ts, sig]);
  const body = "f.req=" + encodeURIComponent(JSON.stringify([[["Fbv4je", inner, null, "generic"]]]));
  const res = await fetchText("https://news.google.com/_/DotsSplashUi/data/batchexecute", {
    method: "POST", body, timeout: 8000, headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
  });
  const url = /\[\\"garturlres\\",\\"(https?:[^"\\]+)/.exec(res)?.[1];
  return url ? url.replace(/\\u003d/g, "=").replace(/\\u0026/g, "&") : null;
}

/** Find a readable publisher URL for a syndicated/Google News item: decode Google's link, else ask Bing. */
export async function resolveArticle(item) {
  if (/news\.google\.com/.test(item.url)) {
    const url = await decodeGoogleNews(item.url).catch(() => null);
    if (url && !SYNDICATORS.some((s) => domainOf(url).endsWith(s))) return { url, outlet: item.outlet, title: item.title, snippet: item.snippet || "" };
  }
  return resolveViaBing(item);
}

/** Find the publisher URL for a Google News headline by looking the headline up on Bing News. */
export const SYNDICATORS = ["msn.com", "yahoo.com", "news.google.com", "flipboard.com", "newsbreak.com"];
export async function resolveViaBing(item) {
  const want = new Set(tokenize(item.title));
  const outletWord = (item.outlet || "").replace(/\bon MSN\b|\bvia Yahoo\b/i, "").trim();
  const words = item.title.split(/\s+/).slice(0, 14).join(" ");
  let best = null, bestScore = 0;
  // 1st try: headline; 2nd try: headline + outlet name (helps Bing surface the publisher's own copy)
  for (const q of [words, `${words} ${outletWord}`]) {
    const results = await bingNews(q, item.region || "US", 15).catch(() => []);
    for (const r of results) {
      if (SYNDICATORS.some((s) => domainOf(r.url).endsWith(s))) continue; // need a page we can actually read
      const got = tokenize(r.title);
      const overlap = got.filter((t) => want.has(t)).length / Math.max(want.size, 1);
      const sameOutlet =
        (item.outletUrl && domainOf(r.url).includes(domainOf(item.outletUrl).split(".")[0])) ||
        (outletWord && r.outlet && r.outlet.toLowerCase().includes(outletWord.toLowerCase().split(" ")[0]));
      const score = overlap + (sameOutlet ? 0.2 : 0);
      if (score > bestScore) (bestScore = score), (best = r);
    }
    if (bestScore >= 0.6) break;
  }
  return bestScore >= 0.55 ? best : null;
}

let lastGdelt = 0;
async function gdelt(query, days) {
  const wait = 5200 - (Date.now() - lastGdelt);
  if (wait > 0) await sleep(wait);
  lastGdelt = Date.now();
  const q = query.split(/\s+/).filter((w) => w.replace(/[^\p{L}\p{N}]/gu, "").length >= 3).join(" ");
  const span = !days ? "12months" : days <= 1 ? "24h" : days <= 7 ? "7d" : days <= 31 ? "1month" : "12months";
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}%20sourcelang:english&mode=ArtList&format=json&maxrecords=40&sort=HybridRel&timespan=${span}`;
  let raw;
  try {
    raw = await fetchText(url, { timeout: 12000 });
  } catch (e) {
    if (e instanceof HttpError && e.status === 429) throw new Error("GDELT rate-limited this IP — skipped");
    throw e;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(clip(raw, 80));
  }
  return arr(data.articles).map((a) => ({
    title: a.title, url: a.url, snippet: "", outlet: a.domain, date: a.seendate, country: a.sourcecountry, kind: "news",
  }));
}

// ---------------------------------------------------------------- fact-checkers

const FACTCHECK_SITES = [
  "snopes.com", "politifact.com", "factcheck.org", "fullfact.org", "factcheck.afp.com",
  "reuters.com/fact-check", "apnews.com/hub/ap-fact-check", "altnews.in", "boomlive.in", "leadstories.com", "thequint.com/news/webqoof",
];
async function factcheckSites(plan) {
  const q = `${plan.queries[0]} (${FACTCHECK_SITES.map((s) => "site:" + s).join(" OR ")})`;
  const [g, b] = await Promise.all([
    googleNews(q, "US", 0, 15).catch(() => []),
    bingNews(`${plan.queries[0]} fact check`, "US", 15).catch(() => []),
  ]);
  const isFc = (i) => FACTCHECK_SITES.some((s) => (i.url + " " + i.outletUrl).includes(s.split("/")[0])) || /fact.?check/i.test(i.title + i.outlet);
  return [...g, ...b.filter(isFc)].map((i) => ({ ...i, kind: "factcheck" }));
}

async function googleFactCheck(plan) {
  const key = process.env.GOOGLE_FACTCHECK_API_KEY;
  const out = [];
  const seen = new Set();
  for (const q of [plan.claim, plan.queries[0]]) {
    const data = await fetchJson(
      `https://factchecktools.googleapis.com/v1alpha1/claims:search?query=${encodeURIComponent(q)}&pageSize=20&languageCode=en&key=${key}`
    );
    for (const c of arr(data.claims)) {
      for (const r of arr(c.claimReview)) {
        if (!r.url || seen.has(r.url)) continue;
        seen.add(r.url);
        out.push({
          title: r.title || c.text, url: r.url,
          snippet: clip(`Claim checked: "${c.text}"${c.claimant ? ` — ${c.claimant}` : ""}. Rating: ${r.textualRating}.`, 500),
          claimText: c.text, outlet: r.publisher?.name || domainOf(r.url),
          date: r.reviewDate || c.claimDate, rating: r.textualRating, kind: "factcheck",
        });
      }
    }
    if (out.length >= 8) break;
  }
  return out;
}

// ---------------------------------------------------------------- Reddit (live, via Arctic Shift archive)

const ARCTIC = "https://arctic-shift.photon-reddit.com/api";
let lastArctic = 0;
async function arctic(path, { retry = true, timeout = 15000 } = {}) {
  const wait = 900 - (Date.now() - lastArctic);
  if (wait > 0) await sleep(wait);
  lastArctic = Date.now();
  try {
    const j = await fetchJson(ARCTIC + path, { timeout });
    if (j?.error) throw new Error(j.error);
    return j.data || [];
  } catch (e) {
    // Arctic Shift answers heavy queries with HTTP 422 "Timeout. Maybe slow down a bit"
    if (retry && e instanceof HttpError && (e.status === 422 || e.status === 429)) {
      await sleep(2000);
      return arctic(path, { retry: false, timeout });
    }
    throw e;
  }
}
const isoDaysAgo = (d) => new Date(Date.now() - d * 86400e3).toISOString().slice(0, 10);

/** Keyword search inside one subreddit; narrows the window if the archive times out. */
async function arcticSearch(kind, sub, field, term, days) {
  for (const d of [...new Set([Math.min(days, 90), Math.min(days, 14), Math.min(days, 3)])]) {
    try {
      return await arctic(`/${kind}/search?subreddit=${sub}&${field}=${encodeURIComponent(term)}&after=${isoDaysAgo(d)}&limit=100&sort=desc`, { retry: false, timeout: 12000 });
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 422) throw e;
    }
  }
  return [];
}

async function reddit(plan, region, days, log) {
  days ||= 365;
  const since = isoDaysAgo(days);
  const subs = subredditsFor(plan, region);
  // discover dedicated subreddits for the people/organisations in the claim
  for (const e of plan.entities.filter((x) => x.length > 3).slice(0, 2)) {
    try {
      const found = await arctic(`/subreddits/search?subreddit_prefix=${encodeURIComponent(e.replace(/\s+/g, ""))}&limit=2`);
      const want = e.replace(/\s+/g, "").toLowerCase();
      for (const s of found) if ((s.subscribers || 0) > 20000 && s.display_name.toLowerCase() === want) subs.unshift(s.display_name);
    } catch {}
  }
  const uniq = [...new Set(subs)].slice(0, 7);
  log(`Reddit: scanning newest posts since ${since} in r/${uniq.join(", r/")}`);

  const posts = [];
  for (const sub of uniq) {
    try {
      const data = await arctic(`/posts/search?subreddit=${sub}&after=${since}&limit=100&sort=desc`);
      for (const p of data) {
        if (onTopic(`${p.title} ${p.selftext || ""}`, plan)) posts.push(p);
      }
    } catch (e) {
      log(`Reddit r/${sub}: ${e.message}`);
    }
  }
  // keyword search: the most distinctive word (a surname / rare entity token) finds older threads too
  const entTokens = plan.entities.flatMap((e) => tokenize(e)).filter((t) => t.length >= 4);
  const term = entTokens.sort((a, b) => b.length - a.length)[0] || plan.keywords.find((k) => k.length >= 5) || plan.keywords[0];
  const seenIds = new Set(posts.map((p) => p.id));
  if (term) {
    log(`Reddit: searching post titles for “${term}”`);
    for (const sub of uniq.slice(0, 4)) {
      try {
        for (const p of await arcticSearch("posts", sub, "title", term, days)) {
          if (!seenIds.has(p.id) && onTopic(`${p.title} ${p.selftext || ""}`, plan)) seenIds.add(p.id), posts.push(p);
        }
      } catch (e) {
        log(`Reddit title search r/${sub}: ${e.message}`);
      }
    }
  }
  // comment search catches discussion inside unrelated threads
  const looseComments = [];
  for (const sub of uniq.slice(0, 3)) {
    try {
      for (const c of await arcticSearch("comments", sub, "body", term || plan.keywords[0], Math.min(days, 30))) if (onTopic(c.body, plan)) looseComments.push(c);
    } catch {}
  }
  log(`Reddit: ${posts.length} matching threads, ${looseComments.length} matching comments`);

  const items = posts.map((p) => ({
    title: p.title,
    url: `https://www.reddit.com${p.permalink}`,
    snippet: clip(p.selftext || "", 500),
    outlet: `r/${p.subreddit}`,
    date: new Date(p.created_utc * 1000).toISOString(),
    score: p.score, numComments: p.num_comments, kind: "forum", comments: [], _id: p.id,
  }));
  const top = [...items].sort((a, b) => b.numComments - a.numComments).slice(0, 6);
  for (const it of top) {
    try {
      const cs = await arctic(`/comments/search?link_id=${it._id}&limit=100`);
      it.comments = cs
        .filter((c) => c.body && !["[deleted]", "[removed]"].includes(c.body) && c.body.length > 25)
        .sort((a, b) => (b.score || 0) - (a.score || 0))
        .slice(0, 20)
        .map((c) => ({ text: clip(c.body, 500), score: c.score, author: c.author, date: new Date(c.created_utc * 1000).toISOString() }));
    } catch {}
  }
  for (const c of looseComments.slice(0, 30)) {
    const linkId = (c.link_id || "").replace("t3_", "");
    items.push({
      title: clip(c.body, 110),
      url: `https://www.reddit.com/r/${c.subreddit}/comments/${linkId}/_/${c.id}/`,
      snippet: clip(c.body, 500), outlet: `r/${c.subreddit}`,
      date: new Date(c.created_utc * 1000).toISOString(), score: c.score, kind: "forum", isComment: true,
    });
  }
  return items;
}

// ---------------------------------------------------------------- other forums & social

async function hackerNews(plan, days) {
  const since = Math.floor((Date.now() - (days || 365) * 86400e3) / 1000);
  const q = encodeURIComponent(plan.queries[0]);
  const [stories, comments] = await Promise.all([
    fetchJson(`https://hn.algolia.com/api/v1/search?query=${q}&tags=story&hitsPerPage=15&numericFilters=created_at_i>${since}`),
    fetchJson(`https://hn.algolia.com/api/v1/search?query=${q}&tags=comment&hitsPerPage=25&numericFilters=created_at_i>${since}`),
  ]);
  const out = arr(stories.hits).map((h) => ({
    title: h.title, url: `https://news.ycombinator.com/item?id=${h.objectID}`,
    snippet: clip(stripHtml(h.story_text || "") || h.url || "", 300), outlet: "Hacker News",
    date: h.created_at, score: h.points, numComments: h.num_comments, kind: "forum",
  }));
  for (const c of arr(comments.hits)) {
    out.push({
      title: `Comment on “${clip(c.story_title || "HN thread", 80)}”`, url: `https://news.ycombinator.com/item?id=${c.objectID}`,
      snippet: clip(stripHtml(c.comment_text), 500), outlet: "Hacker News", date: c.created_at, kind: "forum", isComment: true,
    });
  }
  return out;
}

async function lemmy(plan) {
  const data = await fetchJson(`https://lemmy.world/api/v3/search?q=${encodeURIComponent(plan.queries[0])}&type_=All&sort=New&limit=30&listing_type=All`);
  const out = arr(data.posts).map((p) => ({
    title: p.post.name, url: p.post.ap_id, snippet: clip(p.post.body || p.post.url || "", 400),
    outlet: `!${p.community?.name}`, date: p.post.published, score: p.counts?.score, numComments: p.counts?.comments, kind: "forum",
  }));
  for (const c of arr(data.comments)) {
    out.push({
      title: `Comment in !${c.community?.name}`, url: c.comment.ap_id, snippet: clip(c.comment.content, 500),
      outlet: `!${c.community?.name}`, date: c.comment.published, score: c.counts?.score, kind: "forum", isComment: true,
    });
  }
  return out.filter((i) => onTopic(i.title + " " + i.snippet, plan, 1));
}

async function mastodon(plan) {
  const out = [];
  for (const tag of plan.hashtags.slice(0, 3)) {
    try {
      const data = await fetchJson(`https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=40`);
      for (const s of arr(data)) {
        const text = stripHtml(s.content);
        if (!text || !onTopic(text, plan)) continue;
        out.push({
          title: `@${s.account?.acct}: ${clip(text, 90)}`, url: s.url, snippet: clip(text, 500), outlet: "Mastodon",
          date: s.created_at, score: (s.favourites_count || 0) + (s.reblogs_count || 0), kind: "social",
        });
      }
    } catch {}
  }
  return out;
}

async function bluesky(plan, days) {
  const s = await fetchJson("https://bsky.social/xrpc/com.atproto.server.createSession", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: process.env.BSKY_HANDLE, password: process.env.BSKY_APP_PASSWORD }),
  });
  const since = days ? `&since=${new Date(Date.now() - days * 86400e3).toISOString()}` : "";
  const data = await fetchJson(
    `https://bsky.social/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(plan.queries[0])}&limit=60&sort=latest${since}`,
    { headers: { Authorization: `Bearer ${s.accessJwt}` } }
  );
  return arr(data.posts).map((p) => ({
    title: `@${p.author.handle}: ${clip(p.record?.text || "", 90)}`,
    url: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split("/").pop()}`,
    snippet: clip(p.record?.text || "", 500), outlet: "Bluesky", date: p.record?.createdAt,
    score: (p.likeCount || 0) + (p.repostCount || 0), kind: "social",
  }));
}

const wikiApi = (params) => wikiJson(`https://en.wikipedia.org/w/api.php?format=json&formatversion=2&${params}`);

async function wikipedia(plan) {
  // the event's own page ("2018 FIFA World Cup") first, then the claim's keywords and the main name
  const qs = [...new Set([...lookupSpans(plan.claim, []), plan.queries[0], plan.entities[0]].filter(Boolean))].slice(0, 4);
  const found = await Promise.all(qs.map((q) => wikiApi(`action=query&list=search&srlimit=3&srsearch=${encodeURIComponent(q)}`).catch(() => null)));
  const titles = [...new Set(found.flatMap((s) => arr(s?.query?.search).slice(0, 2).map((r) => r.title)))].slice(0, 5);
  // the whole article, not just the intro: the pipeline keeps only the sentences that address the claim
  const pages = await Promise.all(titles.map((t) => wikiApi(`action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&titles=${encodeURIComponent(t)}`).catch(() => null)));
  return pages.flatMap((e) => arr(e?.query?.pages)).filter((p) => p.extract).map((p) => ({
    title: p.title, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
    snippet: clip(p.extract, 1500), body: p.extract.slice(0, 60000), outlet: "Wikipedia", kind: "reference",
  }));
}

// ---------------------------------------------------------------- job list

export function buildSources(plan, region, days) {
  const regions = [...new Set(["US", "GB", "IN", region])].filter((r) => REGIONS[r]);
  const [q0, q1 = q0] = plan.queries;
  const jobs = regions.map((r) => ({
    id: `news-${r}`,
    name: `News · ${REGIONS[r].short}`,
    group: r === region && !["US", "GB", "IN"].includes(r) ? "local" : r === region ? "local" : "news",
    label: `Google News + Bing News, ${REGIONS[r].label}`,
    run: async () => {
      const [g, b, b2] = await Promise.all([
        googleNews(q0, r, days).catch(() => []),
        bingNews(q0, r).catch(() => []),
        q1 !== q0 ? bingNews(q1, r, 15).catch(() => []) : [],
      ]);
      return [...b, ...b2, ...g];
    },
  }));
  jobs.push(
    { id: "gdelt", name: "GDELT", group: "news", label: "Global news index", run: () => gdelt(q0, days) },
    { id: "factcheck", name: "Fact-checkers", group: "factcheck", label: "Snopes, PolitiFact, AFP, Reuters, Alt News…", run: () => factcheckSites(plan) },
    { id: "gfactcheck", name: "Google Fact Check", group: "factcheck", label: "ClaimReview database", needs: ["GOOGLE_FACTCHECK_API_KEY"], run: () => googleFactCheck(plan) },
    { id: "reddit", name: "Reddit (live)", group: "forum", label: "newest posts & comments via Arctic Shift", timeout: 90000, slow: true, run: (ctx) => reddit(plan, region, days, ctx.log) },
    { id: "hn", name: "Hacker News", group: "forum", run: () => hackerNews(plan, days) },
    { id: "lemmy", name: "Lemmy", group: "forum", run: () => lemmy(plan) },
    { id: "mastodon", name: "Mastodon", group: "social", run: () => mastodon(plan) },
    { id: "bluesky", name: "Bluesky", group: "social", needs: ["BSKY_HANDLE", "BSKY_APP_PASSWORD"], run: () => bluesky(plan, days) },
    { id: "x", name: "X posts", group: "social", label: "tweets embedded in news articles", passive: true, run: async () => [] },
    { id: "wiki", name: "Wikipedia", group: "reference", run: () => wikipedia(plan) },
    { id: "wikidata", name: "Wikidata", group: "reference", label: "structured facts: winners, dates, office holders", run: () => wikidataFacts(plan) }
  );
  return jobs;
}

/** Drop items older than the freshness window (fact-checks get a longer leash: old hoaxes resurface). */
export function withinWindow(item, days) {
  if (!days) return true;
  const d = toDate(item.date);
  if (!d) return item.kind !== "forum" && item.kind !== "social";
  const limit = item.kind === "factcheck" || item.kind === "reference" ? Math.max(days, 730) : days;
  return Date.now() - d.getTime() <= limit * 86400e3 + 86400e3;
}
