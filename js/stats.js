// ============================================================
// ONGLET STATISTIQUES — filtres période / muscle / exercice,
// évolution dans le temps
//
// Pour rester rapide, l'onglet ne télécharge que ce qu'il affiche :
//   - les chiffres du haut viennent des résumés de séances (total_sets,
//     total_tonnage), sans lire une seule série ;
//   - les vues "par muscle" et "personnalisé" chargent la période choisie ;
//   - la vue "par exercice" ne charge que l'exercice choisi.
// "Tout" charge l'historique complet (plus long la première fois).
// ============================================================
import { accentHex } from "./theme.js";
import { isoWeek, estimate1RM, rmOf, rmByKey, esc, healthNoteHtml, statsWorkouts } from "./utils.js";
import { getExercises, getWorkouts, getSetsForPeriod, getSetsForExercise, invalidate, onAllSetsProgress } from "./cache.js";
import { openExerciseDetail } from "./exercise-detail.js";
import { icon, segHtml } from "./icons.js";
import { t, locale } from "./i18n.js";
import { getBody, workoutCalories } from "./calories.js";
import { sessionTonnage } from "./sanity.js";

let chartMuscle = null;
let chartExercise = null;

// i18n-keys: "4 sem.", "8 sem.", "12 sem.", "26 sem.", "Tout", "RM Lombardi (kg)", "Charge max (kg)", "Volume (séries)", "Tonnage (kg)", "Répétitions", "Semaine", "Exercice", "Groupe musculaire"
const PERIODS = [
  { label: "4 sem.", weeks: 4 },
  { label: "8 sem.", weeks: 8 },
  { label: "12 sem.", weeks: 12 },
  { label: "26 sem.", weeks: 26 },
  { label: "Tout", weeks: null }
];

const state = {
  periodWeeks: 8, mode: "muscle", muscle: "all", exercise: null,
  customY: "1rm", customX: "week", customScope: "all", customScopeValue: null
};

const Y_METRICS = [
  { key: "1rm", label: "RM Lombardi (kg)" },
  { key: "maxweight", label: "Charge max (kg)" },
  { key: "volume", label: "Volume (séries)" },
  { key: "tonnage", label: "Tonnage (kg)" },
  { key: "reps", label: "Répétitions" }
];
const X_DIMENSIONS = [
  { key: "week", label: "Semaine" },
  { key: "exercise", label: "Exercice" },
  { key: "muscle", label: "Groupe musculaire" }
];

function aggregate(setsArr, metricKey) {
  const withWeight = setsArr.filter(s => s.weight_kg != null && s.reps != null);
  switch (metricKey) {
    case "1rm": {
      return rmOf(withWeight) || null; // RM de Lombardi (série la plus lourde)
    }
    case "maxweight": {
      const vals = withWeight.map(s => s.weight_kg);
      return vals.length ? Math.max(...vals) : null;
    }
    case "volume":
      return setsArr.length;
    case "tonnage":
      return Math.round(setsArr.reduce((a, s) => a + (s.weight_kg || 0) * (s.reps || 0) * (s.unilateral ? 2 : 1), 0));
    case "reps":
      return setsArr.reduce((a, s) => a + (s.reps || 0), 0);
    default:
      return null;
  }
}

function muscleGroupOf(exerciseName, exercises) {
  return exercises.find(e => e.name === exerciseName)?.muscle_group || "Autre";
}

function inPeriod(iso, weeks) {
  if (!weeks) return true;
  if (!iso) return false;
  return new Date(iso).getTime() >= Date.now() - weeks * 7 * 24 * 3600 * 1000;
}

