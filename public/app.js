const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s = "") => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const COLORS = {};
["news", "local", "factcheck", "forum", "social", "reference", "true", "false", "mixed", "accent"].forEach((k) => (COLORS[k] = cssVar("--" + k)));

const EXAMPLES = [
  "Did NASA confirm an asteroid will hit Earth in 2032?",
  "Did the UK government ban petrol cars from 2030?",
  "Are Taylor Swift and Travis Kelce engaged?",
  "Is Elon Musk buying a major news network?",
  "Did India land a spacecraft on the Moon's south pole?",
];

// ------------------------------------------------------------------ helpers
function toDate(d) {
  if (!d) return null;
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(d);
  const dt = m ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : new Date(d);
  return isNaN(dt) ? null : dt;
}
function ago(d) {
  const dt = toDate(d);
  if (!dt) return "";
  const s = (Date.now() - dt) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const avatar = (name) => `<span class="av" style="background:hsl(${hue(name)} 70% 65%)">${esc((name || "?").replace(/^(r\/|!|@)/, "").charAt(0).toUpperCase())}</span>`;
const fmtN = (n) => (n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "k" : String(n));

// ------------------------------------------------------------------ bootstrap
let days = 30;
async function loadStatus() {
  const status = await fetch("/api/status").then((r) => r.json());
  const sel = $("#region");
  sel.innerHTML = status.regions.map((r) => `<option value="${r.code}">${esc(r.label)}</option>`).join("");
  const guess = (navigator.language || "en-US").split("-")[1];
  if (guess && status.regions.some((r) => r.code === guess)) sel.value = guess;
  const on = status.connectors.filter((c) => c.on).length;
  $("#connText").textContent = `${on}/${status.connectors.length} sources on`;
  $("#connPanel").innerHTML =
    `<h4>Sources & models</h4><p>Everything below is free. The optional ones need a free key in <code>.env</code>, then a restart.</p>` +
    status.connectors.map((c) => `<div class="conn-row ${c.on ? "on" : ""}"><span class="st"></span><div><b>${esc(c.name)}</b>${c.on ? " · on" : ""}<small>${esc(c.why)}</small><code>${esc(c.env)}</code></div></div>`).join("");
}
$("#connBtn").onclick = (e) => {
  e.stopPropagation();
  $("#connPanel").classList.toggle("hidden");
};
document.addEventListener("click", (e) => !e.target.closest("#connPanel") && $("#connPanel").classList.add("hidden"));
$("#examples").innerHTML = EXAMPLES.map((e) => `<button type="button">${esc(e)}</button>`).join("");
$("#examples").onclick = (e) => {
  if (e.target.tagName === "BUTTON") ($("#q").value = e.target.textContent), $("#q").focus();
};
$("#days").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  $$("#days button").forEach((x) => x.classList.toggle("on", x === b));
  days = Number(b.dataset.d);
};
$("#q").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) e.preventDefault(), $("#form").requestSubmit();
});
loadStatus();

