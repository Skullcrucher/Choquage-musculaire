// ============================================================
// PLANS D'ENTRAÎNEMENT — enchaîner ses routines sur plusieurs semaines
// ou mois. Un plan = une date de début + des blocs (phases) ; chaque bloc
// dure N semaines et répète une semaine type (une routine ou repos par
// jour). Exemple : 4 semaines « Hypertrophie » puis 3 semaines « Force »
// puis 1 semaine de décharge.
//
// Stocké dans user_private/{uid}.plans (privé, pas de règle à ajouter).
// Suivi : une séance compte pour un jour du plan si elle a été démarrée
// depuis la routine prévue (routine_id), ou porte son nom, ce jour-là.
// ============================================================
import * as db from "./db.js";
import { toast, openModal, closeModal, esc, confirmDanger, startOfWeek, weekDows, attachAutocomplete } from "./utils.js";
import { getRoutines, getWorkouts, invalidate } from "./cache.js";
import { t, tn, locale } from "./i18n.js";
import { sessionsBetween, sessionMinutes } from "./week-sessions.js";
import { guessMuscleGroup } from "./muscles.js";
import { sessionTonnage } from "./sanity.js";

export const MAX_PLANS = 20;
const DAY_MS = 86400000;
// 1 = lundi … 7 = dimanche

// Plans programmés (activés) : plusieurs à la fois, chacun à ses dates
// (ex. le plan en cours, puis le suivant qui commence après). Le plan
// « en cours » d'une date est celui qui s'y déroule (s'ils se chevauchent,
// le dernier commencé), sinon le prochain à venir, sinon le dernier fini.
// Stockage : active_plan_ids (liste) + active_plan_id (plan en cours,
// pour les anciennes versions de l'app).
const readActiveIds = (d) => Array.isArray(d?.active_plan_ids) ? d.active_plan_ids : d?.active_plan_id ? [d.active_plan_id] : [];
export function currentPlanId(plans, ids, date = new Date()) {
  const list = (ids || []).map(id => plans.find(p => p.id === id)).filter(p => p && !p.parallel)
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
  if (!list.length) return null;
  const running = list.filter(p => planPosition(p, date).status === "running");
  if (running.length) return running[running.length - 1].id;
  return list.find(p => planPosition(p, date).status === "upcoming")?.id || list[list.length - 1].id;
}
// Plan programmé qui couvre une date (calendriers), ou null.
export function planAt(state, date) {
  const id = currentPlanId(state.plans, state.activeIds, date);
  const p = id && state.plans.find(x => x.id === id);
  return p && planPosition(p, date).status === "running" ? p : null;
}
// Plans suivis en parallèle du plan principal (ex. un plan cardio) qui se
// déroulent à cette date.
export function parallelPlansAt(state, date = new Date()) {
  return (state.activeIds || []).map(id => state.plans.find(p => p.id === id))
    .filter(p => p && p.parallel && planPosition(p, date).status === "running");
}
// Tous les plans programmés qui couvrent une date (principal + parallèles).
export function plansAt(state, date) {
  const main = planAt(state, date);
  return [...(main ? [main] : []), ...parallelPlansAt(state, date)];
}

// Fin d'un plan (lundi qui suit sa dernière semaine).
export function planEnd(plan) {
  const d = mondayOf(parseDay(plan.start_date)); d.setDate(d.getDate() + 7 * totalWeeks(plan));
  return d;
}

let plansPromise = null, plansUid = null;
export function getPlans() {
  const uid = db.getCurrentUser()?.uid || null;
  if (!uid) return Promise.resolve({ plans: [], active: null, activeIds: [] });
  if (!plansPromise || plansUid !== uid) {
    plansUid = uid;
    plansPromise = db.getPrivateData()
      .then(d => {
        const plans = Array.isArray(d?.plans) ? d.plans : [];
        const activeIds = readActiveIds(d).filter(id => plans.some(p => p.id === id));
        return { plans, activeIds, active: currentPlanId(plans, activeIds) };
      })
      .catch((e) => { console.warn("[Skullcrusher] Lecture des plans", e); return { plans: [], active: null, activeIds: [], failed: true }; });
  }
  return plansPromise;
}
// active : plan à activer (ajouté aux plans programmés, sans retirer les
// autres) ; activeIds : liste complète des plans programmés (remplace).
export async function savePlans(plans, active, activeIds = undefined) {
  // Plans pas lus (hors ligne…) : la liste reçue est vide ou incomplète,
  // l'enregistrer effacerait les plans existants.
  const prev = await plansPromise;
  if (prev?.failed) {
    plansPromise = null;
    throw new Error(t("Plans indisponibles pour le moment, réessaie"));
  }
  let ids = [...(activeIds ?? prev?.activeIds ?? [])];
  if (activeIds === undefined && active && !ids.includes(active)) ids.push(active);
  ids = [...new Set(ids)].filter(id => plans.some(p => p.id === id));
  const current = currentPlanId(plans, ids);
  await db.setPrivateData({ plans, active_plan_ids: ids, active_plan_id: current || null });
  plansUid = db.getCurrentUser()?.uid || null;
  plansPromise = Promise.resolve({ plans, activeIds: ids, active: current });
}

// Date locale "AAAA-MM-JJ" -> minuit local.
function parseDay(s) {
  const [y, m, d] = String(s).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export function dayStr(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export const dowOf = (date) => ((date.getDay() + 6) % 7) + 1;
// Premier jour de la semaine (lundi, ou dimanche selon Réglages).
export function mondayOf(date) {
  return startOfWeek(date);
}
function dowLabel(dow, style = "short") {
  // 2024-01-01 était un lundi.
  return new Date(2024, 0, dow).toLocaleDateString(locale(), { weekday: style });
}

// Objectif d'un bloc (donc de chacune de ses semaines), affiché dans le
// plan et pendant la séance. Sans choix, il est deviné d'après le nom du bloc.
// i18n-keys: "Hypertrophie", "Force", "Endurance musculaire", "Puissance", "Décharge", "Test des max"
// i18n-keys: "8 à 12 reps, repos 1 min 30 : volume et contrôle.", "3 à 5 reps lourdes, repos 3 min : charge maximale.", "15 à 20 reps, repos 45 s : enchaîne.", "3 à 5 reps explosives, charge moyenne, repos 2 min 30.", "Charges allégées (≈ 60 %), moins de séries : récupère.", "Teste tes RM (onglet Rep max)."
export const BLOCK_GOALS = {
  hypertrophie: { icon: "💪", label: "Hypertrophie", hint: "8 à 12 reps, repos 1 min 30 : volume et contrôle." },
  force: { icon: "🏋️", label: "Force", hint: "3 à 5 reps lourdes, repos 3 min : charge maximale." },
  endurance: { icon: "🔁", label: "Endurance musculaire", hint: "15 à 20 reps, repos 45 s : enchaîne." },
  puissance: { icon: "⚡", label: "Puissance", hint: "3 à 5 reps explosives, charge moyenne, repos 2 min 30." },
  decharge: { icon: "🧘", label: "Décharge", hint: "Charges allégées (≈ 60 %), moins de séries : récupère." },
  test: { icon: "🏆", label: "Test des max", hint: "Teste tes RM (onglet Rep max)." }
};
const GOAL_WORDS = [
  ["test", /test/], ["decharge", /d[ée]charge|deload|r[ée]cup|l[ée]g[eè]r/],
  ["hypertrophie", /hypertroph|volume|masse/], ["force", /force|strength|lourd|peak|\bmax\b/],
  ["endurance", /endurance|r[ée]sistance|circuit/], ["puissance", /puissance|power|explosi/]
];
export function blockGoal(b) {
  if (b?.goal && BLOCK_GOALS[b.goal]) return b.goal;
  const n = String(b?.name || "").toLowerCase();
  return GOAL_WORDS.find(([, re]) => re.test(n))?.[0] || "";
}
// « 💪 Hypertrophie » (+ conseil) pour un bloc, ou "" s'il n'a pas d'objectif.
export function blockGoalHtml(b, { hint = false } = {}) {
  const g = BLOCK_GOALS[blockGoal(b)];
  if (!g) return "";
  return `<span class="goal-chip">${g.icon} ${esc(t(g.label))}</span>${hint ? ` <span class="goal-hint">${esc(t(g.hint))}</span>` : ""}`;
}
// Séances adaptées à l'objectif de la semaine : la même routine sert à
// tous les blocs, l'app ajuste séries, reps, repos et charges (pas besoin
// de dupliquer la routine). pct : part de la RM (sinon d'après les reps).
// i18n-keys: "8 à 12 reps, repos 1 min 30, charge ≈ 70 à 75 % de ta RM", "3 à 5 reps, repos 3 min, charge ≈ 85 % de ta RM", "15 à 20 reps, repos 45 s, charge ≈ 60 % de ta RM", "3 à 5 reps explosives, repos 2 min 30, charge ≈ 65 % de ta RM", "Reps de la routine, 40 % de séries en moins, charge ≈ 60 % de ta RM"
export const GOAL_RULES = {
  hypertrophie: { reps: "8-12", rest: 90, text: "8 à 12 reps, repos 1 min 30, charge ≈ 70 à 75 % de ta RM" },
  force: { reps: "3-5", rest: 180, text: "3 à 5 reps, repos 3 min, charge ≈ 85 % de ta RM" },
  endurance: { reps: "15-20", rest: 45, text: "15 à 20 reps, repos 45 s, charge ≈ 60 % de ta RM" },
  puissance: { reps: "3-5", rest: 150, pct: 0.65, text: "3 à 5 reps explosives, repos 2 min 30, charge ≈ 65 % de ta RM" },
  decharge: { setsFactor: 0.6, pct: 0.6, text: "Reps de la routine, 40 % de séries en moins, charge ≈ 60 % de ta RM" }
};
// Le bloc adapte-t-il ses séances ? Objectif choisi (pas deviné) et option
// laissée cochée. → clé d'objectif ou "".
export const blockAdapt = (b) => (b?.goal && GOAL_RULES[b.goal] && b.adapt !== false ? b.goal : "");
export function weekAdapt(plan, week) {
  let acc = 0;
  for (const b of plan?.blocks || []) { acc += b.weeks || 0; if (week <= acc) return blockAdapt(b); }
  return "";
}
// Exercice d'une routine tel qu'il se fait cette semaine-là.
export function adaptExercise(ex, goal) {
  const r = GOAL_RULES[goal];
  if (!r || !ex) return ex;
  // Exercice sans reps chiffrées (gainage « 45 s », cardio « 20 min ») : inchangé.
  if (ex.reps_target && !/\d/.test(String(ex.reps_target))) return ex;
  if (/(s|sec|min)\s*$/i.test(String(ex.reps_target || ""))) return ex;
  return {
    ...ex,
    reps_target: r.reps || ex.reps_target,
    target_sets: r.setsFactor ? Math.max(1, Math.round((Number(ex.target_sets) || 3) * r.setsFactor)) : ex.target_sets,
    rest_seconds: r.rest || ex.rest_seconds,
    adapted: goal
  };
}

// Objectif de la semaine n (1…) d'un plan.
export function weekGoal(plan, week) {
  let acc = 0;
  for (const b of plan?.blocks || []) { acc += b.weeks || 0; if (week <= acc) return blockGoal(b); }
  return "";
}

// Séances d'un jour du plan : un id (format d'origine) ou une liste d'ids
// (plusieurs séances le même jour, ex. matin et soir). packDay garde le
// format d'origine quand il n'y en a qu'une.
export const dayIds = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
export const packDay = (ids) => { const l = [...new Set(dayIds(ids))]; return l.length > 1 ? l : l[0]; };
export const blockIds = (b) => Object.values(b?.days || {}).flatMap(dayIds);
export const blockSessionCount = (b) => blockIds(b).length;

export const totalWeeks = (plan) => (plan.blocks || []).reduce((n, b) => n + (b.weeks || 0), 0);

// Où en est le plan à une date : semaine (1…), bloc, routine du jour.
// Les semaines sont comptées du lundi, mais le plan ne commence qu'à sa
// date de début : les jours d'avant (même dans la semaine 1) n'en font pas
// partie. byWeek : position de la semaine entière (étiquettes de semaine).
export function planPosition(plan, date = new Date(), { byWeek = false } = {}) {
  const first = parseDay(plan.start_date);
  const start = mondayOf(first);
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((today - start) / DAY_MS);
  const total = totalWeeks(plan);
  const before = Math.round((first - today) / DAY_MS);
  if (days < 0 || (!byWeek && before > 0)) return { status: "upcoming", week: 0, total, startsIn: Math.max(1, before) };
  const weekIdx = Math.floor(days / 7);
  if (weekIdx >= total) return { status: "done", week: total, total };
  let acc = 0;
  for (const [i, b] of plan.blocks.entries()) {
    if (weekIdx < acc + b.weeks) {
      return { status: "running", week: weekIdx + 1, total, blockIndex: i, block: b, blockWeek: weekIdx - acc + 1, routineIds: dayIds(b.days?.[dowOf(today)]), routineId: dayIds(b.days?.[dowOf(today)])[0] || "" };
    }
    acc += b.weeks;
  }
  return { status: "done", week: total, total };
}

// Séance faite ce jour-là pour cette routine ?
function doneOn(workouts, date, routine) {
  const key = dayStr(date);
  return workouts.some(w => w.end_time && w.start_time && new Date(w.start_time) <= new Date() && dayStr(new Date(w.start_time)) === key &&
    (w.routine_id ? w.routine_id === routine?.id : routine && w.title === routine.name));
}

// Semaine du plan contenant `date` : 7 cases (routine, fait, passé…).
function weekCells(plan, date, routines, workouts) {
  const pos = planPosition(plan, date);
  const monday = mondayOf(date);
  const todayKey = dayStr(new Date());
  return weekDows().flatMap((dow, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const p = planPosition(plan, d);
    const list = p.status === "running" ? p.routineIds.map(id => routines.find(r => r.id === id)).filter(Boolean) : [];
    const key = dayStr(d);
    const cell = (routine, slot) => ({ dow, date: d, slot, routine, done: routine && doneOn(workouts, d, routine), today: key === todayKey, past: key < todayKey, inPlan: p.status === "running", pos });
    return list.length ? list.map((r, k) => cell(r, k)) : [cell(null, 0)];
  });
}

function weekStripHtml(cells) {
  // Plusieurs séances le même jour : une seule case, séances l'une sous l'autre.
  const days = [];
  cells.forEach(c => { const last = days[days.length - 1]; if (last && last[0].dow === c.dow) last.push(c); else days.push([c]); });
  return `<div class="plan-week">${days.map(list => {
    const c = list[0];
    const withR = list.filter(x => x.routine);
    const allDone = withR.length ? withR.every(x => x.done) : list.some(x => x.done);
    const missed = list.some(x => x.missed), moved = list.some(x => x.moved);
    const mark = !c.inPlan ? "" : allDone ? "✓" : missed ? "✗" : moved ? "↷" : withR.length > 1 ? `${withR.filter(x => x.done).length}/${withR.length}` : withR.length ? "●" : "–";
    const names = withR.length ? withR.map(x => `${x.done ? "✓ " : ""}${esc(x.routine.name)}`).join("<br>") : missed ? t("Manquée") : moved ? t("Décalée") : c.inPlan ? t("Repos") : "";
    return `
    <div class="plan-day ${c.today ? "today" : ""} ${allDone ? "done" : ""} ${missed ? "missed" : ""} ${moved ? "moved" : ""} ${c.inPlan ? "" : "off"} ${withR.length > 1 ? "multi" : ""}">
      <span class="plan-dow">${esc(dowLabel(c.dow, "narrow"))}</span>
      <span class="plan-mark">${mark}</span>
      <span class="plan-rname">${names}</span>
    </div>`;
  }).join("")}</div>`;
}

// Carte « aujourd'hui » de l'écran Séance (null si pas de plan actif).
// Semaine précédente du plan en grande partie manquée (moins de la moitié
// des séances prévues) ? Renvoie { done, planned } ou null.
function missedLastWeek(plan, pos, routines, workouts) {
  if (pos.status !== "running" || pos.week < 2) return null;
  if (plan.shift_declined_week === pos.week) return null;
  const lastWeek = new Date(); lastWeek.setDate(lastWeek.getDate() - 7);
  const cells = weekSessions(plan, lastWeek, routines, workouts);
  const done = cells.filter(c => c.done).length;
  return cells.length && done < cells.length / 2 ? { done, planned: cells.length } : null;
}

// Décale le plan de `weeks` semaines (date de début repoussée).
export async function shiftPlan(planId, weeks = 1) {
  const { plans, active } = await getPlans();
  const list = plans.map(p => {
    if (p.id !== planId) return p;
    const d = parseDay(p.start_date); d.setDate(d.getDate() + 7 * weeks);
    return { ...p, start_date: dayStr(d), shift_declined_week: null, shifted_weeks: (p.shifted_weeks || 0) + weeks };
  });
  await savePlans(list, active);
}

async function declineShift(planId, week) {
  const { plans, active } = await getPlans();
  await savePlans(plans.map(p => p.id === planId ? { ...p, shift_declined_week: week } : p), active);
}

// « Ensuite : B à partir du 12 janv. » sous le plan en cours.
function nextPlanHtml(plans, activeIds, cur) {
  const next = (activeIds || []).map(id => plans.find(p => p.id === id))
    .filter(p => p && !p.parallel && p.id !== cur.id && String(p.start_date) > String(cur.start_date) && planPosition(p).status === "upcoming")
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))[0];
  return next ? `<p class="muted plan-next">📅 ${t("Ensuite : « {plan} » à partir du {date}", { plan: esc(next.name), date: parseDay(next.start_date).toLocaleDateString(locale(), { day: "numeric", month: "long" }) })}</p>` : "";
}

