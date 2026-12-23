// ============================================================
// ONGLET SÉANCE — démarrage, log de séries, minuteur de repos
// ============================================================
import * as db from "./db.js";
import { weekSessions } from "./week-sessions.js";
import * as layoutMod from "./today-layout.js";
import { sessionTonnage } from "./sanity.js";
import { unlockAudio, playRestEnd, armLockSound, disarmLockSound, scheduleRestSound, cancelRestSound, restSoundScheduledFor, lockSoundMode } from "./sound.js";
import { toast, openModal, closeModal, fmtDateTime, debounce, fireRestEndNotification, esc, defaultSetType, confirmDanger, loadPct } from "./utils.js";
import { getExercises, getRoutines, getWorkouts, getSetsForExercise, invalidate } from "./cache.js";
import { openExerciseDetail } from "./exercise-detail.js";
import { t, tn, locale } from "./i18n.js";
import { exerciseTrend, trendBadgeHtml } from "./trend.js";
import { isCardio, setCardioMode, parseDuration, fmtDuration, solveCardio, hasCardioData } from "./cardio.js";

let currentWorkout = null; // { id, title, start_time, exercises: [...] }
let restTimerInterval = null;
let restTimerEnd = null;
let restTotalSec = 90; // durée du repos en cours (barre de progression écran verrouillé)

const LS_KEY = "skullcrusher_active_workout_id";
const LS_STATE_KEY = "skullcrusher_active_workout_state";
const LS_REST_KEY = "skullcrusher_rest_timer_end";
// Séances annulées dont la suppression a échoué (hors ligne) : réessayées.
const LS_PENDING_DEL = "skullcrusher_pending_workout_deletes";

// Séances bouclées cette semaine : même règle que le défi de la semaine
// (voir week-sessions.js).
const weekWorkouts = (workouts) => weekSessions(workouts);
function countThisWeek(workouts) {
  return weekWorkouts(workouts).counted.length;
}

function queueWorkoutDelete(id) {
  try {
    const list = JSON.parse(localStorage.getItem(LS_PENDING_DEL) || "[]");
    if (!list.includes(id)) list.push(id);
    localStorage.setItem(LS_PENDING_DEL, JSON.stringify(list));
  } catch (_) {}
}

// Nettoyage (une fois par ouverture de l'app) : suppressions en attente,
// séances ouvertes puis jamais terminées sans aucune série (plus de 12 h,
// pas la séance en cours) et séances « terminées » vides.
let cleanupDone = false;
async function cleanupAbandonedWorkouts(workouts) {
  if (cleanupDone) return 0;
  cleanupDone = true;
  let removed = 0;
  let pending = [];
  try { pending = JSON.parse(localStorage.getItem(LS_PENDING_DEL) || "[]"); } catch (_) {}
  const left = [];
  for (const id of pending) {
    try { await db.deleteWorkout(id); removed++; } catch (_) { left.push(id); }
  }
  try { localStorage.setItem(LS_PENDING_DEL, JSON.stringify(left)); } catch (_) {}
  const activeId = localStorage.getItem(LS_KEY);
  const candidates = workouts.filter(w => w.id !== activeId && !pending.includes(w.id) && (
    (!w.end_time && Date.now() - new Date(w.start_time) > 12 * 3600e3) ||
    // Terminées sans série enregistrée (avant la 0.78.02, « Terminer »
    // gardait une séance dont les valeurs n'étaient que pré-remplies).
    (w.end_time && (w.total_sets === 0 || (!w.imported_at && Date.now() - new Date(w.start_time) < 30 * 86400e3)))));
  for (const w of candidates) {
    try {
      if (await db.workoutHasSets(w.id)) continue;
      await db.deleteWorkout(w.id);
      removed++;
    } catch (e) { console.warn("[Skullcrusher] Nettoyage séance", w.id, e); }
  }
  if (removed) { invalidate("workouts", "sets"); console.log(`[Skullcrusher] ${removed} séance(s) annulée(s) ou vide(s) supprimée(s).`); }
  return removed;
}

// Détail du compteur « Cette semaine » : séances comptées, et à part les
// séances jamais terminées (ouvertes puis abandonnées) ou datées dans le
// futur, qu'on peut supprimer.
function openWeekDetail(workouts, onChanged) {
  const { now, counted, duplicates } = weekWorkouts(workouts);
  const activeId = localStorage.getItem(LS_KEY);
  const when = (w) => { const d = new Date(w.start_time); return isNaN(d) ? String(w.start_time || "?") : fmtDateTime(w.start_time); };
  // Plus de 12 h sans être terminée : pas une séance en cours sur un autre appareil.
  const unfinished = workouts.filter(w => !w.end_time && w.id !== activeId && !(Date.now() - new Date(w.start_time) < 12 * 3600e3));
  const future = workouts.filter(w => w.end_time && new Date(w.start_time) > now);
  const odd = [...unfinished, ...future];
  const row = (w) => `<div class="list-row"><div><div class="list-row-title">${esc(w.title || t("Séance"))}</div><div class="list-row-sub">${esc(when(w))}${w.total_sets ? ` · ${w.total_sets} ${t("séries")}` : ""}</div></div></div>`;
  openModal(`
    <h3>${t("Cette semaine")}</h3>
    ${counted.length ? counted.map(w => `<div data-open="${esc(w.id)}" style="cursor:pointer;">${row(w)}</div>`).join("") + `<p class="muted" style="font-size:12px; margin:4px 0 0;">${t("Touche une séance pour la voir, la modifier ou la supprimer.")}</p>` : `<p class="muted">${t("Aucune séance terminée depuis lundi.")}</p>`}
    ${duplicates.length ? `<div class="profile-section-title" style="margin-top:14px;">${t("En double ({n})", { n: duplicates.length })}</div>
      <p class="muted" style="font-size:12px; margin:0 0 4px;">${t("Même créneau qu'une autre séance (import ou ajout manuel en plus) : comptée une seule fois. Touche-la pour la voir ou la supprimer.")}</p>
      ${duplicates.map(({ w, twin }) => `<div data-dup="${esc(w.id)}" style="cursor:pointer;">${row(w).replace("</div></div></div>", ` · ${esc(t("comme « {title} »", { title: twin.title || "" }))}</div></div></div>`)}</div>`).join("")}` : ""}
    ${unfinished.length ? `<div class="profile-section-title" style="margin-top:14px;">${t("Jamais terminées ({n})", { n: unfinished.length })}</div>
      <p class="muted" style="font-size:12px; margin:0 0 4px;">${t("Ouvertes puis abandonnées : elles ne comptent pas dans « Cette semaine ».")}</p>
      ${unfinished.slice(0, 30).map(row).join("")}` : ""}
    ${future.length ? `<div class="profile-section-title" style="margin-top:14px;">${t("Datées dans le futur ({n})", { n: future.length })}</div>
      <p class="muted" style="font-size:12px; margin:0 0 4px;">${t("Souvent un import avec une date mal lue : elles ne comptent pas cette semaine.")}</p>
      ${future.slice(0, 30).map(row).join("")}` : ""}
    ${odd.length ? `<button class="btn btn-danger" id="wk-clean" style="margin-top:12px;">${t("Supprimer ces {n} séance(s)", { n: odd.length })}</button>` : ""}
    <button class="btn btn-secondary" id="wk-close" style="margin-top:8px;">${t("Fermer")}</button>
  `, (m) => {
    m.querySelector("#wk-close").onclick = closeModal;
    m.querySelectorAll("[data-dup], [data-open]").forEach(el => el.onclick = async () => {
      const id = el.dataset.dup || el.dataset.open;
      const w = duplicates.find(d => d.w.id === id)?.w || counted.find(c => c.id === id);
      if (!w) return;
      closeModal();
      (await import("./workout-detail.js")).openWorkoutDetail(w, () => { invalidate("workouts", "sets"); onChanged(); });
    });
    const clean = m.querySelector("#wk-clean");
    if (clean) clean.onclick = async () => {
      if (!await confirmDanger({
        title: t("Supprimer {n} séance(s) ?", { n: odd.length }),
        message: t("Séances jamais terminées ou datées dans le futur. Elles seront effacées définitivement, avec leurs séries."),
        cancelLabel: t("Garder"), confirmLabel: t("Supprimer définitivement")
      })) return;
      clean.disabled = true;
      let done = 0;
      for (const w of odd) { try { await db.deleteWorkout(w.id); done++; } catch (e) { console.warn("[Skullcrusher] Suppression", w.id, e); } }
      invalidate("workouts", "sets");
      closeModal();
      toast(t("{n} séance(s) supprimée(s)", { n: done }));
      onChanged();
    };
  });
}

function saveLocalState() {
  if (!currentWorkout) return;
  currentWorkout.last_activity = new Date().toISOString();
  localStorage.setItem(LS_STATE_KEY, JSON.stringify(currentWorkout));
}
// « Je continue » sur le bandeau de rappel : même heure en mémoire.
window.addEventListener("sc:workout-activity", () => { if (currentWorkout) currentWorkout.last_activity = new Date().toISOString(); });

function loadLocalState() {
  const raw = localStorage.getItem(LS_STATE_KEY);
  return raw ? JSON.parse(raw) : null;
}

export async function renderSeance(container) {
  db.loadRestPrefs().catch(() => null); // temps de repos mémorisés, en arrière-plan
  const activeId = localStorage.getItem(LS_KEY);
  if (activeId) {
    if (!currentWorkout || currentWorkout.id !== activeId) {
      currentWorkout = loadLocalState() || { id: activeId, title: t("Séance"), start_time: new Date().toISOString(), exercises: [] };
    }
    renderActiveWorkout(container);
  } else {
    await renderStartScreen(container);
  }
}

const LS_START_MODE = "skullcrusher_start_mode"; // "home" | "repmax"

// Séance demandée depuis un autre onglet (fiche d'une séance) : lancée
// dès que l'écran Aujourd'hui s'affiche.
let pendingStart = null;
export function startRoutineNow(routine) {
  if (!routine) return;
  if (localStorage.getItem(LS_KEY)) { toast(t("Termine d'abord ta séance en cours.")); return; }
  pendingStart = routine;
  try { localStorage.setItem(LS_START_MODE, "home"); } catch (_) {}
  document.querySelector('.tab-btn[data-tab="today"]')?.click();
}

