// ============================================================
// FIN DE SÉANCE — records, progression, partenaires, calories, visibilité
// ============================================================
import * as db from "./db.js";
import { openModal, closeModal, esc, rmBest, healthNoteHtml } from "./utils.js";
import { getSetsForExercise, getRoutines } from "./cache.js";
import { t, tn } from "./i18n.js";
import { getBody, bodyComplete, autoEffort, estimateKcal, EFFORTS } from "./calories.js";

// RM (Lombardi) d'une liste de séries : série la plus lourde de 1 à 10 reps.
function bestSet(sets) {
  const b = rmBest(sets);
  return b ? { kg: b.kg, reps: b.reps, one_rm: b.rm } : null;
}

// Records battus pendant la séance : RM (Lombardi) de l'exercice
// supérieure à tout l'historique précédent (un premier essai n'est pas un record).
export async function computeRecords(workout) {
  const records = [];
  await Promise.all(workout.exercises.map(async (ex) => {
    const now = bestSet(ex.sets.filter(s => s.weight_kg != null && s.reps != null));
    if (!now) return;
    let history = [];
    try {
      history = (await getSetsForExercise(ex.exercise_title)).filter(s => s.workout_id !== workout.id && s.workout_start_time !== workout.start_time);
    } catch (_) { return; }
    const prev = bestSet(history);
    if (prev && now.one_rm > prev.one_rm + 0.05) {
      records.push({ exercise: ex.exercise_title, kg: now.kg, reps: now.reps, one_rm: now.one_rm, prev_one_rm: prev.one_rm });
    }
  }));
  return records.sort((a, b) => (b.one_rm - b.prev_one_rm) - (a.one_rm - a.prev_one_rm));
}