export async function todayPlanCard({ compact = false, planId = null } = {}) {
  const { plans, active, activeIds } = await getPlans();
  const plan = plans.find(p => p.id === (planId || active));
  if (!plan) return null;
  const [routines, workouts] = await Promise.all([getRoutines(), getWorkouts()]);
  const pos = planPosition(plan);
  let body;
  let routine = null;
  let shiftHtml = "";
  if (pos.status === "upcoming") body = `<p class="muted" style="margin:0;">${t("Le plan commence dans {n} jour(s).", { n: pos.startsIn })}</p>`;
  else if (pos.status === "done") body = `<p class="muted" style="margin:0;">🎉 ${t("Plan terminé ! Crée le suivant dans Plans → Mes plans.")}</p>`;
  else {
    // Séance du jour : la prochaine de la file (ordre du plan, en tenant
    // compte de celles déjà faites), ou une séance en retard à rattraper.
    const wk = planWeek(plan, new Date(), routines, workouts);
    const todayCells = wk.cells.filter(c => c.today);
    const todayCell = todayCells.find(c => c.routine && !c.done) || todayCells.find(c => c.routine) || todayCells[0];
    const already = !!todayCell?.done;
    const catchUp = !todayCell?.routine && wk.slots.find(x => x.overdue)?.routine;
    routine = todayCell?.routine || catchUp || null;
    const missed = missedLastWeek(plan, pos, routines, workouts);
    shiftHtml = missed ? `<div class="shift-tile">
        <span class="shift-ic">⏸</span>
        <span class="shift-t"><b>${t("Sem. {w}", { w: pos.week - 1 })}</b><small>${missed.done}/${missed.planned}</small></span>
        <button class="btn btn-sm btn-secondary" id="plan-shift-no">${t("Continuer")}</button>
        <button class="btn btn-sm btn-primary" id="plan-shift-yes">↺ ${t("Refaire")}</button>
      </div>` : "";
    body = `
      ${missed ? `<div class="plan-shift">
        <div>⏸️ ${t("Semaine {w} : {done}/{planned} séance(s) faite(s). Décaler le plan d'une semaine pour refaire cette semaine ?", { w: pos.week - 1, done: missed.done, planned: missed.planned })}</div>
        <div class="btn-row" style="margin-top:8px;">
          <button class="btn btn-sm btn-secondary" id="plan-shift-no">${t("Non, continuer")}</button>
          <button class="btn btn-sm btn-primary" id="plan-shift-yes">${t("Décaler d'une semaine")}</button>
        </div>
      </div>` : ""}
      <div class="muted" style="font-size:13px; margin-bottom:6px;">${t("Semaine {w}/{total} · {block} (semaine {bw}/{bweeks})", { w: pos.week, total: pos.total, block: esc(pos.block.name || t("Bloc {n}", { n: pos.blockIndex + 1 })), bw: pos.blockWeek, bweeks: pos.block.weeks })}</div>
      ${blockGoal(pos.block) ? `<div class="plan-goal">${t("Objectif de la semaine :")} ${blockGoalHtml(pos.block, { hint: true })}</div>` : ""}
      ${weekStripHtml(stripCells(plan, new Date(), routines, workouts))}
      ${compact ? "" : routine
        ? (already ? `<p class="muted" style="margin:8px 0 0;">✓ ${t("{routine} faite aujourd'hui. Bien joué !", { routine: esc(routine.name) })}</p>`
                   : `<button class="btn btn-primary" id="plan-start" style="margin-top:10px;">▶ ${catchUp ? t("Rattraper : {routine}", { routine: esc(routine.name) }) : t("Démarrer : {routine}", { routine: esc(routine.name) })}</button>`)
        : `<p class="muted" style="margin:8px 0 0;">😴 ${t("Repos aujourd'hui.")}</p>`}`;
  }
  return {
    html: `<div class="card plan-card"><div class="card-title">📅 ${esc(plan.name)}</div>${body}${plan.parallel ? "" : nextPlanHtml(plans, activeIds, plan)}</div>`,
    routine, plan, week: pos.week, pos, shiftHtml,
    // Boutons « décaler » de la carte ; refresh() redessine l'écran.
    bind(container, refresh) {
      const yes = container.querySelector("#plan-shift-yes");
      const no = container.querySelector("#plan-shift-no");
      if (yes) yes.onclick = async () => { yes.disabled = true; await shiftPlan(plan.id, 1); toast(t("Plan décalé d'une semaine")); refresh(); };
      if (no) no.onclick = async () => { no.disabled = true; await declineShift(plan.id, pos.week); refresh(); };
    }
  };
}

// Frise de la semaine : même décompte que la liste des séances (une
// séance faite un autre jour de la semaine coche le jour prévu).
function stripCells(plan, date, routines, workouts) {
  return planWeek(plan, date, routines, workouts).cells;
}

// ==================== ROUTINES DE PLAN ====================
// Routines utilisées par au moins un plan : affichées avec leur plan
// (onglet Plans, « Depuis un plan »), pas dans la liste des routines.
export async function planRoutineIds() {
  const { plans } = await getPlans();
  const ids = new Set();
  plans.forEach(p => (p.blocks || []).forEach(b => blockIds(b).forEach(id => ids.add(id))));
  return ids;
}

