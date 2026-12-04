import { buildSources, withinWindow, resolveArticle, SYNDICATORS } from "./sources.js";
import { buildPlan } from "./claim.js";
import { relevance, tokenize, semanticMode } from "./semantic.js";
import { nliClaim, claimLinks, DEFAULT_NLI } from "./nli.js";
import { judgeUnit, checkDetails, ratingValue, ratingApplies } from "./verdict.js";
import { hasGemini, explainWithGemini, judgeDebateWithGemini } from "./llm.js";
import { debate } from "./debate.js";
import { pTrue } from "./calibration.js";
import { fetchText, readArticle, sentences, mapLimit, credibilityOf, domainOf, clip, sleep } from "./util.js";
import { cached, cacheMGet, cacheMSet, hashKey } from "./cache.js";
import { findCachedVerdict, saveVerdict } from "./checkcache.js";

// Cache lifetimes (seconds). Search results go stale fast; an article's text and a sentence's NLI score don't.
const TTL = { search: 10 * 60, article: 24 * 3600, resolve: 7 * 86400, nli: 30 * 86400 };

const MAX_READ = 60;
// Optional limits for slow machines: CHECK_BUDGET_MS makes a check work to a time budget (stop starting new
// articles, stop waiting for slow sources); MAX_SENTENCES caps how many sentences the NLI model judges.
const BUDGET_MS = +process.env.CHECK_BUDGET_MS || 0;
const MAX_SENTENCES = +process.env.MAX_SENTENCES || Infinity;
const SENTS_PER_ARTICLE = 7;