// ------------------------------------------------------------------ radar canvas
const radar = {
  canvas: $("#radar"), nodes: [], byId: {}, particles: [], pulses: [], t: 0, running: false, done: false, coreFlash: 0,
  init() {
    Object.assign(this, { nodes: [], byId: {}, particles: [], pulses: [], done: false, coreFlash: 0 });
    if (!this.running) (this.running = true), requestAnimationFrame((ts) => this.frame(ts));
  },
  setSources(list) {
    const order = ["news", "local", "factcheck", "reference", "forum", "social"];
    list.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    const n = list.length;
    this.nodes = list.map((s, i) => (this.byId[s.id] = { ...s, angle: -Math.PI / 2 + (i / n) * Math.PI * 2, status: s.locked ? "locked" : "queued", count: 0, final: 0, glow: 0, appear: 0 }));
  },
  update(id, patch) {
    const n = this.byId[id];
    if (!n) return;
    Object.assign(n, patch);
    if (patch.status === "done" || patch.status === "error") this.pulses.push({ id, r: 0, color: patch.status === "done" ? COLORS.true : COLORS.false });
  },
  hit(id) {
    const n = this.byId[id];
    if (!n) return;
    n.count++;
    n.glow = 1;
    if (this.particles.length < 260) this.particles.push({ id, p: 0, speed: 0.008 + Math.random() * 0.012, wobble: (Math.random() - 0.5) * 0.5 });
  },
  geometry() {
    const c = this.canvas, dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) (c.width = Math.round(w * dpr)), (c.height = Math.round(h * dpr));
    return { dpr, w, h, cx: w / 2, cy: h / 2, R: Math.min(w * 0.42, h * 0.38), sx: w > 600 ? 1.28 : 1 };
  },
  pos(n, g) {
    return [g.cx + Math.cos(n.angle) * g.R * g.sx, g.cy + Math.sin(n.angle) * g.R];
  },
  frame(ts) {
    if (!this.running) return;
    this.t = ts / 1000;
    if (!this.canvas.offsetParent) return requestAnimationFrame((t) => this.frame(t));
    const g = this.geometry(), ctx = this.canvas.getContext("2d");
    ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    ctx.clearRect(0, 0, g.w, g.h);
    ctx.strokeStyle = "rgba(106,168,255,0.10)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.ellipse(g.cx, g.cy, (g.R * g.sx * i) / 4, (g.R * i) / 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(g.cx - g.R * 1.4, g.cy); ctx.lineTo(g.cx + g.R * 1.4, g.cy);
    ctx.moveTo(g.cx, g.cy - g.R * 1.1); ctx.lineTo(g.cx, g.cy + g.R * 1.1);
    ctx.stroke();
    if (!this.done && ctx.createConicGradient) {
      const a = (this.t * 1.4) % (Math.PI * 2);
      const grad = ctx.createConicGradient(a - 0.9, g.cx, g.cy);
      grad.addColorStop(0, "rgba(32,227,162,0)");
      grad.addColorStop(0.14, "rgba(32,227,162,0.22)");
      grad.addColorStop(0.145, "rgba(32,227,162,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(g.cx, g.cy, g.R * g.sx, g.R, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const n of this.nodes) {
      n.appear = Math.min(1, n.appear + 0.04);
      const [x, y] = this.pos(n, g);
      ctx.save();
      ctx.globalAlpha = n.appear * ({ locked: 0.15, queued: 0.25, waiting: 0.3 }[n.status] ?? 0.55);
      ctx.strokeStyle = n.status === "error" ? COLORS.false : COLORS[n.group] || COLORS.accent;
      ctx.lineWidth = n.status === "running" ? 1.6 : 1;
      if (n.status === "running") ctx.setLineDash([4, 6]), (ctx.lineDashOffset = this.t * 30);
      else if (n.status === "locked" || n.status === "waiting") ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(g.cx, g.cy);
      ctx.stroke();
      ctx.restore();
    }
    this.particles = this.particles.filter((p) => {
      const n = this.byId[p.id];
      if (!n) return false;
      p.p += p.speed;
      if (p.p >= 1) return (this.coreFlash = Math.min(1, this.coreFlash + 0.08)), false;
      const [x, y] = this.pos(n, g), e = p.p * p.p;
      const col = COLORS[n.group];
      ctx.fillStyle = col;
      ctx.shadowColor = col;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(x + (g.cx - x) * e + Math.sin(p.p * Math.PI) * p.wobble * 40, y + (g.cy - y) * e, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      return true;
    });
    this.pulses = this.pulses.filter((p) => {
      const n = this.byId[p.id];
      if (!n) return false;
      p.r += 1.2;
      const [x, y] = this.pos(n, g);
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - p.r / 40);
      ctx.beginPath();
      ctx.arc(x, y, 14 + p.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return p.r < 40;
    });
    this.coreFlash *= 0.96;
    const coreR = 34 + Math.sin(this.t * 2.5) * 2 + this.coreFlash * 8;
    const cg = ctx.createRadialGradient(g.cx, g.cy, 4, g.cx, g.cy, coreR * 2.2);
    cg.addColorStop(0, `rgba(106,168,255,${0.55 + this.coreFlash * 0.4})`);
    cg.addColorStop(0.45, "rgba(106,168,255,0.12)");
    cg.addColorStop(1, "rgba(106,168,255,0)");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, coreR * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0b1426";
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, coreR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.translate(g.cx, g.cy);
    ctx.rotate(this.t * (this.done ? 0.3 : 1.2));
    ctx.strokeStyle = "rgba(32,227,162,0.8)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, coreR + 7, 0, Math.PI * 0.6); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, coreR + 7, Math.PI, Math.PI * 1.6); ctx.stroke();
    ctx.restore();
    const total = this.nodes.reduce((s, n) => s + Math.max(n.count, n.final), 0);
    ctx.fillStyle = "#e8edff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 18px 'JetBrains Mono', monospace";
    ctx.fillText(String(total), g.cx, g.cy - 4);
    ctx.font = "9px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#7d89ab";
    ctx.fillText("HITS", g.cx, g.cy + 13);
    for (const n of this.nodes) {
      const [x, y] = this.pos(n, g);
      const cnt = Math.max(n.count, n.final || 0);
      const col = n.status === "error" ? COLORS.false : n.status === "locked" ? "#3b4560" : COLORS[n.group];
      n.glow *= 0.93;
      const r = 9 + Math.min(8, Math.sqrt(cnt) * 1.6);
      ctx.globalAlpha = n.appear;
      if (n.status === "running" || n.glow > 0.05) (ctx.shadowColor = col), (ctx.shadowBlur = 18 + n.glow * 20);
      ctx.fillStyle = ["queued", "waiting"].includes(n.status) ? "#0b1426" : n.status === "locked" ? "#141c2e" : col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (n.status === "running") {
        ctx.beginPath();
        ctx.arc(x, y, r + 6, this.t * 4, this.t * 4 + Math.PI * 1.2);
        ctx.stroke();
      }
      ctx.fillStyle = ["queued", "locked", "waiting"].includes(n.status) ? col : "#061019";
      ctx.font = n.status === "locked" ? "10px sans-serif" : "600 10px 'JetBrains Mono', monospace";
      const glyph = n.status === "locked" ? "🔒" : n.status === "error" ? "!" : n.status === "waiting" ? "…" : ["done", "running"].includes(n.status) ? (cnt > 99 ? "99+" : cnt ? String(cnt) : n.status === "done" ? "0" : "") : "";
      ctx.fillText(glyph, x, y + 0.5);
      const right = Math.cos(n.angle) >= 0.15, left = Math.cos(n.angle) <= -0.15;
      ctx.textAlign = right ? "left" : left ? "right" : "center";
      const lx = x + (right ? r + 10 : left ? -r - 10 : 0);
      const ly = y + (right || left ? 0 : Math.sin(n.angle) > 0 ? r + 14 : -r - 16);
      ctx.font = "600 12px Inter, sans-serif";
      ctx.fillStyle = n.status === "locked" ? "#5d6a8a" : "#e8edff";
      ctx.fillText(n.name, lx, ly - 6);
      ctx.font = "10px 'JetBrains Mono', monospace";
      ctx.fillStyle = n.status === "error" ? COLORS.false : "#7d89ab";
      const sub = { locked: "free key needed", error: "failed", running: "crawling…", waiting: "from articles…", queued: "queued" }[n.status] || `${cnt} results · ${((n.ms || 0) / 1000).toFixed(1)}s`;
      ctx.fillText(sub, lx, ly + 8);
      ctx.globalAlpha = 1;
    }
    requestAnimationFrame((t) => this.frame(t));
  },
};

// ------------------------------------------------------------------ feed
const feedEl = $("#feed");
function feed(tag, msg, { color, cls = "" } = {}) {
  const atBottom = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 80;
  const div = document.createElement("div");
  div.className = "line " + cls;
  div.innerHTML = `<span class="tag" style="--c:${color || COLORS.accent}">${esc(tag)}</span><span class="msg">${msg}</span>`;
  feedEl.appendChild(div);
  while (feedEl.children.length > 500) feedEl.firstChild.remove();
  if (atBottom) feedEl.scrollTop = feedEl.scrollHeight;
}
const hitQueue = [];
setInterval(() => {
  const n = Math.min(hitQueue.length, hitQueue.length > 40 ? 4 : 1);
  for (let i = 0; i < n; i++) {
    const h = hitQueue.shift();
    radar.hit(h.id);
    const node = radar.byId[h.id];
    feed((node?.name || h.id).toUpperCase().slice(0, 13), `<a href="${esc(safeUrl(h.item.url))}" target="_blank" rel="noopener">${esc(h.item.title)}</a> <em>— ${esc(h.item.outlet || "")}</em>`, { color: COLORS[node?.group] });
  }
}, 70);

// ------------------------------------------------------------------ run a check
let es = null;
const STAGES = ["plan", "crawl", "read", "rank", "judge"];
$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("#q").value.trim();
  if (q.length >= 6) start(q, $("#region").value);
});
$("#newBtn").onclick = () => {
  es?.close();
  ["#investigation", "#result"].forEach((s) => $(s).classList.add("hidden"));
  $("#hero").classList.remove("hidden");
  window.scrollTo({ top: 0 });
  $("#q").focus();
};