// Écran Aujourd'hui sans séance en cours, tout en tuiles : objectifs du
// jour, grande tuile « séance du jour » (plan actif), séances de la
// semaine, puis 4 tuiles : séance vide, mes séances, rep max, semaine.
async function renderStartScreen(container) {
  const refreshAll = () => renderStartScreen(container);
  if (pendingStart) {
    const r = pendingStart; pendingStart = null;
    container.innerHTML = `<div class="empty-state"><span class="num">···</span>${t("Chargement")}</div>`;
    return startWorkout(r.id, r, null);
  }
  const [allRoutines, workouts, pv, planIds, plansMod] = await Promise.all([
    getRoutines(), getWorkouts(),
    import("./plans.js").then(m => m.planSessionsHtml(0)).catch(e => { console.warn("[Skullcrusher] Plan indisponible", e); return null; }),
    import("./plans.js").then(m => m.planRoutineIds()).catch(() => new Set()),
    import("./plans.js").catch(() => null)
  ]);
  if (!container.isConnected) return;
  const routines = allRoutines.filter(r => !planIds.has(r.id));
  let startMode = "home";
  try { if (localStorage.getItem(LS_START_MODE) === "repmax") startMode = "repmax"; } catch (_) {}
  const weekCount = countThisWeek(workouts);
  container.innerHTML = `
    <div class="title-row"><h1 class="section-title">${t("Aujourd'hui")}</h1><button type="button" class="today-edit" id="today-edit" aria-label="${esc(t("Modifier"))}">✎</button></div>
    <div id="start-body"></div>`;
  cleanupAbandonedWorkouts(workouts).then(n => { if (n && container.isConnected && !currentWorkout) refreshAll(); });
  const body = container.querySelector("#start-body");
  const setMode = (m) => { startMode = m; try { localStorage.setItem(LS_START_MODE, m); } catch (_) {} draw(); };

  // Séances de la semaine : plan principal puis plans en parallèle.
  const views = pv?.plan && pv.sessions ? [pv, ...(pv.parallels || [])] : (pv?.parallels || []);
  const items = views.flatMap((v, k) => (v.sessions || []).map(s => ({ s, v, par: v !== pv })));
  const todo = items.find(x => x.s.today && !x.s.done && !x.par) || items.find(x => x.s.today && !x.s.done)
    || items.find(x => x.s.overdue && !x.s.done && !x.par);
  const doneToday = !todo && items.find(x => x.s.today && x.s.done);
  const goalOf = (v) => plansMod?.BLOCK_GOALS[v?.goal];
  const startItem = (x, el) => {
    const { s, v } = x;
    if (s.done && !confirm(t("{routine} est déjà faite cette semaine. La refaire ?", { routine: s.routine.name }))) return;
    startWorkout(s.routine.id, s.routine, el, { plan_id: v.plan.id, plan_week: v.week, plan_goal: v.goal || "", plan_adapt: v.adapt || "", plan_shown_week: v.shownWeek || v.week });
  };

  const heroHtml = () => {
    if (todo) {
      const g = goalOf(todo.v);
      return `<button class="hero-tile" id="hero">
        <span class="hero-kicker">${todo.s.today ? t("Séance du jour") : t("À rattraper")}</span>
        <span class="hero-name">${esc(todo.s.routine.name)}</span>
        <span class="hero-chips">${g ? `<span>${g.icon} ${esc(t(g.label))}</span>` : ""}<span>${tn((todo.s.routine.exercises || []).length, "{n} exo", "{n} exos")}</span>${todo.v.week ? `<span>${t("Sem. {w}", { w: todo.v.week })}</span>` : ""}</span>
        <span class="hero-play">▶</span></button>`;
    }
    if (doneToday) return `<button class="hero-tile done" id="hero">
        <span class="hero-kicker">${t("Séance du jour")}</span>
        <span class="hero-name">${esc(doneToday.s.routine.name)}</span>
        <span class="hero-play">✓</span></button>`;
    if (pv?.plan) {
      const pos = pv.card?.pos;
      const kicker = pos?.status === "upcoming" ? t("Dans {n} j", { n: pos.startsIn }) : pos?.status === "done" ? t("Terminé") : t("Repos");
      return `<button class="hero-tile rest" id="hero">
        <span class="hero-kicker">${esc(pv.plan.name)}</span>
        <span class="hero-name">${kicker}</span>
        <span class="hero-play">${pos?.status === "done" ? "🎉" : "😴"}</span></button>`;
    }
    return `<button class="hero-tile empty" id="hero">
        <span class="hero-kicker">${t("Plan")}</span>
        <span class="hero-name">${t("Choisir un plan")}</span>
        <span class="hero-play">＋</span></button>`;
  };
  const weekList = items.filter(x => x !== todo && x !== doneToday);
  const weekHtml = () => weekList.length ? `
    <div class="week-tiles">${weekList.map((x, i) => {
      const { s } = x;
      const mark = s.done ? "✓" : s.overdue ? "↺" : x.par ? "⇉" : "📅";
      const day = s.done || !s.dow ? "" : new Date(2024, 0, s.dow).toLocaleDateString(locale(), { weekday: "short" });
      return `<button type="button" class="tile small ${s.done ? "done" : ""}" data-week-item="${i}">
        <span class="tile-ic">${mark}</span>
        <span class="tile-t">${esc(s.routine.name)}</span>
        <span class="tile-s">${esc(day)}</span></button>`;
    }).join("")}</div>` : "";

  const draw = () => {
    if (startMode === "repmax") {
      const eb = container.querySelector("#today-edit"); if (eb) eb.hidden = true;
      body.innerHTML = `<button class="back-tile" id="rm-back">‹ ${t("Aujourd'hui")}</button><div id="rm-body"></div>`;
      body.querySelector("#rm-back").onclick = () => setMode("home");
      return drawRepMaxTab(body.querySelector("#rm-body"));
    }
    const tl = layoutMod;
    const weekKg = weekSessions(workouts).counted.reduce((a, w) => a + sessionTonnage(w), 0);
    const parts = {
      hero: heroHtml(),
      week: weekHtml(),
      goals: `<div id="today-goals"></div>`,
      libre: `<button type="button" class="tile add small" id="start-empty"><span class="tile-ic">＋</span><span class="tile-t">${t("Libre")}</span></button>`,
      seances: `<button type="button" class="tile small" id="pick-routine"><span class="tile-ic">▤</span><span class="tile-t">${t("Séances")}</span></button>`,
      repmax: `<button type="button" class="tile small" id="go-repmax"><span class="tile-ic">🏆</span><span class="tile-t">${t("Rep max")}</span></button>`,
      semaine: `<button type="button" class="tile small" id="week-hero"><span class="tile-big">${weekCount}</span><span class="tile-t">${t("Semaine")}</span></button>`,
      volume: `<button type="button" class="tile small" id="tb-volume"><span class="tile-big">${weekKg >= 1000 ? (weekKg / 1000).toLocaleString(locale(), { maximumFractionDigits: 1 }) + "<small>t</small>" : Math.round(weekKg) + "<small>kg</small>"}</span><span class="tile-t">${t("Volume")}</span></button>`,
      plans: `<button type="button" class="tile small" id="tb-plans"><span class="tile-ic">📚</span><span class="tile-t">${t("Plans")}</span></button>`,
      calendrier: `<button type="button" class="tile small" id="tb-cal"><span class="tile-ic">📆</span><span class="tile-t">${t("Calendrier")}</span></button>`
    };
    body.innerHTML = `
      <div id="gift-inbox"></div>
      ${pv?.card?.shiftHtml ? `<div id="plan-shift-box">${pv.card.shiftHtml}</div>` : ""}
      ${tl.layoutHtml(parts)}`;
    const editBtn = container.querySelector("#today-edit");
    if (editBtn) {
      editBtn.hidden = false;
      editBtn.classList.toggle("on", tl.isEditing());
      editBtn.onclick = () => { tl.setEditing(!tl.isEditing()); draw(); };
    }
    tl.bindLayoutEditor(body, draw);
    const goTab = (tab, sub) => { if (sub) try { localStorage.setItem("skullcrusher_progress_tab", sub); } catch (_) {} document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.click(); };
    body.querySelector("#tb-volume")?.addEventListener("click", () => goTab("calendrier", "general"));
    body.querySelector("#tb-plans")?.addEventListener("click", () => goTab("plans"));
    body.querySelector("#tb-cal")?.addEventListener("click", () => goTab("calendrier", "history"));
    if (body.querySelector("#today-goals")) import("./stamps.js").then(m => m.renderTodayGoals(body.querySelector("#today-goals"))).catch(e => console.warn("[Skullcrusher] Objectifs du jour", e));
    import("./gifts.js").then(m => m.renderGiftInbox(body.querySelector("#gift-inbox"), refreshAll));
    const shiftBox = body.querySelector("#plan-shift-box");
    if (shiftBox && pv.card?.bind) pv.card.bind(shiftBox, refreshAll);
    if (body.querySelector("#hero")) body.querySelector("#hero").onclick = async (e) => {
      if (todo) return startItem(todo, e.currentTarget);
      if (doneToday) return startItem(doneToday, e.currentTarget);
      (await import("./library.js")).openBiblio("plans");
    };
    body.querySelectorAll("[data-week-item]").forEach(el => el.onclick = (e) => {
      const x = weekList[+el.dataset.weekItem];
      if (!x.s.today && !x.s.done && !x.s.overdue && !confirm(t("{routine} est prévue un autre jour. La faire maintenant ?", { routine: x.s.routine.name }))) return;
      startItem(x, e.currentTarget);
    });
    const on = (id, fn) => { const el = body.querySelector(id); if (el) el.onclick = fn; };
    on("#start-empty", (e) => startWorkout(null, null, e.currentTarget));
    on("#pick-routine", () => openRoutinePicker(routines, allRoutines.filter(r => planIds.has(r.id))));
    on("#go-repmax", () => setMode("repmax"));
    on("#week-hero", () => openWeekDetail(workouts, refreshAll));
  };
  draw();
}

// Mes séances : feuille de tuiles triées par objectif (+ séances des plans).
async function openRoutinePicker(routines, planRoutines) {
  const { routineGoal, goalInfo, tileHtml, openSheet, GOALS } = await import("./tiles.js");
  let goal = "";
  const PLAN = "__plan";
  const gOf = (r) => routineGoal(r) || "autre";
  openSheet({ icon: "📋", title: t("Mes séances") }, (m) => {
    const draw = () => {
      const present = [...new Set(routines.map(gOf))].sort((a, b) => (Object.keys(GOALS).indexOf(a) + 1 || 99) - (Object.keys(GOALS).indexOf(b) + 1 || 99));
      const list = goal === PLAN ? planRoutines : routines.filter(r => !goal || gOf(r) === goal);
      const chip = (k, label) => `<button class="gf-chip ${goal === k ? "on" : ""}" data-pk-goal="${k}">${label}</button>`;
      const showChips = present.length > 1 || planRoutines.length;
      m.querySelector("#pk-body").innerHTML = `
        ${showChips ? `<div class="goal-filter">${chip("", t("Tous"))}${present.length > 1 ? present.map(g => chip(g, `${goalInfo(g).icon} ${esc(t(goalInfo(g).label))}`)).join("") : ""}${planRoutines.length ? chip(PLAN, `📅 ${t("Plans")}`) : ""}</div>` : ""}
        <div class="pick-grid">
          <button type="button" class="tile add" id="pk-new"><span class="tile-ic">＋</span><span class="tile-t">${t("Créer")}</span></button>
          ${list.map(r => tileHtml({ attr: `data-pk="${esc(r.id)}"`, icon: goalInfo(routineGoal(r)).icon, title: r.name, sub: tn((r.exercises || []).length, "{n} exo", "{n} exos") })).join("")}
        </div>`;
      m.querySelectorAll("[data-pk-goal]").forEach(b => b.onclick = () => { goal = b.dataset.pkGoal; draw(); });
      m.querySelectorAll("[data-pk]").forEach(b => b.onclick = (e) => {
        const r = [...routines, ...planRoutines].find(x => x.id === b.dataset.pk);
        closeModal();
        startWorkout(r.id, r, null);
      });
      m.querySelector("#pk-new").onclick = async () => {
        closeModal();
        (await import("./routines.js")).openRoutineEditor(null, async () => { invalidate("routines"); renderSeance(document.getElementById("view")); });
      };
    };
    m.insertAdjacentHTML("beforeend", `<div id="pk-body"></div>`);
    draw();
  });
}

