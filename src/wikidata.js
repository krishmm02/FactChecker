// Structured facts from Wikidata, written out as plain sentences the NLI model can test the claim against.
// News and Wikipedia prose say "Argentina won the World Cup" without always saying which one; Wikidata says
// "UEFA Euro 2024 - winner: Spain" and "2018 FIFA World Cup - winner: France", which is exactly what a near-miss
// claim ("Did France win Euro 2024?", "Did Argentina win the 2018 World Cup?") gets wrong.
import { wikiJson } from "./util.js";

const STOP = new Set("did does do is are was were has have had will would can could should the a an to in on at of for from with by during after before into over about that this and or as win won beat lose lost join joined leave left become became die died buy bought host hosted land landed declare declared resign resigned step down really".split(" "));
const isNum = (w) => /^\d[\d,.]*s?$|^[IVXLC]{2,}$/.test(w);
const cap = (w) => /^[A-Z0-9]/.test(w);

/** Names worth looking up: "2024 UK general election", "Euro 2024", "Super Bowl LVIII", "Rishi Sunak". */
export function lookupSpans(statement, entities = []) {
  const w = statement.replace(/[?!.,"“”]/g, "").split(/\s+/).filter(Boolean);
  const spans = [];
  w.forEach((x, i) => {
    if (!isNum(x)) return;
    let a = i, b = i;
    while (a > 0 && cap(w[a - 1]) && !STOP.has(w[a - 1].toLowerCase()) && i - a < 4) a--;
    while (b < w.length - 1 && !STOP.has(w[b + 1].toLowerCase()) && b - i < 4) b++;
    if (b > a) spans.push(w.slice(a, b + 1).join(" "));
  });
  // a name inside a longer one ("UK" in "2024 UK general election") would only find something unrelated
  const all = [...new Set([...spans, ...entities])];
  return all.filter((s) => !all.some((o) => o !== s && o.split(" ").length > s.split(" ").length && ` ${o} `.includes(` ${s} `))).slice(0, 4);
}

// property -> how to say it. {s} = the item, {v} = the value; {when} gets " from 2019 to 2023", " in 2024", ...
const PROPS = {
  P1346: "{v} won the {s}{when}", // winner
  P585: "The {s} took place {date}", // point in time
  P276: "The {s} was held in {v}", // location
  P569: "{s} was born {date}",
  P570: "{s} died {date}",
  P35: "{v} {is} the head of state of {s}{when}",
  P6: "{v} {is} the head of government of {s}{when}",
  P169: "{v} {is} the chief executive officer of {s}{when}",
  P488: "{v} {is} the chairperson of {s}{when}",
  P286: "{v} {is} the head coach of {s}{when}",
  P39: "{s} {is} {v}{when}", // position held
  P463: "{s} {is} a member of {v}{when}",
  P54: "{s} {plays} for {v}{when}",
  P166: "{s} received the {v}{when}",
  P127: "{s} {is} owned by {v}{when}",
  P749: "{s} {is} a subsidiary of {v}{when}",
  P112: "{s} was founded by {v}",
  P571: "{s} was founded {date}",
  P576: "{s} was dissolved {date}",
  P26: "{s} {is} married to {v}{when}",
};

function fmtDate(iso) {
  const m = /^\+?(-?\d{1,4})-(\d\d)-(\d\d)/.exec(iso || "");
  if (!m) return "";
  const [, y, mo, d] = m;
  if (mo === "01" && d === "01") return `in ${+y}`; // usually means "year only"
  return `on ${+d} ${new Date(Date.UTC(2000, +mo - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" })} ${+y}`;
}
const year = (iso) => (/^\+?(\d{4})/.exec(iso || "") || [])[1];

// "France men's national association football team" -> "France": how news (and claims) name a national team
const short = (l = "") => l.replace(/\s+(men's |women's )?(national )?(association )?(football|soccer|cricket|rugby union|rugby league|basketball|ice hockey|handball|volleyball) team$/i, "");

function render(r) {
  const tpl = PROPS[r.pid];
  const v = short(r.valLabel || "");
  if (!tpl || /^Q\d+$/.test(v) || (tpl.includes("{v}") && !v)) return null;
  const start = year(r.start), end = year(r.end), when1 = year(r.when);
  const past = Boolean(end);
  const when = start && end ? ` from ${start} to ${end}` : end ? ` until ${end}` : start ? ` since ${start}` : when1 ? ` in ${when1}` : "";
  return tpl
    .replace("{s}", short(r.itemLabel)).replace("{v}", v).replace("{date}", fmtDate(r.val))
    .replace("{is}", past ? "was" : "is").replace("{plays}", past ? "played" : "plays").replace("{when}", when)
    .replace(/^The The /, "The ") + ".";
}

async function sparql(ids) {
  const pv = Object.keys(PROPS).map((p) => `(p:${p} ps:${p} "${p}")`).join(" ");
  const q = `SELECT ?item ?itemLabel ?pid ?val ?valLabel ?start ?end ?when WHERE {
    VALUES ?item { ${ids.map((i) => `wd:${i}`).join(" ")} } VALUES (?p ?ps ?pid) { ${pv} }
    ?item ?p ?st . ?st ?ps ?val . ?st wikibase:rank ?rank . FILTER(?rank != wikibase:DeprecatedRank)
    OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } OPTIONAL { ?st pq:P585 ?when }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 1500`;
  const j = await wikiJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: "application/sparql-results+json" }, timeout: 20000 });
  return j.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, x]) => [k, x.value]))).map((r) => ({ ...r, item: r.item.split("/").pop() }));
}

/** Search Wikidata for the claim's names/events and return one evidence item per entity, its facts as sentences. */
export async function wikidataFacts(plan) {
  const spans = lookupSpans(plan.claim, plan.entities);
  const api = (q) => wikiJson(`https://www.wikidata.org/w/api.php?format=json&${q}`);
  // Wikipedia's search is best at names ("Queen Elizabeth II" is the person, not a medal named after her); its
  // article links to the Wikidata item. Wikidata's own search covers what has no article title of that shape.
  const found = await Promise.all(
    spans.map(async (s) => {
      const wp = await wikiJson(`https://en.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&generator=search&gsrlimit=1&prop=pageprops&ppprop=wikibase_item&redirects=1&gsrsearch=${encodeURIComponent(s)}`).catch(() => null);
      const viaWp = wp?.query?.pages?.[0]?.pageprops?.wikibase_item;
      if (viaWp) return viaWp;
      const ft = await api(`action=query&list=search&srlimit=1&srsearch=${encodeURIComponent(s)}`).catch(() => null);
      return ft?.query?.search?.[0]?.title;
    })
  );
  const ids = [...new Set(found.filter((x) => /^Q\d+$/.test(x || "")))];
  if (!ids.length) return [];
  const rows = await sparql(ids);
  return ids
    .map((id) => {
      // key facts (winners, dates, office holders) before the long tail of awards and memberships
      const order = Object.keys(PROPS);
      const mine = rows.filter((r) => r.item === id).sort((a, b) => order.indexOf(a.pid) - order.indexOf(b.pid));
      const facts = [...new Set(mine.map(render).filter(Boolean))].slice(0, 120);
      const label = rows.find((r) => r.item === id)?.itemLabel || id;
      return facts.length && {
        title: `${label} (Wikidata facts)`, url: `https://www.wikidata.org/wiki/${id}`,
        snippet: facts.slice(0, 8).join(" "), body: facts.join(" "), outlet: "Wikidata", kind: "reference",
      };
    })
    .filter(Boolean);
}