function setStage(stage, label) {
  const idx = STAGES.indexOf(stage);
  $$("#stepper li").forEach((li) => {
    const i = STAGES.indexOf(li.dataset.stage);
    li.classList.toggle("done", stage === "done" || i < idx);
    li.classList.toggle("active", i === idx);
  });
  $("#stageLabel").textContent = stage === "done" ? "" : `› ${label}`;
}

let shown = {}, target = {};
setInterval(() => {
  for (const k in target) {
    if ((shown[k] || 0) !== target[k]) {
      shown[k] = (shown[k] || 0) + Math.ceil((target[k] - (shown[k] || 0)) / 6);
      const el = $(`.stat b[data-k="${k}"]`);
      if (el) el.textContent = fmtN(shown[k]);
    }
  }
}, 50);

let lastQuery = null;
function start(q, region, fresh = false) {
  lastQuery = { q, region };
  es?.close();
  $("#hero").classList.add("hidden");
  $("#result").classList.add("hidden");
  $("#result").innerHTML = "";
  $("#investigation").classList.remove("hidden");
  $("#readPanel").classList.add("hidden");
  $("#readGrid").innerHTML = "";
  $("#nliBar").classList.add("hidden");
  $("#claimText").textContent = q;
  $("#claimMeta").innerHTML = "";
  $("#queries").innerHTML = "";
  feedEl.innerHTML = "";
  hitQueue.length = 0;
  shown = {};
  target = {};
  $$(".stat b").forEach((b) => (b.textContent = "0"));
  $(".live").classList.remove("off");
  window.scrollTo({ top: 0 });
  radar.init();
  feed("SYSTEM", "Investigation started", { cls: "sys" });
  es = new EventSource(`/api/check?q=${encodeURIComponent(q)}&region=${encodeURIComponent(region)}&days=${days}${fresh ? "&fresh=1" : ""}`);
  es.onmessage = (m) => handle(JSON.parse(m.data));
  es.onerror = () => (es.close(), $(".live").classList.add("off"));
}