// Onglet REP MAX : méthode (directe ou Lombardi) et exercices à tester.
let rmMethod = "lombardi";
const rmPicked = new Set();
let rmQuery = "";
async function drawRepMaxTab(body) {
  const rmMod = await import("./rep-max.js");
  const [cands, maxes, library, search] = await Promise.all([
    rmMod.candidateExercises(), rmMod.getRepMaxes(),
    // Bibliothèque de l'utilisateur + exercices standards de l'app.
    Promise.all([getExercises().catch(() => []), import("./exercises-seed.js").then(m => m.EXERCISE_SEED).catch(() => [])])
      .then(([own, seed]) => [...own, ...seed.map(([name, muscle_group]) => ({ name, muscle_group }))]),
    import("./exercise-search.js").then(async m => { await m.loadAliases(); return m; }).catch(() => null)
  ]);
  // Groupe musculaire de chaque exercice connu (routines, bibliothèque).
  const groupOf = new Map();
  library.forEach(e => e?.name && !groupOf.has(e.name) && groupOf.set(e.name, e.muscle_group || ""));
  cands.forEach(c => c.group && groupOf.set(c.name, c.group));
  const extra = [...rmPicked].filter(n => !cands.some(c => c.name === n)).map(n => ({ name: n, group: groupOf.get(n) || "" }));
  const list = [...extra, ...cands];
  const allNames = [...new Set([...list.map(c => c.name), ...library.map(e => e?.name).filter(Boolean)])];
  if (!body.isConnected) return;
  body.innerHTML = `
    <div class="rm-tab">
      <div class="rm-methods">
        ${rmMod.RM_METHODS.map(m => `<button class="rm-method ${m === rmMethod ? "active" : ""}" data-rm-method="${m}">
          <b>${rmMod.methodName(m)}</b>
          <small>${m === "direct"
            ? t("Montée par paliers jusqu'à 1 seule répétition, la plus lourde possible.")
            : t("Une charge lourde soulevée le plus de fois possible (10 au plus) : RM = charge × coefficient (7 reps → × 1,23).")}</small>
        </button>`).join("")}
      </div>
      <div class="free-head">${t("Exercices à tester")} <span class="muted" id="rm-count"></span></div>
      <input id="rm-search" type="search" placeholder="🔍 ${t("Rechercher un exercice")}" autocomplete="off" value="${esc(rmQuery)}">
      <div class="rm-ex-list" id="rm-ex-list"></div>
      <button class="btn btn-secondary btn-compact" id="rm-add-ex" style="margin-top:6px;">+ ${t("Autre exercice")}</button>
      <p class="muted rm-safety">⚠️ ${t("Échauffe-toi bien, garde une technique stricte et fais-toi parer sur les mouvements lourds (développé couché, squat). Arrête la série dès que la technique se dégrade.")}</p>
      <button class="btn btn-primary" id="rm-start">${t("Lancer le test REP MAX")}</button>
    </div>`;
  const count = () => { body.querySelector("#rm-count").textContent = rmPicked.size ? `· ${rmPicked.size}` : ""; };
  const row = (name) => {
    const m = maxes[name.trim().toLowerCase()];
    return `<label class="rm-ex"><input type="checkbox" data-rm-ex="${esc(name)}" ${rmPicked.has(name) ? "checked" : ""}>
      <span class="rm-ex-name">${esc(name)}</span>
      <span class="muted rm-ex-cur">${m ? t("RM {kg} kg", { kg: esc(m.rm) }) : ""}</span></label>`;
  };
  // Liste : exercices des routines (et cochés) ; en recherche, toute la
  // bibliothèque (noms français ou anglais, sans accents), cochés en tête.
  const listEl = body.querySelector("#rm-ex-list");
  const drawList = () => {
    const q = rmQuery.trim();
    let names;
    if (q.length >= 2 && search) names = search.searchExercises(q, allNames, 40).map(x => x.name);
    else if (q.length >= 2) names = allNames.filter(n => n.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
    else names = list.map(c => c.name);
    // Exercices cochés toujours visibles, en tête.
    names = [...[...rmPicked].filter(n => !names.includes(n)), ...names];
    listEl.innerHTML = names.length ? names.map(row).join("")
      : q.length >= 2 ? `<p class="muted">${t("Aucun exercice trouvé.")}</p><button class="btn btn-secondary btn-compact" id="rm-use-q">+ ${t("Tester « {name} »", { name: esc(q.slice(0, 80)) })}</button>`
      : `<p class="muted">${t("Aucun exercice dans tes routines : cherche-le ci-dessus.")}</p>`;
    listEl.querySelectorAll("[data-rm-ex]").forEach(c => c.onchange = () => { if (c.checked) rmPicked.add(c.dataset.rmEx); else rmPicked.delete(c.dataset.rmEx); count(); });
    const useQ = listEl.querySelector("#rm-use-q");
    if (useQ) useQ.onclick = () => { rmPicked.add(q.slice(0, 80)); rmQuery = ""; drawRepMaxTab(body); };
  };
  const searchEl = body.querySelector("#rm-search");
  searchEl.oninput = () => { rmQuery = searchEl.value; drawList(); };
  drawList();
  body.querySelectorAll("[data-rm-method]").forEach(b => b.onclick = () => {
    rmMethod = b.dataset.rmMethod;
    body.querySelectorAll("[data-rm-method]").forEach(x => x.classList.toggle("active", x === b));
  });
  body.querySelector("#rm-add-ex").onclick = async () => {
    const { openExercisePicker } = await import("./exercise-picker.js");
    let redraw = null;
    await openExercisePicker({ onAdd: (name, group, existing) => {
      rmPicked.add(existing ? existing.name : name);
      clearTimeout(redraw); redraw = setTimeout(() => drawRepMaxTab(body), 0);
    } });
  };
  body.querySelector("#rm-start").onclick = (e) => {
    if (!rmPicked.size) { toast(t("Coche au moins un exercice à tester.")); return; }
    rmQuery = "";
    startRepMaxWorkout(rmMethod, [...rmPicked].map(n => ({ name: n, group: groupOf.get(n) || "" })), e.currentTarget);
  };
  count();
}

// Séance de test REP MAX : séries proposées d'après la RM connue
// (échauffement progressif, puis la ou les séries de test).
async function startRepMaxWorkout(method, exercises, triggerEl) {
  if (triggerEl.dataset.busy) return;
  triggerEl.dataset.busy = "1"; triggerEl.style.opacity = "0.6";
  try {
    const rmMod = await import("./rep-max.js");
    const now = new Date();
    const title = t("REP MAX · {method}", { method: method === "direct" ? t("directe") : "Lombardi" });
    const id = await withTimeout(db.createWorkout({ title, start_time: now.toISOString(), extra: { rm_test: true, rm_method: method } }), 15000, t("Création de la séance"));
    await db.loadRestPrefs().catch(() => null);
    const refs = await Promise.all(exercises.map(async c => rmMod.referenceRm(c.name, await getSetsForExercise(c.name, { ignoreScope: true }).catch(() => []))));
    currentWorkout = {
      id, title, start_time: now.toISOString(), routine_id: null, rm_test: true, rm_method: method,

      exercises: exercises.map((c, i) => ({
        exercise_title: c.name, muscle_group: c.group || "Autre",
        reps_target: "", target_sets: 0, target_kg: null,
        cue: rmMod.testCue(method),
        unilateral: db.isUnilateral(c.name),
        rest_timer_seconds: method === "direct" ? 240 : 180,
        sets: rmMod.testSets(method, c.name, refs[i]?.rm).map((s, j) => ({ id: null, set_index: j + 1, set_type: s.set_type, weight_kg: s.weight_kg, reps: s.reps, done: false }))
      }))
    };
    rmPicked.clear();
    localStorage.setItem(LS_KEY, id);
    saveLocalState();
    await renderSeance(document.getElementById("view"));
  } catch (err) {
    console.error("Erreur démarrage test REP MAX", err);
    toast(err.message || t("Impossible de démarrer la séance"));
    delete triggerEl.dataset.busy; triggerEl.style.opacity = "";
  }
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(t("{label} n'a pas répondu (délai dépassé). Vérifie ta connexion ou désactive un éventuel bloqueur de contenu pour ce site.", { label }))), ms))
  ]);
}

async function startWorkout(routineId, routine = null, triggerEl = null, planInfo = null) {
  if (triggerEl) {
    if (triggerEl.dataset.busy) return; // évite le double-tap
    triggerEl.dataset.busy = "1";
    triggerEl.style.opacity = "0.6";
  }
  try {
    const now = new Date();
    const title = routine ? routine.name : t("Séance du {date}", { date: now.toLocaleDateString(locale()) });
    // Routine et plan d'origine : suivi du plan d'entraînement.
    const { plan_shown_week: shownWeek, ...planFields } = planInfo || {};
    const extra = { routine_id: routine?.id || null, ...planFields };
    // Objectif de la semaine qui adapte la séance (force, hypertrophie…).
    const plansMod = planInfo?.plan_adapt ? await import("./plans.js").catch(() => null) : null;
    const adapt = plansMod?.GOAL_RULES[planInfo.plan_adapt] ? planInfo.plan_adapt : "";
    const id = await withTimeout(db.createWorkout({ title, start_time: now.toISOString(), extra }), 15000, t("Création de la séance"));

    const baseExercises = routine?.exercises || [];
    const routineExercises = adapt ? baseExercises.map(e => plansMod.adaptExercise(e, adapt)) : baseExercises;
    await db.loadRestPrefs().catch(() => null);
    const plans = await Promise.all(routineExercises.map(ex => plannerFor(ex.exercise_name, ex.adapted ? null : (ex.target_kg ?? null)).catch(() => ({ last: [], planner: null }))));

    currentWorkout = {
      id, title, start_time: now.toISOString(), routine_id: routine?.id || null,
      plan_week: shownWeek || planInfo?.plan_week || null, plan_goal: planInfo?.plan_goal || "", // objectif de la semaine du plan
      plan_adapt: adapt, // séance adaptée à cet objectif (séries, reps, repos, charges)
      exercises: routineExercises.map((ex, i) => {
        const { last: lastSets, planner } = plans[i];
        const targetCount = ex.target_sets || 3;
        const goal = targetRepsOf(ex.reps_target);
        // Charge : plan > progression acceptée > RM (Lombardi) > dernière séance.
        const kgAt = (j) => ex.adapted ? adaptedKg(ex, baseExercises[i], planner, lastSets, goal)
          : planner ? planner.kgAt(j, goal ?? lastSets[j]?.reps) : (ex.target_kg ?? lastSets[j]?.weight_kg ?? null);
        // Cardio (distance / temps) : objectifs de la routine, sinon la dernière séance.
        if (isCardio(ex.exercise_name)) {
          const n = Number(ex.target_sets) || lastSets.length || 1;
          const tgt = { distance_km: ex.target_distance_km || null, duration_seconds: ex.target_duration_min ? ex.target_duration_min * 60 : null, speed_kmh: ex.target_speed_kmh || null };
          const hasTarget = tgt.distance_km || tgt.duration_seconds || tgt.speed_kmh;
          return {
            exercise_title: ex.exercise_name, muscle_group: ex.muscle_group || "Cardio", cardio: true,
            reps_target: "", target_sets: n, target_kg: null, cue: ex.cue || "", unilateral: false,
            rest_timer_seconds: restSecondsFor(ex.exercise_name, ex.rest_seconds),
            sets: Array.from({ length: n }, (_, j) => {
              const src = hasTarget ? tgt : { distance_km: lastSets[j]?.distance_km || null, duration_seconds: lastSets[j]?.duration_seconds || null, speed_kmh: lastSets[j]?.speed_kmh || null };
              return { ...solveCardio({ id: null, set_index: j + 1, set_type: "normal", weight_kg: null, reps: null, ...src }), done: false };
            })
          };
        }
        const sets = Array.from({ length: targetCount }, (_, j) => ({
          id: null, set_index: j + 1, set_type: defaultSetType(),
          // Charge calculée (RM, progression) : reps visées ; sinon celles de la dernière séance.
          weight_kg: kgAt(j), reps: ((ex.adapted || ["rm", "progression"].includes(planner?.source)) && goal) ? goal : (lastSets[j]?.reps ?? null),
          target_reps: ex.reps_target || "", done: false
        }));
        return {
          exercise_title: ex.exercise_name,
          muscle_group: ex.muscle_group || "Autre",
          reps_target: ex.reps_target || "", target_sets: ex.target_sets || 0, target_kg: ex.target_kg ?? null,
          cue: ex.cue || "", // consigne courte venue de l'import du plan
          unilateral: db.isUnilateral(ex.exercise_name), // reps par côté
          // Semaine adaptée : repos de l'objectif (force 3 min, hypertrophie 1 min 30…).
          rest_timer_seconds: ex.adapted && ex.rest_seconds ? ex.rest_seconds : restSecondsFor(ex.exercise_name, ex.rest_seconds),
          sets
        };
      })
    };
    localStorage.setItem(LS_KEY, id);
    saveLocalState();
    await renderSeance(document.getElementById("view"));
  } catch (err) {
    console.error("Erreur démarrage séance", err);
    toast(err.message || t("Impossible de démarrer la séance"));
    if (triggerEl) { delete triggerEl.dataset.busy; triggerEl.style.opacity = ""; }
  }
}