export async function runCheck(input, region, days, rawEmit, opts = {}) {
  const t0 = Date.now();
  let lastStage = t0;
  const recorded = []; // every event of this check, so the verdict cache can replay it
  const emit = (ev) => {
    recorded.push(ev);
    if (ev.type === "stage") {
      const now = Date.now();
      if (ev.stage !== "plan") console.log(`  [${((now - t0) / 1000).toFixed(1)}s] previous stage took ${((now - lastStage) / 1000).toFixed(1)}s → ${ev.stage}`);
      lastStage = now;
    }
    rawEmit(ev);
  };
  const stats = { sources: 0, items: 0, articles: 0, words: 0, comments: 0, sentences: 0 };
  const pushStats = () => emit({ type: "stats", stats });
  const log = (msg, level) => emit({ type: "log", msg, level });

  // 1. Understand --------------------------------------------------------------
  emit({ type: "stage", stage: "plan", label: "Understanding the claim…" });
  const plan = await buildPlan(input);
  emit({ type: "plan", plan });
  log(`Testing statement: “${plan.claim}” · topic: ${plan.topic}`);
  log(`Search queries: ${plan.queries.map((q) => `“${q}”`).join(", ")}`);

  // 1b. Asked recently (same keywords or a close paraphrase)? Replay that check instead of crawling again.
  if (!opts.fresh && !opts.noCache) {
    const hit = await findCachedVerdict(plan, region, days);
    if (hit) return replayCached(hit, plan, rawEmit);
  }

  // 2. Crawl ---------------------------------------------------------------------
  emit({ type: "stage", stage: "crawl", label: `Crawling news, fact-checkers, Reddit & social (${days ? `past ${days} days` : "any time"})…` });
  const jobs = buildSources(plan, region, days);
  const locked = (j) => j.needs && j.needs.some((k) => !process.env[k]);
  emit({ type: "sources", sources: jobs.map((j) => ({ id: j.id, name: j.name, group: j.group, label: j.label, locked: locked(j), needs: j.needs || null })) });

  const all = [];
  const addItem = (it, sourceId) => {
    it.sourceId = sourceId;
    it.credibility = credibilityOf(it.outletUrl || it.url, it.kind);
    all.push(it);
    emit({ type: "hit", id: sourceId, item: { title: clip(it.title, 140), outlet: it.outlet, url: it.url, kind: it.kind } });
  };
  const runJob = async (job) => {
      if (locked(job)) return emit({ type: "source", id: job.id, status: "locked", msg: `needs ${job.needs.join(" + ")}` });
      if (job.passive) return emit({ type: "source", id: job.id, status: "waiting", msg: "collected while reading articles" });
      const start = Date.now();
      emit({ type: "source", id: job.id, status: "running" });
      try {
        // same search (same source, queries, region and window) in the last few minutes: reuse its results
        const p = plan, srcKey = hashKey(job.id, region, days, JSON.stringify([p.queries, p.entities, p.keywords, p.hashtags, p.topic, job.id === "gfactcheck" ? p.claim : ""]));
        const runIt = () => job.run({ log });
        const items = await Promise.race([
          opts.fresh || opts.noCache ? runIt() : cached("search", srcKey, TTL.search, runIt),
          new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${(job.timeout || 25000) / 1000}s`)), job.timeout || 25000)),
        ]);
        const fresh = (items || []).filter((i) => i && i.title && i.url);
        const inWindow = fresh.filter((i) => withinWindow(i, days));
        for (const it of inWindow) {
          addItem(it, job.id);
          stats.comments += (it.comments?.length || 0) + (it.isComment ? 1 : 0);
        }
        stats.sources++;
        stats.items += inWindow.length;
        pushStats();
        const dropped = fresh.length - inWindow.length;
        emit({ type: "source", id: job.id, status: "done", count: inWindow.length, ms: Date.now() - start });
        if (dropped > 0) log(`${job.name}: dropped ${dropped} items older than the time window`);
      } catch (e) {
        emit({ type: "source", id: job.id, status: "error", msg: clip(e.message || String(e), 90), ms: Date.now() - start });
        log(`${job.name}: ${e.message}`, "warn");
      }
  };
  // Slow sources (Reddit archive) keep crawling while articles are being read.
  const slowJobs = Promise.all(jobs.filter((j) => j.slow).map(runJob));
  await Promise.all(jobs.filter((j) => !j.slow).map(runJob));

  // de-duplicate
  const seenUrl = new Set(), seenTitle = new Set();
  const dedupe = (list) =>
    list.filter((i) => {
      const tk = tokenize(i.title).slice(0, 8).join(" ");
      if (seenUrl.has(i.url) || (!i.isComment && tk.length > 15 && seenTitle.has(tk) && i.kind !== "factcheck")) return false;
      seenUrl.add(i.url);
      seenTitle.add(tk);
      return true;
    });
  const collected = all.length;
  const items = dedupe(all.splice(0));
  log(`Collected ${collected} results → ${items.length} unique`);
  if (!items.length) {
    await slowJobs;
    items.push(...dedupe(all.splice(0)));
    if (!items.length) return emit({ type: "error", message: "Nothing found in this time window. Try a longer window or rephrase with names and places." });
  }

  // relevance of every headline/snippet to the claim
  const rel = await relevance(plan.claim, items.map((i) => `${i.title}. ${i.snippet || ""}`), plan.queries);
  items.forEach((it, i) => (it.rel = rel[i]));

  // 3. Read every relevant article ----------------------------------------------------
  const candidates = items
    .filter((i) => (i.kind === "news" || i.kind === "factcheck" || i.kind === "reference") && i.rel >= 0.3 && !/youtube\.com|youtu\.be|\/video\//.test(i.url))
    .sort((a, b) => b.rel - a.rel)
    .slice(0, MAX_READ);
  emit({ type: "stage", stage: "read", label: `Reading ${candidates.length} relevant articles in full…` });
  candidates.forEach((c, i) => (c.aid = `A${i + 1}`));
  emit({
    type: "articles",
    articles: candidates.map((c) => ({ id: c.aid, title: clip(c.title, 140), outlet: c.outlet, url: c.url, credibility: c.credibility, kind: c.kind })),
  });

  const readUrls = new Set();
  const xPosts = [];
  const overBudget = (share) => BUDGET_MS && Date.now() - t0 > BUDGET_MS * share;
  await mapLimit(candidates, 8, async (it) => {
    if (overBudget(0.5)) return emit({ type: "article", id: it.aid, status: "failed", msg: "skipped (time limit)" });
    if (it.kind === "reference") {
      it.body ||= it.snippet;
      it.read = true;
      return emit({ type: "article", id: it.aid, status: "read", words: it.body.split(/\s+/).length });
    }
    // syndicated copies (MSN, Yahoo…) are rendered by JavaScript; find the publisher's own page instead
    if (!it.needsResolve && SYNDICATORS.some((s) => domainOf(it.url).endsWith(s))) it.needsResolve = true;
    if (it.needsResolve) {
      emit({ type: "article", id: it.aid, status: "resolving" });
      const r = await cached("resolve", hashKey(it.url), TTL.resolve, () => resolveArticle(it).catch(() => null));
      if (!r) return emit({ type: "article", id: it.aid, status: "failed", msg: "couldn't locate original" });
      it.url = r.url;
      it.snippet ||= r.snippet;
      if (r.outlet && r.outlet !== it.outlet) {
        // Bing surfaced the same story from a different publisher: we read (and credit) that one
        it.outlet = r.outlet;
        it.title = r.title;
      }
      it.credibility = credibilityOf(r.url, it.kind);
      emit({ type: "article", id: it.aid, status: "reading", url: it.url });
    } else emit({ type: "article", id: it.aid, status: "reading" });
    if (readUrls.has(it.url)) return emit({ type: "article", id: it.aid, status: "failed", msg: "duplicate" });
    readUrls.add(it.url);
    try {
      const a = await cached("article", hashKey(it.url), TTL.article, async () => {
        const r = readArticle(await fetchText(it.url, { timeout: 10000 }), it.url);
        return { text: r.text.slice(0, 40000), published: r.published, tweets: r.tweets };
      }, { keep: (r) => r.text.length >= 400 });
      if (a.text.length < 400) return emit({ type: "article", id: it.aid, status: "failed", msg: "paywall / no text" });
      it.body = a.text.slice(0, 40000);
      it.read = true;
      if (!it.date && a.published) it.date = a.published;
      const words = it.body.split(/\s+/).length;
      stats.articles++;
      stats.words += words;
      pushStats();
      emit({ type: "article", id: it.aid, status: "read", words });
      for (const t of a.tweets) {
        if (xPosts.some((x) => x.url === t.url)) continue;
        const xi = { title: `@${t.handle}: ${clip(t.text, 90)}`, url: t.url, snippet: t.text, outlet: "X", kind: "social", foundIn: it.outlet, handle: t.handle };
        xPosts.push(xi);
        addItem(xi, "x");
      }
    } catch (e) {
      emit({ type: "article", id: it.aid, status: "failed", msg: e.status ? `HTTP ${e.status}` : "blocked / timeout" });
    }
  });
  emit({ type: "source", id: "x", status: "done", count: xPosts.length, ms: 0 });
  // pick up X posts found while reading + anything the slow sources (Reddit) returned meanwhile
  if (jobs.some((j) => j.slow)) emit({ type: "stage", stage: "read", label: "Waiting for live Reddit results…" });
  if (BUDGET_MS) {
    const left = Math.max(0, BUDGET_MS * 0.62 - (Date.now() - t0));
    await Promise.race([slowJobs, new Promise((r) => setTimeout(r, left))]);
  } else await slowJobs;
  const late = dedupe(all.splice(0));
  if (late.length) {
    const lateRel = await relevance(plan.claim, late.map((i) => `${i.title}. ${i.snippet || ""}`), plan.queries);
    late.forEach((it, i) => (it.rel = it.outlet === "X" ? Math.max(0.3, lateRel[i]) : lateRel[i]));
    items.push(...late);
  }
  log(`Read ${stats.articles} articles (${stats.words.toLocaleString()} words); found ${xPosts.length} embedded X posts`);

  // 4. Find the sentences that matter --------------------------------------------------
  emit({ type: "stage", stage: "rank", label: "Finding the sentences that address the claim…" });
  const claimToks = new Set(tokenize(plan.claim + " " + plan.queries.join(" ")));
  const units = []; // one per article/post/comment, each with candidate sentences
  for (const it of items) {
    if (it.read && it.body) {
      const ss = sentences(it.body).filter((s) => tokenize(s).some((t) => claimToks.has(t))).slice(0, 80);
      units.push({ item: it, read: true, texts: [it.title, ...ss] });
    } else if (it.rel >= 0.28) {
      const ss = sentences(`${it.title}. ${it.snippet || ""}`);
      units.push({ item: it, read: false, texts: ss.length ? ss.slice(0, 4) : [clip(`${it.title}. ${it.snippet || ""}`, 450)] });
    }
    for (const c of it.comments || []) {
      units.push({ item: { ...it, title: `Comment in ${it.outlet}`, snippet: c.text, kind: "forum", isComment: true, date: c.date, score: c.score, parentTitle: it.title }, read: false, texts: [clip(c.text, 450)] });
    }
  }
  const flat = units.flatMap((u, ui) => u.texts.map((t) => ({ ui, text: t })));
  const sims = await relevance(plan.claim, flat.map((f) => f.text), plan.queries);
  flat.forEach((f, i) => (f.sim = sims[i]));
  const premises = [];
  units.forEach((u, ui) => {
    u.sents = flat.filter((f) => f.ui === ui && f.sim >= 0.33).sort((a, b) => b.sim - a.sim).slice(0, u.read ? SENTS_PER_ARTICLE : 3);
    premises.push(...u.sents);
  });
  if (premises.length > MAX_SENTENCES) {
    // keep the most claim-relevant sentences; drop the rest from their units too
    const keep = new Set(premises.sort((a, b) => b.sim - a.sim).slice(0, MAX_SENTENCES));
    premises.length = 0;
    units.forEach((u) => ((u.sents = u.sents.filter((x) => keep.has(x))), premises.push(...u.sents)));
  }
  stats.sentences = premises.length;
  pushStats();
  log(`Selected ${premises.length} claim-relevant sentences out of ${flat.length} (${semanticMode()} search)`);

  // 5. Judge every sentence with the NLI model ----------------------------------------------
  emit({ type: "stage", stage: "judge", label: `Checking ${premises.length} sentences: does each support or contradict the claim?` });
  let scores;
  try {
    // a sentence judged against the same statement before has the same score: only run the model on new ones
    const nliModel = process.env.NLI_MODEL || DEFAULT_NLI; // scores from a different model are never mixed
    const keys = premises.map((p) => hashKey(nliModel, plan.claim, p.text));
    scores = opts.noCache ? keys.map(() => null) : await cacheMGet("nli", keys);
    const todo = scores.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
    const reused = premises.length - todo.length;
    if (reused) log(`${reused} of ${premises.length} sentences were judged in an earlier check (cached)`);
    const fresh = await nliClaim(todo.map((i) => premises[i].text), plan.claim, (done) => emit({ type: "nli", done: reused + done, total: premises.length }));
    todo.forEach((i, k) => (scores[i] = fresh[k]));
    emit({ type: "nli", done: premises.length, total: premises.length });
    if (!opts.noCache) await cacheMSet("nli", todo.map((i, k) => [keys[i], fresh[k]]), TTL.nli);
  } catch (e) {
    return emit({ type: "error", message: `The local reasoning model failed to load: ${e.message}` });
  }
  premises.forEach((p, i) => Object.assign(p, scores[i]));

  // fact-check ratings: does the rated claim match ours?
  const fcItems = items.filter((i) => i.rating && i.claimText);
  if (fcItems.length) {
    const fcSims = await relevance(plan.claim, fcItems.map((i) => i.claimText));
    const links = await claimLinks(plan.claim, fcItems.map((i) => i.claimText));
    fcItems.forEach((it, i) => {
      it.fcSim = fcSims[i];
      it.fcLink = links[i];
      it.fcValue = ratingValue(it.rating);
      it.fcDirection = ratingApplies(it.fcValue, links[i]);
    });
  }

  const judged = units
    .filter((u) => u.sents.length || u.item.fcDirection)
    .map((u) => {
      const it = u.item;
      const j = judgeUnit(checkDetails(u.sents, plan.claim, it.date));
      return {
        ...j,
        read: u.read,
        aid: it.aid,
        kind: it.kind,
        credibility: it.credibility,
        outlet: it.outlet || domainOf(it.url),
        title: it.title,
        url: it.url,
        date: it.date || "",
        score: it.score,
        numComments: it.numComments,
        parentTitle: it.parentTitle,
        isComment: it.isComment,
        foundIn: it.foundIn,
        words: it.body ? it.body.split(/\s+/).length : 0,
        maxSim: u.sents.length ? Math.max(...u.sents.map((s) => s.sim)) : 0,
        rating: it.rating,
        claimText: it.claimText,
        fcValue: it.fcValue,
        fcDirection: it.fcDirection,
        sentences: u.sents.slice(0, 5).map((s) => ({ text: s.text, entail: +s.entail.toFixed(3), contradict: +s.contradict.toFixed(3), sim: +s.sim.toFixed(3) })),
        ...(opts.includeUnits ? { allSents: u.sents.map((s) => ({ text: s.text, entail: s.entail, contradict: s.contradict, sim: s.sim })), fcSim: it.fcSim, fcLink: it.fcLink } : {}),
      };
    });
  for (const j of judged) if (j.aid) emit({ type: "article", id: j.aid, status: "judged", stance: j.stance, support: j.support, refute: j.refute });

  // 6. Verdict: hear both sides --------------------------------------------------------
  emit({ type: "stage", stage: "judge", label: "Weighing the arguments on both sides (news and people)…" });
  const d = await debate(judged);
  const v = { truth_score: d.truth_score, confidence: d.confidence, verdict: d.verdict, S: d.S, R: d.R };
  log(`Debate: ${d.nArguments.true} arguments for vs ${d.nArguments.false} against (${d.exchanges} head-to-head exchanges)`);
  let judge = null;
  if (hasGemini() && d.arguments.true.length + d.arguments.false.length) {
    emit({ type: "log", msg: "Asking Gemini to judge which side's arguments hold up…" });
    try {
      judge = await judgeDebateWithGemini(plan.claim, d.arguments);
      // blend: the local evidence score and the reasoning judge each count half
      const jt = judge.side === "true" ? 50 + 50 * judge.confidence : judge.side === "false" ? 50 - 50 * judge.confidence : 50;
      v.truth_score = Math.round((d.truth_score + jt) / 2);
      v.verdict = d.verdict === "UNVERIFIED" && judge.side === "undecided" ? "UNVERIFIED" : v.truth_score >= 80 ? "TRUE" : v.truth_score >= 62 ? "MOSTLY_TRUE" : v.truth_score > 38 ? "MIXED" : v.truth_score > 20 ? "MOSTLY_FALSE" : "FALSE";
    } catch (e) {
      log(`Gemini judge skipped: ${e.message}`, "warn");
    }
  }
  const factual = judged.filter((j) => j.kind !== "forum" && j.kind !== "social");
  const crowd = judged.filter((j) => j.kind === "forum" || j.kind === "social");
  const byStrength = (key) => (a, b) => b[key] * (b.read ? 1 : 0.55) * (b.credibility === "high" ? 1.15 : 1) - a[key] * (a.read ? 1 : 0.55) * (a.credibility === "high" ? 1.15 : 1);
  const evid = (j) => ({ ...j, sentences: undefined });
  const supporting = factual.filter((j) => j.stance === "supports" || (j.fcDirection && j.fcValue * j.fcDirection > 0)).sort(byStrength("support")).slice(0, 8).map(evid);
  const refuting = factual.filter((j) => j.stance === "refutes" || (j.fcDirection && j.fcValue * j.fcDirection < 0)).sort(byStrength("refute")).slice(0, 8).map(evid);

  const consensus = {};
  for (const j of judged) {
    const k = j.kind === "factcheck" ? "factcheck" : j.kind === "news" ? "news" : j.kind === "reference" ? "reference" : "crowd";
    consensus[k] ||= { supports: 0, refutes: 0, neutral: 0 };
    const s = j.fcDirection ? (j.fcValue * j.fcDirection > 0 ? "supports" : j.fcValue * j.fcDirection < 0 ? "refutes" : "neutral") : j.stance === "mixed" ? "neutral" : j.stance;
    consensus[k][s]++;
  }
  const crowdOpinion = crowd.reduce((a, j) => ((a[j.stance === "supports" ? "t" : j.stance === "refutes" ? "f" : "u"] += 1), a), { t: 0, f: 0, u: 0 });
  const nCrowd = crowd.length || 1;

  const readArticles = judged.filter((j) => j.read && j.kind !== "reference");
  const counts = {
    read: stats.articles,
    words: stats.words,
    sentences: premises.length,
    supports: factual.filter((j) => j.stance === "supports").length,
    refutes: factual.filter((j) => j.stance === "refutes").length,
    neutral: factual.filter((j) => j.stance === "neutral" || j.stance === "mixed").length,
  };
  const names = (l) => [...new Set(l.filter((j) => j.credibility === "high").map((j) => j.outlet))].slice(0, 3);
  const fcMatched = judged.filter((j) => j.fcDirection);
  let headline;
  if (v.verdict === "UNVERIFIED") headline = `Not enough evidence: the ${stats.articles} articles read don't clearly confirm or deny this`;
  else if (v.truth_score <= 38) headline = `Likely false: ${counts.refutes} sources contradict it${names(refuting).length ? `, including ${names(refuting).join(", ")}` : ""}`;
  else if (v.truth_score >= 62) headline = `Likely true: ${counts.supports} sources confirm it${names(supporting).length ? `, including ${names(supporting).join(", ")}` : ""}`;
  else headline = `Disputed: credible sources point both ways (${counts.supports} support, ${counts.refutes} contradict)`;

  const summaryParts = [
    `TruthRadar read ${stats.articles} articles in full (${stats.words.toLocaleString()} words) plus ${items.length - stats.articles} headlines, posts and comments, and tested ${premises.length} relevant sentences against the statement “${plan.claim}”.`,
    `${counts.supports} sources contain sentences that support it, ${counts.refutes} contradict it, and ${counts.neutral} mention the topic without settling it.`,
  ];
  if (fcMatched.length) summaryParts.push(`Fact-checkers: ${fcMatched.slice(0, 3).map((f) => `${f.outlet} rated a matching claim “${f.rating}”`).join("; ")}.`);
  const winSide = v.truth_score >= 50 ? "true" : "false";
  const best = d.arguments[winSide][0], rival = d.arguments[winSide === "true" ? "false" : "true"][0];
  if (best) summaryParts.push(`Strongest argument it's ${winSide.toUpperCase()}: “${clip(best.text, 200)}” (${best.voices.media + best.voices.factcheck} outlets, ${best.voices.people} people).`);
  if (rival && best) summaryParts.push(rival.rebutted ? `The main counter-argument (“${clip(rival.text, 140)}”) was outweighed by stronger or later evidence.` : `The other side's best point: “${clip(rival.text, 140)}”.`);
  if (d.voices.split) summaryParts.push(`Note: news coverage and public discussion disagree here (news leans ${d.voices.media.truth_score >= 50 ? "true" : "false"}, people lean ${d.voices.people.truth_score >= 50 ? "true" : "false"}).`);
  if (refuting[0]?.quote && v.truth_score < 50 && !best) summaryParts.push(`Strongest counter-evidence (${refuting[0].outlet}): “${clip(refuting[0].quote, 220)}”`);
  if (supporting[0]?.quote && v.truth_score >= 50 && !best) summaryParts.push(`Strongest supporting evidence (${supporting[0].outlet}): “${clip(supporting[0].quote, 220)}”`);

  let aiSummary = null;
  if (hasGemini()) {
    emit({ type: "log", msg: "Asking Gemini (free tier) to write an explanation…" });
    try {
      aiSummary = await explainWithGemini(plan.claim, v, [...refuting, ...supporting]);
    } catch (e) {
      log(`Gemini explanation skipped: ${e.message}`, "warn");
    }
  }

  const reddit = judged
    .filter((j) => j.kind === "forum" && j.outlet?.startsWith("r/") && j.maxSim >= 0.36)
    .sort((a, b) => (toTime(b.date) || 0) - (toTime(a.date) || 0))
    .slice(0, 30)
    .map(evid);
  const social = judged.filter((j) => j.kind === "social" && (j.maxSim >= 0.4 || j.outlet === "X")).slice(0, 30).map(evid);
  const otherForums = judged.filter((j) => j.kind === "forum" && !j.outlet?.startsWith("r/") && j.maxSim >= 0.36).slice(0, 20).map(evid);

  emit({
    type: "result",
    result: {
      claim: plan.claim,
      input,
      ...v,
      headline,
      summary: summaryParts.join(" "),
      aiSummary,
      judge,
      // calibrated from the local evidence score (the part that was benchmarked), not the Gemini blend
      p_true: Math.round(100 * pTrue(d.truth_score)),
      debate: { arguments: d.arguments, nArguments: d.nArguments, exchanges: d.exchanges, voices: d.voices, local_truth: d.truth_score },
      counts,
      supporting,
      refuting,
      factchecks: fcMatched.map((f) => ({ outlet: f.outlet, rating: f.rating, claimText: f.claimText, url: f.url, date: f.date, applies: f.fcValue * f.fcDirection })),
      consensus,
      public_opinion: {
        believe_true: Math.round((100 * crowdOpinion.t) / nCrowd),
        believe_false: Math.round((100 * crowdOpinion.f) / nCrowd),
        undecided: Math.round((100 * crowdOpinion.u) / nCrowd),
        n: crowd.length,
      },
      reddit,
      social,
      otherForums,
      articles: readArticles
        .sort((a, b) => Math.max(b.support, b.refute) - Math.max(a.support, a.refute))
        .map((a) => ({ ...a })),
      days,
      plan,
      ...(opts.includeUnits ? { units: judged.map(({ sentences, ...rest }) => rest) } : {}),
    },
    stats,
    ms: Date.now() - t0,
  });
  emit({ type: "stage", stage: "done", label: "Done" });
  if (!opts.noCache) await saveVerdict(plan, region, days, recorded.slice(2)); // skip the live "plan" stage + event
}

/** Replay a cached check's events quickly (about 2 s), so the page animates as if it were live. */
async function replayCached({ entry, how, sim }, plan, emit) {
  const ageMin = Math.max(1, Math.round((Date.now() - entry.at) / 60000));
  const age = ageMin < 90 ? `${ageMin} min` : `${Math.round(ageMin / 60)} h`;
  emit({ type: "log", msg: `Checked ${age} ago${how === "paraphrase" ? ` as “${entry.claim}” (${Math.round(sim * 100)}% same meaning)` : ""}: showing that result from the cache` });
  const events = entry.events.filter((e) => e.type !== "stage" || e.stage !== "done");
  const pause = Math.max(1, Math.min(25, 2000 / events.length));
  for (let i = 0; i < events.length; i++) {
    emit(events[i]);
    if (i % 4 === 3) await sleep(pause * 4);
  }
  emit({ type: "cached", at: entry.at, how, claim: entry.claim, sim });
  emit({ type: "stage", stage: "done", label: "Done" });
}

function toTime(d) {
  const t = new Date(d).getTime();
  return isNaN(t) ? 0 : t;
}