const tiles = {};
function handle(ev) {
  switch (ev.type) {
    case "stage":
      setStage(ev.stage, ev.label);
      if (ev.stage !== "done") feed("STAGE", esc(ev.label), { cls: "sys" });
      if (ev.stage === "read") radar.done = true;
      if (ev.stage === "judge") $("#nliBar").classList.remove("hidden");
      break;
    case "plan": {
      const p = ev.plan;
      $("#queries").innerHTML = p.queries.map((q) => `<span>${esc(q)}</span>`).join("");
      $("#claimMeta").innerHTML =
        `<span class="chip">Testing: <b>“${esc(p.claim)}”</b></span><span class="chip">Topic: <b>${esc(p.topic)}</b></span>` +
        `<span class="chip">Window: <b>${days ? `past ${days === 1 ? "24 hours" : days + " days"}` : "any time"}</b></span>`;
      break;
    }
    case "sources":
      radar.setSources(ev.sources);
      break;
    case "source": {
      radar.update(ev.id, { status: ev.status, ms: ev.ms, final: ev.count || 0 });
      const node = radar.byId[ev.id], name = node?.name || ev.id;
      if (ev.status === "running") feed("CRAWL", `Connecting to <b>${esc(name)}</b>${node?.label ? ` <em>(${esc(node.label)})</em>` : ""}`, { color: COLORS[node?.group] });
      if (ev.status === "done") feed("DONE", `${esc(name)}: ${ev.count} results${ev.ms ? ` in ${(ev.ms / 1000).toFixed(1)}s` : ""}`, { color: COLORS.true });
      if (ev.status === "error") feed("ERROR", `${esc(name)}: ${esc(ev.msg)}`, { color: COLORS.false, cls: "warn" });
      if (ev.status === "locked") feed("OPTIONAL", `${esc(name)}: ${esc(ev.msg)}`, { color: "#5d6a8a" });
      break;
    }
    case "hit":
      hitQueue.push(ev);
      break;
    case "articles":
      $("#readPanel").classList.remove("hidden");
      $("#readGrid").innerHTML = "";
      ev.articles.forEach((a, i) => {
        const el = document.createElement("div");
        el.className = "tile queued";
        el.style.animationDelay = `${Math.min(i * 25, 600)}ms`;
        el.innerHTML = `<div class="hd">${avatar(a.outlet)}<span class="out">${esc(a.outlet)}</span><span class="badge ${a.credibility}" style="margin-left:auto">${a.credibility}</span></div>
          <a class="tt" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">${esc(a.title)}</a>
          <div class="st">queued</div>`;
        $("#readGrid").appendChild(el);
        tiles[a.id] = el;
      });
      updateReadCount();
      break;
    case "article":
      updateTile(ev);
      break;
    case "nli": {
      const pct = Math.round((ev.done / ev.total) * 100);
      $(".nli-fill").style.width = pct + "%";
      $(".nli-text").textContent = `NLI model: ${ev.done} / ${ev.total} sentences checked against the claim (${pct}%)`;
      break;
    }
    case "stats":
      target = { ...ev.stats };
      break;
    case "log":
      feed(ev.level === "warn" ? "WARN" : "INFO", esc(ev.msg), { color: ev.level === "warn" ? COLORS.mixed : COLORS.accent, cls: ev.level === "warn" ? "warn" : "" });
      break;
    case "result":
      target = { ...ev.stats };
      renderResult(ev);
      break;
    case "cached": {
      const mins = Math.max(1, Math.round((Date.now() - ev.at) / 60000));
      const ago = mins < 90 ? `${mins} min` : `${Math.round(mins / 60)} h`;
      const box = document.createElement("div");
      box.className = "cache-note";
      box.innerHTML = `<span>⚡ Instant answer from a check done <b>${ago} ago</b>${ev.how === "paraphrase" ? ` for “${esc(ev.claim)}”` : ""}.</span><button type="button">Re-check live</button>`;
      box.querySelector("button").onclick = () => lastQuery && start(lastQuery.q, lastQuery.region, true);
      $("#result").prepend(box);
      feed("CACHE", `Served from cache (checked ${ago} ago)`, { color: COLORS.accent, cls: "sys" });
      break;
    }
    case "error":
      $("#result").classList.remove("hidden");
      $("#result").innerHTML = `<div class="error-box">⚠ ${esc(ev.message)}</div>`;
      feed("ERROR", esc(ev.message), { color: COLORS.false, cls: "warn" });
      break;
    case "end":
      es?.close();
      $(".live").classList.add("off");
      break;
  }
}

function updateReadCount() {
  const all = Object.values(tiles).filter((t) => t.isConnected);
  const read = all.filter((t) => t.dataset.words).length;
  $("#readCount").textContent = `· ${read} of ${all.length} read in full`;
}

