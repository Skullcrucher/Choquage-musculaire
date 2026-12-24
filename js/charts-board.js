// ============================================================
// MES DIAGRAMMES — tableau de bord de graphiques au choix (onglet Stats).
// Chaque diagramme se règle : type (barres, courbe, aire, anneau, radar,
// polaire, barres horizontales), mesure, regroupement, période, portée.
// Liste gardée sur l'appareil et dans le compte.
// ============================================================
import { t, locale } from "./i18n.js";
import { esc, isoWeek, rmOf } from "./utils.js";
import { accentHex, accentRgb } from "./theme.js";
import { getExercises, getSetsForPeriod } from "./cache.js";

// i18n-keys: "Barres", "Courbe", "Aire", "Anneau", "Radar", "Polaire", "Barres horizontales"
export const TYPES = [
  { id: "bar", icon: "▮▮", name: "Barres" },
  { id: "line", icon: "╱╲", name: "Courbe" },
  { id: "area", icon: "◢", name: "Aire" },
  { id: "hbar", icon: "☰", name: "Barres horizontales" },
  { id: "donut", icon: "◯", name: "Anneau" },
  { id: "radar", icon: "✶", name: "Radar" },
  { id: "polar", icon: "✺", name: "Polaire" }
];
// i18n-keys: "Tonnage (kg)", "Séries", "Répétitions", "Séances", "RM Lombardi (kg)", "Charge max (kg)"
export const METRICS = [
  { id: "tonnage", icon: "🏋️", name: "Tonnage (kg)" },
  { id: "sets", icon: "▦", name: "Séries" },
  { id: "reps", icon: "🔁", name: "Répétitions" },
  { id: "sessions", icon: "✓", name: "Séances" },
  { id: "1rm", icon: "🏆", name: "RM Lombardi (kg)" },
  { id: "maxweight", icon: "⚖️", name: "Charge max (kg)" }
];
// i18n-keys: "Par semaine", "Par mois", "Par jour de la semaine", "Par muscle", "Par exercice"
export const GROUPS = [
  { id: "week", icon: "📅", name: "Par semaine" },
  { id: "month", icon: "🗓", name: "Par mois" },
  { id: "weekday", icon: "⏱", name: "Par jour de la semaine" },
  { id: "muscle", icon: "💪", name: "Par muscle" },
  { id: "exercise", icon: "🏋️", name: "Par exercice" }
];
// i18n-keys: "4 sem.", "8 sem.", "12 sem.", "26 sem.", "52 sem.", "Tout"
export const PERIODS = [[4, "4 sem."], [8, "8 sem."], [12, "12 sem."], [26, "26 sem."], [52, "52 sem."], [0, "Tout"]];

const KEY = "skullcrusher_charts";
const DEFAULT = [
  { id: "c1", type: "bar", metric: "tonnage", by: "week", weeks: 12, scope: "" },
  { id: "c2", type: "donut", metric: "sets", by: "muscle", weeks: 4, scope: "" },
  { id: "c3", type: "radar", metric: "sessions", by: "weekday", weeks: 12, scope: "" }
];
const clean = (c) => ({
  id: String(c.id || "c" + Date.now().toString(36)),
  type: TYPES.some(x => x.id === c.type) ? c.type : "bar",
  metric: METRICS.some(x => x.id === c.metric) ? c.metric : "tonnage",
  by: GROUPS.some(x => x.id === c.by) ? c.by : "week",
  weeks: PERIODS.some(p => p[0] === +c.weeks) ? +c.weeks : 12,
  scope: typeof c.scope === "string" ? c.scope.slice(0, 120) : ""
});
export function loadCharts() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (Array.isArray(v)) return v.slice(0, 24).map(clean); } catch (_) {}
  return DEFAULT.map(clean);
}
function saveCharts(list) {
  const v = list.map(clean);
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) {}
  import("./db.js").then(m => m.setPrivateData({ charts: v })).catch(e => console.warn("[Skullcrusher] Diagrammes :", e));
}
// Récupère la liste du compte (autre appareil) si celui-ci n'en a pas.
async function syncFromAccount() {
  try { if (localStorage.getItem(KEY)) return false; } catch (_) { return false; }
  try {
    const p = await (await import("./db.js")).getPrivateData();
    if (Array.isArray(p?.charts)) { localStorage.setItem(KEY, JSON.stringify(p.charts.slice(0, 24).map(clean))); return true; }
  } catch (_) {}
  return false;
}