// Séances prévues (aujourd'hui compris, pas encore faites) entre deux
// dates, tous plans programmés : Map "AAAA-MM-JJ" → [noms].
export async function plannedDays(from, to) {
  const [state, routines, workouts] = await Promise.all([getPlans(), getRoutines(), getWorkouts()]);
  const out = new Map();
  if (!state.activeIds?.length) return out;
  const todayK = dayStr(new Date()), fromK = dayStr(from), toK = dayStr(to);
  for (let d = mondayOf(from); d < to; d.setDate(d.getDate() + 7)) {
    const mid = new Date(d); mid.setDate(d.getDate() + 3);
    const list = plansAt(state, mid);
    (list.length ? list : plansAt(state, new Date(d))).forEach(plan => planWeek(plan, new Date(d), routines, workouts).cells.forEach(c => {
      const k = dayStr(c.date);
      if (!c.routine || c.done || k < todayK || k < fromK || k >= toK) return;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(c.routine.name);
    }));
  }
  return out;
}

// Une séance associée à la main (plan.links) ne compte que pour la routine
// choisie ; sinon, même routine (ou même titre pour une séance libre).
const matchesRoutine = (w, routine, plan) => {
  if (!routine) return false;
  const linked = plan?.links?.[w.id];
  if (linked) return linked === routine.id;
  return w.routine_id ? w.routine_id === routine.id : w.title === routine.name;
};

// ---------- Récupération musculaire ----------
// Muscles d'une routine, pondérés par le nombre de séries prévues.
function muscleLoad(r) {
  const m = new Map();
  (r?.exercises || []).forEach(e => {
    const g = e.muscle_group && e.muscle_group !== "Autre" ? e.muscle_group : guessMuscleGroup(e.exercise_name);
    m.set(g, (m.get(g) || 0) + (Number(e.target_sets) || 3));
  });
  return m;
}
// Part des séries de `cand` sur les muscles PRINCIPAUX de `prev` (ceux qui
// font au moins 30 % de ses séries ; un exercice d'appoint, comme un face
// pull dans une séance Pull, ne bloque pas les épaules) — de 0 à 1.
function muscleOverlap(cand, prev) {
  const a = muscleLoad(cand), b = muscleLoad(prev);
  const bTotal = [...b.values()].reduce((x, y) => x + y, 0);
  const main = new Set([...b].filter(([, v]) => bTotal && v / bTotal >= 0.3).map(([g]) => g));
  let total = 0, hit = 0;
  a.forEach((v, g) => { total += v; if (main.has(g)) hit += v; });
  return total ? hit / total : 0;
}
// Minuit du jour de `d` (écarts en jours entiers).
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

// ---------- Semaine du plan, dans l'ordre ----------
// Les séances de la semaine se font dans l'ordre du plan, mais on peut les
// intervertir : une séance faite (n'importe quel jour) retire SA routine de
// la file ; les routines restantes, dans l'ordre du plan, sont proposées
// aux prochains jours d'entraînement. Une séance manquée n'est pas perdue :
// elle glisse sur les jours suivants (ou « à rattraper » s'il n'en reste pas).
export function planWeek(plan, date, routines, workouts) {
  const cells = weekCells(plan, date, routines, workouts);
  const sched = cells.filter(c => c.inPlan && c.routine);
  const queue = sched.map(c => c.routine);
  const byId = new Map(queue.map(r => [r.id, r]));
  // Routine d'une séance faite : association manuelle, sinon même routine
  // (ou même titre pour une séance libre) parmi celles de la semaine.
  const routineOf = (w) => {
    if (plan.links?.[w.id]) return routines.find(r => r.id === plan.links[w.id]) || null;
    if (w.routine_id && byId.has(w.routine_id)) return byId.get(w.routine_id);
    return queue.find(r => !w.routine_id && w.title === r.name) || null;
  };
  const monday = mondayOf(date), next = new Date(monday); next.setDate(monday.getDate() + 7);
  const done = sessionsBetween(workouts, monday, next).counted
    .map(w => ({ w, routine: routineOf(w) })).filter(x => x.routine)
    .slice(0, sched.length);
  // File des séances restantes (ordre du plan) : chaque séance faite retire
  // sa routine, ou à défaut la prochaine de la file.
  const remaining = [...queue];
  for (const d of done) {
    const i = remaining.findIndex(r => r.id === d.routine.id);
    remaining.splice(i >= 0 ? i : 0, 1);
  }
  const todayKey = dayStr(new Date());
  // Séance faite → case du même jour : même routine d'abord, puis une autre
  // case prévue, puis le jour de repos (plusieurs séances par jour possibles).
  const doneOfCell = new Map();
  done.forEach(d => {
    const k = dayStr(new Date(d.w.start_time));
    const free = cells.filter(c => dayStr(c.date) === k && !doneOfCell.has(c));
    const c = free.find(x => x.routine?.id === d.routine.id) || free.find(x => x.inPlan && x.routine) || free.find(x => !x.routine);
    if (c) doneOfCell.set(c, d);
  });
  // Prochaines séances prévues (aujourd'hui compris) pas encore faites.
  const upcoming = sched.filter(c => dayStr(c.date) >= todayKey && !doneOfCell.has(c));
  // Répartition intelligente : dans l'ordre du plan, sauf si la séance
  // suivante sollicite surtout des muscles travaillés les 2 jours d'avant
  // (moins de 48 h de récupération) : on prend alors la suivante qui les
  // laisse reposer. Séances des 3 jours précédant la semaine comprises.
  const history = [];
  const before = new Date(monday); before.setDate(monday.getDate() - 3);
  sessionsBetween(workouts, before, monday).counted.forEach(w => {
    const r = routines.find(x => x.id === (plan.links?.[w.id] || w.routine_id)) || routines.find(x => x.name === w.title);
    if (r) history.push({ date: new Date(w.start_time), routine: r });
  });
  done.forEach(d => history.push({ date: new Date(d.w.start_time), routine: d.routine }));
  const dayGap = (a, b) => Math.round((dayStart(b) - dayStart(a)) / DAY_MS);
  const planned = [];
  for (const cell of upcoming) {
    if (!remaining.length) break;
    const recent = history.filter(h => { const g = dayGap(h.date, cell.date); return g >= 1 && g <= 2; });
    const tired = (r) => recent.reduce((acc, h) => acc + muscleOverlap(r, h.routine) * (dayGap(h.date, cell.date) === 1 ? 1 : 0.6), 0);
    let pick = remaining.find(r => recent.every(h => muscleOverlap(r, h.routine) < 0.4));
    if (!pick) pick = [...remaining].sort((a, b) => tired(a) - tired(b))[0];
    remaining.splice(remaining.indexOf(pick), 1);
    planned.push({ cell, routine: pick });
    history.push({ date: cell.date, routine: pick });
  }
  const overdue = remaining; // pas de jour libre restant
  // Jours passés sans séance : les premiers portent les séances en retard.
  const pastEmpty = sched.filter(c => dayStr(c.date) < todayKey && !doneOfCell.has(c));
  const view = cells.map(c => {
    const d = doneOfCell.get(c);
    if (d) return { ...c, routine: d.routine, done: true, workout: d.w };
    const pl = planned.find(x => x.cell === c);
    if (pl) return { ...c, routine: pl.routine, done: false };
    const pi = pastEmpty.indexOf(c);
    if (pi >= 0) return pi < overdue.length ? { ...c, routine: null, done: false, missed: true } : { ...c, routine: null, moved: true, done: false };
    // Jour de repos, ou jour prévu alors que toutes les séances sont faites.
    return { ...c, routine: null, done: false };
  });
  // Séances de la semaine (liste, stats) : faites, prévues, en retard.
  const slots = [
    ...done.map(d => { const dt = new Date(d.w.start_time); return { routine: d.routine, workout: d.w, done: true, linked: !!plan.links?.[d.w.id], date: dt, dow: dowOf(dt), today: dayStr(dt) === todayKey, past: dayStr(dt) < todayKey }; }),
    ...planned.map(x => ({ routine: x.routine, workout: null, done: false, date: x.cell.date, dow: x.cell.dow, today: x.cell.today, past: false })),
    ...overdue.map(r => ({ routine: r, workout: null, done: false, overdue: true, past: true, date: null, dow: null, today: false }))
  ];
  return { cells: view, slots };
}

// Compatibilité : séances de la semaine (voir planWeek).
export function weekSessions(plan, date, routines, workouts) {
  return planWeek(plan, date, routines, workouts).slots;
}

// Liste des séances de la semaine pour « Depuis un plan » (écran Séance).
// Les séances pas encore faites d'abord (aujourd'hui en tête), celles
// déjà faites à la fin, en vert.
export async function planSessionsHtml(weekOffset = 0) {
  const state = await getPlans();
  const { plans, active } = state;
  const plan = plans.find(p => p.id === active);
  // Plans suivis en parallèle (ex. cardio), affichés sous le plan principal.
  const parallels = await Promise.all(parallelPlansAt(state).filter(p => p.id !== active)
    .map((p, k) => planView(p, weekOffset, { parallel: k })));
  if (!plan) {
    return { html: parallels.length ? "" : plans.length
      ? `<div class="empty-state"><span class="num">📅</span>${t("Aucun plan actif.")}<br><span class="muted">${t("Active un plan dans Plans → Mes plans.")}</span></div>`
      : `<div class="empty-state"><span class="num">📅</span>${t("Pas encore de plan.")}<br><span class="muted">${t("Crée ou importe un plan dans Plans → Mes plans.")}</span></div>`, sessions: [], parallels };
  }
  return { ...(await planView(plan, weekOffset)), parallels };
}