function updateTile(ev) {
  const el = tiles[ev.id];
  if (!el) return;
  const st = $(".st", el);
  if (ev.status === "resolving") (el.className = "tile resolving"), (st.innerHTML = `<span class="spin"></span>finding original article…`);
  if (ev.status === "reading") {
    el.className = "tile reading";
    st.innerHTML = `<span class="spin"></span>reading…`;
    if (ev.url) $(".tt", el).href = safeUrl(ev.url);
  }
  if (ev.status === "read") (el.className = "tile read"), (st.textContent = `✓ read · ${ev.words.toLocaleString()} words`), (el.dataset.words = ev.words);
  if (ev.status === "failed") (el.className = "tile failed"), (st.textContent = `✕ ${ev.msg || "couldn't open"}`);
  if (ev.status === "judged") {
    el.className = `tile ${ev.stance}`;
    const w = el.dataset.words ? `${Number(el.dataset.words).toLocaleString()} words · ` : "headline · ";
    st.innerHTML = `${w}<span class="stance ${ev.stance}">${ev.stance === "refutes" ? "contradicts" : ev.stance}</span>`;
    const bars = document.createElement("div");
    bars.className = "bars";
    bars.innerHTML = `<i style="width:${Math.round(ev.support * 100)}%;background:${COLORS.true}"></i><i style="width:${Math.round(ev.refute * 100)}%;background:${COLORS.false}"></i>`;
    el.appendChild(bars);
  }
  updateReadCount();
}

// ------------------------------------------------------------------ result
const VERDICT = {
  TRUE: { label: "TRUE", color: "true" }, MOSTLY_TRUE: { label: "MOSTLY TRUE", color: "true" }, MIXED: { label: "MIXED", color: "mixed" },
  MOSTLY_FALSE: { label: "MOSTLY FALSE", color: "false" }, FALSE: { label: "FALSE", color: "false" }, UNVERIFIED: { label: "UNVERIFIED", color: "mixed" },
};

function gaugeSVG() {
  const cx = 200, cy = 200, r = 160;
  const pt = (deg, rr = r) => [cx + rr * Math.cos((deg * Math.PI) / 180), cy - rr * Math.sin((deg * Math.PI) / 180)];
  const ticks = [0, 25, 50, 75, 100].map((v) => {
    const d = 180 - v * 1.8, [x1, y1] = pt(d, r + 16), [x2, y2] = pt(d, r + 26), [tx, ty] = pt(d, r + 40);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#3b4a6e" stroke-width="2"/><text class="tick" x="${tx}" y="${ty}" text-anchor="middle" dominant-baseline="middle">${v}</text>`;
  }).join("");
  const [sx, sy] = pt(180), [ex, ey] = pt(0);
  return `<svg class="gauge" viewBox="-30 -30 460 330">
    <defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="${COLORS.false}"/><stop offset=".5" stop-color="${COLORS.mixed}"/><stop offset="1" stop-color="${COLORS.true}"/></linearGradient><filter id="glow"><feGaussianBlur stdDeviation="6"/></filter></defs>
    <path d="M${sx} ${sy} A${r} ${r} 0 0 1 ${ex} ${ey}" stroke="#1a2440" stroke-width="26" fill="none" stroke-linecap="round"/>
    <path id="gArc" d="M${sx} ${sy} A${r} ${r} 0 0 1 ${ex} ${ey}" stroke="url(#gg)" stroke-width="26" fill="none" stroke-linecap="round" stroke-dasharray="503" stroke-dashoffset="503" style="transition:stroke-dashoffset 1.8s cubic-bezier(.2,.8,.2,1)"/>
    <path d="M${sx} ${sy} A${r} ${r} 0 0 1 ${ex} ${ey}" stroke="url(#gg)" stroke-width="10" fill="none" opacity=".25" filter="url(#glow)"/>
    ${ticks}
    <g id="needle" style="transform-origin:200px 200px;transform:rotate(-90deg);transition:transform 1.8s cubic-bezier(.2,1.3,.3,1)"><path d="M195 200 L200 56 L205 200 Z" fill="#e8edff"/></g>
    <circle cx="200" cy="200" r="13" fill="#0b1426" stroke="#e8edff" stroke-width="3"/>
    <text class="cap" x="40" y="236" text-anchor="middle">FALSE</text><text class="cap" x="360" y="236" text-anchor="middle">TRUE</text>
    <text id="gNum" class="num" x="200" y="272" text-anchor="middle">0</text>
  </svg>`;
}

const stackBar = (parts) => {
  const total = parts.reduce((s, p) => s + p.v, 0) || 1;
  return `<div class="stack">${parts.map((p) => `<i style="width:${(p.v / total) * 100}%;background:${p.c}"></i>`).join("")}</div>`;
};
const stanceLabel = (s) => (s === "refutes" ? "contradicts" : s);
const metaRow = (e) =>
  `<div class="top-row">${avatar(e.outlet)}<span class="out">${esc(e.outlet)}</span><span class="badge ${e.credibility}">${e.credibility === "crowd" ? "crowd" : e.credibility + " cred."}</span>${e.kind === "factcheck" ? `<span class="badge kind">fact-check</span>` : ""}${e.read ? `<span class="badge readfull">read in full</span>` : `<span class="badge kind">headline</span>`}${e.date ? `<span>· ${esc(ago(e.date))}</span>` : ""}</div>`;

