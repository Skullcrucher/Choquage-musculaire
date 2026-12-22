// ============================================================
// TAMPONS — objectifs remplis chaque jour : 🏋️ salle (séance de muscu),
// 🏃 cardio (séance avec distance / temps, ou groupe Cardio), 🥗
// alimentation (objectif du programme tenu). Affichés sur le calendrier,
// le calendrier imprimé et comptés au palmarès (1 point par tampon).
// ============================================================
import { getWorkouts } from "./cache.js";
import { getNutrition, heldOn, dayKey, nutritionTodayHtml, bindNutritionToday, programAt } from "./nutrition.js";
import { t, locale } from "./i18n.js";
import { esc } from "./utils.js";

// i18n-keys: "Salle", "Cardio", "Alimentation"
export const STAMP_KINDS = [
  { key: "gym", icon: "🏋️", label: "Salle" },
  { key: "cardio", icon: "🏃", label: "Cardio" },
  { key: "food", icon: "🥗", label: "Alimentation" }
];

// Une séance terminée compte pour la salle et/ou le cardio.
export function workoutKinds(w) {
  const groups = Array.isArray(w.muscle_summary) ? w.muscle_summary : [];
  const cardio = (w.total_distance_km > 0) || (w.cardio_seconds > 0) || groups.includes("Cardio");
  const gym = (w.total_tonnage > 0) || groups.some(g => g !== "Cardio") || (!cardio && (w.total_sets > 0 || w.rm_test));
  return { gym, cardio };
}

// Tampons par jour sur une période : Map "AAAA-MM-JJ" → { gym, cardio, food }.
export function stampsByDay(workouts, nutrition, from, to) {
  const out = new Map();
  const get = (k) => { if (!out.has(k)) out.set(k, { gym: false, cardio: false, food: false }); return out.get(k); };
  const now = new Date();
  (workouts || []).forEach(w => {
    if (!w.end_time || !w.start_time) return;
    const d = new Date(w.start_time);
    if (isNaN(d) || d > now || d < from || d >= to) return;
    const k = get(dayKey(d)), kinds = workoutKinds(w);
    if (kinds.gym) k.gym = true;
    if (kinds.cardio) k.cardio = true;
  });
  const todayK = dayKey(now), fromK = dayKey(from), toK = dayKey(to);
  Object.entries(nutrition?.log || {}).forEach(([day, v]) => {
    // Jours de la période, jusqu'à aujourd'hui compris.
    if (v === true && day >= fromK && day < toK && day <= todayK) get(day).food = true;
  });
  return out;
}
export const stampCount = (st) => (st ? (st.gym ? 1 : 0) + (st.cardio ? 1 : 0) + (st.food ? 1 : 0) : 0);

// Les trois tampons d'un jour (pleins = remplis).
export function stampsHtml(st, { labels = false } = {}) {
  return `<span class="stamps">${STAMP_KINDS.map(k => `<span class="stamp ${st?.[k.key] ? "on" : ""}" title="${t(k.label)}">${k.icon}${labels ? `<small>${t(k.label)}</small>` : ""}</span>`).join("")}</span>`;
}

// Période ISO (semaine du lundi), mois, année d'une date.
function isoWeekKey(d) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
  return `${x.getUTCFullYear()}-W${String(Math.ceil(((x - y0) / 86400000 + 1) / 7)).padStart(2, "0")}`;
}
export const periodKeys = (d = new Date()) => ({ week: isoWeekKey(d), month: dayKey(d).slice(0, 7), year: String(d.getFullYear()) });
const isoMonday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

// Totaux de la semaine, du mois et de l'année (publiés pour le palmarès).
export async function computeMyStampTotals(date = new Date()) {
  const [workouts, nutrition] = await Promise.all([getWorkouts(), getNutrition()]);
  const yearStart = new Date(date.getFullYear(), 0, 1), next = new Date(date.getFullYear() + 1, 0, 1);
  const map = stampsByDay(workouts, nutrition, yearStart, next);
  const mon = isoMonday(date), sun = new Date(mon); sun.setDate(mon.getDate() + 7);
  const monthStart = new Date(date.getFullYear(), date.getMonth(), 1), monthNext = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  const sum = (from, to) => {
    const r = { gym: 0, cardio: 0, food: 0 };
    map.forEach((st, k) => { const d = new Date(k + "T12:00"); if (d >= from && d < to) { r.gym += st.gym ? 1 : 0; r.cardio += st.cardio ? 1 : 0; r.food += st.food ? 1 : 0; } });
    return r;
  };
  // La semaine ISO peut déborder sur l'année précédente : comptée à part.
  const weekMap = stampsByDay(workouts, nutrition, mon, sun);
  const w = { gym: 0, cardio: 0, food: 0 };
  weekMap.forEach(st => { w.gym += st.gym ? 1 : 0; w.cardio += st.cardio ? 1 : 0; w.food += st.food ? 1 : 0; });
  return { ...periodKeys(date), w, m: sum(monthStart, monthNext), y: sum(yearStart, next), updated_at: new Date().toISOString() };
}

