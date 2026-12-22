// ============================================================
// ROUTINES — mes routines (création, partage) + Découvrir
// ============================================================
import * as db from "./db.js";
import { isCardio, cardioTargetLine, parseDuration } from "./cardio.js";
import { icon, segHtml } from "./icons.js";
import { toast, openModal, closeModal, attachAutocomplete, esc, confirmDanger, isDesktop } from "./utils.js";
import { getExercises, getRoutines, invalidate } from "./cache.js";
import { renderDiscover } from "./routine-discover.js";
import { guessMuscleGroup } from "./muscles.js";
import { t, tn } from "./i18n.js";

let routinesMode = "plans"; // "plans" | "mine" | "food" | "discover"
export function setRoutinesMode(mode) { routinesMode = mode; }

export async function renderRoutines(container) {
  container.innerHTML = `
    ${segHtml([["plans", t("Plans"), "plan"], ["mine", t("Séances"), "routines"], ["food", t("Repas"), "flame"], ["discover", t("Découvrir"), "discover"]], routinesMode, "data-rmode")}
    <div id="routines-content"><div class="empty-state"><span class="num">···</span>${t("Chargement")}</div></div>
  `;
  container.querySelectorAll("[data-rmode]").forEach(chip => {
    chip.onclick = () => {
      routinesMode = chip.dataset.rmode;
      container.querySelectorAll("[data-rmode]").forEach(c => c.classList.toggle("active", c === chip));
      drawRoutines(container);
    };
  });
  await drawRoutines(container);
}

async function drawRoutines(container) {
  const content = container.querySelector("#routines-content");
  if (!content) return;
  if (routinesMode === "discover") await renderDiscover(content, () => renderMyRoutines(content));
  else if (routinesMode === "plans") await (await import("./plans.js")).renderPlans(content);
  else if (routinesMode === "food") await (await import("./nutrition.js")).renderNutritionPrograms(content);
  else await renderMyRoutines(content);
}

export function routineMetaChips(r) {
  const chips = [];
  if (r.level && db.ROUTINE_LEVELS[r.level]) chips.push(db.ROUTINE_LEVELS[r.level]);
  if (r.goal && db.ROUTINE_GOALS[r.goal]) chips.push(db.ROUTINE_GOALS[r.goal]);
  return chips;
}