// Amis proposés comme partenaires : tous les amis, avec présélection de
// ceux qui nous ont cité dans une séance commencée à moins de 12 h de la nôtre.
async function partnerChoices(workout) {
  const friendUids = await db.listFriendUids().catch(() => []);
  if (!friendUids.length) return { friends: [], preselected: new Set() };
  const [profiles, tagged] = await Promise.all([
    db.getProfiles(friendUids).catch(() => ({})),
    db.listPartnerWorkouts(30).catch(() => [])
  ]);
  const start = Date.parse(workout.start_time);
  const preselected = new Set(tagged
    .filter(w => Math.abs(Date.parse(w.start_time) - start) < 12 * 3600 * 1000 && friendUids.includes(w.owner_uid))
    .map(w => w.owner_uid));
  const friends = friendUids.map(uid => ({ uid, name: profiles[uid]?.display_name || t("Un ami") }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { friends, preselected };
}

const fmtRpe = (v) => String(v).replace(".", ",");
function progressionReason(p) {
  switch (p.reason) {
    case "easy": return t("{sets} séries à {reps}+ reps (objectif {hi}) avec de la marge (RPE {rpe}) : double saut.", { sets: p.sets, reps: p.reps, hi: p.hi, rpe: fmtRpe(p.rpe) });
    case "failure": return t("Objectif atteint, mais à l'échec (RPE 10) : à toi de voir si tu es prêt.", {});
    case "light": return t("Reps dans la fourchette avec beaucoup de marge (RPE {rpe}) : la charge est peut-être trop légère.", { rpe: fmtRpe(p.rpe) });
    case "low": return t("Moins de {lo} reps sur la plupart des séries : alléger un peu aide à progresser.", { lo: p.lo });
    default: return t("{sets} séries à {reps}+ reps (objectif {hi}) : tu peux charger plus.", { sets: p.sets, reps: p.reps, hi: p.hi }) + (p.rpe != null ? ` (RPE ${fmtRpe(p.rpe)})` : "");
  }
}

// Charges à adapter (double progression, reps faites et ressenti) :
//  - exercices de la routine d'origine → charge visée de la routine ;
//  - exercices hors routine (séance libre, exercice ajouté) → charge
//    proposée à la prochaine séance (objectif : les reps de la série la plus
//    lourde d'aujourd'hui, sur toutes les séries).
async function progressionChoices(workout) {
  // Séance adaptée à l'objectif de la semaine : les charges sont recalculées
  // d'après la RM à chaque séance, pas de charge visée à modifier.
  if (workout.plan_adapt) return { routine: null, list: [], free: [] };
  const routine = workout.routine_id ? (await getRoutines()).find(r => r.id === workout.routine_id) || null : null;
  const { suggestProgressions } = await import("./progression.js");
  const inRoutine = [], free = [];
  workout.exercises.forEach(ex => {
    const def = (routine?.exercises || []).find(e => e.exercise_name === ex.exercise_title);
    if (def) { inRoutine.push({ ...ex, reps_target: def.reps_target, target_sets: def.target_sets, target_kg: def.target_kg ?? null }); return; }
    const work = ex.sets.filter(s => hasData(s) && s.weight_kg > 0 && s.reps > 0 && !["warmup", "dropset"].includes(s.set_type));
    if (!work.length) return;
    const top = Math.max(...work.map(s => s.weight_kg));
    const goal = work.find(s => s.weight_kg === top).reps;
    free.push({ ...ex, sets: work, reps_target: String(goal), target_sets: work.length, target_kg: null });
  });
  return { routine, list: routine ? suggestProgressions(inRoutine) : [], free: suggestProgressions(free) };
}

// Séance faite depuis une routine (plan) mais différente : exercices
// ajoutés ou non faits, nombre de séries, ordre. Chaque écart devient une
// case à cocher « mettre à jour la routine avec la séance d'aujourd'hui ».
// Série vraiment faite : saisie ou validée (une charge pré-remplie depuis
// le plan, sans reps, ne compte pas).
const hasData = (s) => (s.weight_kg != null || s.reps != null) && !!(s.id || s.done || s.touched) && !(s.weight_kg != null && s.reps == null && !s.done);
export function routineChanges(workout, routine) {
  if (!routine) return [];
  const defs = routine.exercises || [];
  const logged = (workout.exercises || []).filter(ex => ex.sets.some(hasData));
  const out = [];
  logged.forEach(ex => {
    const n = ex.sets.filter(hasData).length;
    const def = defs.find(d => d.exercise_name === ex.exercise_title);
    if (!def) out.push({ type: "add", name: ex.exercise_title, sets: n, checked: false });
    else if (n !== (Number(def.target_sets) || 0)) out.push({ type: "sets", name: ex.exercise_title, from: Number(def.target_sets) || 0, to: n, checked: false });
  });
  defs.forEach(d => {
    if (!logged.some(ex => ex.exercise_title === d.exercise_name)) out.push({ type: "remove", name: d.exercise_name, checked: false });
  });
  const common = logged.map(ex => ex.exercise_title).filter(n => defs.some(d => d.exercise_name === n));
  const defOrder = defs.map(d => d.exercise_name).filter(n => common.includes(n));
  if (common.join("|") !== defOrder.join("|")) out.push({ type: "order", checked: false });
  return out;
}
function changeLabel(c) {
  if (c.type === "add") return `➕ ${t("Ajouter <b>{name}</b> ({n} séries)", { name: esc(c.name), n: c.sets })}`;
  if (c.type === "sets") return `🔢 ${t("<b>{name}</b> : {from} → {to} séries", { name: esc(c.name), from: c.from, to: c.to })}`;
  if (c.type === "remove") return `➖ ${t("Retirer <b>{name}</b> (pas fait aujourd'hui)", { name: esc(c.name) })}`;
  return `↕️ ${t("Garder l'ordre des exercices d'aujourd'hui")}`;
}
// Applique les écarts cochés à la routine (relue fraîche avant).
export function applyRoutineChanges(routine, changes, workout) {
  let list = (routine.exercises || []).map(e => ({ ...e }));
  const sessionOrder = (workout.exercises || []).map(ex => ex.exercise_title);
  for (const c of changes) {
    if (c.type === "sets") list = list.map(e => e.exercise_name === c.name ? { ...e, target_sets: c.to } : e);
    if (c.type === "remove") list = list.filter(e => e.exercise_name !== c.name);
  }
  for (const c of changes.filter(x => x.type === "add")) {
    const ex = workout.exercises.find(x => x.exercise_title === c.name);
    const reps = ex.sets.filter(hasData).map(s => s.reps).filter(r => r > 0);
    const lo = reps.length ? Math.min(...reps) : null, hi = reps.length ? Math.max(...reps) : null;
    const item = {
      exercise_name: c.name, target_sets: c.sets,
      reps_target: lo == null ? "8-10" : lo === hi ? String(lo) : `${lo}-${hi}`,
      rest_seconds: ex.rest_timer_seconds || 90, muscle_group: ex.muscle_group || "Autre", target_kg: null
    };
    // Placé après l'exercice qui le précède dans la séance.
    const idx = sessionOrder.indexOf(c.name);
    const prev = sessionOrder.slice(0, idx).reverse().find(n => list.some(e => e.exercise_name === n));
    const at = prev ? list.findIndex(e => e.exercise_name === prev) + 1 : 0;
    list.splice(at, 0, item);
  }
  if (changes.some(c => c.type === "order")) {
    const rank = (n) => { const i = sessionOrder.indexOf(n); return i < 0 ? 1e6 : i; };
    list = list.map((e, i) => ({ e, i })).sort((a, b) => (rank(a.e.exercise_name) - rank(b.e.exercise_name)) || (a.i - b.i)).map(x => x.e);
  }
  return list;
}

// Fenêtre de fin de séance. Résout avec les champs à enregistrer sur la
// séance, ou null si l'utilisateur revient à sa séance.
export async function openFinishDialog(workout, summary) {
  const [records, partners, body, progress] = await Promise.all([
    computeRecords(workout).catch(() => []),
    partnerChoices(workout).catch(() => ({ friends: [], preselected: new Set() })),
    getBody(),
    progressionChoices(workout).catch(e => { console.warn("[Skullcrusher] Progression", e); return { routine: null, list: [], free: [] }; })
  ]);
  const changes = routineChanges(workout, progress.routine);
  const minutes = Math.min(300, Math.round(((summary.lastSetAt ? Math.min(Date.now(), Date.parse(summary.lastSetAt) + 10 * 60000) : Date.now()) - Date.parse(workout.start_time)) / 60000));
  let effort = autoEffort(summary.sets, minutes);
  const hasBody = bodyComplete(body);

  return new Promise((resolve) => {
    openModal(`
      <h3 style="margin-bottom:4px;">${t("Séance terminée")} 🤘</h3>
      <p class="muted" style="margin-top:0;">${tn(summary.sets, "{n} série", "{n} séries")} · ${t("{kg} kg soulevés", { kg: summary.tonnage })}</p>

      ${records.length ? `
        <div class="finish-records">
          ${records.map(r => `<div>🏆 <b>${esc(r.exercise)}</b> — ${esc(r.kg)} kg × ${esc(r.reps)} <span class="muted">(1RM ${esc(r.one_rm)} kg, +${esc(Math.round((r.one_rm - r.prev_one_rm) * 10) / 10)} kg)</span></div>`).join("")}
        </div>
      ` : ""}

      ${progress.list.length ? `
        <label>📈 ${t("Progression — routine « {routine} »", { routine: esc(progress.routine.name) })}</label>
        <div id="fin-progress">
          ${progress.list.map((p, i) => `
            <label class="list-row" style="cursor:pointer; align-items:flex-start;">
              <span style="font-size:14px;">
                ${p.direction === "up" ? "⬆️" : "⬇️"} <b>${esc(p.exercise)}</b> : ${esc(p.from)} → <b>${esc(p.to)} kg</b>
                <br><span class="muted" style="font-size:12px;">${progressionReason(p)}</span>
              </span>
              <input type="checkbox" data-prog="${i}" ${p.checked ? "checked" : ""} style="width:auto; margin-top:4px;">
            </label>`).join("")}
        </div>
        <p class="muted" style="font-size:12px; margin:4px 0 0;">${t("Coché = la routine (et ton plan) utilisera cette charge à la prochaine séance. Décoche pour garder la charge actuelle.")}</p>
        ${healthNoteHtml()}
      ` : ""}

      ${progress.free?.length ? `
        <label>📈 ${t("Progression — prochaine séance")}</label>
        <div id="fin-free-progress">
          ${progress.free.map((p, i) => `
            <label class="list-row" style="cursor:pointer; align-items:flex-start;">
              <span style="font-size:14px;">
                ${p.direction === "up" ? "⬆️" : "⬇️"} <b>${esc(p.exercise)}</b> : ${esc(p.from)} → <b>${esc(p.to)} kg</b>
                <br><span class="muted" style="font-size:12px;">${progressionReason(p)}</span>
              </span>
              <input type="checkbox" data-free-prog="${i}" ${p.checked ? "checked" : ""} style="width:auto; margin-top:4px;">
            </label>`).join("")}
        </div>
        <p class="muted" style="font-size:12px; margin:4px 0 0;">${t("Coché = cette charge te sera proposée la prochaine fois que tu feras l'exercice.")}</p>
      ` : ""}

      ${changes.length ? `
        <label>🗓️ ${t("Mettre à jour la routine « {routine} » avec la séance d'aujourd'hui", { routine: esc(progress.routine.name) })}</label>
        <div id="fin-changes">
          ${changes.map((c, i) => `
            <label class="list-row" style="cursor:pointer;">
              <span style="font-size:14px;">${changeLabel(c)}</span>
              <input type="checkbox" data-change="${i}" ${c.checked ? "checked" : ""} style="width:auto;">
            </label>`).join("")}
        </div>
        <p class="muted" style="font-size:12px; margin:4px 0 0;">${t("Coché = appliqué à la routine, donc à toutes les semaines de ton plan qui l'utilisent. Rien n'est changé sinon.")}</p>
      ` : ""}

      ${partners.friends.length ? `
        <label>🤝 ${t("Entraîné avec")}</label>
        <div class="chip-row" id="fin-partners" style="margin-bottom:0;">
          ${partners.friends.map(f => `<div class="chip ${partners.preselected.has(f.uid) ? "active" : ""}" data-partner="${esc(f.uid)}">${esc(f.name)}</div>`).join("")}
        </div>
        ${partners.preselected.size ? `<p class="muted" style="font-size:12px; margin:4px 0 0;">${t("Présélectionnés : ils t'ont cité dans leur séance.")}</p>` : ""}
      ` : ""}

      <label>🔥 ${t("Calories")}</label>
      ${hasBody ? `
        <div class="chip-row" id="fin-effort" style="margin-bottom:4px;">
          ${Object.entries(EFFORTS).map(([k, e]) => `<div class="chip ${k === effort ? "active" : ""}" data-effort="${k}">${t(e.label)}</div>`).join("")}
        </div>
        <p class="muted" id="fin-kcal" style="margin:0 0 6px; font-size:13px;"></p>
      ` : `<p class="muted" style="margin:0 0 6px; font-size:13px;">${t("Renseigne sexe, âge, taille et poids dans Réglages → 🔥 Calories pour une estimation.")}</p>`}
      ${hasBody ? healthNoteHtml() : ""}
      <input id="fin-watch" type="number" inputmode="numeric" min="0" max="5000" placeholder="${t("kcal de ta montre (facultatif)")}">

      <div style="margin-top:12px;">
        <div class="muted" style="font-size:13px; margin-bottom:6px;">${t("Visible par")}</div>
        <div class="chip-row" id="fin-share" style="margin:0;">
          <div class="chip active" data-share="friends">👥 ${t("Mes amis")}</div>
          <div class="chip" data-share="private">🔒 ${t("Moi seul")}</div>
        </div>
        <p class="muted" style="font-size:12px; margin:4px 0 0;">${t("Tes amis la voient sur leur calendrier imprimé.")}</p>
      </div>
      <p id="fin-error" style="color:var(--red); min-height:1em; margin:4px 0;"></p>
      <div class="btn-row">
        <button class="btn btn-secondary" id="fin-back">${t("Revenir")}</button>
        <button class="btn btn-primary" id="fin-save">${t("Enregistrer")}</button>
      </div>
    `, (m) => {
      // Visibilité : amis (calendrier imprimé des amis) par défaut, ou privée.
      let shareScope = "friends";
      m.querySelectorAll("[data-share]").forEach(c => c.onclick = () => {
        shareScope = c.dataset.share;
        m.querySelectorAll("[data-share]").forEach(x => x.classList.toggle("active", x === c));
      });
      m.querySelector("#fin-back").onclick = () => { closeModal(); resolve(null); };
      m.querySelectorAll("[data-partner]").forEach(c => c.onclick = () => c.classList.toggle("active"));
      const kcalEl = m.querySelector("#fin-kcal");
      const showKcal = () => {
        if (!kcalEl) return;
        const kcal = estimateKcal(body, effort, minutes);
        if (kcal == null) { kcalEl.textContent = t("Séance trop courte pour une estimation."); return; }
        kcalEl.textContent = t("≈ {kcal} kcal ({low}–{high}) pour {min} min d'effort {effort}", { kcal, low: Math.round(kcal * 0.75), high: Math.round(kcal * 1.25), min: minutes, effort: t(EFFORTS[effort].label).toLowerCase() });
      };
      showKcal();
      m.querySelectorAll("[data-effort]").forEach(c => c.onclick = () => {
        effort = c.dataset.effort;
        m.querySelectorAll("[data-effort]").forEach(x => x.classList.toggle("active", x === c));
        showKcal();
      });
      m.querySelector("#fin-save").onclick = () => {
        const err = m.querySelector("#fin-error");
        const watch = parseInt(m.querySelector("#fin-watch").value, 10);
        closeModal();
        resolve({
          shared: false,
          friends_share: shareScope === "friends",
          routine: progress.routine,
          progressions: [...m.querySelectorAll("[data-prog]:checked")].map(c => progress.list[+c.dataset.prog]),
          freeProgressions: [...m.querySelectorAll("[data-free-prog]:checked")].map(c => progress.free[+c.dataset.freeProg]),
          routineChanges: [...m.querySelectorAll("[data-change]:checked")].map(c => changes[+c.dataset.change]),
          partners: [...m.querySelectorAll("[data-partner].active")].map(c => c.dataset.partner).slice(0, db.MAX_PARTNERS),
          effort: hasBody ? effort : null,
          watch_kcal: watch > 0 && watch <= 5000 ? watch : null,
          records
        });
      };
    }, { onDismiss: () => resolve(null) });
  });
}