// ---------- Calcul ----------
const WD = () => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: "short" }));
function value(arr, metric) {
  const ww = arr.filter(s => s.weight_kg != null && s.reps != null);
  switch (metric) {
    case "tonnage": return Math.round(arr.reduce((a, s) => a + (s.weight_kg || 0) * (s.reps || 0) * (s.unilateral ? 2 : 1), 0));
    case "sets": return arr.length;
    case "reps": return arr.reduce((a, s) => a + (s.reps || 0), 0);
    case "sessions": return new Set(arr.map(s => s.workout_id || s.workout_start_time)).size;
    case "1rm": return rmOf(ww) || null;
    case "maxweight": return ww.length ? Math.max(...ww.map(s => s.weight_kg)) : null;
  }
  return null;
}
function monday(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
// → { labels, values, note }
export function computeChart(c, sets, exercises) {
  const muscleOf = new Map(exercises.map(e => [e.name, e.muscle_group || "Autre"]));
  let list = sets.filter(s => s.set_type !== "warmup" && s.workout_start_time);
  const [kind, val] = c.scope ? [c.scope.slice(0, c.scope.indexOf(":")), c.scope.slice(c.scope.indexOf(":") + 1)] : ["", ""];
  if (kind === "muscle") list = list.filter(s => (muscleOf.get(s.exercise_title) || "Autre") === val);
  if (kind === "exercise") list = list.filter(s => s.exercise_title === val);
  const groups = new Map();
  const add = (k, s) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); };
  let labels = [], keys = [], note = "";
  if (c.by === "week" || c.by === "month") {
    const dates = list.map(s => new Date(s.workout_start_time));
    const end = new Date();
    const start = c.weeks ? new Date(Date.now() - c.weeks * 7 * 86400000) : (dates.length ? new Date(Math.min(...dates)) : end);
    if (c.by === "week") {
      for (let d = monday(start); d <= end; d.setDate(d.getDate() + 7)) { keys.push(isoWeek(d.toISOString())); labels.push(`${d.getDate()}/${d.getMonth() + 1}`); }
      list.forEach(s => add(isoWeek(s.workout_start_time), s));
    } else {
      for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= end; d.setMonth(d.getMonth() + 1)) { keys.push(`${d.getFullYear()}-${d.getMonth()}`); labels.push(d.toLocaleDateString(locale(), { month: "short", year: "2-digit" })); }
      list.forEach(s => { const d = new Date(s.workout_start_time); add(`${d.getFullYear()}-${d.getMonth()}`, s); });
    }
    // Trop de points : on garde les plus récents.
    if (keys.length > 60) { keys = keys.slice(-60); labels = labels.slice(-60); note = t("60 dernières valeurs"); }
  } else if (c.by === "weekday") {
    keys = [0, 1, 2, 3, 4, 5, 6]; labels = WD();
    list.forEach(s => add((new Date(s.workout_start_time).getDay() + 6) % 7, s));
  } else {
    list.forEach(s => add(c.by === "muscle" ? (muscleOf.get(s.exercise_title) || "Autre") : s.exercise_title, s));
    let entries = [...groups.entries()].map(([k, arr]) => [k, value(arr, c.metric)]).filter(e => e[1] != null).sort((a, b) => b[1] - a[1]);
    if (entries.length > 12) { note = t("12 premiers sur {n}", { n: entries.length }); entries = entries.slice(0, 12); }
    return { labels: entries.map(e => c.by === "muscle" ? t(e[0]) : e[0]), values: entries.map(e => e[1]), note };
  }
  const values = keys.map(k => groups.has(k) ? value(groups.get(k), c.metric) : (["1rm", "maxweight"].includes(c.metric) ? null : 0));
  return { labels, values, note };
}

export function chartTitle(c) {
  const m = METRICS.find(x => x.id === c.metric), g = GROUPS.find(x => x.id === c.by);
  const scope = c.scope ? " · " + (c.scope.startsWith("muscle:") ? t(c.scope.slice(7)) : c.scope.slice(c.scope.indexOf(":") + 1)) : "";
  return `${t(m.name).replace(/ \(kg\)$/, "")} ${t(g.name).toLowerCase()}${scope}`;
}