// Vue d'un plan pour l'écran Séance : carte, semaine (‹ › pour le plan
// principal), séances. parallel : index d'un plan suivi en parallèle.
async function planView(plan, weekOffset = 0, { parallel = null } = {}) {
  const par = parallel !== null;
  const sessAttr = par ? `data-par-session="${parallel}:` : `data-plan-session="`;
  const [routines, workouts, card] = await Promise.all([getRoutines(), getWorkouts(), todayPlanCard({ compact: true, planId: plan.id })]);
  const pos = planPosition(plan);
  if (pos.status !== "running") return { html: par ? "" : card?.html || "", sessions: [], card, plan };
  // Semaine affichée : celle d'aujourd'hui, ou une autre (‹ ›) dans les
  // limites du plan.
  const total = pos.total;
  const shown = Math.min(total, Math.max(1, pos.week + weekOffset));
  const offset = shown - pos.week;
  const target = new Date(); target.setDate(target.getDate() + 7 * offset);
  const tpos = planPosition(plan, target);
  const slots = weekSessions(plan, target, routines, workouts);
  const isPast = offset < 0, isFuture = offset > 0;
  // À faire : aujourd'hui, puis les jours suivants (ordre du plan), puis
  // les séances en retard ; les séances faites à la fin.
  const todo = slots.filter(s => !s.done).sort((a, b) => (b.today - a.today) || (!!a.overdue - !!b.overdue) || ((a.dow || 0) - (b.dow || 0)));
  const done = slots.filter(s => s.done);
  const ordered = isFuture ? [...todo] : [...todo, ...done];
  const doneLabel = (s) => new Date(s.workout.start_time).toLocaleDateString(locale(), { weekday: "long" });
  const weekLabel = t("Semaine {w}/{total}", { w: shown, total });
  const range = (() => {
    const a = mondayOf(target), b = new Date(a); b.setDate(a.getDate() + 6);
    const f = (d) => d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
    return `${f(a)} – ${f(b)}`;
  })();
  const otherWeekCard = offset ? `<div class="card plan-card"><div class="card-title">📅 ${esc(plan.name)}</div>
      <div class="muted" style="font-size:13px; margin-bottom:6px;">${esc(tpos.block?.name || t("Bloc {n}", { n: (tpos.blockIndex ?? 0) + 1 }))} · ${range}</div>
      ${tpos.block && blockGoal(tpos.block) ? `<div class="plan-goal">${t("Objectif de la semaine :")} ${blockGoalHtml(tpos.block, { hint: true })}</div>` : ""}
      ${weekStripHtml(stripCells(plan, target, routines, workouts))}</div>` : "";
  const html = `${par ? `<div class="plan-par-head">⇉ ${t("En parallèle")} · <b>${esc(plan.name)}</b></div>` : `
    <div class="plan-week-nav">
      <button class="btn btn-sm btn-secondary" data-plan-week="-1" ${shown <= 1 ? "disabled" : ""} aria-label="${t("Semaine précédente")}">‹</button>
      <span class="plan-week-label">${weekLabel}${offset ? ` <small class="muted">${isPast ? t("passée") : t("à venir")}</small>` : ` <small class="muted">${t("en cours")}</small>`}</span>
      <button class="btn btn-sm btn-secondary" data-plan-week="1" ${shown >= total ? "disabled" : ""} aria-label="${t("Semaine suivante")}">›</button>
    </div>
    ${offset ? `<button class="btn btn-sm btn-secondary plan-week-today" data-plan-week="0">↩ ${t("Revenir à cette semaine")}</button>` : ""}`}
    ${offset ? otherWeekCard : (card?.html || "")}
    <div class="plan-sessions-head">
      <span>${isFuture ? t("Séances prévues") : t("Séances de la semaine")}</span>
      <span class="muted">${isFuture ? tn(slots.length, "{n} séance", "{n} séances") : t("{done}/{total} faite(s)", { done: done.length, total: slots.length })}</span>
    </div>
    ${ordered.length ? ordered.map((s, i) => `
      <div class="card plan-session ${s.done ? "done" : ""} ${s.today && !s.done ? "today" : ""} ${isFuture ? "future" : ""} ${isPast && !s.done ? "missed" : ""}" ${sessAttr}${i}" role="button" tabindex="0">
        <div class="plan-session-mark">${s.done ? "✓" : s.today ? "▶" : s.overdue ? (isPast ? "✗" : "↺") : esc(dowLabel(s.dow, "short"))}</div>
        <div style="flex:1; min-width:0;">
          <div class="card-title" style="margin:0;">${esc(s.routine.name)}</div>
          <div class="muted plan-session-sub">${s.done ? t("Faite ({day})", { day: doneLabel(s) })
            : s.today ? t("Prévue aujourd'hui")
            : s.overdue ? (isPast ? t("Manquée") : t("À rattraper cette semaine"))
            : t("Prévue {day}", { day: dowLabel(s.dow, "long") })} · ${(s.routine.exercises || []).length} ${t("exercice(s)")}</div>
        </div>
      </div>`).join("") : `<p class="muted">😴 ${t("Pas de séance prévue cette semaine.")}</p>`}
    ${par ? "" : `<button class="btn btn-secondary btn-sm" id="plan-replace-ex" style="margin-top:6px;">🔁 ${t("Remplacer un exercice dans tout le plan")}</button>`}
  `;
  return { html, sessions: ordered, plan, week: pos.week, shownWeek: shown, goal: weekGoal(plan, shown), adapt: weekAdapt(plan, shown), card: offset ? null : card, weekOffset: offset, otherWeek: offset !== 0 };
}

// ==================== SUIVI DE PLAN (Historique) ====================
function planStats(plan, routines, workouts) {
  const total = totalWeeks(plan);
  const start = mondayOf(parseDay(plan.start_date));
  const today = new Date();
  const weeks = [];
  const matched = new Map();
  for (let i = 0; i < total; i++) {
    const monday = new Date(start); monday.setDate(start.getDate() + 7 * i);
    const pos = planPosition(plan, monday, { byWeek: true });
    const slots = weekSessions(plan, monday, routines, workouts);
    slots.forEach(s => { if (s.workout) matched.set(s.workout.id, s.workout); });
    const endOfWeek = new Date(monday); endOfWeek.setDate(monday.getDate() + 7);
    weeks.push({
      n: i + 1, monday, block: pos.block, blockIndex: pos.blockIndex, slots,
      state: monday > today ? "future" : endOfWeek <= today ? "past" : "current",
      due: slots.filter(s => s.past || s.done).length, done: slots.filter(s => s.done).length
    });
  }
  const list = [...matched.values()];
  const due = weeks.reduce((n, w) => n + (w.state === "future" ? 0 : w.due), 0);
  const done = weeks.reduce((n, w) => n + w.done, 0);
  const planned = weeks.reduce((n, w) => n + w.slots.length, 0);
  let streak = 0;
  for (const w of weeks.filter(w => w.state === "past").reverse()) { if (w.slots.length && w.done >= w.slots.length) streak++; else break; }
  return {
    weeks, due, done, planned, streak,
    adherence: due ? Math.round(done / due * 100) : null,
    tonnage: list.reduce((n, w) => n + sessionTonnage(w), 0),
    sets: list.reduce((n, w) => n + (w.total_sets || 0), 0),
    minutes: list.reduce((n, w) => n + sessionMinutes(w), 0),
    workouts: list.sort((a, b) => String(b.start_time).localeCompare(String(a.start_time)))
  };
}

// « Semaine 3/8 · 7 séances faites » (avertissements avant suppression).
function planProgressLine(plan, routines, workouts) {
  const pos = planPosition(plan);
  const st = planStats(plan, routines, workouts);
  const where = pos.status === "running" ? t("Semaine {w}/{total}", { w: pos.week, total: pos.total })
    : pos.status === "upcoming" ? t("Pas encore commencé") : t("Terminé");
  return `${where} · ${t("{n} séance(s) faite(s)", { n: st.done })}`;
}

// Où une routine est utilisée : plan en cours (jours), autres plans.
export async function routineUsage(routineId) {
  const { plans, active } = await getPlans();
  const usedIn = plans.filter(p => (p.blocks || []).some(b => blockIds(b).includes(routineId)));
  const act = usedIn.find(p => p.id === active) || null;
  const days = act ? [...new Set(act.blocks.flatMap(b => Object.entries(b.days || {}).filter(([, v]) => dayIds(v).includes(routineId)).map(([d]) => +d)))].sort() : [];
  return { active: act, days: days.map(d => dowLabel(d, "long")), others: usedIn.filter(p => p.id !== active).map(p => p.name) };
}

// Données de l'image « état des lieux du plan » (share-card.js).
export async function planShareData(planId = null) {
  const [{ plans, active }, routines, workouts] = await Promise.all([getPlans(), getRoutines(), getWorkouts()]);
  const plan = plans.find(p => p.id === (planId || active)) || plans.find(p => p.id === active) || plans[plans.length - 1];
  if (!plan) return null;
  return { plan, pos: planPosition(plan), st: planStats(plan, routines, workouts) };
}

let trackedPlanId = null;
export async function renderPlanTracking(content, { onOpenWorkout } = {}) {
  const [{ plans, active }, routines, workouts] = await Promise.all([getPlans(), getRoutines(), getWorkouts()]);
  if (!content.isConnected) return;
  if (!plans.length) {
    content.innerHTML = `<div class="empty-state"><span class="num">📅</span>${t("Pas encore de plan.")}<br><span class="muted">${t("Crée ou importe un plan dans Plans → Mes plans.")}</span></div>`;
    return;
  }
  const plan = plans.find(p => p.id === trackedPlanId) || plans.find(p => p.id === active) || plans[plans.length - 1];
  trackedPlanId = plan.id;
  const pos = planPosition(plan);
  const st = planStats(plan, routines, workouts);
  const weekPct = pos.status === "done" ? 100 : pos.status === "upcoming" ? 0 : Math.round((pos.week - 1) / pos.total * 100);
  const nf = (n) => Math.round(n).toLocaleString(locale());
  const status = pos.status === "upcoming" ? t("Commence le {date}", { date: parseDay(plan.start_date).toLocaleDateString(locale(), { day: "numeric", month: "long" }) })
    : pos.status === "done" ? t("Terminé") : t("Semaine {w}/{total} · {block}", { w: pos.week, total: pos.total, block: esc(pos.block.name || t("Bloc {n}", { n: pos.blockIndex + 1 })) });
  const { planGoal, goalInfo } = await import("./tiles.js");
  const shortStatus = (p) => { const q = planPosition(p); return q.status === "upcoming" ? upcomingLabel(q, p) : q.status === "done" ? t("Terminé") : t("Sem. {w}/{total}", { w: q.week, total: q.total }); };
  const ordered = plans.slice().sort((a, b) => (b.id === active) - (a.id === active));
  content.innerHTML = `
    ${plans.length > 1 ? `<div class="week-tiles">${ordered.map(p => `<button type="button" class="tile small ${p.id === plan.id ? "on" : ""}" data-track="${esc(p.id)}">
        ${p.id === active ? `<span class="tile-badge">▶</span>` : ""}
        <span class="tile-ic">${goalInfo(planGoal(p) || "autre").icon}</span>
        <span class="tile-t">${esc(p.name)}</span>
        <span class="tile-s">${esc(shortStatus(p))}</span></button>`).join("")}</div>` : ""}
    <div class="track-hero">
      <div class="track-hero-top">
        <div style="min-width:0;"><div class="track-name">${esc(plan.name)}</div><div class="track-status">${pos.status === "running" ? t("Sem. {w}/{total}", { w: pos.week, total: pos.total }) : esc(shortStatus(plan))}${pos.status === "running" && BLOCK_GOALS[blockGoal(pos.block)] ? ` · ${BLOCK_GOALS[blockGoal(pos.block)].icon} ${esc(t(BLOCK_GOALS[blockGoal(pos.block)].label))}` : ""}</div></div>
        <div class="track-pct">${weekPct}<small>%</small></div>
      </div>
      <div class="plan-track-bar"><div style="width:${weekPct}%"></div></div>
    </div>
    <div class="num-tiles">
      <div class="num-tile"><b>${st.done}<small>/${st.planned}</small></b><span>${t("séances")}</span></div>
      <div class="num-tile"><b>${st.adherence == null ? "—" : st.adherence + "<small>%</small>"}</b><span>${t("assiduité")}</span></div>
      <div class="num-tile"><b>${st.streak}</b><span>${t("sem. d'affilée")}</span></div>
      <div class="num-tile"><b>${st.tonnage >= 10000 ? nf(st.tonnage / 1000) + "<small>t</small>" : nf(st.tonnage) + "<small>kg</small>"}</b><span>${t("soulevés")}</span></div>
      <div class="num-tile"><b>${nf(st.sets)}</b><span>${t("séries")}</span></div>
      <div class="num-tile"><b>${st.minutes >= 60 ? Math.floor(st.minutes / 60) + "<small>h</small>" : nf(st.minutes) + "<small>min</small>"}</b><span>${t("d'entraînement")}</span></div>
    </div>
    <button class="btn btn-primary share-btn" id="share-plan" style="margin-bottom:14px;">📸 ${t("Partager")}</button>
    <div class="tiles-head">${t("Semaines")}<small>${st.done}/${st.planned}</small></div>
    <div class="card">
      <div class="plan-weeks">
        ${st.weeks.map(w => `
          <div class="plan-wrow ${w.state}">
            <div class="plan-wnum">S${w.n}<span>${BLOCK_GOALS[blockGoal(w.block)]?.icon || ""}</span></div>
            <div class="plan-wdays">${w.slots.map((s, si) => `<span class="plan-wdot ${s.done ? "done" : w.state === "future" || (!s.past && !s.done) ? "todo" : "missed"} ${w.state !== "future" ? "tap" : ""}" ${w.state !== "future" ? `data-slot="${w.n - 1}:${si}" role="button"` : ""} title="${esc(s.routine.name)}${s.dow ? ` · ${esc(dowLabel(s.dow, "long"))}` : ""}">${s.done ? (s.linked ? "🔗" : "✓") : s.dow ? esc(dowLabel(s.dow, "narrow")) : "↺"}</span>`).join("") || `<span class="muted" style="font-size:12px;">😴</span>`}</div>
            <div class="plan-wcount">${w.state === "future" ? "" : `${w.done}/${w.slots.length}`}</div>
          </div>`).join("")}
      </div>
    </div>
    ${st.workouts.length ? `<div class="tiles-head" style="margin-top:16px;">${t("Séances du plan")}<small>${st.workouts.length}</small></div>
      ${st.workouts.slice(0, 30).map(w => `
        <div class="list-row" data-plan-w="${esc(w.id)}" style="cursor:pointer;">
          <div><div class="list-row-title">${esc(w.title)}</div><div class="list-row-sub">${new Date(w.start_time).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" })}</div></div>
          <div class="list-row-meta">${w.total_sets || 0} ${t("séries")}${w.total_tonnage ? ` · ${nf(w.total_tonnage)} kg` : ""}</div>
        </div>`).join("")}` : ""}
  `;
  content.querySelectorAll("[data-track]").forEach(c => c.onclick = () => { trackedPlanId = c.dataset.track; renderPlanTracking(content, { onOpenWorkout }); });
  content.querySelector("#share-plan").onclick = async () => (await import("./share-card.js")).openShareCard({ kind: "plan", planId: plan.id });
  content.querySelectorAll("[data-plan-w]").forEach(r => r.onclick = () => onOpenWorkout?.(st.workouts.find(w => w.id === r.dataset.planW)));
  content.querySelectorAll("[data-slot]").forEach(d => d.onclick = () => {
    const [wi, si] = d.dataset.slot.split(":").map(Number);
    openSlotLink(plan, st.weeks[wi], st.weeks[wi].slots[si], workouts, {
      onOpenWorkout,
      onChanged: () => renderPlanTracking(content, { onOpenWorkout })
    });
  });
}