// Onglet Plans → Séances : tuiles triées par objectif ; une séance
// s'ouvre dans une feuille (exercices + actions).
let routinesGoal = "";
export async function renderMyRoutines(content) {
  const [all, planIds, tiles] = await Promise.all([getRoutines(), import("./plans.js").then(m => m.planRoutineIds()).catch(() => new Set()), import("./tiles.js")]);
  if (!content.isConnected) return;
  const { routineGoal, goalInfo, goalFilterHtml, tileHtml, actionsHtml, openSheet } = tiles;
  // Les séances des plans sont rangées avec leur plan (onglet Plans).
  const routines = all.filter(r => !planIds.has(r.id));
  const gOf = (r) => routineGoal(r) || "autre";
  if (routinesGoal && !routines.some(r => gOf(r) === routinesGoal)) routinesGoal = "";
  const shown = routines.filter(r => !routinesGoal || gOf(r) === routinesGoal);
  content.innerHTML = `
    <div id="gift-inbox"></div>
    ${goalFilterHtml(routines.map(gOf), routinesGoal, "data-rgoal")}
    <div class="tile-grid g3">
      <button type="button" class="tile add" id="new-routine"><span class="tile-ic">＋</span><span class="tile-t">${t("Créer")}</span></button>
      <button type="button" class="tile add" id="browse-routines"><span class="tile-ic">⭐</span><span class="tile-t">${t("Catalogue")}</span></button>
      <button type="button" class="tile add" id="csv-routines"><span class="tile-ic">⇅</span><span class="tile-t">${t("CSV")}</span></button>
      ${shown.map(r => tileHtml({
        attr: `data-routine="${esc(r.id)}"`, icon: goalInfo(routineGoal(r)).icon, title: r.name,
        sub: tn((r.exercises || []).length, "{n} exo", "{n} exos"),
        badge: r.visibility === "public" ? "🌍" : r.visibility === "friends" ? "👥" : ""
      })).join("")}
    </div>`;
  const refresh = () => renderMyRoutines(content);
  content.querySelectorAll("[data-rgoal]").forEach(b => b.onclick = () => { routinesGoal = b.dataset.rgoal; refresh(); });
  content.querySelector("#new-routine").onclick = () => openRoutineEditor(null, refresh);
  content.querySelector("#browse-routines").onclick = async () => {
    (await import("./routine-discover.js")).setDiscoverMode("routines");
    document.querySelector('[data-rmode="discover"]')?.click();
  };
  content.querySelector("#csv-routines").onclick = () => openSheet({ icon: "⇅", title: t("CSV") }, (m) => {
    m.insertAdjacentHTML("beforeend", actionsHtml([["import", "📥", t("Importer")], all.length ? ["export", "📤", t("Exporter")] : null]));
    m.querySelector('[data-act="import"]').onclick = async () => { closeModal(); (await import("./plan-import.js")).openPlanImport(refresh); };
    const ex = m.querySelector('[data-act="export"]');
    if (ex) ex.onclick = async () => { closeModal(); (await import("./plan-import.js")).exportPlan(); };
  });
  import("./gifts.js").then(m => m.renderGiftInbox(content.querySelector("#gift-inbox"), refresh));
  content.querySelectorAll("[data-routine]").forEach(b => b.onclick = () => openRoutineSheet(routines.find(r => r.id === b.dataset.routine)));

  function openRoutineSheet(r) {
    if (!r) return;
    const exs = r.exercises || [];
    openSheet({
      icon: goalInfo(routineGoal(r)).icon, title: r.name,
      sub: [tn(exs.length, "{n} exo", "{n} exos"), ...routineMetaChips(r).map(esc)].join(" · ")
    }, (m) => {
      m.insertAdjacentHTML("beforeend", `
        ${exs.map(e => `<div class="ex-mini"><span>${esc(e.exercise_name)}</span><span>${isCardio(e.exercise_name) ? `🏃 ${esc(cardioTargetLine(e) || "")}` : `${esc(e.target_sets || "")}${e.reps_target ? ` × ${esc(e.reps_target)}` : ""}${e.target_kg != null ? ` · ${esc(e.target_kg)} kg` : ""}`}</span></div>`).join("")}
        ${actionsHtml([
          ["start", "▶", t("Démarrer"), "primary"],
          ["edit", "✏️", t("Modifier")],
          ["share", "🌍", t("Partager")],
          ["send", "✉️", t("Envoyer")],
          ["del", "🗑", t("Supprimer"), "danger"],
          db.isAdmin() ? ["official", "⭐", t("Officielle")] : null
        ])}`);
      const actions = {
        start: async () => (await import("./workout.js")).startRoutineNow(r),
        edit: () => openRoutineEditor(r, refresh),
        share: () => openShareModal(r, refresh),
        send: async () => { const { openSendModal, routineGiftData } = await import("./gifts.js"); openSendModal("routine", r.name, routineGiftData(r)); },
        del: async () => {
          if (!await confirmRoutineDelete(r)) return;
          await db.deleteRoutine(r.id);
          invalidate("routines");
          await refresh();
        },
        official: async () => (await import("./admin.js")).publishRoutineOfficial(r, refresh)
      };
      m.querySelectorAll("[data-act]").forEach(b => b.onclick = () => { closeModal(); actions[b.dataset.act](); });
    });
  }
}