function evidenceCard(e, side) {
  const p = side === "sup" ? e.support : e.refute;
  const isFc = e.fcDirection && e.rating;
  return `<div class="card">
    ${metaRow(e)}
    <div class="tl"><a href="${esc(safeUrl(e.url))}" target="_blank" rel="noopener">${esc(e.title)} ↗</a></div>
    ${isFc ? `<blockquote>Rated <mark>“${esc(e.rating)}”</mark>: ${esc(e.claimText)}</blockquote>` : e.quote ? `<blockquote><mark>“${esc(e.quote)}”</mark></blockquote>` : ""}
    ${isFc ? "" : `<div class="prob"><span>${side === "sup" ? "supports" : "contradicts"}</span><span class="bar"><i style="width:${Math.round(p * 100)}%;background:${side === "sup" ? COLORS.true : COLORS.false}"></i></span><span>${Math.round(p * 100)}%</span></div>`}
  </div>`;
}

function articleRow(a) {
  const sents = (a.sentences || [])
    .map((s) => `<div class="sent"><div>${esc(s.text)}</div><div class="mini">supports ${Math.round(s.entail * 100)}%<div class="bar"><i style="width:${s.entail * 100}%;background:${COLORS.true}"></i></div>contradicts ${Math.round(s.contradict * 100)}%<div class="bar"><i style="width:${s.contradict * 100}%;background:${COLORS.false}"></i></div></div></div>`)
    .join("");
  return `<div class="art-row">
    ${avatar(a.outlet)}
    <div>
      <div class="tl"><a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">${esc(a.title)}</a></div>
      <div class="sub"><b style="color:var(--sub)">${esc(a.outlet)}</b><span class="badge ${a.credibility}">${a.credibility}</span><span>${a.words.toLocaleString()} words</span>${a.date ? `<span>${esc(ago(a.date))}</span>` : ""}<span class="stance ${a.stance}">${stanceLabel(a.stance)}</span><span>▸ key sentences</span></div>
    </div>
    <div>
      <div class="dual"><span>supports</span><span class="bar"><i class="s" style="width:${a.support * 100}%"></i></span><span>${Math.round(a.support * 100)}%</span></div>
      <div class="dual"><span>contradicts</span><span class="bar"><i class="r" style="width:${a.refute * 100}%"></i></span><span>${Math.round(a.refute * 100)}%</span></div>
    </div>
    <div class="sents">${sents || `<div class="empty">No sentence in this article addressed the claim directly.</div>`}</div>
  </div>`;
}

function threadCard(t) {
  const isX = t.outlet === "X";
  const head = isX
    ? `<span class="x">𝕏 @${esc((t.title.match(/^@([^:]+)/) || [])[1] || "")}</span><span>quoted in ${esc(t.foundIn || "news coverage")}</span>`
    : `<span class="${t.outlet.startsWith("r/") ? "sr" : "x"}">${esc(t.outlet)}</span>${t.date ? `<span class="age">${esc(ago(t.date))}</span>` : ""}${t.score != null ? `<span>▲ ${fmtN(t.score)}</span>` : ""}${t.numComments ? `<span>💬 ${fmtN(t.numComments)}</span>` : ""}`;
  const ctx = t.isComment && t.parentTitle ? `<div class="ctx">on “${esc(t.parentTitle)}”</div>` : "";
  const body = t.isComment || isX || t.kind === "social" ? t.quote || t.title : t.title;
  return `<div class="thread">
    <div class="meta">${head}<span class="stance ${t.stance}" style="margin-left:auto">${stanceLabel(t.stance)}</span></div>
    ${ctx}<div class="body"><a href="${esc(safeUrl(t.url))}" target="_blank" rel="noopener" style="color:inherit">${esc(body)}</a></div>
  </div>`;
}

const VOICE = { media: "news", factcheck: "fact-check", people: "people" };
function argumentCard(a) {
  const n = a.voices.media + a.voices.factcheck + a.voices.people + 0;
  const who = [a.voices.media && `${a.voices.media} news`, a.voices.factcheck && `${a.voices.factcheck} fact-check`, a.voices.people && `${a.voices.people} people`].filter(Boolean).join(" · ");
  const srcs = a.sources
    .map((s) => `<a class="src ${s.voice}" href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener" title="${esc(s.text)}">${esc(s.outlet || "source")}${s.voice === "people" && s.score ? ` ▲${fmtN(s.score)}` : ""}</a>`)
    .join("");
  return `<div class="card arg ${a.rebutted ? "beaten" : ""}">
    <div class="top-row"><span class="out">${n} voice${n === 1 ? "" : "s"}</span><span>${who}</span>${a.rebutted ? `<span class="badge low">outweighed</span>` : ""}</div>
    <blockquote><mark>“${esc(a.text)}”</mark></blockquote>
    ${a.rebutted && a.rebuttedBy ? `<div class="rebut">↳ answered by: “${esc(a.rebuttedBy)}”</div>` : ""}
    <div class="srcs">${srcs}${a.more ? `<span class="muted">+${a.more} more</span>` : ""}</div>
  </div>`;
}