// Case d'une semaine du plan : associer une séance déjà faite cette
// semaine-là (séance libre, autre routine, faite avant d'ajouter le plan…)
// ou retirer l'association.
function openSlotLink(plan, week, slot, workouts, { onOpenWorkout, onChanged }) {
  const fmt = (w) => new Date(w.start_time).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" });
  const next = new Date(week.monday); next.setDate(week.monday.getDate() + 7);
  const taken = new Set(week.slots.map(s => s.workout?.id).filter(Boolean));
  const candidates = workouts.filter(w => w.end_time && w.start_time && !taken.has(w.id)
    && new Date(w.start_time) >= week.monday && new Date(w.start_time) < next)
    .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
  const save = async (mutate) => {
    const { plans, active } = await getPlans();
    const cur = plans.find(p => p.id === plan.id);
    if (!cur) return;
    const links = { ...(cur.links || {}) }, days = { ...(cur.link_days || {}) };
    mutate(links, days);
    await savePlans(plans.map(p => p.id === cur.id ? { ...p, links, link_days: days } : p), active);
  };
  const head = `<h3>${esc(slot.routine.name)}</h3>
    <p class="muted" style="margin-top:0;">${t("Semaine {n}", { n: week.n })} · ${slot.date ? `${esc(dowLabel(slot.dow, "long"))} ${slot.date.toLocaleDateString(locale(), { day: "numeric", month: "short" })}` : t("À rattraper cette semaine")}</p>`;
  if (slot.done) {
    openModal(`${head}
      <div class="list-row"><div><div class="list-row-title">${slot.linked ? "🔗" : "✓"} ${esc(slot.workout.title)}</div><div class="list-row-sub">${esc(fmt(slot.workout))}</div></div></div>
      <div class="btn-row" style="margin-top:12px;">
        ${slot.linked ? `<button class="btn btn-secondary" id="sl-unlink">${t("Retirer l'association")}</button>` : ""}
        <button class="btn btn-primary" id="sl-open">${t("Voir la séance")}</button>
      </div>`, (m) => {
      m.querySelector("#sl-open").onclick = () => { closeModal(); onOpenWorkout?.(slot.workout); };
      const un = m.querySelector("#sl-unlink");
      if (un) un.onclick = async () => {
        un.disabled = true;
        try { await save((links, days) => { delete links[slot.workout.id]; delete days[slot.workout.id]; }); closeModal(); toast(t("Association retirée")); onChanged(); }
        catch (err) { toast(err.message || t("Impossible d'enregistrer")); un.disabled = false; }
      };
    });
    return;
  }
  openModal(`${head}
    <p style="font-size:14px;">${t("Associer une séance déjà faite cette semaine-là :")}</p>
    ${candidates.length ? candidates.map(w => `
      <div class="list-row" data-link="${esc(w.id)}" style="cursor:pointer;">
        <div><div class="list-row-title">${esc(w.title)}</div><div class="list-row-sub">${esc(fmt(w))}${w.plan_id && w.plan_id !== plan.id ? " · " + t("autre plan") : ""}</div></div>
        <span class="chip chip-sm">${t("Associer")}</span>
      </div>`).join("") : `<p class="muted">${t("Aucune séance terminée libre cette semaine-là.")}</p>`}
    <button class="btn btn-secondary" id="sl-close" style="margin-top:12px;">${t("Fermer")}</button>`, (m) => {
    m.querySelector("#sl-close").onclick = closeModal;
    m.querySelectorAll("[data-link]").forEach(r => r.onclick = async () => {
      r.style.pointerEvents = "none";
      try {
        await save((links, days) => { links[r.dataset.link] = slot.routine.id; if (slot.date) days[r.dataset.link] = dayStr(slot.date); });
        closeModal();
        toast(t("Séance associée au plan"));
        onChanged();
      } catch (err) { toast(err.message || t("Impossible d'enregistrer")); r.style.pointerEvents = ""; }
    });
  });
}

// Onglet Plans → Plans : tuiles (créer, programmes, mes plans) triées
// par objectif ; un plan s'ouvre dans une feuille d'actions.
let plansGoal = "";
export async function renderPlans(content) {
  const [{ plans, active, activeIds }, routines, workouts, tiles] = await Promise.all([getPlans(), getRoutines(), getWorkouts(), import("./tiles.js")]);
  if (!content.isConnected) return;
  const { planGoal, goalInfo, goalFilterHtml, tileHtml, actionsHtml, openSheet } = tiles;
  const refresh = () => renderPlans(content);
  const scheduled = new Set(activeIds);
  const routinesOf = (p) => [...new Set((p.blocks || []).flatMap(blockIds))].map(id => routines.find(r => r.id === id)).filter(Boolean);
  const goalOfPlan = (p) => planGoal(p, routinesOf(p)) || "autre";
  if (plansGoal && !plans.some(p => goalOfPlan(p) === plansGoal)) plansGoal = "";
  const shown = plans.filter(p => !plansGoal || goalOfPlan(p) === plansGoal)
    // Plans en cours d'abord, puis programmés, puis les autres.
    .sort((a, b) => ((b.id === active) - (a.id === active)) || (scheduled.has(b.id) - scheduled.has(a.id)));
  const statusOf = (p) => {
    const pos = planPosition(p);
    return pos.status === "upcoming" ? upcomingLabel(pos, p) : pos.status === "done" ? t("Terminé") : t("Sem. {w}/{total}", { w: pos.week, total: pos.total });
  };
  content.innerHTML = `
    <div id="gift-inbox"></div>
    ${goalFilterHtml(plans.map(goalOfPlan), plansGoal, "data-pgoal")}
    <div class="tile-grid">
      <button type="button" class="tile add small" id="new-plan"><span class="tile-ic">＋</span><span class="tile-t">${t("Créer un plan")}</span></button>
      <button type="button" class="tile add small" id="browse-programs"><span class="tile-ic">⭐</span><span class="tile-t">${t("Programmes")}</span></button>
      ${shown.map(p => {
        const pos = planPosition(p);
        const on = scheduled.has(p.id);
        return tileHtml({
          attr: `data-plan="${esc(p.id)}"`, icon: goalInfo(goalOfPlan(p)).icon, title: p.name,
          sub: on ? statusOf(p) : tn(Math.max(0, ...(p.blocks || []).map(blockSessionCount)), "{n}/sem.", "{n}/sem."),
          badge: p.id === active ? "▶" : on && p.parallel ? "⇉" : on ? "📅" : "",
          cls: p.id === active ? "on" : "",
          bar: on && pos.status === "running" ? Math.round((pos.week - 1) / pos.total * 100) : null
        });
      }).join("")}
    </div>`;
  content.querySelectorAll("[data-pgoal]").forEach(b => b.onclick = () => { plansGoal = b.dataset.pgoal; refresh(); });
  content.querySelector("#new-plan").onclick = () => openPlanEditor(null, routines, refresh);
  content.querySelector("#browse-programs").onclick = async () => {
    (await import("./routine-discover.js")).setDiscoverMode("plans");
    document.querySelector('[data-rmode="discover"]')?.click();
  };
  import("./gifts.js").then(m => m.renderGiftInbox(content.querySelector("#gift-inbox"), refresh));
  content.querySelectorAll("[data-plan]").forEach(b => b.onclick = () => openPlanSheet(plans.find(p => p.id === b.dataset.plan)));

  // ----- Actions d'un plan -----
  const act = {
    async activate(p) {
      const id = p.id;
      if (scheduled.has(id)) {
        // Désactiver : seul ce plan quitte le programme.
        if (id === active && !await confirmDanger({
          title: t("Désactiver ton plan en cours ?"),
          message: t("« {plan} » ne s'affichera plus dans l'onglet Séance. Il reste dans tes plans avec son avancement : tu pourras le réactiver.", { plan: esc(p.name || "") }),
          cancelLabel: t("Garder mon plan en cours"), confirmLabel: t("Désactiver")
        })) return;
        await savePlans(plans, null, activeIds.filter(x => x !== id));
        toast(t("Plan désactivé"));
        return refresh();
      }
      await activatePlan(p, plans, activeIds, refresh);
    },
    view: (p) => openPlanPreview(p, routines, { active: scheduled.has(p.id), onActivate: () => act.activate(p) }),
    edit: (p) => openPlanEditor(p, routines, refresh),
    replace: (p) => openReplaceExercise(p, refresh),
    async share(p) { (await import("./plan-share.js")).openPlanShare(p, routines, refresh); },
    async send(p) {
      const [{ planTemplateFrom }, { openSendModal }] = await Promise.all([import("./plan-share.js"), import("./gifts.js")]);
      openSendModal("plan", p.name, planTemplateFrom(p, routines));
    },
    async date(p) {
      const v = await askStartDate(p, { title: t("Date de début") });
      if (!v || v === p.start_date) return;
      await savePlans(plans.map(x => x.id === p.id ? { ...x, start_date: v, shift_declined_week: null } : x), null, activeIds);
      toast(t("Le plan commencera le {date}", { date: parseDay(v).toLocaleDateString(locale(), { day: "numeric", month: "long" }) }));
      refresh();
    },
    async shift(p) {
      if (!confirm(t("Décaler ce plan d'une semaine ? Toutes les semaines suivantes sont repoussées de 7 jours."))) return;
      await shiftPlan(p.id, 1);
      toast(t("Plan décalé d'une semaine"));
      refresh();
    },
    async del(p) {
      const id = p.id;
      if (!await confirmDanger({
        title: id === active ? t("Supprimer ton plan en cours ?") : t("Supprimer ce plan ?"),
        message: t("Le plan et son suivi (semaines, séances associées) seront effacés définitivement. Tes routines et tes séances sont conservées."),
        items: [esc(p.name || ""), ...(id === active ? [planProgressLine(p, routines, workouts)] : [])],
        cancelLabel: t("Garder le plan"), confirmLabel: t("Supprimer définitivement")
      })) return;
      if (p.shared_id) await db.deleteSharedPlan(p.shared_id).catch(() => null);
      await savePlans(plans.filter(x => x.id !== id), null, activeIds.filter(x => x !== id));
      refresh();
    },
    async official(p) { (await import("./admin.js")).publishPlanOfficial(p, routines, refresh); }
  };

  function openPlanSheet(p) {
    if (!p) return;
    const pos = planPosition(p);
    const on = scheduled.has(p.id);
    const rs = routinesOf(p);
    const g = goalInfo(goalOfPlan(p));
    const perWeek = Math.max(0, ...(p.blocks || []).map(blockSessionCount));
    let acc = 0;
    const chain = (p.blocks || []).map((b, i) => {
      const from = acc + 1; acc += b.weeks || 0;
      const cur = pos.status === "running" && pos.blockIndex === i;
      return `<div class="chain-step ${cur ? "cur" : ""}"><b>${BLOCK_GOALS[blockGoal(b)]?.icon || "▦"}</b>${t("{n} sem.", { n: b.weeks })}</div>`;
    }).join("");
    openSheet({
      icon: g.icon, title: p.name,
      sub: [on ? statusOf(p) : "", tn(perWeek, "{n} séance/sem.", "{n} séances/sem.")].filter(Boolean).join(" · ")
    }, (m) => {
      m.insertAdjacentHTML("beforeend", `
        <div class="chain">${chain}</div>
        ${on && pos.status === "running" ? weekStripHtml(stripCells(p, new Date(), routines, workouts)) : ""}
        ${rs.length ? `<div class="pick-grid">${rs.map(r => tileHtml({ attr: `data-redit="${esc(r.id)}"`, icon: "✏️", title: r.name, sub: tn((r.exercises || []).length, "{n} exo", "{n} exos") })).join("")}</div>` : ""}
        ${actionsHtml([
          ["activate", on ? "⏸" : "▶", on ? t("Arrêter") : t("Activer"), on ? "" : "primary"],
          ["view", "🗓", t("Semaines")],
          ["date", "📅", t("Début")],
          ["edit", "✏️", t("Modifier")],
          rs.length ? ["replace", "🔁", t("Remplacer")] : null,
          ["share", "🌍", t("Partager")],
          ["send", "✉️", t("Envoyer")],
          pos.status !== "done" ? ["shift", "⏭", t("+1 sem.")] : null,
          ["del", "🗑", t("Supprimer"), "danger"],
          db.isAdmin() ? ["official", "⭐", p.official_id ? t("MAJ officiel") : t("Officiel")] : null
        ])}`);
      m.querySelectorAll("[data-act]").forEach(b => b.onclick = () => { closeModal(); act[b.dataset.act](p); });
      m.querySelectorAll("[data-redit]").forEach(b => b.onclick = async () => {
        closeModal();
        const { openRoutineEditor } = await import("./routines.js");
        openRoutineEditor(routines.find(r => r.id === b.dataset.redit), async () => { invalidate("routines"); refresh(); });
      });
    });
  }
}