// Suppression d'une routine : dit ce qu'elle arrête (plan en cours, séance
// en cours, autres plans) et rappelle qu'il n'y a pas de corbeille.
async function confirmRoutineDelete(r) {
  if (!r) return false;
  const usage = await (await import("./plans.js")).routineUsage(r.id).catch(() => ({ active: null, days: [], others: [] }));
  let inWorkout = false;
  try { inWorkout = JSON.parse(localStorage.getItem("skullcrusher_active_workout_state") || "null")?.routine_id === r.id; } catch (_) {}
  const items = [
    ...(inWorkout ? [t("Une séance est en cours avec cette routine")] : []),
    ...(usage.active ? [t("Elle fait partie de ton plan en cours « {plan} » ({days}) : ces séances disparaîtront du plan", { plan: esc(usage.active.name), days: esc(usage.days.join(", ")) })] : []),
    ...usage.others.map(n => t("Utilisée dans le plan « {plan} »", { plan: esc(n) }))
  ];
  return confirmDanger({
    title: items.length ? t("Supprimer une routine en cours d'utilisation ?") : t("Supprimer « {name} » ?", { name: esc(r.name) }),
    message: (items.length ? `<b>${esc(r.name)}</b> — ` : "") + t("Elle sera effacée définitivement (pas de corbeille). Tes séances passées restent dans l'historique."),
    items, cancelLabel: t("Garder la routine"), confirmLabel: t("Supprimer définitivement")
  });
}

// ---------- Partage : privée / amis choisis / publique ----------
async function openShareModal(routine, onDone) {
  const friendships = await db.listFriendships();
  const friends = friendships.filter(f => f.status === "accepted");
  const profiles = await db.getProfiles(friends.map(f => f.other_uid));
  let visibility = routine.visibility || "private";
  // Par défaut, "Amis" coche tous les amis si la routine n'était encore partagée avec personne.
  const selected = new Set((routine.shared_with || []).length ? routine.shared_with : friends.map(f => f.other_uid));

  openModal(`
    <h3>${t("Partager « {name} »", { name: esc(routine.name) })}</h3>
    <div class="chip-row" id="vis-chips">
      ${Object.entries(db.ROUTINE_VISIBILITY).map(([k, label]) => `<div class="chip ${k === visibility ? "active" : ""}" data-vis="${k}">${label}</div>`).join("")}
    </div>
    <p class="muted" id="vis-help" style="font-size:13px;"></p>
    <div id="friend-picks"></div>
    <div class="btn-row" style="margin-top:14px;">
      <button class="btn btn-secondary" id="share-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="share-save">${t("Enregistrer")}</button>
    </div>
  `, (modalEl) => {
    const help = {
      private: t("Visible par toi seul."),
      friends: t("Visible par les amis cochés ci-dessous, dans leur onglet Découvrir. Ils peuvent la voter et l'ajouter à leur bibliothèque."),
      public: t("Visible par tous les utilisateurs dans Découvrir : ils peuvent la voter et l'ajouter à leur bibliothèque.")
    };
    function draw() {
      modalEl.querySelectorAll("[data-vis]").forEach(c => c.classList.toggle("active", c.dataset.vis === visibility));
      modalEl.querySelector("#vis-help").textContent = help[visibility];
      const picks = modalEl.querySelector("#friend-picks");
      if (visibility !== "friends") { picks.innerHTML = ""; return; }
      picks.innerHTML = friends.length === 0
        ? `<p class="muted">${t("Tu n'as pas encore d'amis. Ajoute-en depuis l'onglet Palmarès → Mes amis.")}</p>`
        : friends.map(f => `
          <label class="list-row" style="cursor:pointer;">
            <span class="list-row-title">${esc(profiles[f.other_uid]?.display_name || t("Utilisateur"))}</span>
            <input type="checkbox" data-friend="${esc(f.other_uid)}" ${selected.has(f.other_uid) ? "checked" : ""} style="width:auto;">
          </label>`).join("");
      picks.querySelectorAll("[data-friend]").forEach(cb => {
        cb.onchange = () => { if (cb.checked) selected.add(cb.dataset.friend); else selected.delete(cb.dataset.friend); };
      });
    }
    modalEl.querySelectorAll("[data-vis]").forEach(c => c.onclick = () => { visibility = c.dataset.vis; draw(); });
    modalEl.querySelector("#share-cancel").onclick = closeModal;
    modalEl.querySelector("#share-save").onclick = async () => {
      if (visibility === "friends" && selected.size === 0) { toast(t("Coche au moins un ami")); return; }
      const btn = modalEl.querySelector("#share-save");
      btn.disabled = true;
      try {
        const friendUids = new Set(friends.map(f => f.other_uid));
        await db.setRoutineSharing(routine.id, visibility, [...selected].filter(u => friendUids.has(u)));
        invalidate("routines");
        closeModal();
        toast(visibility === "private" ? t("Routine privée") : t("Routine partagée"));
        await onDone();
      } catch (err) {
        console.error("[Skullcrusher] Erreur partage routine", err);
        toast(t("Impossible de modifier le partage"));
        btn.disabled = false;
      }
    };
    draw();
  });
}