// Chronomètre général de la séance (depuis le début), mis à jour chaque
// seconde tant que l'écran de la séance est affiché.
let clockInterval = null;
function startWorkoutClock(el) {
  clearInterval(clockInterval);
  if (!el || !currentWorkout) return;
  const tick = () => {
    if (!el.isConnected || !currentWorkout) { clearInterval(clockInterval); return; }
    const sec = Math.max(0, Math.floor((Date.now() - new Date(currentWorkout.start_time)) / 1000));
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, ss = String(sec % 60).padStart(2, "0");
    el.textContent = h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  };
  tick();
  clockInterval = setInterval(tick, 1000);
}

function renderActiveWorkout(container) {
  container.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:4px;">
      <h1 class="section-title" style="margin-bottom:0; min-width:0;">${esc(currentWorkout.title)}</h1>
      <div class="workout-clock" id="workout-clock" title="${t("Durée de la séance")}">⏱ <span>0:00</span></div>
    </div>
    <div class="workout-subline">
      <p class="muted" style="margin:0;">${t("Débutée à {time}", { time: fmtDateTime(currentWorkout.start_time) })}</p>
    </div>
    ${currentWorkout.plan_goal ? `<div class="plan-goal workout-goal" id="workout-goal"></div>` : ""}
    <div id="exercise-list"></div>
    <button class="btn btn-secondary btn-compact" id="add-exercise" style="margin-top:6px;">+ ${t("Ajouter un exercice")}</button>
    <div style="height:12px"></div>
    <button class="btn btn-primary" id="finish-workout">${currentWorkout.rm_test ? t("Terminer le test et calculer mes RM") : t("Terminer la séance")}</button>
    <div style="text-align:center; margin-top:10px;">
      <button class="btn btn-danger btn-sm" id="cancel-workout">${t("Annuler la séance")}</button>
    </div>
  `;
  startWorkoutClock(container.querySelector("#workout-clock span"));
  renderExerciseList(container.querySelector("#exercise-list"));
  // Objectif de la semaine du plan (hypertrophie, force…), rappelé en séance.
  const goalEl = container.querySelector("#workout-goal");
  if (goalEl) import("./plans.js").then(m => {
    const g = m.BLOCK_GOALS[currentWorkout?.plan_goal];
    if (!g || !goalEl.isConnected) { goalEl?.remove(); return; }
    goalEl.innerHTML = `${currentWorkout.plan_week ? `<b>${t("Semaine {n}", { n: currentWorkout.plan_week })}</b> · ` : ""}${m.blockGoalHtml({ goal: currentWorkout.plan_goal }, { hint: !m.GOAL_RULES[currentWorkout.plan_adapt] })}${m.GOAL_RULES[currentWorkout.plan_adapt] ? ` <span class="goal-hint">${esc(t("Séances adaptées : {rule}", { rule: t(m.GOAL_RULES[currentWorkout.plan_adapt].text) }))}</span>` : ""}`;
  }).catch(() => goalEl.remove());
  container.querySelector("#add-exercise").onclick = () => openAddExerciseModal();
  container.querySelector("#finish-workout").onclick = finishWorkout;
  container.querySelector("#cancel-workout").onclick = cancelWorkout;
  resumeRestTimerIfAny();
}

// Une série a-t-elle été saisie ou enregistrée (à confirmer avant suppression) ?
const setHasData = (s) => !!s.id || s.weight_kg != null || s.reps != null || hasCardioData(s);
// Exercice de cardio en distance / temps (course, marche, rando, vélo…).
const cardioOf = (ex) => ex.cardio ?? isCardio(ex.exercise_title);

// Sauvegardes en cours par série (pas stockées dans l'état local sérialisé).
const pendingSaves = new WeakMap();

// Redessine la liste en gardant la position de défilement et le champ en
// cours de saisie (sinon, sur iPhone, l'écran saute et le clavier se ferme).
function renderExerciseList(el) {
  const view = document.getElementById("view");
  const top = view ? view.scrollTop : 0;
  const active = document.activeElement;
  const activeRow = active && el.contains(active) ? active.closest(".set-row") : null;
  const focusSel = activeRow && active.classList.length
    ? `.set-row[data-ex="${activeRow.dataset.ex}"][data-set="${activeRow.dataset.set}"] .${active.classList[0]}` : null;
  drawExerciseList(el);
  if (view) view.scrollTop = top;
  if (focusSel) el.querySelector(focusSel)?.focus({ preventScroll: true });
}

// Tendance sur un mois de chaque exercice (▲ progression, ▬ stagnation,
// ▼ régression), calculée sur l'historique sans la séance en cours.
const trendResults = new Map(); // "idSéance|exercice" → tendance (ou null)
const trendLoading = new Set();
const trendKey = (name) => `${currentWorkout?.id}|${name}`;
function trendCached(name) {
  return trendResults.has(trendKey(name)) ? trendBadgeHtml(trendResults.get(trendKey(name))) : "";
}
function fillTrends(el) {
  if (!currentWorkout) return;
  currentWorkout.exercises.forEach(ex => {
    const key = trendKey(ex.exercise_title);
    if (trendResults.has(key) || trendLoading.has(key)) return;
    trendLoading.add(key);
    getSetsForExercise(ex.exercise_title)
      .then(sets => trendResults.set(key, exerciseTrend(sets, { excludeWorkoutId: currentWorkout?.id })))
      .catch(() => trendResults.set(key, null))
      .finally(() => {
        trendLoading.delete(key);
        el.querySelectorAll("[data-trend-ex]").forEach(span => {
          const e = currentWorkout?.exercises[+span.dataset.trendEx];
          if (e && trendKey(e.exercise_title) === key) span.innerHTML = trendCached(e.exercise_title);
        });
      });
  });
}

// Garde-fou des charges : aberrante (ex. 6659 kg) → effacée, à corriger ;
// plus du double du record → confirmation (faute de frappe probable).
async function checkKgInput(ex, set, input) {
  const kg = set.weight_kg;
  if (!(kg > 0) || set.kg_ok === kg) return;
  const { kgWarning } = await import("./sanity.js");
  const history = await getSetsForExercise(ex.exercise_title, { ignoreScope: true }).catch(() => []);
  const best = Math.max(0, ...history.filter(s => s.workout_id !== currentWorkout?.id).map(s => Number(s.weight_kg) || 0));
  const warn = kgWarning(ex.exercise_title, kg, best);
  if (!warn) return;
  const clear = () => { input.value = ""; input.dispatchEvent(new Event("input")); setTimeout(() => input.focus(), 50); };
  if (warn === "absurd") clear();
  openModal(`
    <h3>⚠️ ${t("Charge incohérente")}</h3>
    <p>${warn === "absurd"
      ? t("{kg} kg sur « {name} », ce n'est pas possible : sûrement une faute de frappe. La charge a été effacée, saisis la bonne.", { kg: esc(String(kg).replace(".", ",")), name: esc(ex.exercise_title) })
      : t("{kg} kg sur « {name} » : plus du double de ton record ({best} kg). Faute de frappe ?", { kg: esc(String(kg).replace(".", ",")), name: esc(ex.exercise_title), best: esc(String(best).replace(".", ",")) })}</p>
    <button class="btn btn-primary" id="kg-fix">${t("Corriger la charge")}</button>
    ${warn === "jump" ? `<button class="btn btn-secondary" id="kg-ok" style="margin-top:8px;">${t("C'est bien ça")}</button>` : ""}
  `, (m) => {
    m.querySelector("#kg-fix").onclick = () => { closeModal(); if (warn === "jump") clear(); else setTimeout(() => input.focus(), 50); };
    const ok = m.querySelector("#kg-ok");
    if (ok) ok.onclick = () => { set.kg_ok = kg; closeModal(); };
  });
}

function drawExerciseList(el) {
  const count = currentWorkout.exercises.length;
  el.innerHTML = currentWorkout.exercises.map((ex, exIdx) => `
    <div class="exercise-block">
      <div class="exercise-head">
        <div class="exercise-title-wrap">
          <h3 class="exercise-name exercise-name-link" data-ex-detail="${exIdx}" role="button" tabindex="0">${esc(ex.exercise_title)} <span class="ex-trend" data-trend-ex="${exIdx}">${trendCached(ex.exercise_title)}</span></h3>
          ${ex.cue ? `<div class="ex-cue">🎯 ${esc(ex.cue)}</div>` : ""}
        </div>
        <div class="exercise-tools">
          <button class="ex-tool cardio-tool ${cardioOf(ex) ? "active" : ""}" data-cardio="${exIdx}" title="${t("Cardio : distance, temps et vitesse au lieu de kg × reps")}" aria-pressed="${cardioOf(ex)}">🏃</button>
          ${cardioOf(ex) ? "" : `<button class="ex-tool uni-tool ${ex.unilateral ? "active" : ""}" data-uni="${exIdx}" title="${t("Unilatéral : reps par côté (bras ou jambe)")}" aria-pressed="${!!ex.unilateral}">G|D</button>`}
          <button class="rest-chip" data-rest="${exIdx}" title="${t("Temps de repos")}">⏱ ${fmtRest(ex.rest_timer_seconds || 90)}</button>
          <button class="ex-tool" data-move-up="${exIdx}" title="${t("Monter")}" ${exIdx === 0 ? "disabled" : ""}>↑</button>
          <button class="ex-tool" data-move-down="${exIdx}" title="${t("Descendre")}" ${exIdx === count - 1 ? "disabled" : ""}>↓</button>
          <button class="ex-tool ex-tool-danger" data-remove-ex="${exIdx}" title="${t("Retirer l'exercice")}">✕</button>
        </div>
      </div>
      ${cardioOf(ex) ? `<div class="set-header cardio">
        <div>#</div><div>km</div><div>${t("temps")}</div><div>km/h</div><div></div><div></div>
      </div>` : `<div class="set-header">
        <div>#</div><div>${ex.unilateral ? t("kg/côté") : "kg"}</div><div>${ex.unilateral ? t("reps/côté") : t("reps")}</div><div>${t("type")}</div><div></div><div></div>
      </div>`}
      ${ex.sets.map((s, sIdx) => cardioOf(ex) ? cardioRowHtml(s, exIdx, sIdx) : setRowHtml(s, exIdx, sIdx)).join("")}
      <button class="add-set-btn" data-add-set="${exIdx}">＋ ${t("Ajouter une série")}</button>
    </div>
  `).join("") || `<div class="empty-state"><span class="num">＋</span>${t("Ajoute un premier exercice pour commencer.")}</div>`;
  fillTrends(el);

  el.querySelectorAll("[data-ex-detail]").forEach(h => {
    h.onclick = () => {
      const ex = currentWorkout.exercises[parseInt(h.dataset.exDetail, 10)];
      openExerciseDetail(ex.exercise_title, ex.muscle_group);
    };
  });

  el.querySelectorAll("[data-rest]").forEach(btn => {
    btn.onclick = () => openRestPicker(parseInt(btn.dataset.rest, 10));
  });
  el.querySelectorAll("[data-cardio]").forEach(btn => {
    btn.onclick = () => {
      const ex = currentWorkout.exercises[parseInt(btn.dataset.cardio, 10)];
      ex.cardio = !cardioOf(ex);
      setCardioMode(ex.exercise_title, ex.cardio); // mémorisé pour les prochaines séances
      saveLocalState();
      renderExerciseList(el);
      toast(ex.cardio ? t("{exercise} : distance, temps et vitesse", { exercise: ex.exercise_title }) : t("{exercise} : kg × reps", { exercise: ex.exercise_title }));
    };
  });
  el.querySelectorAll("[data-uni]").forEach(btn => {
    btn.onclick = () => toggleUnilateral(currentWorkout.exercises[parseInt(btn.dataset.uni, 10)], el);
  });

  const moveExercise = (from, to) => {
    const list = currentWorkout.exercises;
    if (to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    saveLocalState();
    renderExerciseList(el);
  };
  el.querySelectorAll("[data-move-up]").forEach(btn => {
    btn.onclick = () => { const i = parseInt(btn.dataset.moveUp, 10); moveExercise(i, i - 1); };
  });
  el.querySelectorAll("[data-move-down]").forEach(btn => {
    btn.onclick = () => { const i = parseInt(btn.dataset.moveDown, 10); moveExercise(i, i + 1); };
  });
  el.querySelectorAll("[data-remove-ex]").forEach(btn => {
    btn.onclick = () => removeExercise(parseInt(btn.dataset.removeEx, 10), el);
  });
  el.querySelectorAll("[data-del-set]").forEach(btn => {
    const [exIdx, sIdx] = btn.dataset.delSet.split(":").map(n => parseInt(n, 10));
    btn.onclick = () => deleteSetAt(exIdx, sIdx, el);
  });

  el.querySelectorAll("[data-add-set]").forEach(btn => {
    btn.onclick = () => {
      const exIdx = parseInt(btn.dataset.addSet, 10);
      const ex = currentWorkout.exercises[exIdx];
      ex.sets.push({ id: null, set_index: ex.sets.length + 1, set_type: cardioOf(ex) ? "normal" : defaultSetType(), weight_kg: null, reps: null, done: false });
      saveLocalState();
      renderExerciseList(el);
    };
  });

  el.querySelectorAll(".set-row").forEach(row => {
    const exIdx = parseInt(row.dataset.ex, 10);
    const sIdx = parseInt(row.dataset.set, 10);
    // On garde l'objet exercice (pas son index) : l'ordre peut changer
    // pendant qu'une sauvegarde différée est en attente.
    const ex = currentWorkout.exercises[exIdx];
    const set = ex.sets[sIdx];

    const kgInput = row.querySelector(".input-kg");
    const repsInput = row.querySelector(".input-reps");
    const badge = row.querySelector(".set-type-badge");
    const check = row.querySelector(".set-done-check");
    const cardio = row.classList.contains("cardio");

    const doSave = async () => {
      // Série ou exercice supprimé entre-temps : rien à écrire.
      if (!currentWorkout || !currentWorkout.exercises.includes(ex) || !ex.sets.includes(set)) return;
      // Série vidée : si elle est déjà enregistrée, on enregistre le vide.
      if (set.weight_kg == null && set.reps == null && !hasCardioData(set) && !set.id) return;
      set.logged_at = set.logged_at || new Date().toISOString(); // durée réelle de séance (calories)
      const payload = {
        exercise_title: ex.exercise_title, set_index: set.set_index, set_type: set.set_type,
        weight_kg: set.weight_kg, reps: set.reps, unilateral: !!ex.unilateral, superset_id: null, exercise_notes: "",
        distance_km: set.distance_km ?? null, duration_seconds: set.duration_seconds ?? null, rpe: set.rpe ?? null,
        ...(cardio ? { speed_kmh: set.speed_kmh ?? null, cardio: true } : {}),
        workout_start_time: currentWorkout.start_time, logged_at: set.logged_at,
        exercise_index: Math.max(0, currentWorkout.exercises.indexOf(ex)),
        ...(currentWorkout.rm_test ? { rm_test: true } : {}) // test REP MAX : hors stats
      };
      if (set.id) await db.updateSet(currentWorkout.id, set.id, payload);
      else {
        const workoutId = currentWorkout.id;
        const newId = await db.addSet(workoutId, payload);
        // Supprimée pendant l'écriture : on retire le document tout juste créé.
        if (!currentWorkout || !ex.sets.includes(set)) { db.deleteSet(workoutId, newId).catch(() => null); return; }
        set.id = newId;
      }
      saveLocalState();
    };
    // Une seule écriture à la fois par série : évite de créer deux fois la
    // même série si deux sauvegardes partent avant que la première ait un id.
    const savePersist = () => {
      const next = (pendingSaves.get(set) || Promise.resolve()).catch(() => null).then(doSave);
      pendingSaves.set(set, next);
      return next;
    };
    const persist = debounce(savePersist, 500);

    if (cardio) {
      // Distance, temps, vitesse : la valeur manquante est calculée.
      const kmIn = row.querySelector(".input-km"), timeIn = row.querySelector(".input-time"), spIn = row.querySelector(".input-speed");
      const num = (v) => { const n = parseFloat(String(v).replace(",", ".")); return n > 0 ? n : null; };
      const apply = (field, value, autoName) => {
        set[field] = value;
        if (set.cardio_auto === autoName) set.cardio_auto = null; // saisie à la main
        // Une valeur calculée suit les deux autres.
        // Les trois saisies à la main : on recalcule la vitesse (ou le temps si
        // c'est la vitesse qu'on vient de changer).
        if (!set.cardio_auto && set.distance_km > 0 && set.duration_seconds > 0 && set.speed_kmh > 0) set.cardio_auto = autoName === "speed" ? "time" : "speed";
        if (set.cardio_auto) { if (set.cardio_auto === "speed") set.speed_kmh = null; if (set.cardio_auto === "time") set.duration_seconds = null; if (set.cardio_auto === "distance") set.distance_km = null; }
        Object.assign(set, solveCardio(set));
        set.touched = true;
        kmIn.value = set.distance_km ?? ""; timeIn.value = set.duration_seconds ? fmtDuration(set.duration_seconds) : ""; spIn.value = set.speed_kmh ?? "";
        [["distance", kmIn], ["time", timeIn], ["speed", spIn]].forEach(([n, inp]) => inp.classList.toggle("auto", set.cardio_auto === n));
        persist();
      };
      kmIn.onchange = () => apply("distance_km", num(kmIn.value), "distance");
      timeIn.onchange = () => apply("duration_seconds", parseDuration(timeIn.value), "time");
      spIn.onchange = () => apply("speed_kmh", num(spIn.value), "speed");
    }
    if (kgInput) kgInput.oninput = () => {
      set.weight_kg = kgInput.value ? parseFloat(kgInput.value) : null;
      set.auto_kg = false;
      set.touched = true;
      persist();
      if (sIdx === 0) propagateFirstKg(el, exIdx, ex);
    };
    // Charge incohérente (faute de frappe) : vérifiée à la fin de la saisie.
    if (kgInput) kgInput.addEventListener("change", () => checkKgInput(ex, set, kgInput));
    if (repsInput) repsInput.oninput = () => { set.reps = repsInput.value ? parseInt(repsInput.value, 10) : null; set.touched = true; persist(); };

    // Type de série : choix direct (normale, échauffement, dégressive, échec).
    if (badge) badge.onclick = () => showTypePicker(row, set, persist);

    check.onclick = async () => {
      unlockAudio();
      set.done = !set.done;
      // Valeurs pré-remplies (depuis l'historique) jamais encore sauvegardées
      // (aucune saisie n'a déclenché persist) : on force l'écriture ici.
      if (set.done && !set.id && (set.weight_kg != null || set.reps != null || hasCardioData(set))) {
        await savePersist();
      }
      if (set.done && set.weight_kg != null && set.reps != null && !cardio) {
        const next = nextSetInfo();
        startRestTimer(ex.rest_timer_seconds || 90, next ? `${next.exercise} · ${setLine(next)}` : t("Dernière série faite : termine la séance !"));
        if (askRpe() && set.set_type !== "warmup") showRpePicker(row, set, savePersist);
      }
      if (!set.done) row.nextElementSibling?.classList.contains("rpe-picker") && row.nextElementSibling.remove();
      saveLocalState();
      check.classList.toggle("checked", set.done);
    };
    // Toucher le numéro de la série : (re)donner son RPE.
    row.querySelector(".set-index").onclick = () => showRpePicker(row, set, savePersist);
  });
}

// ---------- RPE (effort ressenti, échelle de Borg modifiée) ----------
// 10 = échec, 9 = encore 1 rep possible, 8 = encore 2, 7 = encore 3…
const LS_ASK_RPE = "skullcrusher_ask_rpe";
export function askRpe() {
  try { return localStorage.getItem(LS_ASK_RPE) !== "0"; } catch (_) { return true; }
}
export function setAskRpe(on) {
  try { localStorage.setItem(LS_ASK_RPE, on ? "1" : "0"); } catch (_) {}
}
const RPE_VALUES = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10];

function showRpePicker(row, set, savePersist) {
  document.querySelectorAll(".rpe-picker").forEach(p => p.remove());
  const picker = document.createElement("div");
  picker.className = "rpe-picker";
  picker.innerHTML = `
    <span class="muted" title="${t("10 = échec, 9 = encore 1 rep possible, 8 = encore 2…")}">${t("RPE ?")}</span>
    ${RPE_VALUES.map(v => `<button data-rpe="${v}" class="${set.rpe === v ? "active" : ""}">${String(v).replace(".", ",")}</button>`).join("")}
    <button data-rpe="" class="rpe-skip" title="${t("Passer")}">✕</button>`;
  row.after(picker);
  picker.querySelectorAll("[data-rpe]").forEach(b => b.onclick = () => {
    if (b.dataset.rpe) {
      set.rpe = parseFloat(b.dataset.rpe);
      row.querySelector(".set-index").innerHTML = `${set.set_index}<small class="rpe-tag">@${String(set.rpe).replace(".", ",")}</small>`;
      // RPE 10 = échec : la série passe directement en « échec ».
      if (set.rpe === 10) setSetType(row, set, "failure");
      else if (set.set_type === "failure") setSetType(row, set, "normal");
      savePersist();
      saveLocalState();
    }
    picker.remove();
  });
}

// i18n-keys: "échauf.", "drop", "échec"
const SET_TYPES = [["normal", "—"], ["warmup", "échauf."], ["dropset", "drop"], ["failure", "échec"]];
function setSetType(row, set, type) {
  set.set_type = type;
  const badge = row.querySelector(".set-type-badge");
  if (badge) {
    badge.className = `set-type-badge ${type}`;
    badge.textContent = t(SET_TYPES.find(([k]) => k === type)[1]);
  }
}

// Choix du type d'une série sous la ligne (sans redessiner la liste).
function showTypePicker(row, set, persist) {
  const open = row.nextElementSibling?.classList.contains("type-picker");
  document.querySelectorAll(".type-picker, .rpe-picker").forEach(p => p.remove());
  if (open) return;
  const picker = document.createElement("div");
  picker.className = "rpe-picker type-picker";
  picker.innerHTML = `<span class="muted">${t("Type")}</span>` + SET_TYPES.map(([k, label]) =>
    `<button data-stype="${k}" class="${set.set_type === k ? "active" : ""} ${k === "failure" ? "type-failure" : ""}">${k === "failure" ? "💀 " : ""}${k === "normal" ? t("Normale") : t(label)}</button>`).join("");
  row.after(picker);
  picker.querySelectorAll("[data-stype]").forEach(b => b.onclick = () => {
    setSetType(row, set, b.dataset.stype);
    persist();
    saveLocalState();
    picker.remove();
  });
}

// Poids saisi sur la 1re série : recopié sur les séries suivantes encore
// vides (ou déjà recopiées), sans toucher à celles pré-remplies depuis
// l'historique, saisies à la main, validées ou déjà enregistrées.
function propagateFirstKg(el, exIdx, ex) {
  const kg = ex.sets[0]?.weight_kg ?? null;
  ex.sets.forEach((s, i) => {
    if (i === 0 || s.done || s.id) return;
    if (s.weight_kg != null && !s.auto_kg) return;
    s.weight_kg = kg;
    s.auto_kg = kg != null;
    const input = el.querySelector(`.set-row[data-ex="${exIdx}"][data-set="${i}"] .input-kg`);
    if (input) input.value = kg ?? "";
  });
  saveLocalState();
}

// Ligne cardio : distance (km), temps total, vitesse (km/h).
function cardioRowHtml(s, exIdx, sIdx) {
  const a = s.cardio_auto;
  return `
    <div class="set-row cardio" data-ex="${exIdx}" data-set="${sIdx}">
      <div class="set-index">${s.set_index}</div>
      <input class="input-km ${a === "distance" ? "auto" : ""}" type="text" inputmode="decimal" placeholder="${s.target_km || "km"}" value="${s.distance_km ?? ""}">
      <input class="input-time ${a === "time" ? "auto" : ""}" type="text" inputmode="numeric" placeholder="${s.target_time || t("mm:ss")}" value="${s.duration_seconds ? fmtDuration(s.duration_seconds) : ""}">
      <input class="input-speed ${a === "speed" ? "auto" : ""}" type="text" inputmode="decimal" placeholder="${s.target_speed || "km/h"}" value="${s.speed_kmh ?? ""}">
      <button class="set-done-check ${s.done ? "checked" : ""}">✓</button>
      <button class="set-del" data-del-set="${exIdx}:${sIdx}" title="${t("Supprimer la série")}">✕</button>
    </div>
  `;
}

function setRowHtml(s, exIdx, sIdx) {
  const badgeLabel = t({ normal: "—", warmup: "échauf.", dropset: "drop", failure: "échec" }[s.set_type]);
  return `
    <div class="set-row" data-ex="${exIdx}" data-set="${sIdx}">
      <div class="set-index" title="${t("RPE ?")}">${s.set_index}${s.rpe ? `<small class="rpe-tag">@${String(s.rpe).replace(".", ",")}</small>` : ""}</div>
      <input class="input-kg" type="number" inputmode="decimal" step="0.5" placeholder="${s.target_reps ? "" : "kg"}" value="${s.weight_kg ?? ""}">
      <input class="input-reps" type="number" inputmode="numeric" placeholder="${s.target_reps || "reps"}" value="${s.reps ?? ""}">
      <div class="set-type-badge ${s.set_type}">${badgeLabel}</div>
      <button class="set-done-check ${s.done ? "checked" : ""}">✓</button>
      <button class="set-del" data-del-set="${exIdx}:${sIdx}" title="${t("Supprimer la série")}">✕</button>
    </div>
  `;
}

// Supprime une série de la séance (et de Firestore si elle y est déjà),
// puis renumérote les suivantes.
async function deleteSetAt(exIdx, sIdx, el) {
  const ex = currentWorkout.exercises[exIdx];
  const set = ex?.sets[sIdx];
  if (!set) return;
  if (setHasData(set) && !confirm(t("Supprimer la série {n} ?", { n: set.set_index }))) return;
  await (pendingSaves.get(set) || Promise.resolve()).catch(() => null);
  if (set.id) {
    try { await db.deleteSet(currentWorkout.id, set.id); }
    catch (e) { console.error("[Skullcrusher] Suppression série", e); toast(t("Suppression impossible, réessaie")); return; }
  }
  ex.sets.splice(ex.sets.indexOf(set), 1);
  ex.sets.forEach((s, i) => {
    if (s.set_index === i + 1) return;
    s.set_index = i + 1;
    if (s.id) db.updateSet(currentWorkout.id, s.id, { set_index: s.set_index }).catch(e => console.warn("[Skullcrusher] Renumérotation série", e));
  });
  saveLocalState();
  renderExerciseList(el);
}

// Retire un exercice entier de la séance en cours, séries comprises.
async function removeExercise(exIdx, el) {
  const ex = currentWorkout.exercises[exIdx];
  if (!ex) return;
  if (ex.sets.some(setHasData) && !confirm(t("Retirer {exercise} et ses séries de la séance ?", { exercise: ex.exercise_title }))) return;
  await Promise.all(ex.sets.map(s => (pendingSaves.get(s) || Promise.resolve()).catch(() => null)));
  try {
    await Promise.all(ex.sets.filter(s => s.id).map(s => db.deleteSet(currentWorkout.id, s.id)));
  } catch (e) {
    console.error("[Skullcrusher] Suppression exercice", e);
    toast(t("Suppression impossible, réessaie"));
    return;
  }
  currentWorkout.exercises.splice(currentWorkout.exercises.indexOf(ex), 1);
  saveLocalState();
  renderExerciseList(el);
}

// Dernières séries loggées pour un exercice (la séance la plus récente où
// il a été fait), pour pré-remplir poids/reps plutôt que partir de zéro.
// Bascule « G|D » : reps saisies par côté (exercice unilatéral) ou au total.
// Le choix est mémorisé pour l'exercice. En passant en « par côté », propose
// de diviser par 2 les reps déjà saisies au total (séance en cours et
// historique), pour que bilan et progression comparent bien par côté.
async function toggleUnilateral(ex, listEl) {
  if (!ex) return;
  ex.unilateral = !ex.unilateral;
  saveLocalState();
  renderExerciseList(listEl);
  db.setUnilateral(ex.exercise_title, ex.unilateral).catch(e => console.warn("[Skullcrusher] Choix unilatéral non mémorisé", e));
  toast(ex.unilateral ? t("Reps comptées par côté") : t("Reps comptées au total"));
  if (!ex.unilateral) return;
  const current = ex.sets.filter(s => s.reps > 0);
  const past = await db.countTotalRepsHistory(ex.exercise_title, currentWorkout.id).catch(() => 0);
  if (!current.length && !past) return;
  // Trois réponses : total des deux côtés (÷ 2), déjà par côté (gardé tel
  // quel), ou « je ne sais pas » (rien ne change ; les séries importées
  // restent hors statistiques).
  const choice = await new Promise(resolve => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeModal(); resolve(v); };
    openModal(`
      <h3>${t("Reps par côté")}</h3>
      <p>${t("Comment étaient notées les reps de « {name} » jusqu'ici ?", { name: esc(ex.exercise_title) })}</p>
      <ul class="muted" style="font-size:13px;">
        ${current.length ? `<li>${tn(current.length, "{n} série de cette séance", "{n} séries de cette séance")}</li>` : ""}
        ${past ? `<li>${tn(past, "{n} série de ton historique", "{n} séries de ton historique")}</li>` : ""}
      </ul>
      <button class="btn btn-primary" data-uc="total">${t("Total des deux côtés → diviser par 2")}</button>
      <button class="btn btn-secondary" data-uc="side" style="margin-top:8px;">${t("Déjà par côté → garder tel quel")}</button>
      <button class="btn btn-secondary" data-uc="unknown" style="margin-top:8px;">${t("Je ne sais pas → ne rien changer")}</button>
      <p class="muted" style="font-size:12px; margin:8px 0 0;">${t("Si tu ne sais pas, les séries importées de cet exercice restent hors de tes statistiques.")}</p>
    `, (m) => m.querySelectorAll("[data-uc]").forEach(b => b.onclick = () => finish(b.dataset.uc)), { onDismiss: () => finish("unknown") });
  });
  if (choice === "unknown") return;
  if (choice === "side") {
    try {
      await Promise.all(ex.sets.filter(s => s.id).map(s => db.updateSet(currentWorkout.id, s.id, { unilateral: true })));
      const n = past ? await db.markHistoryPerSide(ex.exercise_title) : 0;
      invalidate("sets");
      if (n) toast(tn(n, "{n} série gardée par côté", "{n} séries gardées par côté"));
    } catch (e) { console.warn("[Skullcrusher] Historique par côté", e); }
    return;
  }
  current.forEach(s => { s.reps = Math.ceil(s.reps / 2); });
  saveLocalState();
  renderExerciseList(listEl);
  try {
    // Séries déjà enregistrées de la séance : reps par côté, marquées
    // unilatérales AVANT de convertir l'historique (jamais divisées 2 fois).
    await Promise.all(ex.sets.filter(s => s.id).map(s => db.updateSet(currentWorkout.id, s.id, { reps: s.reps ?? null, unilateral: true })));
  } catch (e) { console.warn("[Skullcrusher] Séries de la séance non mises à jour", e); return; }
  if (past) {
    try {
      const n = await db.convertHistoryToPerSide(ex.exercise_title);
      invalidate("sets");
      toast(tn(n, "{n} série convertie", "{n} séries converties"));
    } catch (e) {
      console.error("[Skullcrusher] Conversion de l'historique", e);
      toast(t("Conversion de l'historique impossible"));
    }
  }
}

// Séries de l'exercice (fiables, hors tests REP MAX) et celles de sa
// dernière séance.
async function exerciseHistory(exerciseName) {
  const all = (await getSetsForExercise(exerciseName, { ignoreScope: true })).filter(s => s.workout_start_time);
  if (!all.length) return { all, last: [] };
  const latestTime = all.reduce((max, s) => (s.workout_start_time > max ? s.workout_start_time : max), all[0].workout_start_time);
  return { all, last: all.filter(s => s.workout_start_time === latestTime).sort((a, b) => a.set_index - b.set_index) };
}

// Charges proposées pour un exercice (voir rep-max.js loadPlanner) : plan,
// progression acceptée, RM ÷ coefficient de Lombardi, dernière séance.
async function plannerFor(exerciseName, targetKg = null) {
  const { all, last } = await exerciseHistory(exerciseName);
  const rmMod = await import("./rep-max.js");
  const planner = await rmMod.loadPlanner(exerciseName, { sets: all, last, targetKg }).catch(() => null);
  return { last, planner };
}
// Charge d'une séance adaptée à l'objectif de la semaine : RM (testée ou
// historique) × part de la RM pour les reps visées ; à défaut, la charge
// de la routine ou de la dernière séance ramenée à ces reps (Lombardi).
function adaptedKg(ex, base, planner, lastSets, goalReps) {
  const pct = ex.adapted === "puissance" ? 0.65 : ex.adapted === "decharge" ? 0.6 : loadPct(goalReps || 10);
  const baseReps = targetRepsOf(base?.reps_target);
  const last = lastSets.find(s => s.weight_kg > 0 && s.reps > 0 && s.set_type !== "warmup");
  const rm = planner?.ref?.rm
    || (base?.target_kg > 0 && baseReps ? base.target_kg / loadPct(baseReps) : 0)
    || (last ? last.weight_kg / loadPct(last.reps) : 0);
  if (!(rm > 0)) return null;
  const step = rm * pct < 20 ? 1 : 2.5;
  return Math.max(step, Math.floor(rm * pct / step) * step);
}

// Reps visées d'une fourchette (« 8-10 » → 10) : la charge proposée doit
// permettre d'atteindre le haut de la fourchette.
function targetRepsOf(range) {
  const m = String(range || "").match(/(\d{1,3})\s*$/);
  return m ? +m[1] : null;
}

// Temps de repos d'un exercice : celui que l'utilisateur a choisi la
// dernière fois (mémorisé), sinon celui de la routine ou de la bibliothèque.
function restSecondsFor(exerciseName, fallback) {
  return db.restPrefFor(exerciseName) || fallback || 90;
}

function fmtRest(seconds) {
  const m = Math.floor(seconds / 60), s = seconds % 60;
  return m ? `${m}:${String(s).padStart(2, "0")}` : `${s} s`;
}

function openRestPicker(exIdx) {
  const ex = currentWorkout.exercises[exIdx];
  let value = ex.rest_timer_seconds || 90;
  const presets = [30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
  openModal(`
    <h3 style="margin-bottom:4px;">${t("Repos")} · ${esc(ex.exercise_title)}</h3>
    <p class="muted" style="margin-top:0;">${t("Mémorisé pour les prochaines séances.")}</p>
    <div style="display:flex; align-items:center; justify-content:center; gap:14px; margin:14px 0;">
      <button class="btn btn-secondary btn-sm" id="rp-minus" style="width:auto;">−15 s</button>
      <div id="rp-value" style="font-family:'Anton',sans-serif; font-size:40px; color:var(--amber); min-width:110px; text-align:center;"></div>
      <button class="btn btn-secondary btn-sm" id="rp-plus" style="width:auto;">+15 s</button>
    </div>
    <div class="chip-row" style="justify-content:center;">
      ${presets.map(p => `<div class="chip" data-rp="${p}">${fmtRest(p)}</div>`).join("")}
    </div>
    <div class="btn-row" style="margin-top:14px;">
      <button class="btn btn-secondary" id="rp-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="rp-save">${t("Enregistrer")}</button>
    </div>
  `, (modalEl) => {
    const draw = () => {
      modalEl.querySelector("#rp-value").textContent = fmtRest(value);
      modalEl.querySelectorAll("[data-rp]").forEach(c => c.classList.toggle("active", parseInt(c.dataset.rp, 10) === value));
    };
    modalEl.querySelector("#rp-minus").onclick = () => { value = Math.max(15, value - 15); draw(); };
    modalEl.querySelector("#rp-plus").onclick = () => { value = Math.min(900, value + 15); draw(); };
    modalEl.querySelectorAll("[data-rp]").forEach(c => c.onclick = () => { value = parseInt(c.dataset.rp, 10); draw(); });
    modalEl.querySelector("#rp-cancel").onclick = closeModal;
    modalEl.querySelector("#rp-save").onclick = () => {
      ex.rest_timer_seconds = value;
      saveLocalState();
      closeModal();
      renderExerciseList(document.getElementById("exercise-list"));
      db.saveRestPref(ex.exercise_title, value).catch(e => console.warn("[Skullcrusher] Mémorisation du repos impossible :", e));
      toast(t("Repos {time} pour {exercise}", { time: fmtRest(value), exercise: ex.exercise_title }));
    };
    draw();
  });
}

async function openAddExerciseModal() {
  const { openExercisePicker } = await import("./exercise-picker.js");
  await openExercisePicker({ onAdd: (name, group, existing) => addExerciseToWorkout(name, group, existing) });
}

// Ajoute un exercice (de la bibliothèque, ou nouveau) à la séance en cours.
function addExerciseToWorkout(name, group, existing) {
  if (!currentWorkout) return;
  const finalName = existing ? existing.name : name;
  // Ajout immédiat avec 3 séries vides ; l'historique (pré-remplissage) et
  // la création d'un nouvel exercice dans la bibliothèque se font en
  // arrière-plan, sans faire attendre.
  const ex = {
    exercise_title: finalName,
    muscle_group: existing ? existing.muscle_group : group,
    rest_timer_seconds: restSecondsFor(finalName, existing?.rest_timer_seconds),
    unilateral: db.isUnilateral(finalName),
    cardio: isCardio(finalName),
    // Cardio : une seule série (distance / temps) ; sinon 3 séries.
    sets: (isCardio(finalName) ? [1] : [1, 2, 3]).map(i => ({ id: null, set_index: i, set_type: isCardio(finalName) ? "normal" : defaultSetType(), weight_kg: null, reps: null, done: false }))
  };
  currentWorkout.exercises.push(ex);
  saveLocalState();
  renderExerciseList(document.getElementById("exercise-list"));

  if (!existing) {
    db.upsertExercise(name, group)
      .then(() => invalidate("exercises"))
      .catch(err => console.error("[Skullcrusher] Erreur création exercice dans la bibliothèque", err));
  }
  plannerFor(finalName).then(({ last: lastSets, planner }) => {
    const untouched = ex.sets.every(s => !s.id && !s.done && s.weight_kg == null && s.reps == null);
    if (!lastSets.length || !untouched || !currentWorkout || !currentWorkout.exercises.includes(ex)) return;
    // Test REP MAX en cours : séries de la dernière séance telles quelles.
    const kgAt = (j, s) => planner && !currentWorkout.rm_test ? planner.kgAt(j, s.reps) : (s.weight_kg ?? null);
    ex.sets = cardioOf(ex)
      ? lastSets.map((s, i) => ({ id: null, set_index: i + 1, set_type: "normal", weight_kg: null, reps: null, distance_km: s.distance_km || null, duration_seconds: s.duration_seconds || null, speed_kmh: s.speed_kmh || null, done: false }))
      : lastSets.map((s, i) => ({ id: null, set_index: i + 1, set_type: defaultSetType(), weight_kg: kgAt(i, s), reps: s.reps ?? null, done: false }));
    saveLocalState();
    const list = document.getElementById("exercise-list");
    if (list) renderExerciseList(list);
    const src = currentWorkout.rm_test ? "history" : planner?.source;
    toast(src === "rm" ? t("Charges proposées d'après ta RM de {exercise} ({rm} kg)", { exercise: finalName, rm: planner.ref.rm })
      : src === "progression" ? t("Charges de ta progression sur {exercise}", { exercise: finalName })
      : t("Séries pré-remplies depuis ta dernière séance de {exercise}", { exercise: finalName }));
  }).catch(histErr => console.error("[Skullcrusher] Erreur récupération historique exercice (pas de pré-remplissage)", histErr));
}

let restPushBody = "";

// Module des notifications en arrière-plan, chargé à la demande : si un
// bloqueur de contenu le refuse, le minuteur fonctionne quand même (seule
// la notification hors de l'app manque).
const loadTimerSync = () => import("./timer-sync.js").catch((e) => {
  console.warn("[Skullcrusher] Module de notifications indisponible :", e);
  return null;
});
function scheduleRestPush(endMs, body) {
  loadTimerSync().then(m => m?.scheduleRestPush(endMs, body));
}
function cancelRestPush() {
  cancelRestSound();
  loadTimerSync().then(m => m?.cancelRestPush());
}

// Le compte à rebours affiché tourne dans l'app ; la notification de fin,
// elle, est confiée au serveur push pour arriver même si on est passé sur
// une autre app (voir timer-sync.js).
// ---------- Série suivante & carte « écran verrouillé » ----------
// Prochaine série à faire : première série non validée, dans l'ordre.
function nextSetInfo() {
  for (const ex of currentWorkout?.exercises || []) {
    const i = ex.sets.findIndex(st => !st.done);
    if (i >= 0) {
      const st = ex.sets[i];
      return { exercise: ex.exercise_title, idx: i + 1, total: ex.sets.length, kg: st.weight_kg, reps: st.reps ?? (parseInt(st.target_reps, 10) || null) };
    }
  }
  return null;
}
// « Série 3/4 · 80 kg × 8 »
function setLine(n) {
  const load = [n.kg != null ? `${String(n.kg).replace(".", ",")} kg` : "", n.reps != null ? `× ${n.reps}` : ""].filter(Boolean).join(" ");
  return [t("Série {i}/{n}", { i: n.idx, n: n.total }), load].filter(Boolean).join(" · ");
}

const LIVE_TAG = "skullcrusher-live";
const LS_LOCK_CARD = "skullcrusher_lock_card";
export function lockCardEnabled() {
  try { return localStorage.getItem(LS_LOCK_CARD) !== "0"; } catch (_) { return true; }
}
// Quand l'écran se verrouille (ou qu'on quitte l'app) pendant une séance :
// notification silencieuse, condensée, qui reste sur l'écran verrouillé
// (exercice, série, charge × reps, fin du repos). Retirée au retour.
async function showLockCard() {
  if (!currentWorkout || !lockCardEnabled()) return;
  if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
  const next = nextSetInfo();
  const hhmm = (ms) => new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  const rest = restTimerEnd && restTimerEnd > Date.now()
    ? `⏱ ${t("Repos jusqu'à {time}", { time: hhmm(restTimerEnd) })} (${Math.ceil((restTimerEnd - Date.now()) / 60000)} min)`
    : `⏱ ${t("Séance en cours depuis {n} min", { n: Math.max(1, Math.round((Date.now() - new Date(currentWorkout.start_time)) / 60000)) })}`;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(next ? `🏋️ ${next.exercise}` : `🏋️ ${currentWorkout.title}`, {
      body: [next ? setLine(next) : t("Toutes les séries sont faites"), rest].join("\n"),
      icon: "icons/icon-192.png", badge: "icons/icon-192.png",
      tag: LIVE_TAG, renotify: false, silent: true,
      timestamp: restTimerEnd || Date.now()
    });
  } catch (e) { console.warn("[Skullcrusher] Carte écran verrouillé", e); }
}
async function hideLockCard() {
  try {
    const reg = await navigator.serviceWorker?.ready;
    (await reg?.getNotifications({ tag: LIVE_TAG }) || []).forEach(n => n.close());
  } catch (_) {}
}
// Écran verrouillé pendant un repos : piste audio qui joue le son de fin
// de repos à l'heure prévue (voir sound.js), avec l'exercice et la série
// sur le lecteur de l'écran verrouillé.
function armRestSound() {
  // Mode « mélangé » : le son est déjà programmé (scheduleRestSound).
  if (lockSoundMode() !== "exclusive") return;
  if (!currentWorkout || !restTimerEnd || restTimerEnd <= Date.now()) return;
  const next = nextSetInfo();
  const hhmm = new Date(restTimerEnd).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  armLockSound(restTimerEnd, restTotalSec, {
    title: `⏱ ${t("Repos jusqu'à {time}", { time: hhmm })}`,
    artist: next ? `${next.exercise} · ${setLine(next)}` : t("Toutes les séries sont faites")
  });
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { showLockCard(); armRestSound(); }
  else {
    hideLockCard();
    // Mode garanti : on repasse au son programmé, qui ne coupe pas la musique.
    if (lockSoundMode() === "exclusive") { disarmLockSound(); if (restTimerEnd > Date.now()) scheduleRestSound(restTimerEnd); }
  }
});
export const _lockCardForTests = { showLockCard, nextSetInfo, setLine };

function startRestTimer(seconds, pushBody = "") {
  clearInterval(restTimerInterval);
  restTimerEnd = Date.now() + seconds * 1000;
  restTotalSec = seconds;
  restPushBody = pushBody;
  scheduleRestSound(restTimerEnd);
  localStorage.setItem(LS_REST_KEY, String(restTimerEnd));
  scheduleRestPush(restTimerEnd, restPushBody);
  renderRestTimerBar();
  restTimerInterval = setInterval(renderRestTimerBar, 1000);
}

// Reprend un minuteur en cours après une fermeture/rechargement de l'app
// (tant que l'échéance stockée n'est pas déjà dans le passé).
function resumeRestTimerIfAny() {
  const stored = localStorage.getItem(LS_REST_KEY);
  if (!stored) return;
  const end = parseInt(stored, 10);
  if (!end || end <= Date.now()) { localStorage.removeItem(LS_REST_KEY); return; }
  restTimerEnd = end;
  renderRestTimerBar();
  clearInterval(restTimerInterval);
  restTimerInterval = setInterval(renderRestTimerBar, 1000);
}

function renderRestTimerBar() {
  document.querySelectorAll(".rest-timer").forEach(el => el.remove());
  if (!restTimerEnd) return;
  const remaining = Math.round((restTimerEnd - Date.now()) / 1000);
  if (remaining <= 0) {
    clearInterval(restTimerInterval);
    // Retour dans l'app bien après la fin (le son a déjà été joué écran
    // verrouillé) : pas de son en retard.
    const late = Date.now() - restTimerEnd > 3000;
    const endedAt = restTimerEnd;
    restTimerEnd = null;
    localStorage.removeItem(LS_REST_KEY);
    // Son déjà programmé pour cette fin de repos (scheduleRestSound) : il
    // joue tout seul ; sinon (repos repris après rechargement) on le joue.
    if (!late && !restSoundScheduledFor(endedAt)) playRestEnd();
    fireRestEndNotification(restPushBody);
    toast(t("Repos terminé"), 2200, { horns: true });
    return;
  }
  const mm = Math.floor(remaining / 60);
  const ss = String(remaining % 60).padStart(2, "0");
  const bar = document.createElement("div");
  bar.className = "rest-timer";
  bar.innerHTML = `<span>${t("Repos")} · ${mm}:${ss}</span><span><button id="rt-add">+15s</button> <button id="rt-skip">${t("passer")}</button></span>`;
  document.body.appendChild(bar);
  bar.querySelector("#rt-add").onclick = () => {
    restTimerEnd += 15000;
    scheduleRestSound(restTimerEnd);
    localStorage.setItem(LS_REST_KEY, String(restTimerEnd));
    scheduleRestPush(restTimerEnd, restPushBody);
    renderRestTimerBar();
  };
  bar.querySelector("#rt-skip").onclick = () => {
    disarmLockSound();
    cancelRestSound();
    clearInterval(restTimerInterval);
    restTimerEnd = null;
    cancelRestPush();
    localStorage.removeItem(LS_REST_KEY);
    renderRestTimerBar();
  };
}

// Séries vraiment faites : enregistrées, validées ou saisies à la main
// (pas les valeurs seulement pré-remplies depuis l'historique ou la routine).
function realSetCount(w) {
  return (w.exercises || []).reduce((n, ex) => n + ex.sets.filter(s => setHasData(s) && (s.id || s.done || s.touched)).length, 0);
}

async function finishWorkout() {
  // Rien de fait : la séance n'est pas gardée (sinon elle compterait comme
  // « bouclée » sans aucune série).
  // Charges aberrantes restantes : jamais enregistrées.
  const { isAbsurdKg } = await import("./sanity.js");
  const absurd = currentWorkout.exercises.flatMap(ex => ex.sets.filter(st => isAbsurdKg(ex.exercise_title, st.weight_kg)).map(st => `${ex.exercise_title} : ${st.weight_kg} kg`));
  if (absurd.length) {
    toast(t("Charge incohérente à corriger avant de terminer : {list}", { list: absurd.join(", ") }), 5000);
    return null;
  }
  if (!realSetCount(currentWorkout)) {
    const ok = await confirmDanger({
      title: t("Séance vide"),
      message: t("Aucune série n'a été faite : elle ne sera pas gardée dans ton historique."),
      cancelLabel: t("Continuer la séance"), confirmLabel: t("Supprimer la séance vide")
    });
    if (ok) await discardCurrentWorkout();
    return null;
  }
  // Séries réellement faites : saisies ou validées. Une charge pré-remplie
  // depuis le plan ou l'historique, jamais touchée, ne compte pas.
  const doneSet = (s) => (hasCardioData(s) && !!(s.done || s.touched))
    || ((s.weight_kg != null || s.reps != null) && !!(s.id || s.done || s.touched) && !(s.reps == null && !s.done));
  // Cardio : distance et temps totaux de la séance.
  const cardioSets = currentWorkout.exercises.flatMap(ex => ex.sets.filter(st => doneSet(st) && hasCardioData(st)));
  const totalKm = Math.round(cardioSets.reduce((n, st) => n + (+st.distance_km || 0), 0) * 100) / 100;
  const cardioSec = cardioSets.reduce((n, st) => n + (+st.duration_seconds || 0), 0);
  const loggedSets = currentWorkout.exercises.reduce((n, ex) => n + ex.sets.filter(doneSet).length, 0);
  const totalTonnage = Math.round(currentWorkout.exercises.reduce((sum, ex) =>
    sum + ex.sets.filter(doneSet).reduce((s, set) => s + (set.weight_kg || 0) * (set.reps || 0) * (ex.unilateral ? 2 : 1), 0), 0));
  const muscleSummary = [...new Set(
    currentWorkout.exercises
      .filter(ex => ex.sets.some(doneSet))
      .map(ex => ex.muscle_group || "Autre")
  )];
  const lastSetAt = currentWorkout.exercises.flatMap(ex => ex.sets.map(st => st.logged_at || "")).sort().pop() || null;
  // Test REP MAX : pas d'écran de fin (records, partage, XP) ; on
  // enregistre les RM obtenues et on montre le bilan.
  if (currentWorkout.rm_test) return finishRepMaxWorkout({ loggedSets, totalTonnage, muscleSummary, lastSetAt, doneSet });
  // Écran de fin : records, progression, partenaires, calories, visibilité.
  const finishBtn = document.getElementById("finish-workout");
  if (finishBtn) { finishBtn.disabled = true; finishBtn.textContent = t("Calcul des records…"); }
  let extra;
  try {
    const { openFinishDialog } = await import("./finish.js");
    extra = await openFinishDialog(currentWorkout, { sets: loggedSets, tonnage: totalTonnage, lastSetAt });
  } catch (e) {
    console.error("[Skullcrusher] Écran de fin de séance indisponible", e);
    extra = { shared: false, friends_share: true, records: [] };
  }
  if (finishBtn) { finishBtn.disabled = false; finishBtn.textContent = t("Terminer la séance"); }
  if (!extra) return null; // retour à la séance
  await db.updateWorkout(currentWorkout.id, {
    end_time: new Date().toISOString(),
    muscle_summary: muscleSummary,
    total_sets: loggedSets,
    total_tonnage: totalTonnage,
    total_distance_km: totalKm || null, cardio_seconds: cardioSec || null,
    shared: loggedSets > 0 && extra.shared,
    friends_share: loggedSets > 0 && !!extra.friends_share,
    records: extra.records || [],
    partners: extra.partners || [],
    effort: extra.effort || null,
    watch_kcal: extra.watch_kcal || null,
    last_set_at: lastSetAt
  });
  // Progression acceptée : nouvelles charges visées dans la routine.
  if (extra.progressions?.length && extra.routine) {
    try {
      const { applyProgressions } = await import("./progression.js");
      await applyProgressions(extra.routine, extra.progressions);
      invalidate("routines");
    } catch (e) { console.warn("[Skullcrusher] Progression non enregistrée :", e); }
  }
  // Progression acceptée hors routine : charge proposée la prochaine fois.
  if (extra.freeProgressions?.length) {
    try { await (await import("./rep-max.js")).saveNextKg(extra.freeProgressions); }
    catch (e) { console.warn("[Skullcrusher] Progression (séance libre) non enregistrée :", e); }
  }
  // Écarts cochés (exercices ajoutés / retirés, séries, ordre) : la routine
  // (et donc le plan) reprend la séance d'aujourd'hui.
  if (extra.routineChanges?.length && extra.routine) {
    try {
      const { applyRoutineChanges } = await import("./finish.js");
      const fresh = (await getRoutines()).find(r => r.id === extra.routine.id) || extra.routine;
      const exercises = applyRoutineChanges(fresh, extra.routineChanges, currentWorkout);
      await db.saveRoutine({ ...fresh, exercises }, fresh.id);
      invalidate("routines");
      toast(t("Routine « {routine} » mise à jour", { routine: fresh.name }));
    } catch (e) { console.warn("[Skullcrusher] Routine non mise à jour :", e); toast(t("Routine non mise à jour, réessaie depuis Plans")); }
  }
  localStorage.removeItem(LS_KEY);
  localStorage.removeItem(LS_STATE_KEY);
  localStorage.removeItem(LS_REST_KEY);
  invalidate("workouts", "sets");
  clearInterval(restTimerInterval);
  if (restTimerEnd) cancelRestPush();
  restTimerEnd = null;
  document.querySelectorAll(".rest-timer").forEach(el => el.remove());
  const finished = currentWorkout;
  currentWorkout = null;
  toast(t("Séance enregistrée"), 2200, { horns: true });
  // Met à jour les exercices phares / chiffres du profil public, en arrière-plan.
  import("./profile.js").then(m => m.refreshMyProfileHighlights()).catch(e => console.warn("[Skullcrusher] Profil public non mis à jour :", e));
  await renderSeance(document.getElementById("view"));
  return finished;
}

async function finishRepMaxWorkout({ loggedSets, totalTonnage, muscleSummary, lastSetAt, doneSet }) {
  const finishBtn = document.getElementById("finish-workout");
  if (finishBtn) { finishBtn.disabled = true; finishBtn.textContent = t("Calcul des RM…"); }
  let results = [];
  try {
    const rmMod = await import("./rep-max.js");
    await db.updateWorkout(currentWorkout.id, {
      end_time: new Date().toISOString(), muscle_summary: muscleSummary, total_sets: loggedSets,
      total_tonnage: totalTonnage, shared: false, friends_share: false, records: [], last_set_at: lastSetAt
    });
    results = await rmMod.saveTestResults(currentWorkout, doneSet);
    localStorage.removeItem(LS_KEY);
    localStorage.removeItem(LS_STATE_KEY);
    localStorage.removeItem(LS_REST_KEY);
    invalidate("workouts", "sets");
    clearInterval(restTimerInterval);
    if (restTimerEnd) cancelRestPush();
    restTimerEnd = null;
    document.querySelectorAll(".rest-timer").forEach(el => el.remove());
    const finished = currentWorkout;
    currentWorkout = null;
    await renderSeance(document.getElementById("view"));
    openModal(`
      <h3>🏆 ${t("Tes RM")}</h3>
      <p class="muted" style="margin-top:-6px;">${t("Enregistrées dans la fiche de chaque exercice : elles servent à te proposer des charges. Ce test ne compte pas dans tes statistiques.")}</p>
      <div class="rm-results">${rmMod.resultsHtml(results)}</div>
      <button class="btn btn-primary" id="rm-ok" style="margin-top:14px;">${t("Continuer")}</button>
    `, (m) => { m.querySelector("#rm-ok").onclick = closeModal; });
    return finished;
  } catch (e) {
    console.error("[Skullcrusher] Fin du test REP MAX", e);
    toast(t("Enregistrement impossible, réessaie."));
    if (finishBtn) { finishBtn.disabled = false; finishBtn.textContent = t("Terminer la séance"); }
    return null;
  }
}

async function cancelWorkout() {
  const exs = currentWorkout.exercises || [];
  const logged = exs.reduce((n, ex) => n + ex.sets.filter(s => setHasData(s) && !(s.auto_kg && s.reps == null)).length, 0);
  const minutes = Math.max(0, Math.round((Date.now() - new Date(currentWorkout.start_time)) / 60000));
  const ok = await confirmDanger({
    title: t("Supprimer la séance en cours ?"),
    message: logged
      ? t("Elle sera effacée définitivement : rien ne sera gardé dans ton historique, tes stats ni ton plan.")
      : t("Elle sera effacée définitivement."),
    items: logged ? [
      esc(currentWorkout.title),
      tn(exs.length, "{n} exercice", "{n} exercices") + " · " + tn(logged, "{n} série saisie", "{n} séries saisies"),
      t("Commencée il y a {n} min", { n: minutes })
    ] : [],
    cancelLabel: t("Continuer la séance"),
    confirmLabel: t("Supprimer définitivement")
  });
  if (!ok) return;
  await discardCurrentWorkout();
}

// Supprime la séance en cours (annulée ou vide). Hors ligne, la
// suppression est mise de côté et refaite à la prochaine ouverture.
async function discardCurrentWorkout() {
  const id = currentWorkout.id;
  try { await db.deleteWorkout(id); }
  catch (e) { console.warn("[Skullcrusher] Suppression différée de la séance", id, e); queueWorkoutDelete(id); }
  localStorage.removeItem(LS_KEY);
  localStorage.removeItem(LS_STATE_KEY);
  localStorage.removeItem(LS_REST_KEY);
  invalidate("workouts", "sets");
  clearInterval(restTimerInterval);
  if (restTimerEnd) cancelRestPush();
  restTimerEnd = null;
  document.querySelectorAll(".rest-timer").forEach(el => el.remove());
  currentWorkout = null;
  await renderSeance(document.getElementById("view"));
}