// « Dans 3 j » ou, plus loin, « Dès le 1 févr. ».
const upcomingLabel = (pos, plan) => pos.startsIn > 6
  ? t("Dès le {date}", { date: parseDay(plan.start_date).toLocaleDateString(locale(), { day: "numeric", month: "short" }) })
  : t("Dans {n} j", { n: pos.startsIn });

// ---------- Date de début : tuiles rapides + calendrier ----------
const fmtLong = (d) => d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export function startChoices() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const mon = mondayOf(today); if (mon <= today) mon.setDate(mon.getDate() + 7);
  const m1 = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const m2 = new Date(today.getFullYear(), today.getMonth() + 2, 1);
  const month = (d) => d.toLocaleDateString(locale(), { month: "long" });
  // i18n-keys: "Aujourd'hui", "Lundi prochain", "1er {month}"
  return [
    ["☀️", t("Aujourd'hui"), dayStr(today)],
    ["⏭", t("Lundi prochain"), dayStr(mon)],
    ["📅", t("1er {month}", { month: month(m1) }), dayStr(m1)],
    ["🗓", t("1er {month}", { month: month(m2) }), dayStr(m2)]
  ];
}
export function startPickerHtml(value) {
  return `<div class="start-pick">
    <div class="tile-grid g4">${startChoices().map(([ic, label, v]) => `<button type="button" class="tile small ${v === value ? "on" : ""}" data-start="${v}"><span class="tile-ic">${ic}</span><span class="tile-t">${esc(label)}</span></button>`).join("")}</div>
    <input type="date" class="start-input" value="${esc(value)}">
    <p class="start-says">▶ <b>${esc(fmtLong(parseDay(value)))}</b> <small>${parseDay(value).getDay() === 1 ? "" : esc(t("sem. 1 partielle"))}</small></p>
  </div>`;
}
// Le sélecteur se relie tout seul (délégation sur le document), où qu'il
// soit affiché ; bindStartPicker renvoie une fonction qui lit la date.
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
function syncStartPick(box) {
  const v = box.querySelector(".start-input").value;
  box.querySelectorAll("[data-start]").forEach(b => b.classList.toggle("on", b.dataset.start === v));
  if (!isDay(v)) return;
  box.querySelector(".start-says b").textContent = fmtLong(parseDay(v));
  box.querySelector(".start-says small").textContent = parseDay(v).getDay() === 1 ? "" : t("sem. 1 partielle");
}
if (typeof document !== "undefined" && !window.__startPickBound) {
  window.__startPickBound = true;
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".start-pick [data-start]");
    if (!b) return;
    const box = b.closest(".start-pick");
    box.querySelector(".start-input").value = b.dataset.start;
    syncStartPick(box);
  });
  document.addEventListener("change", (e) => {
    const box = e.target.closest?.(".start-pick");
    if (box && e.target.classList.contains("start-input")) syncStartPick(box);
  });
}
export function bindStartPicker(root) {
  const input = root.querySelector(".start-pick .start-input");
  return () => isDay(input?.value) ? input.value : null;
}
// Fenêtre « Quand commencer ? » ; résout la date (AAAA-MM-JJ) ou null.
export async function askStartDate(plan, { title } = {}) {
  const { openSheet } = await import("./tiles.js");
  const today = dayStr(new Date());
  const def = plan?.start_date && plan.start_date >= today ? plan.start_date : startChoices()[1][2];
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); };
    openSheet({ icon: "📅", title: title || t("Quand commencer ?"), sub: esc(plan?.name || "") }, (m) => {
      m.insertAdjacentHTML("beforeend", `${startPickerHtml(def)}
        <button type="button" class="btn btn-primary" id="sd-ok" style="margin-top:14px; width:100%;">▶ ${esc(t("Valider"))}</button>`);
      const read = bindStartPicker(m);
      m.querySelector("#sd-ok").onclick = () => { const v = read(); if (!v) return; finish(v); closeModal(); };
      // Fermeture sans valider : annulé.
      const onClose = () => { if (!document.body.contains(m)) { window.removeEventListener("sc:modal-close", onClose); finish(null); } };
      window.addEventListener("sc:modal-close", onClose);
    });
  });
}

// ---------- Programmer un plan (sans désactiver les autres) ----------
// Plans programmés qui chevauchent ses dates : proposer de le faire
// commencer après eux, ou de l'activer quand même (il prend le relais
// pendant le chevauchement).
async function activatePlan(plan, plans, activeIds, onDone) {
  if (!plan) return;
  const chosen = await askStartDate(plan);
  if (!chosen) return;
  if (chosen !== plan.start_date) {
    plan = { ...plan, start_date: chosen, shift_declined_week: null };
    plans = plans.map(p => p.id === plan.id ? plan : p);
  }
  const fmt = (d) => d.toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
  const start = mondayOf(parseDay(plan.start_date)), end = planEnd(plan);
  const overlaps = activeIds.map(id => plans.find(p => p.id === id))
    .filter(p => p && !p.parallel && p.id !== plan.id && mondayOf(parseDay(p.start_date)) < end && start < planEnd(p));
  // Plan principal (à la suite) ou suivi en parallèle.
  const asMain = (list) => list.map(p => p.id === plan.id ? { ...p, parallel: false } : p);
  const save = async (list) => {
    await savePlans(list, null, [...activeIds, plan.id]);
    const p = list.find(x => x.id === plan.id);
    toast(planPosition(p).status === "upcoming"
      ? t("« {plan} » programmé : il commencera le {date}", { plan: p.name, date: fmt(parseDay(p.start_date)) })
      : t("Plan activé : il s'affiche dans l'onglet Séance"));
    onDone?.();
  };
  if (!overlaps.length) return save(asMain(plans));
  // Commencer après le dernier plan qui chevauche.
  const after = new Date(Math.max(...overlaps.map(p => +planEnd(p))));
  const short = (d) => d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
  const { openSheet, actionsHtml } = await import("./tiles.js");
  openSheet({ icon: "📅", title: plan.name, sub: overlaps.map(p => `⚠️ ${esc(p.name)} · ${short(parseDay(p.start_date))} → ${short(new Date(+planEnd(p) - 86400000))}`).join("<br>") }, (m) => {
    m.insertAdjacentHTML("beforeend", actionsHtml([
      ["after", "⏭", t("Après · {date}", { date: short(after) }), "primary"],
      ["par", "⇉", t("En parallèle")],
      ["now", "⇆", t("Garder la date")]
    ]));
    const go = (list) => async () => { closeModal(); await save(list); };
    m.querySelector('[data-act="now"]').onclick = go(asMain(plans));
    m.querySelector('[data-act="par"]').onclick = go(plans.map(p => p.id === plan.id ? { ...p, parallel: true } : p));
    m.querySelector('[data-act="after"]').onclick = go(asMain(plans).map(p => p.id === plan.id ? { ...p, start_date: dayStr(after), shift_declined_week: null } : p));
  });
}

// ---------- Contenu d'un plan, semaine par semaine ----------
// Consultable même si le plan n'est pas activé : bloc, jours, séances et,
// pour chaque séance, exercices avec séries × reps, charge et consigne.
function blockAtWeek(plan, week) {
  let acc = 0;
  for (const [i, b] of (plan.blocks || []).entries()) {
    if (week <= acc + (b.weeks || 0)) return { block: b, index: i, blockWeek: week - acc };
    acc += b.weeks || 0;
  }
  return null;
}