// ---------- Dessin ----------
function palette(n) {
  // Teintes réparties autour de la couleur d'accent.
  const [r, g, b] = accentRgb().split(",").map(Number);
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn;
  let h = 0;
  if (d) { const R = r / 255, G = g / 255, B = b / 255; h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4; h *= 60; }
  return Array.from({ length: n }, (_, i) => `hsl(${Math.round(h + i * 360 / Math.max(n, 1)) % 360} 75% ${i % 2 ? 62 : 52}%)`);
}
export function drawChart(canvas, c, data) {
  const acc = accentHex(), rgb = accentRgb();
  const round = ["donut", "polar"].includes(c.type), radial = round || c.type === "radar";
  const type = { bar: "bar", hbar: "bar", line: "line", area: "line", donut: "doughnut", radar: "radar", polar: "polarArea" }[c.type];
  const cols = palette(data.labels.length);
  const ds = {
    label: chartTitle(c), data: data.values,
    borderColor: round ? "rgba(10,11,13,0.9)" : acc,
    backgroundColor: round ? cols.map(x => x.replace(")", " / 0.85)")) : c.type === "area" || c.type === "radar" ? `rgba(${rgb}, 0.28)` : c.type === "line" ? "transparent" : acc,
    fill: c.type === "area" || c.type === "radar",
    borderRadius: type === "bar" ? 5 : 0, borderWidth: round ? 2 : 2,
    tension: c.type === "radar" ? 0 : 0.3, pointRadius: c.type === "line" || c.type === "radar" ? 3 : 0, pointBackgroundColor: acc, spanGaps: true
  };
  const tick = { color: "#8D8D92", font: { size: 11 } };
  return new Chart(canvas, {
    type, data: { labels: data.labels, datasets: [ds] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 350 },
      indexAxis: c.type === "hbar" ? "y" : "x",
      plugins: { legend: { display: round, position: "right", labels: { color: "#EEEDEB", boxWidth: 10, font: { size: 11 } } } },
      scales: radial ? (c.type === "donut" ? {} : { r: { ticks: { display: false }, grid: { color: "#2A2B30" }, angleLines: { color: "#2A2B30" }, pointLabels: { color: "#B5B5BA", font: { size: 11 } } } })
        : { x: { ticks: { ...tick, maxRotation: 0, autoSkip: true }, grid: { display: c.type === "hbar", color: "#26262A" } }, y: { ticks: tick, grid: { display: c.type !== "hbar", color: "#26262A" }, beginAtZero: !["1rm", "maxweight"].includes(c.metric) } }
    }
  });
}

// ---------- Tableau de bord ----------
const live = new Map(); // id → Chart
const killAll = () => { live.forEach(ch => ch.destroy()); live.clear(); };

export async function renderChartsBoard(box) {
  if (!box) return;
  if (await syncFromAccount() && !box.isConnected) return;
  const list = loadCharts();
  killAll();
  box.innerHTML = `
    <div class="tiles-head"><b>📊 ${esc(t("Mes diagrammes"))}</b></div>
    <div class="cb-grid">
      ${list.map(c => `<div class="card cb-card" data-cb="${esc(c.id)}">
        <div class="cb-head"><span class="cb-ic">${TYPES.find(x => x.id === c.type).icon}</span><b>${esc(chartTitle(c))}</b>
          <span class="cb-per">${esc(t(PERIODS.find(p => p[0] === c.weeks)[1]))}</span>
          <button type="button" class="cb-btn" data-cb-edit="${esc(c.id)}" aria-label="${esc(t("Modifier"))}">✎</button></div>
        <div class="chart-box cb-box"><canvas></canvas></div>
        <div class="cb-note muted"></div>
      </div>`).join("")}
      <button type="button" class="tile add cb-add" id="cb-add"><span class="tile-ic">＋</span><span class="tile-t">${esc(t("Ajouter un diagramme"))}</span></button>
    </div>`;
  const redraw = () => renderChartsBoard(box);
  box.querySelector("#cb-add").onclick = () => openChartEditor(null, redraw);
  box.querySelectorAll("[data-cb-edit]").forEach(b => b.onclick = () => openChartEditor(list.find(c => c.id === b.dataset.cbEdit), redraw));
  const exercises = await getExercises();
  for (const c of list) {
    const card = box.querySelector(`[data-cb="${CSS.escape(c.id)}"]`);
    let sets;
    try { sets = await getSetsForPeriod(c.weeks || null); } catch (e) { card.querySelector(".cb-note").textContent = t("Chargement impossible."); continue; }
    if (!card.isConnected) return;
    const data = computeChart(c, sets, exercises);
    card.querySelector(".cb-note").textContent = data.note;
    if (!data.values.some(v => v)) { card.querySelector(".cb-box").innerHTML = `<div class="cb-empty">${esc(t("Pas de donnée pour cette combinaison."))}</div>`; continue; }
    live.set(c.id, drawChart(card.querySelector("canvas"), c, data));
  }
}