// Publie ses totaux (profil public, lu par ses amis) — au plus une fois par minute.
let lastPublish = 0;
export async function publishMyStamps(force = false) {
  if (!force && Date.now() - lastPublish < 60000) return;
  lastPublish = Date.now();
  const db = await import("./db.js");
  await db.updatePublicProfile({ stamps: await computeMyStampTotals() });
  publishMyCalendar().catch(e => console.warn("[Skullcrusher] Calendrier partagé :", e?.code || e));
}

// Calendrier partagé avec les amis : tampons des 70 derniers jours et
// séances prévues des 60 prochains (calendrier imprimé).
export async function publishMyCalendar() {
  const [workouts, nutrition, plans, db] = await Promise.all([getWorkouts(), getNutrition(), import("./plans.js"), import("./db.js")]);
  const now = new Date();
  const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - 70);
  const tomorrow = new Date(now); tomorrow.setHours(0, 0, 0, 0); tomorrow.setDate(tomorrow.getDate() + 1);
  const days = {};
  stampsByDay(workouts, nutrition, from, tomorrow).forEach((st, k) => {
    const v = (st.gym ? "g" : "") + (st.cardio ? "c" : "") + (st.food ? "f" : "");
    if (v) days[k] = v;
  });
  const until = new Date(tomorrow); until.setDate(until.getDate() + 60);
  const planned = {};
  (await plans.plannedDays(new Date(tomorrow.getTime() - 86400000), until)).forEach((names, k) => {
    if (Object.keys(planned).length < 100) planned[k] = names.slice(0, 4).map(n => String(n).slice(0, 40));
  });
  await db.setMyCalendar({ days, planned, updated_at: now.toISOString() });
}
// "gcf" → { gym, cardio, food }
export const stampsFromLetters = (v) => ({ gym: /g/.test(v || ""), cardio: /c/.test(v || ""), food: /f/.test(v || "") });

// Carte « Aujourd'hui » : tampons du jour et objectif d'alimentation.
export async function renderTodayGoals(el, onChange) {
  if (!el) return;
  const [workouts, nutrition] = await Promise.all([getWorkouts(), getNutrition()]);
  if (!el.isConnected) return;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  const st = stampsByDay(workouts, nutrition, today, tomorrow).get(dayKey(today)) || { gym: false, cardio: false, food: heldOn(nutrition, dayKey(today)) === true };
  // Trois tuiles claires ; le tampon « tombe » quand l'objectif est rempli.
  const prog = programAt(nutrition, dayKey(today));
  const tile = (k, big, sub) => `<div class="goal-tile ${st[k.key] ? "on" : ""}">
      <span class="goal-stamp" aria-label="${esc(st[k.key] ? t("Objectif rempli") : t("À faire"))}">${st[k.key] ? "✓" : k.icon}</span>
      <div><div class="goal-label">${t(k.label)}</div><div class="goal-big">${big}</div><div class="goal-sub">${sub}</div></div>
    </div>`;
  const [gym, cardio, food] = STAMP_KINDS;
  el.innerHTML = `<div class="today-goals">
    <div class="today-goals-head"><b>${t("Objectifs du jour")}</b><span class="goal-count">${t("{n}/3 tampons", { n: stampCount(st) })}</span></div>
    <div class="goal-tiles">
      ${tile(gym, st.gym ? t("Fait") : "—", st.gym ? t("séance du jour") : t("à faire"))}
      ${tile(cardio, st.cardio ? t("Fait") : "—", st.cardio ? t("sortie du jour") : t("à faire"))}
      ${tile(food, prog ? Number(prog.kcal).toLocaleString(locale()) : "—", prog ? (st.food ? t("kcal · tenu") : t("kcal · objectif")) : t("pas de programme"))}
    </div>
    <div class="card today-food">${nutritionTodayHtml(nutrition)}</div>
  </div>`;
  bindNutritionToday(el, () => { renderTodayGoals(el, onChange); publishMyStamps(true).catch(() => null); onChange?.(); });
}