export function openPlanPreview(plan, routines, { active = false, onActivate = null } = {}) {
  if (!plan) return;
  const total = totalWeeks(plan);
  if (!total) { toast(t("Ce plan n'a encore aucune semaine.")); return; }
  const pos = planPosition(plan);
  let week = pos.status === "running" ? pos.week : 1;
  const start = mondayOf(parseDay(plan.start_date));
  const byId = new Map(routines.map(r => [r.id, r]));
  // Repère de couleur par bloc dans la frise des semaines.
  const weekBlocks = Array.from({ length: total }, (_, i) => blockAtWeek(plan, i + 1)?.index ?? 0);

  const exRow = (e) => {
    const sets = Number(e.target_sets) || 0;
    const load = [sets ? `${sets} × ${esc(e.reps_target || "?")}` : esc(e.reps_target || ""), e.target_kg != null && e.target_kg !== "" ? `${esc(e.target_kg)} kg` : ""].filter(Boolean).join(" · ");
    return `<div class="pv-ex">
      <div class="pv-ex-main"><span class="pv-ex-name">${esc(e.exercise_name)}</span>${e.cue ? `<span class="pv-ex-cue">🎯 ${esc(e.cue)}</span>` : ""}</div>
      <span class="pv-ex-load">${load || "—"}</span>
    </div>`;
  };
  const weekHtml = () => {
    const at = blockAtWeek(plan, week);
    const monday = new Date(start); monday.setDate(start.getDate() + 7 * (week - 1));
    const days = at ? weekDows().flatMap(d => dayIds(at.block.days?.[d]).map((id, k, all) => ({ d, id, k, n: all.length }))) : [];
    const adapt = at ? blockAdapt(at.block) : "";
    const sessions = days.map(({ d, id, k, n }) => {
      const r0 = byId.get(id);
      const r = r0 && adapt ? { ...r0, exercises: (r0.exercises || []).map(e => adaptExercise({ ...e, target_kg: null }, adapt)) } : r0;
      const date = new Date(monday); date.setDate(monday.getDate() + ((d - dowOf(monday) + 7) % 7));
      return `<div class="pv-session">
        <div class="pv-session-head">
          <span class="pv-day">${esc(dowLabel(d, "long"))} <small>${date.toLocaleDateString(locale(), { day: "numeric", month: "short" })}${n > 1 ? ` · ${t("séance {k}/{n}", { k: k + 1, n })}` : ""}</small></span>
          <span class="pv-routine">${esc(r?.name || t("Séance supprimée"))}</span>
        </div>
        ${r ? (r.exercises || []).map(exRow).join("") || `<p class="muted" style="margin:6px 0 0;">${t("Aucun exercice.")}</p>` : ""}
        ${r ? `<div class="muted pv-session-foot">${tn((r.exercises || []).length, "{n} exercice", "{n} exercices")} · ${tn((r.exercises || []).reduce((n, e) => n + (Number(e.target_sets) || 0), 0), "{n} série", "{n} séries")}</div>` : ""}
      </div>`;
    }).join("");
    return `
      <div class="pv-week-head">
        <button class="btn btn-secondary btn-sm" data-pv-step="-1" ${week <= 1 ? "disabled" : ""}>‹</button>
        <div class="pv-week-title">
          <b>${t("Semaine {w}/{total}", { w: week, total })}</b>
          <span class="muted">${at ? `${esc(at.block.name || t("Bloc {n}", { n: at.index + 1 }))} · ${t("sem. {w}/{n}", { w: at.blockWeek, n: at.block.weeks })} · ` : ""}${t("du {date}", { date: monday.toLocaleDateString(locale(), { day: "numeric", month: "short" }) })}</span>
        </div>
        <button class="btn btn-secondary btn-sm" data-pv-step="1" ${week >= total ? "disabled" : ""}>›</button>
      </div>
      ${at && blockGoal(at.block) ? `<div class="plan-goal pv-goal">${t("Objectif de la semaine :")} ${blockGoalHtml(at.block, { hint: !blockAdapt(at.block) })}${blockAdapt(at.block) ? `<br><span class="goal-hint">${t("Séances adaptées : {rule}", { rule: esc(t(GOAL_RULES[blockAdapt(at.block)].text)) })}</span>` : ""}</div>` : ""}
      ${sessions || `<p class="muted">${t("Semaine de repos.")}</p>`}`;
  };

  openModal(`
    <h3 style="margin-bottom:2px;">${esc(plan.name)}</h3>
    <p class="muted" style="margin-top:0; font-size:13px;">${(plan.blocks || []).map(b => `${BLOCK_GOALS[blockGoal(b)]?.icon || ""} ${esc(b.name || "")} ${b.weeks} ${t("sem.")}`.trim()).join(" → ")}</p>
    <div class="pv-strip" id="pv-strip">
      ${Array.from({ length: total }, (_, i) => `<button class="pv-wk b${weekBlocks[i] % 4} ${pos.status === "running" && pos.week === i + 1 ? "now" : ""}" data-pv-week="${i + 1}">${i + 1}</button>`).join("")}
    </div>
    <div id="pv-week"></div>
    <div class="btn-row" style="margin-top:14px;">
      <button class="btn btn-secondary" id="pv-close">${t("Fermer")}</button>
      ${!active && onActivate ? `<button class="btn btn-primary" id="pv-activate">${t("Activer ce plan")}</button>` : ""}
    </div>
  `, (m) => {
    const draw = () => {
      m.querySelector("#pv-week").innerHTML = weekHtml();
      m.querySelectorAll("[data-pv-week]").forEach(b => b.classList.toggle("active", +b.dataset.pvWeek === week));
      m.querySelector(`[data-pv-week="${week}"]`)?.scrollIntoView({ block: "nearest", inline: "center" });
      m.querySelectorAll("[data-pv-step]").forEach(b => b.onclick = () => { week = Math.min(total, Math.max(1, week + +b.dataset.pvStep)); draw(); });
    };
    m.querySelectorAll("[data-pv-week]").forEach(b => b.onclick = () => { week = +b.dataset.pvWeek; draw(); });
    m.querySelector("#pv-close").onclick = closeModal;
    const act = m.querySelector("#pv-activate");
    if (act) act.onclick = () => { closeModal(); onActivate(); };
    draw();
  });
}

// ---------- Remplacer un exercice dans tout le plan ----------
// Toutes les routines du plan qui contiennent l'exercice sont modifiées
// (donc toutes ses occurrences, toutes semaines confondues). Séries, reps,
// repos et consigne sont gardés ; la charge visée repart de zéro (autre
// exercice) sauf si on choisit de la garder.
export async function openReplaceExercise(plan, onDone = () => {}) {
  const [routines, library] = await Promise.all([getRoutines(), import("./cache.js").then(c => c.getExercises())]);
  const { EXERCISE_SEED } = await import("./exercises-seed.js");
  const ids = new Set((plan.blocks || []).flatMap(blockIds));
  const planRoutines = routines.filter(r => ids.has(r.id));
  const uses = new Map(); // exercice → routines
  planRoutines.forEach(r => (r.exercises || []).forEach(e => {
    if (!e.exercise_name) return;
    if (!uses.has(e.exercise_name)) uses.set(e.exercise_name, new Set());
    uses.get(e.exercise_name).add(r.name);
  }));
  const names = [...uses.keys()].sort((a, b) => a.localeCompare(b, "fr"));
  if (!names.length) { toast(t("Ce plan n'a pas encore d'exercice.")); return; }
  const allNames = [...new Set([...library.map(e => e.name), ...EXERCISE_SEED.map(([n]) => n)])].sort((a, b) => a.localeCompare(b, "fr"));
  const groupOf = (n) => library.find(e => e.name === n)?.muscle_group || EXERCISE_SEED.find(([x]) => x === n)?.[1] || guessMuscleGroup(n);
  openModal(`
    <h3>🔁 ${t("Remplacer un exercice")}</h3>
    <p class="muted" style="margin-top:-6px;">${t("Dans toutes les séances du plan « {plan} », toutes semaines confondues.", { plan: esc(plan.name) })}</p>
    <label>${t("Exercice à remplacer")}</label>
    <select id="rx-from">${names.map(n => `<option value="${esc(n)}">${esc(n)} (${[...uses.get(n)].map(esc).join(", ")})</option>`).join("")}</select>
    <label>${t("Nouvel exercice")}</label>
    <div style="position:relative;"><input id="rx-to" placeholder="${t("Rechercher un exercice…")}" autocomplete="off"></div>
    <label class="list-row" style="cursor:pointer; margin-top:10px;">
      <span>${t("Garder la charge visée")}<br><span class="muted" style="font-size:12px;">${t("À cocher seulement pour une variante très proche (même charge).")}</span></span>
      <input type="checkbox" id="rx-keepkg" style="width:auto;">
    </label>
    <p id="rx-err" style="color:var(--red); min-height:1em; margin:4px 0;"></p>
    <div class="btn-row">
      <button class="btn btn-secondary" id="rx-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="rx-go">${t("Remplacer partout")}</button>
    </div>
  `, (m) => {
    const toInput = m.querySelector("#rx-to");
    attachAutocomplete(toInput, allNames, () => {});
    m.querySelector("#rx-cancel").onclick = closeModal;
    m.querySelector("#rx-go").onclick = async () => {
      const from = m.querySelector("#rx-from").value;
      const to = toInput.value.trim();
      const err = m.querySelector("#rx-err");
      if (!to) { err.textContent = t("Choisis le nouvel exercice."); return; }
      if (/[<>]/.test(to) || to.length > 80) { err.textContent = t("Nom invalide."); return; }
      if (to === from) { err.textContent = t("C'est déjà cet exercice."); return; }
      const keepKg = m.querySelector("#rx-keepkg").checked;
      const btn = m.querySelector("#rx-go"); btn.disabled = true;
      try {
        const known = allNames.find(n => n.toLowerCase() === to.toLowerCase()) || to;
        let n = 0;
        for (const r of planRoutines) {
          if (!(r.exercises || []).some(e => e.exercise_name === from)) continue;
          const exercises = r.exercises.map(e => e.exercise_name !== from ? e : {
            ...e, exercise_name: known, muscle_group: groupOf(known), ...(keepKg ? {} : { target_kg: null })
          });
          await db.saveRoutine({ ...r, exercises }, r.id);
          n++;
        }
        if (!library.some(e => e.name.toLowerCase() === known.toLowerCase())) await db.upsertExercise(known, groupOf(known)).catch(() => null);
        invalidate("routines", "exercises");
        closeModal();
        toast(tn(n, "« {from} » remplacé par « {to} » dans {n} séance du plan", "« {from} » remplacé par « {to} » dans {n} séances du plan", { from, to: known }));
        onDone();
      } catch (e) {
        console.error("[Skullcrusher] Remplacement d'exercice", e);
        err.textContent = t("Enregistrement impossible, réessaie.");
        btn.disabled = false;
      }
    };
  });
}