// Onglet Progrès : « Historique » (calendrier et séances), « Stats »
// (séances, muscles, exercices) et « Plan en cours » (suivi du plan actif).
let statsTab = "history";
try { const v = localStorage.getItem("skullcrusher_progress_tab"); if (["history", "general", "plan"].includes(v)) statsTab = v; } catch (_) {}
export function setProgressTab(tab) { statsTab = tab; }
export async function renderStats(container) {
  container.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
      <h1 class="section-title">${t("Calendrier")}</h1>
      ${statsTab === "general" ? `<button class="btn btn-sm btn-primary share-btn" id="share-stats" style="width:auto;">📸 ${t("Partager")}</button>` : ""}
    </div>
    ${segHtml([["history", t("Historique"), "history"], ["general", t("Stats"), "general"], ["plan", t("Plan en cours"), "plan"]], statsTab, "data-stab")}
    <div id="stats-tab-body"><div class="empty-state"><span class="num">···</span>${t("Chargement")}</div></div>`;
  container.querySelectorAll("[data-stab]").forEach(b => b.onclick = () => {
    statsTab = b.dataset.stab;
    try { localStorage.setItem("skullcrusher_progress_tab", statsTab); } catch (_) {}
    renderStats(container);
  });
  const share = container.querySelector("#share-stats");
  if (share) share.onclick = async () =>
    (await import("./share-card.js")).openShareCard({ kind: "period", periodDays: state.periodWeeks ? (state.periodWeeks <= 4 ? 30 : state.periodWeeks <= 13 ? 91 : state.periodWeeks <= 26 ? 182 : 365) : null });
  const body = container.querySelector("#stats-tab-body");
  if (statsTab === "plan") {
    const { openWorkoutDetail } = await import("./workout-detail.js");
    await (await import("./plans.js")).renderPlanTracking(body, { onOpenWorkout: (w) => w && openWorkoutDetail(w, () => renderStats(container)) });
  } else if (statsTab === "history") {
    await (await import("./history.js")).renderHistorique(body, { embedded: true });
  } else {
    await renderGeneralStats(body);
  }
}

export async function renderGeneralStats(container) {
  const [exercises, workouts] = await Promise.all([getExercises(), getWorkouts()]);
  const exerciseNames = [...new Set(exercises.map(e => e.name))].sort((a, b) => a.localeCompare(b, "fr"));
  const muscleGroups = [...new Set(exercises.map(e => e.muscle_group))].sort();
  if (!state.exercise && exerciseNames.length) state.exercise = exerciseNames[0];

  const body = await getBody();
  // Même règle que « Cette semaine » : séances terminées jusqu'à
  // maintenant (pas de date dans le futur), doublons comptés une fois.
  const { weekSessions, sessionsBetween, allSessions } = await import("./week-sessions.js");
  const kcalOf = (list) => Math.round(list.reduce((acc, w) => acc + (workoutCalories(w, body)?.kcal || 0), 0));
  const kcal7 = kcalOf(weekSessions(statsWorkouts(workouts)).counted);
  const kcal30 = kcalOf(sessionsBetween(statsWorkouts(workouts), new Date(Date.now() - 30 * 86400000), new Date()).counted);
  // Bilan : mêmes règles partout (séances terminées, pas de date future,
  // doublons — même séance importée ou ajoutée deux fois — comptés une fois).
  const counted = allSessions(statsWorkouts(workouts));
  const totalSets = counted.reduce((acc, w) => acc + (w.total_sets || 0), 0);
  const totalTonnage = counted.reduce((acc, w) => acc + sessionTonnage(w), 0);

  if (!container.isConnected) return;
  container.innerHTML = `
    <div class="stats-top">
      <div class="num-tiles stats-nums">
        <div class="num-tile"><b>${counted.length}</b><span>${t("séances")}</span></div>
        <div class="num-tile"><b>${Math.round(totalTonnage / 1000)}<small>t</small></b><span>${t("soulevés")}</span></div>
        <div class="num-tile"><b>${totalSets}</b><span>${t("séries")}</span></div>
        ${kcal30 ? `<div class="num-tile"><b>${kcal7.toLocaleString(locale())}</b><span>🔥 kcal · ${t("7 jours")}</span></div>
        <div class="num-tile"><b>${kcal30.toLocaleString(locale())}</b><span>🔥 kcal · ${t("30 jours")}</span></div>` : ""}
      </div>
      <div class="card week-vol" id="week-vol"></div>
    </div>

    <div id="charts-board" class="charts-board"></div>

    <div class="card">
      <div class="chip-row" id="period-chips">
        ${PERIODS.map(p => `<div class="chip ${state.periodWeeks === p.weeks ? "active" : ""}" data-weeks="${p.weeks ?? ""}">${t(p.label)}</div>`).join("")}
      </div>
      <div class="chip-row" id="mode-chips" style="margin-top:10px;">
        <div class="chip ${state.mode === "muscle" ? "active" : ""}" data-mode="muscle">${t("Par muscle")}</div>
        <div class="chip ${state.mode === "exercise" ? "active" : ""}" data-mode="exercise">${t("Par exercice")}</div>
        <div class="chip ${state.mode === "custom" ? "active" : ""}" data-mode="custom">${t("Personnalisé")}</div>
      </div>
    </div>

    <div id="stats-content"></div>
  `;

  drawWeekVolume(container.querySelector("#week-vol"), counted);
  import("./charts-board.js").then(m => m.renderChartsBoard(container.querySelector("#charts-board"))).catch(e => console.warn("[Skullcrusher] Diagrammes", e));
  const ctx = { container, exercises, exerciseNames, muscleGroups };
  container.querySelectorAll("#period-chips .chip").forEach(chip => {
    chip.onclick = () => {
      state.periodWeeks = chip.dataset.weeks ? parseInt(chip.dataset.weeks, 10) : null;
      container.querySelectorAll("#period-chips .chip").forEach(c => c.classList.toggle("active", c === chip));
      drawContent(ctx);
    };
  });
  container.querySelectorAll("#mode-chips .chip").forEach(chip => {
    chip.onclick = () => {
      state.mode = chip.dataset.mode;
      container.querySelectorAll("#mode-chips .chip").forEach(c => c.classList.toggle("active", c === chip));
      drawContent(ctx);
    };
  });

  await drawContent(ctx);
}

// ==================== VOLUME PAR SEMAINE ====================
// Tonnage, séries ou séances des 12 dernières semaines (8 sur téléphone),
// semaine en cours en surbrillance, écart avec la semaine d'avant.
let volMetric = (() => { try { return localStorage.getItem("skullcrusher_vol_metric") || "kg"; } catch (_) { return "kg"; } })();
function drawWeekVolume(box, sessions) {
  if (!box) return;
  const n = window.matchMedia("(max-width: 560px)").matches ? 8 : 12;
  const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const cur = monday(new Date());
  const weeks = Array.from({ length: n }, (_, i) => { const d = new Date(cur); d.setDate(d.getDate() - 7 * (n - 1 - i)); return { d, kg: 0, sets: 0, n: 0 }; });
  const first = +weeks[0].d;
  sessions.forEach(w => {
    const st = new Date(w.start_time); if (+st < first) return;
    const i = Math.round((+monday(st) - first) / (7 * 86400000));
    if (i < 0 || i >= n) return;
    weeks[i].kg += sessionTonnage(w); weeks[i].sets += w.total_sets || 0; weeks[i].n++;
  });
  const metrics = { kg: ["🏋️", t("Volume")], sets: ["▦", t("Séries")], n: ["✓", t("Séances")] };
  const val = (w) => w[volMetric] || 0;
  const fmt = (v) => volMetric === "kg" ? (v >= 1000 ? (v / 1000).toLocaleString(locale(), { maximumFractionDigits: 1 }) + " t" : Math.round(v) + " kg") : String(v);
  const max = Math.max(1, ...weeks.map(val));
  const last = val(weeks[n - 1]), prev = val(weeks[n - 2]);
  const avg = weeks.slice(0, n - 1).reduce((a, w) => a + val(w), 0) / (n - 1);
  const delta = prev ? Math.round((last - prev) / prev * 100) : null;
  box.innerHTML = `
    <div class="wv-head">
      <div class="wv-now"><b>${fmt(last)}</b><span>${t("cette semaine")}${delta !== null ? ` <i class="${delta >= 0 ? "up" : "down"}">${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta)} %</i>` : ""}</span></div>
      <div class="goal-filter wv-metric">${Object.entries(metrics).map(([k, [ic, l]]) => `<button type="button" class="gf-chip ${k === volMetric ? "on" : ""}" data-vm="${k}">${ic} ${esc(l)}</button>`).join("")}</div>
    </div>
    <div class="wv-bars" style="--avg:${(avg / max * 100).toFixed(1)}%">
      ${weeks.map((w, i) => `<div class="wv-col ${i === n - 1 ? "cur" : ""}" title="${esc(w.d.toLocaleDateString(locale(), { day: "numeric", month: "short" }))} · ${esc(fmt(val(w)))}">
        <span class="wv-v">${val(w) ? fmt(val(w)).replace(" kg", "").replace(" t", "t") : ""}</span>
        <span class="wv-track"><span class="wv-bar" style="height:${Math.max(2, val(w) / max * 100).toFixed(1)}%"></span></span>
        <span class="wv-d">${w.d.getDate()}/${w.d.getMonth() + 1}</span>
      </div>`).join("")}
    </div>`;
  box.querySelectorAll("[data-vm]").forEach(b => b.onclick = () => {
    volMetric = b.dataset.vm;
    try { localStorage.setItem("skullcrusher_vol_metric", volMetric); } catch (_) {}
    drawWeekVolume(box, sessions);
  });
}

let drawToken = 0;

// Charge uniquement les séries nécessaires à la vue et à la période
// affichées, puis dessine. Un changement rapide de filtre annule
// l'affichage d'un chargement devenu obsolète.
async function drawContent(ctx) {
  const content = ctx.container.querySelector("#stats-content");
  const info = ctx.container.querySelector("#stats-load-info");
  if (!content) return;
  const token = ++drawToken;
  const periodLabel = state.periodWeeks ? t("{n} dernières semaines", { n: state.periodWeeks }) : t("tout l'historique");
  const loadingTimer = setTimeout(() => {
    if (token !== drawToken) return;
    content.innerHTML = `<div class="empty-state"><span class="num">···</span>${state.mode === "exercise" ? t("Chargement de l'exercice") : `${t("Chargement")} — ${periodLabel}`}${state.periodWeeks || state.mode === "exercise" ? "" : `<br><span class="muted">(${t("tout l'historique : un peu plus long la première fois")})</span>`}</div>`;
  }, 150);

  onAllSetsProgress((n) => {
    const el = content.querySelector(".empty-state");
    if (token === drawToken && el) el.innerHTML = `<span class="num">···</span>${t("Chargement de tout l'historique… {n} séries", { n })}`;
  });
  let sets;
  try {
    sets = state.mode === "exercise" && state.exercise
      ? await getSetsForExercise(state.exercise)
      : await getSetsForPeriod(state.periodWeeks);
  } catch (err) {
    clearTimeout(loadingTimer);
    onAllSetsProgress(null);
    if (token === drawToken && content.isConnected) {
      content.innerHTML = `<div class="empty-state">${t("Chargement impossible.")}<br><span class="muted">${esc(err.message || "")}</span></div>`;
    }
    return;
  }
  clearTimeout(loadingTimer);
  onAllSetsProgress(null);
  if (token !== drawToken || !content.isConnected) return;

  if (info) {
    info.textContent = state.mode === "exercise"
      ? t("{n} série(s) de cet exercice chargée(s)", { n: sets.length })
      : t("{n} série(s) chargée(s) — {period}", { n: sets.length, period: periodLabel });
  }

  if (state.mode === "muscle") {
    drawMuscleView(content, sets, ctx.exercises, ctx.muscleGroups);
  } else if (state.mode === "exercise") {
    drawExerciseView(content, sets, ctx);
  } else {
    drawCustomView(content, sets, ctx.exercises, ctx.exerciseNames, ctx.muscleGroups);
  }
}

// ==================== VUE PAR MUSCLE ====================
function drawMuscleView(content, sets, exercises, muscleGroups) {
  content.innerHTML = `
    <div class="card">
      <div class="chip-row" id="muscle-chips">
        <div class="chip ${state.muscle === "all" ? "active" : ""}" data-muscle="all">${t("Tous")}</div>
        ${muscleGroups.map(g => `<div class="chip ${state.muscle === g ? "active" : ""}" data-muscle="${esc(g)}">${esc(t(g))}</div>`).join("")}
      </div>
      <div class="chart-box"><canvas id="muscle-canvas"></canvas></div>
      <div id="muscle-exlist" style="margin-top:14px;"></div>
    </div>
  `;
  content.querySelectorAll("#muscle-chips .chip").forEach(chip => {
    chip.onclick = () => {
      state.muscle = chip.dataset.muscle;
      drawMuscleView(content, sets, exercises, muscleGroups);
    };
  });

  const filtered = sets.filter(s => inPeriod(s.workout_start_time, state.periodWeeks) && s.set_type !== "warmup");
  const canvasEl = content.querySelector("#muscle-canvas");
  const weeksSpan = state.periodWeeks || weeksBetweenAllData(sets) || 1;

  if (chartMuscle) { chartMuscle.destroy(); chartMuscle = null; }

  if (state.muscle === "all") {
    // comparaison séries/semaine par groupe, sur la période choisie
    const perGroup = {};
    filtered.forEach(s => {
      const g = muscleGroupOf(s.exercise_title, exercises);
      perGroup[g] = (perGroup[g] || 0) + 1;
    });
    const labels = Object.keys(perGroup).sort((a, b) => perGroup[b] - perGroup[a]);
    const values = labels.map(l => Math.round((perGroup[l] / weeksSpan) * 10) / 10);
    chartMuscle = new Chart(canvasEl, {
      type: "bar",
      data: { labels: labels.map(l => t(l)), datasets: [{ label: t("Séries / semaine"), data: values, backgroundColor: accentHex(), borderRadius: 4 }] },
      options: chartOptions(false)
    });
    content.querySelector("#muscle-exlist").innerHTML = "";
  } else {
    // évolution hebdo du volume (nb de séries) pour ce groupe, sur la période
    const groupSets = filtered.filter(s => muscleGroupOf(s.exercise_title, exercises) === state.muscle);
    const perWeek = {};
    groupSets.forEach(s => {
      const wk = isoWeek(s.workout_start_time);
      perWeek[wk] = (perWeek[wk] || 0) + 1;
    });
    const weeks = Object.keys(perWeek).sort();
    chartMuscle = new Chart(canvasEl, {
      type: "line",
      data: { labels: weeks, datasets: [{ label: `${t("Séries")} — ${t(state.muscle)}`, data: weeks.map(w => perWeek[w]), borderColor: accentHex(), backgroundColor: "transparent", tension: 0.25 }] },
      options: chartOptions(true)
    });

    // liste des exercices de ce groupe avec leur dernière série connue
    const exList = exercises.filter(e => e.muscle_group === state.muscle);
    const rows = exList.filter(ex => sets.some(s => s.exercise_title === ex.name)).map(ex => {
      const exSets = sets.filter(s => s.exercise_title === ex.name && s.weight_kg && s.reps)
        .sort((a, b) => new Date(b.workout_start_time || 0) - new Date(a.workout_start_time || 0));
      const last = exSets[0];
      return `<div class="list-row"><div class="list-row-title">${esc(ex.name)}</div><div class="list-row-meta">${last ? `${last.weight_kg} kg × ${last.reps}` : "—"}</div></div>`;
    }).join("");
    content.querySelector("#muscle-exlist").innerHTML = rows
      ? `<div class="muted" style="margin-bottom:4px;">${t("Exercices du groupe — dernière série sur la période")}</div>${rows}`
      : "";
  }
}

function weeksBetweenAllData(sets) {
  const dates = sets.map(s => s.workout_start_time).filter(Boolean).sort();
  if (!dates.length) return 1;
  const span = (new Date(dates[dates.length - 1]) - new Date(dates[0])) / (7 * 24 * 3600 * 1000);
  return Math.max(1, Math.round(span));
}

// ==================== VUE PAR EXERCICE ====================
function drawExerciseView(content, exerciseSetsAll, ctx) {
  const exerciseNames = ctx.exerciseNames;
  content.innerHTML = `
    <div class="card">
      <select id="exercise-picker">
        ${exerciseNames.map(n => `<option value="${esc(n)}" ${n === state.exercise ? "selected" : ""}>${esc(n)}</option>`).join("")}
      </select>
      <button class="btn btn-secondary btn-sm" id="exercise-sheet-btn" style="margin-top:10px;">${t("Voir la fiche de l'exercice")}</button>
      <div class="chart-box" style="margin-top:12px;"><canvas id="exercise-canvas"></canvas></div>
      <div id="exercise-1rm" class="muted" style="margin-top:10px;"></div>
      ${healthNoteHtml()}
    </div>
  `;
  const picker = content.querySelector("#exercise-picker");
  if (!exerciseNames.length) {
    content.querySelector("#exercise-canvas").replaceWith(
      Object.assign(document.createElement("p"), { className: "muted", textContent: t("Pas encore de données.") })
    );
    return;
  }
  // Changer d'exercice recharge uniquement les séries de cet exercice.
  picker.onchange = () => { state.exercise = picker.value; drawContent(ctx); };
  content.querySelector("#exercise-sheet-btn").onclick = () => openExerciseDetail(state.exercise);
  renderExerciseChart(content, exerciseSetsAll, state.exercise);
}

function renderExerciseChart(content, allSets, exerciseName) {
  const sets = allSets
    .filter(s => s.exercise_title === exerciseName && inPeriod(s.workout_start_time, state.periodWeeks) && s.weight_kg && s.reps)
    .sort((a, b) => new Date(a.workout_start_time) - new Date(b.workout_start_time));

  const perWeek = {};
  const rmWeek = rmByKey(sets, s => isoWeek(s.workout_start_time));
  sets.forEach(s => {
    const wk = isoWeek(s.workout_start_time);
    perWeek[wk] = { oneRM: rmWeek[wk] ?? null, maxWeight: Math.max(perWeek[wk]?.maxWeight || 0, s.weight_kg) };
  });
  const weeks = Object.keys(perWeek).sort();

  const canvasEl = content.querySelector("#exercise-canvas");
  if (chartExercise) { chartExercise.destroy(); chartExercise = null; }
  chartExercise = new Chart(canvasEl, {
    type: "line",
    data: {
      labels: weeks,
      datasets: [
        { label: t("RM Lombardi (kg)"), data: weeks.map(w => perWeek[w].oneRM), borderColor: accentHex(), backgroundColor: "transparent", tension: 0.25 },
        { label: t("Charge max (kg)"), data: weeks.map(w => perWeek[w].maxWeight), borderColor: "#B8B8BE", backgroundColor: "transparent", tension: 0.25 }
      ]
    },
    options: chartOptions(true, true)
  });

  const last = sets[sets.length - 1];
  content.querySelector("#exercise-1rm").textContent = last
    ? t("Dernière série : {kg} kg × {reps} — RM {rm} kg (Lombardi)", { kg: last.weight_kg, reps: last.reps, rm: estimate1RM(last.weight_kg, last.reps) || "—" })
    : t("Pas de série sur cette période.");
}

// ==================== VUE PERSONNALISÉE ====================
let chartCustom = null;

function drawCustomView(content, allSets, exercises, exerciseNames, muscleGroups) {
  content.innerHTML = `
    <div class="card">
      <div class="muted" style="margin-bottom:4px;">${t("Axe Y — mesure")}</div>
      <select id="custom-y">
        ${Y_METRICS.map(m => `<option value="${m.key}" ${state.customY === m.key ? "selected" : ""}>${t(m.label)}</option>`).join("")}
      </select>
      <div class="muted" style="margin:12px 0 4px;">${t("Axe X — regroupement")}</div>
      <select id="custom-x">
        ${X_DIMENSIONS.map(d => `<option value="${d.key}" ${state.customX === d.key ? "selected" : ""}>${t(d.label)}</option>`).join("")}
      </select>
      <div id="custom-scope-wrap"></div>
      <div class="chart-box" style="margin-top:14px;"><canvas id="custom-canvas"></canvas></div>
      <p class="muted" id="custom-note" style="margin-top:8px;"></p>
    </div>
  `;

  content.querySelector("#custom-y").onchange = (e) => { state.customY = e.target.value; drawCustomView(content, allSets, exercises, exerciseNames, muscleGroups); };
  content.querySelector("#custom-x").onchange = (e) => { state.customX = e.target.value; drawCustomView(content, allSets, exercises, exerciseNames, muscleGroups); };

  const scopeWrap = content.querySelector("#custom-scope-wrap");
  if (state.customX === "week") {
    scopeWrap.innerHTML = `
      <div class="muted" style="margin:12px 0 4px;">${t("Portée")}</div>
      <div class="chip-row" id="custom-scope-chips">
        <div class="chip ${state.customScope === "all" ? "active" : ""}" data-scope="all">${t("Tout confondu")}</div>
        <div class="chip ${state.customScope === "exercise" ? "active" : ""}" data-scope="exercise">${t("Un exercice")}</div>
        <div class="chip ${state.customScope === "muscle" ? "active" : ""}" data-scope="muscle">${t("Un groupe")}</div>
      </div>
      <div id="custom-scope-picker" style="margin-top:8px;"></div>
    `;
    scopeWrap.querySelectorAll("#custom-scope-chips .chip").forEach(chip => {
      chip.onclick = () => {
        state.customScope = chip.dataset.scope;
        state.customScopeValue = null;
        drawCustomView(content, allSets, exercises, exerciseNames, muscleGroups);
      };
    });
    const pickerWrap = scopeWrap.querySelector("#custom-scope-picker");
    if (state.customScope === "exercise") {
      if (!state.customScopeValue) state.customScopeValue = exerciseNames[0] || null;
      pickerWrap.innerHTML = `<select id="custom-scope-value">${exerciseNames.map(n => `<option value="${esc(n)}" ${n === state.customScopeValue ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
      pickerWrap.querySelector("#custom-scope-value")?.addEventListener("change", (e) => {
        state.customScopeValue = e.target.value;
        renderCustomChart(content, allSets, exercises);
      });
    } else if (state.customScope === "muscle") {
      if (!state.customScopeValue) state.customScopeValue = muscleGroups[0] || null;
      pickerWrap.innerHTML = `<select id="custom-scope-value">${muscleGroups.map(g => `<option value="${esc(g)}" ${g === state.customScopeValue ? "selected" : ""}>${esc(t(g))}</option>`).join("")}</select>`;
      pickerWrap.querySelector("#custom-scope-value")?.addEventListener("change", (e) => {
        state.customScopeValue = e.target.value;
        renderCustomChart(content, allSets, exercises);
      });
    } else {
      pickerWrap.innerHTML = "";
    }
  } else {
    scopeWrap.innerHTML = "";
  }

  renderCustomChart(content, allSets, exercises);
}

function renderCustomChart(content, allSets, exercises) {
  const canvasEl = content.querySelector("#custom-canvas");
  const noteEl = content.querySelector("#custom-note");
  if (chartCustom) { chartCustom.destroy(); chartCustom = null; }

  let filtered = allSets.filter(s => inPeriod(s.workout_start_time, state.periodWeeks) && s.set_type !== "warmup");

  const yMetric = Y_METRICS.find(m => m.key === state.customY);
  let labels = [];
  let values = [];
  let chartType = "bar";
  let note = "";

  if (state.customX === "week") {
    if (state.customScope === "exercise" && state.customScopeValue) {
      filtered = filtered.filter(s => s.exercise_title === state.customScopeValue);
      note = t("Portée : {scope}", { scope: state.customScopeValue });
    } else if (state.customScope === "muscle" && state.customScopeValue) {
      filtered = filtered.filter(s => muscleGroupOf(s.exercise_title, exercises) === state.customScopeValue);
      note = t("Portée : {scope}", { scope: t(state.customScopeValue) });
    } else {
      note = t("Portée : tous les exercices confondus");
    }
    const byWeek = {};
    filtered.forEach(s => {
      const wk = isoWeek(s.workout_start_time);
      (byWeek[wk] = byWeek[wk] || []).push(s);
    });
    labels = Object.keys(byWeek).sort();
    values = labels.map(w => aggregate(byWeek[w], state.customY));
    chartType = "line";
  } else if (state.customX === "exercise") {
    const byExercise = {};
    filtered.forEach(s => { (byExercise[s.exercise_title] = byExercise[s.exercise_title] || []).push(s); });
    let entries = Object.entries(byExercise).map(([name, arr]) => [name, aggregate(arr, state.customY)]);
    entries = entries.filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
    if (entries.length > 20) { note = t("{n} exercices — 20 premiers affichés", { n: entries.length }); entries = entries.slice(0, 20); }
    labels = entries.map(e => e[0]);
    values = entries.map(e => e[1]);
    chartType = "bar";
  } else {
    const byMuscle = {};
    filtered.forEach(s => {
      const g = muscleGroupOf(s.exercise_title, exercises);
      (byMuscle[g] = byMuscle[g] || []).push(s);
    });
    let entries = Object.entries(byMuscle).map(([name, arr]) => [name, aggregate(arr, state.customY)]);
    entries = entries.filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
    labels = entries.map(e => t(e[0]));
    values = entries.map(e => e[1]);
    chartType = "bar";
  }

  noteEl.textContent = note;

  if (!labels.length) {
    canvasEl.replaceWith(Object.assign(document.createElement("p"), { className: "muted", textContent: t("Pas de donnée pour cette combinaison.") }));
    return;
  }

  chartCustom = new Chart(canvasEl, {
    type: chartType,
    data: {
      labels,
      datasets: [{
        label: t(yMetric.label),
        data: values,
        borderColor: accentHex(),
        backgroundColor: chartType === "bar" ? accentHex() : "transparent",
        borderRadius: chartType === "bar" ? 4 : 0,
        tension: 0.25
      }]
    },
    options: chartOptions(false)
  });
}

function chartOptions(showLegend, legendLabels = false) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: showLegend, labels: { color: "#EEEDEB" } } },
    scales: {
      x: { ticks: { color: "#8D8D92" }, grid: { display: false } },
      y: { ticks: { color: "#8D8D92" }, grid: { color: "#26262A" } }
    }
  };
}

export function invalidateStatsCache() {
  invalidate("sets");
}