// ---------- Éditeur ----------
// opts.save(state) : enregistrement à la place de « mes routines » (ex.
// séance officielle modifiée par l'administrateur).
export async function openRoutineEditor(routine, onSaved, opts = {}) {
  const exercises = await getExercises();
  const state = {
    name: routine?.name || "",
    description: routine?.description || "",
    level: routine?.level || "",
    goal: routine?.goal || "",
    exercises: routine ? JSON.parse(JSON.stringify(routine.exercises || [])) : []
  };
  const options = (map, current) => `<option value="">—</option>` +
    Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === current ? "selected" : ""}>${esc(v)}</option>`).join("");

  const desktop = isDesktop();
  openModal(`
    <h3>${routine?.id ? t("Modifier la séance") : t("Nouvelle séance")}</h3>
    ${desktop ? `<div class="re-grid"><div>` : ""}
    <label>${t("Nom")}</label>
    <input id="r-name" value="${esc(state.name)}" placeholder="${t("ex: Push A")}" maxlength="80">
    <label>${t("Description (facultatif)")}</label>
    <textarea id="r-desc" rows="2" maxlength="500" placeholder="${t("ex: Séance pecs/épaules/triceps, 1h")}">${esc(state.description)}</textarea>
    <div class="field-row">
      <div><label>${t("Niveau")}</label><select id="r-level">${options(db.ROUTINE_LEVELS, state.level)}</select></div>
      <div><label>${t("Objectif")}</label><select id="r-goal">${options(db.ROUTINE_GOALS, state.goal)}</select></div>
    </div>
    <div id="r-exercises" style="margin-top:14px;"></div>
    <button class="btn btn-secondary btn-sm" id="r-add-ex" style="margin-top:6px;">+ ${desktop ? t("Ligne vide") : t("Ajouter un exercice")}</button>
    ${desktop ? `</div>
      <aside class="re-lib">
        <b style="font-size:14px;">${t("Bibliothèque d'exercices")}</b>
        <span class="muted" style="font-size:12px;">${t("Clique sur un exercice pour l'ajouter.")}</span>
        <input id="re-search" type="search" placeholder="${t("Rechercher…")}" style="margin-top:8px;">
        <div class="chip-row" id="re-muscles" style="margin:6px 0 0;"></div>
        <div class="re-lib-list" id="re-lib-list"></div>
      </aside></div>` : ""}
    <div style="height:16px"></div>
    <div class="btn-row">
      <button class="btn btn-secondary" id="r-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="r-save">${t("Enregistrer")}</button>
    </div>
  `, (modalEl) => {
    if (desktop) { modalEl.classList.add("modal-wide"); bindLibraryPanel(modalEl, state, exercises); }
    renderExerciseRows(modalEl, state, exercises);
    modalEl.querySelector("#r-add-ex").onclick = () => {
      state.exercises.push({ exercise_name: "", target_sets: 3, reps_target: "8-10", rest_seconds: 90, muscle_group: "Autre" });
      renderExerciseRows(modalEl, state, exercises);
    };
    modalEl.querySelector("#r-cancel").onclick = closeModal;
    modalEl.querySelector("#r-save").onclick = async () => {
      state.name = modalEl.querySelector("#r-name").value.trim();
      state.description = modalEl.querySelector("#r-desc").value.trim();
      state.level = modalEl.querySelector("#r-level").value;
      state.goal = modalEl.querySelector("#r-goal").value;
      if (!state.name) { toast(t("Donne un nom à la routine")); return; }
      if (/[<>]/.test(state.name + state.description)) { toast(t("Les caractères < et > ne sont pas autorisés.")); return; }
      state.exercises = state.exercises.filter(e => e.exercise_name.trim());
      // Groupe musculaire de chaque exercice (sert aux filtres de Découvrir) :
      // celui de la bibliothèque si le nom y figure, sinon deviné d'après le nom.
      const library = await getExercises();
      state.exercises.forEach(e => {
        e.exercise_name = e.exercise_name.trim();
        const known = library.find(x => x.name.toLowerCase() === e.exercise_name.toLowerCase());
        e.muscle_group = known?.muscle_group || guessMuscleGroup(e.exercise_name);
      });
      try {
        if (opts.save) await opts.save(state);
        else await db.saveRoutine(state, routine?.id || null);
      } catch (err) {
        console.error("[Skullcrusher] Erreur enregistrement routine", err);
        toast(t("Impossible d'enregistrer la routine"));
        return;
      }
      invalidate("routines");
      closeModal();
      toast(t("Routine enregistrée"));
      await onSaved();
    };
  });
}

// Ordinateur : bibliothèque d'exercices à droite de l'éditeur (recherche,
// filtre par muscle, clic = ajout en bas de la routine).
function bindLibraryPanel(modalEl, state, exercises) {
  const list = modalEl.querySelector("#re-lib-list");
  const search = modalEl.querySelector("#re-search");
  const muscles = [...new Set(exercises.map(e => e.muscle_group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
  let muscle = "";
  const chips = modalEl.querySelector("#re-muscles");
  const drawChips = () => {
    chips.innerHTML = [["", t("Tous")], ...muscles.map(m => [m, t(m)])].map(([k, label]) => `<div class="chip chip-sm ${k === muscle ? "active" : ""}" data-mu="${esc(k)}">${esc(label)}</div>`).join("");
    chips.querySelectorAll("[data-mu]").forEach(c => c.onclick = () => { muscle = c.dataset.mu; drawChips(); draw(); });
  };
  const norm = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const draw = () => {
    const q = norm(search.value.trim());
    const found = exercises.filter(e => (!muscle || e.muscle_group === muscle) && (!q || norm(e.name).includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name, "fr")).slice(0, 200);
    const inRoutine = new Set(state.exercises.map(e => e.exercise_name));
    list.innerHTML = found.map(e => `<button type="button" class="re-lib-item" data-lib="${esc(e.name)}">
      <span>${esc(e.name)}</span><small>${inRoutine.has(e.name) ? "✓ " : ""}${esc(t(e.muscle_group || "Autre"))} <span class="re-add">＋</span></small></button>`).join("")
      || `<p class="muted" style="font-size:13px; padding:8px;">${t("Aucun exercice trouvé.")}</p>`;
    list.querySelectorAll("[data-lib]").forEach(b => b.onclick = () => {
      const ex = exercises.find(x => x.name === b.dataset.lib);
      state.exercises.push(isCardio(ex.name)
        ? { exercise_name: ex.name, target_sets: 1, reps_target: "", rest_seconds: 60, muscle_group: ex.muscle_group || "Cardio" }
        : { exercise_name: ex.name, target_sets: 3, reps_target: "8-10", rest_seconds: 90, muscle_group: ex.muscle_group || "Autre" });
      renderExerciseRows(modalEl, state, exercises);
      draw();
    });
  };
  search.oninput = draw;
  modalEl._redrawLibrary = draw;
  drawChips(); draw();
}

// Champs d'objectif cardio d'un exercice de routine.
function cardioInputs(ex, i, which) {
  const f = {
    km: `<input class="r-ex-km re-num" data-i="${i}" type="text" inputmode="decimal" value="${esc(ex.target_distance_km ?? "")}" placeholder="km">`,
    min: `<input class="r-ex-min re-num" data-i="${i}" type="text" inputmode="numeric" value="${esc(ex.target_duration_min ?? "")}" placeholder="min">`,
    kmh: `<input class="r-ex-kmh re-num" data-i="${i}" type="text" inputmode="decimal" value="${esc(ex.target_speed_kmh ?? "")}" placeholder="km/h">`
  };
  return which.map(k => f[k]).join("");
}

function renderExerciseRows(modalEl, state, exercises) {
  const wrap = modalEl.querySelector("#r-exercises");
  const moveBtns = (i) => `<button type="button" data-up="${i}" title="${t("Monter")}" ${i === 0 ? "disabled" : ""}>↑</button><button type="button" data-down="${i}" title="${t("Descendre")}" ${i === state.exercises.length - 1 ? "disabled" : ""}>↓</button>`;
  if (isDesktop()) {
    wrap.innerHTML = state.exercises.length ? `
      <table class="re-table">
        <thead><tr><th>${t("Exercice")}</th><th>${t("Séries")}</th><th>${t("Reps cible")}</th><th>${t("Repos (s)")}</th><th>${t("Charge (kg)")}</th><th></th></tr></thead>
        <tbody>${state.exercises.map((ex, i) => `
          <tr class="re-row">
            <td style="position:relative;"><input class="r-ex-name" data-i="${i}" data-cardio="${isCardio(ex.exercise_name) ? 1 : 0}" value="${esc(ex.exercise_name)}" placeholder="${t("Nom de l'exercice")}"></td>
            <td><input class="r-ex-sets re-num" data-i="${i}" type="number" value="${esc(ex.target_sets)}"></td>
            <td>${isCardio(ex.exercise_name) ? `<div class="re-cardio">${cardioInputs(ex, i, ["km", "min"])}</div>` : `<input class="r-ex-reps re-reps" data-i="${i}" value="${esc(ex.reps_target)}" placeholder="8-10">`}</td>
            <td><input class="r-ex-rest re-num" data-i="${i}" type="number" value="${esc(ex.rest_seconds)}"></td>
            <td>${isCardio(ex.exercise_name) ? cardioInputs(ex, i, ["kmh"]) : `<input class="r-ex-kg re-num" data-i="${i}" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(ex.target_kg ?? "")}" placeholder="—">`}</td>
            <td class="re-actions">${moveBtns(i)}<button type="button" class="re-del" data-remove="${i}" title="${t("Retirer")}">✕</button></td>
          </tr>`).join("")}</tbody>
      </table>` : `<div class="re-empty">${t("Aucun exercice : clique dans la bibliothèque à droite pour en ajouter.")}</div>`;
  } else {
    wrap.innerHTML = state.exercises.map((ex, i) => `
    <div class="card" style="padding:12px; margin-bottom:8px;">
      <div style="position:relative;"><input class="r-ex-name" data-i="${i}" data-cardio="${isCardio(ex.exercise_name) ? 1 : 0}" value="${esc(ex.exercise_name)}" placeholder="${t("Nom de l'exercice")}"></div>
      <div class="field-row" style="margin-top:8px;">
        <div><label>${t("Séries")}</label><input class="r-ex-sets" data-i="${i}" type="number" value="${esc(ex.target_sets)}"></div>
        ${isCardio(ex.exercise_name) ? `
        <div><label>${t("Distance (km)")}</label>${cardioInputs(ex, i, ["km"])}</div>
        <div><label>${t("Durée (min)")}</label>${cardioInputs(ex, i, ["min"])}</div>
        <div><label>${t("Vitesse (km/h)")}</label>${cardioInputs(ex, i, ["kmh"])}</div>` : `
        <div><label>${t("Reps cible")}</label><input class="r-ex-reps" data-i="${i}" value="${esc(ex.reps_target)}" placeholder="8-10"></div>
        <div><label>${t("Repos (s)")}</label><input class="r-ex-rest" data-i="${i}" type="number" value="${esc(ex.rest_seconds)}"></div>
        <div><label>${t("Charge (kg)")}</label><input class="r-ex-kg" data-i="${i}" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(ex.target_kg ?? "")}" placeholder="—"></div>`}
      </div>
      ${isCardio(ex.exercise_name) ? `<p class="muted" style="font-size:12px; margin:6px 0 0;">🏃 ${t("Cardio : objectif en distance, durée ou vitesse (une ou plusieurs valeurs, toutes facultatives).")}</p>` : ""}
      <div class="re-actions" style="display:flex; gap:6px; margin-top:8px; align-items:center;">
        ${moveBtns(i)}
        <button class="btn btn-sm btn-danger" data-remove="${i}" style="width:auto; margin-left:auto;">${t("Retirer")}</button>
      </div>
    </div>
  `).join("");
  }
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= state.exercises.length) return;
    [state.exercises[i], state.exercises[j]] = [state.exercises[j], state.exercises[i]];
    renderExerciseRows(modalEl, state, exercises);
  };
  wrap.querySelectorAll("[data-up]").forEach(b => b.onclick = () => move(+b.dataset.up, -1));
  wrap.querySelectorAll("[data-down]").forEach(b => b.onclick = () => move(+b.dataset.down, 1));
  const names = exercises.map(e => e.name);
  wrap.querySelectorAll(".r-ex-name").forEach(inp => {
    attachAutocomplete(inp, names, (picked) => {
      const ex = exercises.find(e => e.name === picked);
      state.exercises[inp.dataset.i].exercise_name = picked;
      state.exercises[inp.dataset.i].muscle_group = ex?.muscle_group || "Autre";
    });
    inp.oninput = () => {
      const ex = exercises.find(e => e.name.toLowerCase() === inp.value.trim().toLowerCase());
      state.exercises[inp.dataset.i].exercise_name = inp.value;
      state.exercises[inp.dataset.i].muscle_group = ex?.muscle_group || "Autre";
    };
  });
  wrap.querySelectorAll(".r-ex-sets").forEach(inp => inp.oninput = () => state.exercises[inp.dataset.i].target_sets = parseInt(inp.value, 10) || (isCardio(state.exercises[inp.dataset.i].exercise_name) ? 1 : 3));
  // Cardio : objectifs distance / durée / vitesse (facultatifs).
  const pos = (v) => { const n = parseFloat(String(v).replace(",", ".")); return n > 0 ? n : null; };
  wrap.querySelectorAll(".r-ex-km").forEach(inp => inp.oninput = () => { state.exercises[inp.dataset.i].target_distance_km = pos(inp.value); });
  wrap.querySelectorAll(".r-ex-min").forEach(inp => inp.oninput = () => { const s = parseDuration(inp.value); state.exercises[inp.dataset.i].target_duration_min = s ? Math.round(s / 6) / 10 : null; });
  wrap.querySelectorAll(".r-ex-kmh").forEach(inp => inp.oninput = () => { state.exercises[inp.dataset.i].target_speed_kmh = pos(inp.value); });
  // Nom changé : un exercice qui devient (ou n'est plus) du cardio change de champs.
  wrap.querySelectorAll(".r-ex-name").forEach(inp => inp.addEventListener("change", () => {
    const ex = state.exercises[inp.dataset.i];
    if (ex && isCardio(ex.exercise_name) !== (inp.dataset.cardio === "1")) renderExerciseRows(modalEl, state, exercises);
  }));
  wrap.querySelectorAll(".r-ex-reps").forEach(inp => inp.oninput = () => state.exercises[inp.dataset.i].reps_target = inp.value);
  wrap.querySelectorAll(".r-ex-rest").forEach(inp => inp.oninput = () => state.exercises[inp.dataset.i].rest_seconds = parseInt(inp.value, 10) || 90);
  wrap.querySelectorAll(".r-ex-kg").forEach(inp => inp.oninput = () => {
    const kg = parseFloat(inp.value.replace(",", "."));
    state.exercises[inp.dataset.i].target_kg = kg >= 0 && kg <= 1000 ? kg : null;
  });
  wrap.querySelectorAll("[data-remove]").forEach(btn => btn.onclick = () => {
    state.exercises.splice(parseInt(btn.dataset.remove, 10), 1);
    renderExerciseRows(modalEl, state, exercises);
    modalEl._redrawLibrary?.();
  });
}