// ---------- Éditeur (aperçu en direct) ----------
async function openChartEditor(orig, onDone) {
  const { openSheet } = await import("./tiles.js");
  const { closeModal } = await import("./utils.js");
  const exercises = await getExercises();
  const muscles = [...new Set(exercises.map(e => e.muscle_group || "Autre"))].sort();
  const exNames = [...new Set(exercises.map(e => e.name))].sort((a, b) => a.localeCompare(b, locale()));
  let c = clean(orig || { type: "bar", metric: "tonnage", by: "week", weeks: 12 });
  let preview = null;
  const chips = (field, items) => `<div class="goal-filter cb-chips">${items.map(([id, label]) => `<button type="button" class="gf-chip ${String(c[field]) === String(id) ? "on" : ""}" data-f="${field}" data-v="${esc(String(id))}">${label}</button>`).join("")}</div>`;
  openSheet({ icon: "📊", title: orig ? t("Modifier le diagramme") : t("Nouveau diagramme") }, (m) => {
    m.classList.add("cb-sheet");
    const body = document.createElement("div");
    m.appendChild(body);
    const paint = async () => {
      body.innerHTML = `
        <div class="chart-box cb-preview"><canvas></canvas></div>
        <div class="cb-note muted" id="cb-pnote"></div>
        <div class="tiles-head"><b>${esc(t("Type"))}</b></div>
        <div class="cb-types">${TYPES.map(x => `<button type="button" class="cb-type ${c.type === x.id ? "on" : ""}" data-f="type" data-v="${x.id}"><span>${x.icon}</span>${esc(t(x.name))}</button>`).join("")}</div>
        <div class="tiles-head"><b>${esc(t("Mesure"))}</b></div>
        ${chips("metric", METRICS.map(x => [x.id, `${x.icon} ${esc(t(x.name).replace(/ \(kg\)$/, ""))}`]))}
        <div class="tiles-head"><b>${esc(t("Regrouper"))}</b></div>
        ${chips("by", GROUPS.map(x => [x.id, `${x.icon} ${esc(t(x.name))}`]))}
        <div class="tiles-head"><b>${esc(t("Période"))}</b></div>
        ${chips("weeks", PERIODS.map(([w, l]) => [w, esc(t(l))]))}
        <div class="tiles-head"><b>${esc(t("Portée"))}</b></div>
        <select class="cb-scope" id="cb-scope">
          <option value="">${esc(t("Tous les exercices"))}</option>
          <optgroup label="${esc(t("Groupe musculaire"))}">${muscles.map(g => `<option value="muscle:${esc(g)}" ${c.scope === "muscle:" + g ? "selected" : ""}>${esc(t(g))}</option>`).join("")}</optgroup>
          <optgroup label="${esc(t("Exercice"))}">${exNames.map(n => `<option value="exercise:${esc(n)}" ${c.scope === "exercise:" + n ? "selected" : ""}>${esc(n)}</option>`).join("")}</optgroup>
        </select>
        <div class="btn-row" style="margin-top:16px;">
          ${orig ? `<button type="button" class="btn btn-secondary" id="cb-del">🗑 ${esc(t("Supprimer"))}</button>` : ""}
          <button type="button" class="btn btn-primary" id="cb-ok">✓ ${esc(orig ? t("Enregistrer") : t("Ajouter"))}</button>
        </div>`;
      body.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { c = clean({ ...c, [b.dataset.f]: b.dataset.v }); paint(); });
      body.querySelector("#cb-scope").onchange = (e) => { c = clean({ ...c, scope: e.target.value }); paint(); };
      body.querySelector("#cb-ok").onclick = () => {
        const list = loadCharts();
        const i = list.findIndex(x => x.id === c.id);
        if (i >= 0) list[i] = c; else list.push(c);
        saveCharts(list); closeModal(); onDone();
      };
      body.querySelector("#cb-del")?.addEventListener("click", () => { saveCharts(loadCharts().filter(x => x.id !== c.id)); closeModal(); onDone(); });
      if (preview) { preview.destroy(); preview = null; }
      const sets = await getSetsForPeriod(c.weeks || null).catch(() => []);
      const cv = body.querySelector(".cb-preview canvas");
      if (!cv?.isConnected) return;
      const data = computeChart(c, sets, exercises);
      body.querySelector("#cb-pnote").textContent = data.note;
      if (!data.values.some(v => v)) { cv.parentElement.innerHTML = `<div class="cb-empty">${esc(t("Pas de donnée pour cette combinaison."))}</div>`; return; }
      preview = drawChart(cv, c, data);
    };
    paint();
  });
}