function renderResult({ result: r, stats, ms }) {
  const v = VERDICT[r.verdict] || VERDICT.UNVERIFIED;
  const vc = COLORS[v.color];
  const el = $("#result");
  el.classList.remove("hidden");
  const consLabels = { factcheck: "Fact-checkers", news: "News outlets", reference: "Reference", crowd: "Forums & social" };
  const consHtml =
    Object.keys(consLabels).filter((k) => r.consensus[k]).map((k) => {
      const c = r.consensus[k];
      return `<div class="cons-row"><span>${consLabels[k]}</span>${stackBar([{ v: c.supports, c: COLORS.true }, { v: c.refutes, c: COLORS.false }, { v: c.neutral, c: "#334062" }])}<span>${c.supports}✓ ${c.refutes}✗</span></div>`;
    }).join("") || `<div class="empty">No stance data.</div>`;
  const po = r.public_opinion;
  const leanTrue = r.truth_score >= 50, strong = r.truth_score >= 62 || r.truth_score <= 38;
  const colT = `<div class="proof-col ${leanTrue && strong ? "lead" : ""}" style="--pc:${COLORS.true}"><h4>✓ Evidence it's TRUE <span class="count">${r.supporting.length}</span></h4>${r.supporting.map((e) => evidenceCard(e, "sup")).join("") || `<div class="empty">No source found that confirms this claim.</div>`}</div>`;
  const colF = `<div class="proof-col ${!leanTrue && strong ? "lead" : ""}" style="--pc:${COLORS.false}"><h4>✗ Evidence it's FALSE <span class="count">${r.refuting.length}</span></h4>${r.refuting.map((e) => evidenceCard(e, "ref")).join("") || `<div class="empty">No source found that contradicts this claim.</div>`}</div>`;
  const db = r.debate || { arguments: { true: [], false: [] }, nArguments: { true: 0, false: 0 }, voices: {} };
  const argCol = (side) => {
    const isT = side === "true", c = isT ? COLORS.true : COLORS.false, list = db.arguments[side];
    return `<div class="proof-col ${(isT ? leanTrue : !leanTrue) && strong ? "lead" : ""}" style="--pc:${c}"><h4>${isT ? "✓ Arguments it's TRUE" : "✗ Arguments it's FALSE"} <span class="count">${db.nArguments[side]}</span></h4>${list.map(argumentCard).join("") || `<div class="empty">Nobody made this case.</div>`}</div>`;
  };
  const vm = db.voices.media, vp = db.voices.people;
  const leanTxt = (x) => (!x || x.truth_score == null ? "no stance" : x.truth_score >= 62 ? "leans TRUE" : x.truth_score <= 38 ? "leans FALSE" : "split");
  const voiceRow = (label, x) => `<div class="cons-row"><span>${label}</span>${stackBar([{ v: x?.supports || 0, c: COLORS.true }, { v: x?.refutes || 0, c: COLORS.false }])}<span>${leanTxt(x)}</span></div>`;
  const xPosts = r.social.filter((s) => s.outlet === "X"), otherSocial = r.social.filter((s) => s.outlet !== "X");
  const win = r.days ? `past ${r.days === 1 ? "24 hours" : r.days + " days"}` : "any time";

  el.innerHTML = `
    <div class="verdict-card" style="--vc:${vc}">
      <div class="gauge-wrap">
        ${gaugeSVG()}
        <div class="verdict-pill">${v.label}</div>
        <div class="conf" title="How much evidence was found and how one-sided it is (not the chance the claim is true)">Evidence strength ${r.confidence}%<div class="bar"><i style="width:${r.confidence}%"></i></div></div>
        ${r.p_true != null ? `<div class="ptrue" title="Calibrated on a benchmark of known true and false claims: of claims that got this score, about this share were actually true.">Chance it's true: <b>${r.p_true <= 3 ? "under 3" : r.p_true >= 97 ? "over 97" : r.p_true}%</b></div>` : ""}
      </div>
      <div class="v-body">
        <div class="eyebrow">Statement tested</div>
        <div class="statement">“${esc(r.claim)}”</div>
        <h2>${esc(r.headline)}</h2>
        <div class="summary">${esc(r.summary)}</div>
        ${db.voices.split ? `<div class="split-warn"><b>News and people disagree.</b> News coverage ${leanTxt(vm)}, while public discussion ${leanTxt(vp)}. Check the arguments below before trusting either side.</div>` : ""}
        ${r.judge ? `<div class="ai-sum"><b>GEMINI DEBATE JUDGE · picks ${esc(r.judge.side.toUpperCase())} (${Math.round(r.judge.confidence * 100)}%)</b>${esc(r.judge.reason)}</div>` : ""}
        ${r.aiSummary ? `<div class="ai-sum"><b>GEMINI EXPLANATION</b>${esc(r.aiSummary)}</div>` : ""}
        <div class="kpis">
          <div class="kpi"><b>${r.counts.read}</b><span>articles read</span></div>
          <div class="kpi"><b>${fmtN(r.counts.words)}</b><span>words read</span></div>
          <div class="kpi"><b>${r.counts.sentences}</b><span>sentences tested</span></div>
          <div class="kpi sup"><b>${r.counts.supports}</b><span>sources support</span></div>
          <div class="kpi ref"><b>${r.counts.refutes}</b><span>sources contradict</span></div>
        </div>
        <div class="meters">
          <div class="meter"><h5>Who says what</h5>${voiceRow("News & fact-checks", vm)}${voiceRow("People (comments/posts)", vp)}</div>
          <div class="meter"><h5>Online chatter (${po.n} posts · ${win})</h5>
            ${stackBar([{ v: po.believe_true, c: COLORS.true }, { v: po.believe_false, c: COLORS.false }, { v: po.undecided, c: "#334062" }])}
            <div class="stack-legend"><span><b>${po.believe_true}%</b> say true</span><span><b>${po.believe_false}%</b> say false</span><span><b>${po.undecided}%</b> just discussing</span></div>
          </div>
        </div>
      </div>
    </div>

    ${r.factchecks.length ? `<div class="fc-strip">${r.factchecks.map((f) => `<div class="fc"><span class="rate ${f.applies < 0 ? "neg" : f.applies > 0 ? "pos" : "mid"}">${esc(f.rating)}</span><div class="ct"><a href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener">${esc(f.outlet)}</a> on: “${esc(f.claimText)}”${f.date ? ` <span class="muted">· ${esc(ago(f.date))}</span>` : ""}</div></div>`).join("")}</div>` : ""}

    <div class="tabs" id="tabs">
      <button class="on" data-t="debate">Both sides <span class="ct">${db.nArguments.true + db.nArguments.false}</span></button>
      <button data-t="evidence">Evidence <span class="ct">${r.supporting.length + r.refuting.length}</span></button>
      <button data-t="articles">Articles read <span class="ct">${r.articles.length}</span></button>
      <button data-t="reddit">Reddit right now <span class="ct">${r.reddit.length}</span></button>
      <button data-t="social">X & social <span class="ct">${r.social.length}</span></button>
      <button data-t="forums">Other forums <span class="ct">${r.otherForums.length}</span></button>
    </div>
    <div class="tab-body" data-t="debate"><div class="proofs">${leanTrue ? argCol("true") + argCol("false") : argCol("false") + argCol("true")}</div></div>
    <div class="tab-body hidden" data-t="evidence"><div class="meter" style="margin-bottom:14px"><h5>Source consensus</h5>${consHtml}</div><div class="proofs">${leanTrue ? colT + colF : colF + colT}</div></div>
    <div class="tab-body hidden" data-t="articles">${r.articles.map(articleRow).join("") || `<div class="empty">No article could be read in full.</div>`}</div>
    <div class="tab-body hidden" data-t="reddit">${r.reddit.length ? `<div class="cols2"><div>${r.reddit.filter((_, i) => i % 2 === 0).map(threadCard).join("")}</div><div>${r.reddit.filter((_, i) => i % 2 === 1).map(threadCard).join("")}</div></div>` : `<div class="empty">No Reddit discussion of this claim in the ${win}. Try a longer time window.</div>`}</div>
    <div class="tab-body hidden" data-t="social">
      <div class="cols2">
        <div><h4 style="margin:4px 0 12px">𝕏 posts quoted in coverage</h4>${xPosts.map(threadCard).join("") || `<div class="empty">None of the articles read embedded an X post about this.</div>`}</div>
        <div><h4 style="margin:4px 0 12px">Mastodon & Bluesky</h4>${otherSocial.map(threadCard).join("") || `<div class="empty">No relevant posts found.</div>`}</div>
      </div>
    </div>
    <div class="tab-body hidden" data-t="forums">${r.otherForums.map(threadCard).join("") || `<div class="empty">Nothing relevant on Hacker News or Lemmy.</div>`}</div>

    <div class="note"><b>How this verdict was made:</b> ${stats.sources} sources crawled, ${r.counts.read} articles read in full, ${r.counts.sentences} relevant sentences found with semantic search. Each sentence was checked by a natural-language-inference model (DeBERTa-v3) for whether it supports or contradicts “${esc(r.claim)}”. Then both sides were heard: the sentences from news, fact-checkers <i>and</i> people's comments and posts were grouped into arguments (many outlets repeating one wire story count as one argument), arguments that address the same point were weighed head-to-head (a later, credible correction beats an earlier report), and the side whose evidence held up won. News is weighted by credibility; comments by upvotes and how specific they are, with a cap so a flood of comments can't decide alone. Reported beliefs ("X believes…", "conspiracy theorists claim…") don't count as support.${r.judge ? " Gemini judged the final debate and counts for half the score." : ""} Took ${(ms / 1000).toFixed(0)}s, with no paid APIs.</div>`;

  $("#tabs").onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    $$("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $$(".tab-body", el).forEach((x) => x.classList.toggle("hidden", x.dataset.t !== b.dataset.t));
  };
  $$(".art-row", el).forEach((row) => (row.onclick = (e) => !e.target.closest("a") && row.classList.toggle("open")));

  requestAnimationFrame(() =>
    setTimeout(() => {
      $("#needle").style.transform = `rotate(${-90 + r.truth_score * 1.8}deg)`;
      $("#gArc").style.strokeDashoffset = String(503 - (503 * r.truth_score) / 100);
      let n = 0;
      const tick = setInterval(() => {
        n = Math.min(r.truth_score, n + Math.max(1, Math.round(r.truth_score / 40)));
        $("#gNum").textContent = n;
        if (n >= r.truth_score) clearInterval(tick);
      }, 40);
    }, 150)
  );
  setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 500);
}
