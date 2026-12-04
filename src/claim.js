import { tokenize, classifyTopic } from "./semantic.js";

const AUX = "is|are|was|were|has|have|had|will|would|can|could|should|does|do|did";

/**
 * Turn a question into a declarative statement the NLI model can test.
 * "Are Taylor Swift and Travis Kelce engaged?" -> "Taylor Swift and Travis Kelce are engaged"
 * "Did NASA confirm an asteroid will hit Earth?" -> "NASA confirmed an asteroid will hit Earth"
 */
export function toStatement(input) {
  let s = input.trim().replace(/\s+/g, " ").replace(/[?!.]+$/, "");
  s = s.replace(/^(so\s+)?(is it (really )?true( that)?|is it real( that)?|i heard( that)?|people are saying( that)?|rumou?r( has it)?( that)?|apparently|fact check:?|check( if| whether)?|verify( if| whether)?)\s+/i, "");
  const m = new RegExp(`^(${AUX})\\s+(.+)$`, "i").exec(s);
  if (m) {
    const aux = m[1].toLowerCase();
    let rest = m[2];
    if (["did", "does", "do"].includes(aux)) {
      // past-tense the first recognisable verb after the subject
      if (aux === "did") {
        const w = rest.split(" ");
        let vi = w.findIndex((x, i) => i > 0 && VERBS.has(x.toLowerCase()));
        // unknown verb: the first lowercase word that is followed by a preposition, article, name, number or nothing
        if (vi < 0)
          vi = w.findIndex(
            (x, i) => i > 0 && /^[a-z]+$/.test(x) && !FUNC.test(x) && (i === w.length - 1 || FUNC.test(w[i + 1]) || /^[A-Z0-9"“]/.test(w[i + 1]))
          );
        if (vi > 0) w[vi] = pastTense(w[vi].toLowerCase());
        return w.join(" ");
      }
      return rest;
    }
    // move the auxiliary after the subject (capitalised entity run, or first 1-3 words)
    const ent = /^((?:the |a )?[A-Z][\p{L}'.-]*(?:\s+(?:and\s+|&\s+|of\s+)?[A-Z][\p{L}'.-]*)*)\s+(.*)$/u.exec(rest);
    if (ent) return `${ent[1]} ${aux} ${ent[2]}`;
    const w = rest.split(" ");
    const cut = Math.min(2, w.length - 1);
    return `${w.slice(0, cut).join(" ")} ${aux} ${w.slice(cut).join(" ")}`;
  }
  return s;
}

const FUNC = /^(the|a|an|to|in|on|at|of|for|from|with|by|during|after|before|into|over|about|that|his|her|their|its|this|and|or|as)$/i;
const VERBS = new Set(
  "step declare implode explode legalize legalise outlaw elect appoint nominate fund pardon impeach acquire merge vaccinate cure cause spread confirm say ban claim announce win lose resign die buy sell marry divorce cheat approve launch land cut raise arrest kill attack sign pass leave join quit admit deny release split break accuse sue fire hire invade shut close block steal vote endorse propose threaten apologize apologise meet visit cancel reject increase decrease hit crash pay receive get have make take give go tell find send spend hold build run come see write become begin call order allow introduce remove end start date kiss post tweet share reveal hide lie agree refuse promise plan lead collapse fall rise drop ship order".split(" ")
);

function pastTense(v) {
  const irregular = { step: "stepped", stop: "stopped", drop: "dropped", plan: "planned", say: "said", get: "got", make: "made", take: "took", give: "gave", go: "went", have: "had", buy: "bought", win: "won", lose: "lost", leave: "left", meet: "met", tell: "told", find: "found", sell: "sold", send: "sent", spend: "spent", hold: "held", build: "built", break: "broke", ban: "banned", quit: "quit", cut: "cut", put: "put", run: "ran", come: "came", know: "knew", see: "saw", write: "wrote", become: "became", begin: "began", steal: "stole", die: "died", lie: "lied", split: "split", hit: "hit" };
  if (irregular[v]) return irregular[v];
  if (v.endsWith("e")) return v + "d";
  if (/[^aeiou]y$/.test(v)) return v.slice(0, -1) + "ied";
  return v + "ed";
}

export function entitiesOf(text) {
  const runs = [...text.matchAll(/\b([A-Z][\p{L}'.-]+(?:\s+(?:of\s+|de\s+)?[A-Z][\p{L}'.-]+)*)/gu)].map((m) => m[1]);
  const skip = /^(Is|Are|Was|Were|Did|Does|Do|Has|Have|Will|Can|Could|Should|The|A|An|It|I|In|On|Rumour|Rumor|True|False|Apparently|So|Why|What|How|When)$/;
  return [...new Set(runs.map((r) => r.replace(/^(Is|Are|Did|Does|Has|Have|Was|Were|The)\s+/, "")).filter((r) => !skip.test(r)))];
}

/** Build the search plan without any AI service. */
export async function buildPlan(input) {
  const statement = toStatement(input);
  const entities = entitiesOf(input).slice(0, 5);
  const toks = tokenize(statement);
  const entLower = entities.join(" ").toLowerCase();
  const rest = toks.filter((t) => !entLower.includes(t));
  const q0 = [...entities, ...rest].join(" ").split(/\s+/).slice(0, 6).join(" ");
  const q1 = toks.slice(0, 4).join(" ");
  const q2 = entities.slice(0, 2).join(" ");
  const queries = [...new Set([q0, q1, q2].map((q) => q.trim()).filter((q) => q.split(" ").length >= 2 || entities.length === 1))];
  if (!queries.length) queries.push(toks.slice(0, 5).join(" ") || input);
  const topic = await classifyTopic(statement);
  return {
    input,
    claim: statement,
    queries,
    entities,
    keywords: [...new Set([...entities.map((e) => e.toLowerCase()), ...rest])].slice(0, 8),
    hashtags: [...new Set(entities.map((e) => e.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean))].slice(0, 3),
    topic,
  };
}

// Subreddits worth scanning per topic & region (Arctic Shift needs a subreddit to search in).
const TOPIC_SUBS = {
  politics: ["politics", "worldnews", "news", "PoliticalDiscussion", "OutOfTheLoop"],
  celebrity: ["popculturechat", "Fauxmoi", "entertainment", "celebrities", "OutOfTheLoop"],
  health: ["Health", "medicine", "news", "science", "OutOfTheLoop"],
  science: ["science", "space", "news", "Futurology", "OutOfTheLoop"],
  tech: ["technology", "Futurology", "news", "OutOfTheLoop"],
  business: ["business", "economics", "news", "stocks", "OutOfTheLoop"],
  sports: ["sports", "news", "soccer", "nba", "Cricket"],
  world: ["worldnews", "news", "geopolitics", "OutOfTheLoop"],
};
const REGION_SUBS = {
  IN: ["india", "IndiaSpeaks"], GB: ["unitedkingdom", "ukpolitics"], AU: ["australia", "AustralianPolitics"],
  CA: ["canada", "onguardforthee"], NG: ["Nigeria"], ZA: ["southafrica"], SG: ["singapore"], PK: ["pakistan"],
  PH: ["Philippines"], IE: ["ireland"], NZ: ["newzealand"], US: [],
};
export function subredditsFor(plan, region) {
  return [...new Set([...(TOPIC_SUBS[plan.topic] || TOPIC_SUBS.world), ...(REGION_SUBS[region] || [])])];
}