async function openPlanEditor(plan, allRoutines, onSaved) {
  // Séances proposées : celles de ce plan et de la bibliothèque, pas celles
  // des autres plans (elles restent rangées avec leur plan).
  const { plans: allPlans } = await getPlans();
  const elsewhere = new Set(allPlans.filter(p => p.id !== plan?.id).flatMap(p => (p.blocks || []).flatMap(blockIds)));
  const mine = new Set((plan?.blocks || []).flatMap(blockIds));
  const routines = allRoutines.slice();
  const pickable = () => routines.filter(r => mine.has(r.id) || !elsewhere.has(r.id));
  const nextMonday = (() => { const today = new Date(); today.setHours(0, 0, 0, 0); const d = mondayOf(today); if (d < today) d.setDate(d.getDate() + 7); return d; })();
  const state = plan ? JSON.parse(JSON.stringify(plan)) : {
    id: "", name: "", start_date: dayStr(nextMonday),
    blocks: [{ name: t("Bloc 1"), weeks: 4, days: {} }]
  };
  const backdrop = openModal(`
    <h3>📅 ${plan ? t("Modifier le plan") : t("Nouveau plan")}</h3>
    <label>${t("Nom")}</label>
    <input id="pl-name" maxlength="60" value="${esc(state.name)}" placeholder="${t("ex : Prise de force 12 semaines")}">
    <label>${t("Début du plan")}</label>
    ${startPickerHtml(state.start_date)}
    <div id="pl-blocks"></div>
    <button class="btn btn-secondary btn-sm" id="pl-add-block" style="margin-top:6px;">+ ${t("Ajouter un bloc")}</button>
    <p class="muted" id="pl-total" style="font-size:13px;"></p>
    <div class="btn-row">
      <button class="btn btn-secondary" id="pl-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="pl-save">${t("Enregistrer")}</button>
    </div>
  `, (m) => {
    m.classList.add("modal-wide", "plan-editor"); // ordinateur : plus large
    const readStart = bindStartPicker(m);
    const readBlocks = () => {
      m.querySelectorAll("[data-block]").forEach(el => {
        const b = state.blocks[+el.dataset.block];
        b.name = el.querySelector(".pl-bname").value.trim().slice(0, 40);
        b.weeks = Math.max(1, Math.min(52, parseInt(el.querySelector(".pl-bweeks").value, 10) || 1));
        const ad = el.querySelector(".pl-badapt");
        if (ad) b.adapt = ad.checked; else delete b.adapt;
      });
    };
    // Jour sélectionné (bloc, jour) : la liste des séances s'ouvre dessous.
    let pick = null;
    const shortName = (id) => routines.find(r => r.id === id)?.name || "";
    const draw = () => {
      m.querySelector("#pl-blocks").innerHTML = state.blocks.map((b, i) => `
        <div class="card" data-block="${i}" style="padding:12px; margin-top:10px;">
          <div style="display:grid; grid-template-columns:1fr 90px auto; gap:8px; align-items:end;">
            <div><label>${t("Bloc")}</label><input class="pl-bname" value="${esc(b.name || "")}" placeholder="${t("ex : Hypertrophie")}"></div>
            <div><label>${t("Semaines")}</label><input class="pl-bweeks" type="number" min="1" max="52" value="${esc(b.weeks)}"></div>
            ${state.blocks.length > 1 ? `<button class="btn btn-sm btn-danger" data-bdel="${i}" style="width:auto;">✕</button>` : "<span></span>"}
          </div>
          <div class="goal-pick">${Object.entries(BLOCK_GOALS).map(([k, g]) => `<button type="button" class="gf-chip ${b.goal === k ? "on" : ""}" data-bgoal="${i}:${k}">${g.icon} ${esc(t(g.label))}</button>`).join("")}</div>
          ${GOAL_RULES[b.goal] ? `<label class="pl-adapt"><input type="checkbox" class="pl-badapt" ${b.adapt !== false ? "checked" : ""}>
            <span>${t("Adapter les séances à cet objectif")}<small class="muted">${esc(t(GOAL_RULES[b.goal].text))}</small></span></label>` : ""}
          <div class="pl-week">
            ${weekDows().map(dow => { const ids = dayIds(b.days?.[dow]); return `<button type="button" class="pl-day ${ids.length ? "on" : ""} ${ids.length > 1 ? "multi" : ""} ${pick && pick[0] === i && pick[1] === dow ? "sel" : ""}" data-pday="${i}:${dow}">
              <b>${esc(dowLabel(dow, "short"))}</b>${ids.length ? ids.map(id => `<small>${esc(shortName(id))}</small>`).join("") : `<small>${t("Repos")}</small>`}</button>`; }).join("")}
          </div>
          ${pick && pick[0] === i ? `<div class="pl-pick-tiles">
            <div class="tiles-head">${esc(dowLabel(pick[1], "long"))}<small>${tn(dayIds(b.days?.[pick[1]]).length, "{n} séance", "{n} séances")}</small></div>
            <div class="pick-grid">
              <button type="button" class="tile ${!dayIds(b.days?.[pick[1]]).length ? "on" : ""}" data-pset=""><span class="tile-ic">😴</span><span class="tile-t">${t("Repos")}</span></button>
              <button type="button" class="tile add" data-pnew><span class="tile-ic">＋</span><span class="tile-t">${t("Nouvelle séance")}</span></button>
              ${pickable().map(r => { const k = dayIds(b.days?.[pick[1]]).indexOf(r.id); return `<button type="button" class="tile ${k >= 0 ? "on" : ""}" data-pset="${esc(r.id)}">${k >= 0 ? `<span class="tile-badge">${k + 1}</span>` : ""}<span class="tile-ic">${mine.has(r.id) ? "📅" : "▤"}</span><span class="tile-t">${esc(r.name)}</span><span class="tile-s">${tn((r.exercises || []).length, "{n} exo", "{n} exos")}</span></button>`; }).join("")}
            </div>
            <button type="button" class="btn btn-primary btn-sm pl-pick-ok" data-pdone style="margin-top:10px;">${t("OK")}</button>
          </div>` : ""}
          <p class="muted" style="font-size:12px; margin:6px 0 0;">${tn(blockSessionCount(b), "{n} séance par semaine", "{n} séances par semaine")}</p>
          ${i > 0 ? `<button class="btn btn-sm btn-secondary" data-bcopy="${i}" style="margin-top:6px; width:auto;">${t("Copier la semaine du bloc précédent")}</button>` : ""}
        </div>`).join("");
      const total = state.blocks.reduce((n, b) => n + (b.weeks || 0), 0);
      m.querySelector("#pl-total").textContent = t("Durée totale : {n} semaine(s) (≈ {months} mois)", { n: total, months: Math.round(total / 4.345 * 10) / 10 });
      m.querySelectorAll("[data-pday]").forEach(b => b.onclick = () => {
        readBlocks();
        const [bi, dow] = b.dataset.pday.split(":").map(Number);
        pick = pick && pick[0] === bi && pick[1] === dow ? null : [bi, dow];
        draw();
      });
      m.querySelectorAll("[data-pdone]").forEach(b => b.onclick = () => { readBlocks(); pick = pick && pick[1] < 7 ? [pick[0], pick[1] + 1] : null; draw(); });
      m.querySelectorAll("[data-pset]").forEach(b => b.onclick = () => {
        readBlocks();
        const days = state.blocks[pick[0]].days || (state.blocks[pick[0]].days = {});
        // Repos : vide la journée ; une séance : l'ajoute ou la retire (plusieurs par jour possibles).
        const cur = dayIds(days[pick[1]]);
        const next = !b.dataset.pset ? [] : cur.includes(b.dataset.pset) ? cur.filter(x => x !== b.dataset.pset) : [...cur, b.dataset.pset];
        if (next.length) days[pick[1]] = packDay(next); else delete days[pick[1]];
        // Repos : jour suivant ; une séance : on reste sur le jour pour en
        // ajouter une autre (« OK » passe au jour suivant).
        if (!b.dataset.pset) pick = pick[1] < 7 ? [pick[0], pick[1] + 1] : null;
        draw();
      });
      m.querySelectorAll("[data-bdel]").forEach(b => b.onclick = () => { readBlocks(); pick = null; state.blocks.splice(+b.dataset.bdel, 1); draw(); });
      m.querySelectorAll("[data-bcopy]").forEach(b => b.onclick = () => { readBlocks(); const i = +b.dataset.bcopy; state.blocks[i].days = JSON.parse(JSON.stringify(state.blocks[i - 1].days || {})); draw(); });
      m.querySelectorAll("[data-bgoal]").forEach(btn => btn.onclick = () => {
        readBlocks();
        const [bi, k] = btn.dataset.bgoal.split(":");
        const blk = state.blocks[+bi];
        blk.goal = blk.goal === k ? "" : k;
        draw();
      });
      // Nouvelle séance créée depuis le plan : elle appartient au plan et
      // se place directement sur le jour choisi.
      m.querySelectorAll("[data-pnew]").forEach(btn => btn.onclick = async () => {
        readBlocks();
        const at = pick;
        backdrop.dataset.locked = "1"; // l'éditeur de séance se ferme sans fermer le plan
        const unlock = () => { delete backdrop.dataset.locked; window.removeEventListener("sc:modal-close", unlock); };
        window.addEventListener("sc:modal-close", unlock);
        const { openRoutineEditor } = await import("./routines.js");
        let newId = null, saved = null;
        await openRoutineEditor(null, async () => {
          if (!newId) return;
          routines.push({ id: newId, ...saved });
          mine.add(newId);
          const days = state.blocks[at[0]].days || (state.blocks[at[0]].days = {});
          days[at[1]] = packDay([...dayIds(days[at[1]]), newId]);
          draw();
        }, { save: async (st) => { saved = JSON.parse(JSON.stringify(st)); newId = await db.saveRoutine(st, null); } });
      });
      m.querySelectorAll(".pl-bweeks").forEach(inp => inp.oninput = () => { readBlocks(); m.querySelector("#pl-total").textContent = t("Durée totale : {n} semaine(s) (≈ {months} mois)", { n: totalWeeks(state), months: Math.round(totalWeeks(state) / 4.345 * 10) / 10 }); });
    };
    draw();
    m.querySelector("#pl-add-block").onclick = () => {
      readBlocks();
      const prev = state.blocks[state.blocks.length - 1];
      state.blocks.push({ name: t("Bloc {n}", { n: state.blocks.length + 1 }), weeks: 4, days: JSON.parse(JSON.stringify(prev?.days || {})) });
      draw();
    };
    m.querySelector("#pl-cancel").onclick = closeModal;
    m.querySelector("#pl-save").onclick = async (e) => {
      readBlocks();
      state.name = m.querySelector("#pl-name").value.trim().slice(0, 60);
      state.start_date = readStart() || state.start_date;
      if (!state.name) { toast(t("Donne un nom au plan")); return; }
      if (!state.blocks.some(b => blockSessionCount(b))) { toast(t("Place au moins une séance dans la semaine")); return; }
      if (totalWeeks(state) > 104) { toast(t("104 semaines maximum")); return; }
      // Plan en cours modifié : prévenir si des séances en disparaissent
      // ou si la date de début change (le suivi est recalculé).
      if (state.id) {
        const { plans: before, active: act } = await getPlans();
        const old = before.find(p => p.id === state.id);
        if (old && state.id === act) {
          const ids = (pl) => new Set((pl.blocks || []).flatMap(blockIds));
          const now = ids(state);
          const removed = [...ids(old)].filter(id => !now.has(id)).map(id => routines.find(r => r.id === id)?.name).filter(Boolean);
          const items = [
            ...removed.map(n => t("« {routine} » n'est plus dans le plan", { routine: esc(n) })),
            ...(old.start_date !== state.start_date ? [t("Nouvelle date de début : le suivi des semaines est recalculé")] : [])
          ];
          if (items.length && !await confirmDanger({
            title: t("Modifier ton plan en cours ?"),
            message: t("Ces changements touchent ton plan en cours :"),
            items, cancelLabel: t("Revenir à l'édition"), confirmLabel: t("Enregistrer quand même")
          })) return;
        }
      }
      e.target.disabled = true;
      try {
        const { plans, active } = await getPlans();
        let list = plans.slice();
        let newActive = active;
        if (state.id) list = list.map(p => p.id === state.id ? state : p);
        else {
          if (list.length >= MAX_PLANS) { toast(t("{n} plans maximum", { n: MAX_PLANS })); e.target.disabled = false; return; }
          state.id = "p" + Date.now().toString(36);
          state.created_at = new Date().toISOString();
          list.push(state);
          if (!active) newActive = state.id; // premier plan : actif d'office
        }
        await savePlans(list, newActive);
        closeModal();
        toast(t("Plan enregistré"));
        await onSaved();
      } catch (err) {
        console.error("[Skullcrusher] Plan", err);
        toast(t("Enregistrement impossible, réessaie."));
        e.target.disabled = false;
      }
    };
  });
}
