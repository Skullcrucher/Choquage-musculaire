// ============================================================
// PROFIL PUBLIC — mises en avant muscu + musique de salle
//
// Les séances et séries restent privées : ce que le profil montre est
// calculé sur l'appareil du propriétaire puis enregistré dans son
// document profiles/{uid} (lisible par les utilisateurs connectés).
// Rien n'est publié sans qu'il l'ait choisi : exercices phares cochés un
// par un, chiffres globaux derrière une case à cocher.
// ============================================================
import * as db from "./db.js";
import { openModal, closeModal, toast, esc, safeImageUrl, attachAutocomplete, estimate1RM, rmBest, rmOf, rmByKey, RM_MAX_REPS, statsWorkouts } from "./utils.js";
import { getExercises, getWorkouts, getSetsForExercise, getSetsForPeriod } from "./cache.js";
import { allTrends, trendBadgeHtml, trendDetail, TREND_DAYS } from "./trend.js";
import { t, tn, locale } from "./i18n.js";
import { sessionTonnage } from "./sanity.js";

const MAX_HIGHLIGHTS = 3;
const WEEK_MS = 7 * 24 * 3600 * 1000;

// ---------- Calculs (sur l'appareil du propriétaire) ----------
function monthKey(iso) {
  return String(iso || "").slice(0, 7);
}

function lastMonths(n) {
  const out = [];
  const d = new Date();
  d.setDate(1);
  for (let i = n - 1; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

async function computeHighlight(exerciseName) {
  const allSets = (await getSetsForExercise(exerciseName))
    .filter(s => s.weight_kg != null && s.reps != null && s.weight_kg > 0 && s.reps > 0 && s.set_type !== "warmup");
  // RM de Lombardi : série la plus lourde de 1 à 10 reps (le tableau
  // s'arrête à 10 reps).
  const sets = allSets.filter(s => s.reps <= RM_MAX_REPS);
  if (!sets.length) return { exercise: exerciseName, best_1rm: null, best_set: null, progress_pct: null, progress_months: null, monthly: [] };

  const best = rmBest(sets).set;

  const months = lastMonths(12);
  const byMonth = rmByKey(sets.filter(s => months.includes(monthKey(s.workout_start_time))), s => monthKey(s.workout_start_time));
  const monthly = months.map(m => ({ m, v: byMonth[m] ?? null }));

  // Progression : meilleure 1RM récente (8 dernières semaines) comparée au
  // plus ancien mois renseigné des 12 derniers mois.
  const recentSince = new Date(Date.now() - 8 * WEEK_MS).toISOString().slice(0, 10);
  const recent = sets.filter(s => (s.workout_start_time || "") >= recentSince);
  const firstMonth = monthly.find(x => x.v != null);
  let progress_pct = null, progress_months = null;
  if (recent.length && firstMonth) {
    const recentBest = rmOf(recent);
    const monthsAgo = months.length - 1 - months.indexOf(firstMonth.m);
    if (monthsAgo >= 2 && firstMonth.v > 0) {
      progress_pct = Math.round(((recentBest - firstMonth.v) / firstMonth.v) * 100);
      progress_months = monthsAgo;
    }
  }

  return {
    exercise: exerciseName,
    best_1rm: estimate1RM(best.weight_kg, best.reps),
    best_set: { kg: best.weight_kg, reps: best.reps, date: String(best.workout_start_time || "").slice(0, 10) },
    progress_pct,
    progress_months,
    monthly
  };
}

async function computePublicStats() {
  const { allSessions } = await import("./week-sessions.js");
  const workouts = allSessions(statsWorkouts(await getWorkouts())); // terminées, sans doublon ni date future
  const since = new Date(Date.now() - 12 * WEEK_MS).toISOString().slice(0, 10);
  const recent = workouts.filter(w => (w.start_time || "") >= since).length;
  return {
    workouts: workouts.length,
    tonnes: Math.round(workouts.reduce((a, w) => a + sessionTonnage(w), 0) / 1000),
    per_week: Math.round((recent / 12) * 10) / 10
  };
}

// Modules du profil, au choix dans « Modifier » (tous affichés par défaut,
// sauf les chiffres qui restent derrière leur case historique show_stats).
// i18n-keys: "Meilleures performances", "Progression du mois", "Exercices phares"
export const PROFILE_MODULES = [
  { key: "bests", label: "Meilleures performances", icon: "🏋️" },
  { key: "progress", label: "Progression du mois", icon: "📈" },
  { key: "highlights", label: "Exercices phares", icon: "🏆" }
];
export function profileModules(p) {
  const m = p?.profile_modules || {};
  const out = {};
  PROFILE_MODULES.forEach(x => { out[x.key] = m[x.key] !== false; });
  return out;
}

// Vitrine du profil, calculée sur l'appareil du propriétaire :
//  - meilleures performances (records des séances + séries des 3 derniers mois) ;
//  - progression du mois : nombre d'exercices en progression / stagnation /
//    régression et les plus fortes évolutions.
// full : liste complète des tendances (affichée au propriétaire seulement).
export async function computeShowcase() {
  // Préférences synchronisées (exercices unilatéraux) : même calcul sur
  // tous les appareils. Un échec de chargement des séries interrompt le
  // calcul : on n'enregistre jamais une progression vide par erreur.
  await db.loadRestPrefs().catch(() => null);
  const [allWorkouts, sets] = await Promise.all([getWorkouts(), getSetsForPeriod(13)]);
  const workouts = statsWorkouts(allWorkouts);
  const best = new Map();
  const consider = (exercise, kg, reps, date) => {
    if (!exercise || !(kg > 0) || !(reps > 0) || reps > RM_MAX_REPS) return;
    const one_rm = estimate1RM(kg, reps);
    const cur = best.get(exercise);
    // RM de Lombardi : la série la plus lourde (à charge égale, le plus de reps).
    if (!cur || kg > cur.kg || (kg === cur.kg && reps > cur.reps)) best.set(exercise, { exercise, kg, reps, one_rm, date: String(date || "").slice(0, 10) });
  };
  workouts.forEach(w => (w.records || []).forEach(r => consider(r.exercise, +r.kg, +r.reps, w.start_time)));
  sets.filter(s => s.set_type !== "warmup").forEach(s => consider(s.exercise_title, s.weight_kg, s.reps, s.workout_start_time));
  const best_lifts = [...best.values()].sort((a, b) => b.one_rm - a.one_rm).slice(0, 3);

  const full = allTrends(sets).sort((a, b) => b.pct - a.pct);
  const slim = (x) => ({ exercise: x.exercise, status: x.status, pct: x.pct, from: x.from, to: x.to, metric: x.metric, sessions: x.sessions });
  const progress = {
    up: full.filter(x => x.status === "up").length,
    flat: full.filter(x => x.status === "flat").length,
    down: full.filter(x => x.status === "down").length,
    top: full.filter(x => x.status === "up").slice(0, 5).map(slim),
    bottom: full.filter(x => x.status === "down").reverse().slice(0, 5).map(slim)
  };
  return {
    showcase: { best_lifts, progress, updated: new Date().toISOString().slice(0, 10), updated_at: new Date().toISOString() },
    full: full.map(slim)
  };
}

// Recalcule les mises en avant (après une séance, à l'enregistrement du profil).
export async function refreshMyProfileHighlights(profile = null) {
  const uid = db.getCurrentUser()?.uid;
  if (!uid) return;
  const p = profile || await db.getProfile(uid);
  const names = (p?.highlights || []).map(h => h.exercise).filter(Boolean);
  const patch = {};
  if (names.length) patch.highlights = await Promise.all(names.map(computeHighlight));
  if (p?.show_stats) patch.public_stats = await computePublicStats();
  try { patch.showcase = (await computeShowcase()).showcase; } catch (e) { console.warn("[Skullcrusher] Vitrine du profil", e); }
  // Totaux d'objectifs remplis (palmarès des amis).
  try { patch.stamps = await (await import("./stamps.js")).computeMyStampTotals(); } catch (e) { console.warn("[Skullcrusher] Palmarès", e); }
  if (Object.keys(patch).length) await db.updatePublicProfile(patch);
}

// ---------- Affichage ----------
function avatarHtml(profile, size) {
  const photo = safeImageUrl(profile?.photo_data_url);
  const name = profile?.display_name || "?";
  return photo
    ? `<div class="profile-avatar" style="width:${size}px; height:${size}px; background-image:url('${photo}');"></div>`
    : `<div class="profile-avatar" style="width:${size}px; height:${size}px; font-size:${Math.round(size * 0.4)}px;">${esc(name[0].toUpperCase())}</div>`;
}

function sparkline(monthly) {
  const vals = monthly.map(x => x.v);
  const present = vals.filter(v => v != null);
  if (present.length < 2) return "";
  const max = Math.max(...present), min = Math.min(...present);
  const span = Math.max(1, max - min);
  const w = 12, gap = 4, h = 36;
  const bars = vals.map((v, i) => {
    if (v == null) return `<rect x="${i * (w + gap)}" y="${h - 2}" width="${w}" height="2" rx="1" fill="var(--border)"/>`;
    const bh = 6 + Math.round(((v - min) / span) * (h - 6));
    return `<rect x="${i * (w + gap)}" y="${h - bh}" width="${w}" height="${bh}" rx="2" fill="var(--amber)"/>`;
  }).join("");
  const width = vals.length * (w + gap) - gap;
  return `<svg viewBox="0 0 ${width} ${h}" width="100%" height="${h}" preserveAspectRatio="none" aria-label="Meilleure 1RM par mois, 12 derniers mois">${bars}</svg>`;
}

function highlightCard(h) {
  const progress = h.progress_pct == null ? "" :
    `<span class="profile-progress ${h.progress_pct >= 0 ? "up" : "down"}">${h.progress_pct >= 0 ? "▲ +" : "▼ "}${t("{pct} % en {n} mois", { pct: h.progress_pct, n: h.progress_months })}</span>`;
  return `
    <div class="profile-highlight">
      <div class="list-row-title" style="margin-bottom:6px;">${esc(h.exercise)}</div>
      ${h.best_1rm == null ? `<p class="muted" style="margin:0;">${t("Pas encore de série enregistrée.")}</p>` : `
        <div style="display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;">
          <span class="num" style="font-size:30px; color:var(--amber);">${esc(h.best_1rm)} kg</span>
          <span class="muted" style="font-size:12px;">${t("1RM estimée")}</span>
        </div>
        <div class="muted" style="font-size:13px; margin:2px 0 8px;">${t("Meilleure série : {kg} kg × {reps}", { kg: esc(h.best_set.kg), reps: esc(h.best_set.reps) })}${progress ? " · " + progress : ""}</div>
        ${sparkline(h.monthly || [])}
      `}
    </div>`;
}

function liftValue(b) {
  return `${String(b.kg).replace(".", ",")} kg × ${b.reps}`;
}
// Bandeau : meilleures performances (selon les modules).
function bannerExtraHtml(sc, mods) {
  const bests = (sc?.best_lifts || []).slice(0, 3);
  return `
    ${mods.bests && bests.length ? `<div class="pf-bests">${bests.map(b => `
      <div class="pf-best"><span class="pf-best-val">${esc(liftValue(b))}</span><span class="pf-best-ex">${esc(b.exercise)}</span></div>`).join("")}</div>` : ""}`;
}

// Module « Progression du mois » : compteurs, plus fortes progressions et
// régressions ; pour soi, la liste complète de ses exercices.
function progressHtml(pr, full, isMe, updatedAt = null) {
  if (!pr || !(pr.up + pr.flat + pr.down)) {
    return isMe ? `<div class="profile-section-title">📈 ${t("Progression du mois")}</div><p class="muted" style="margin:0;">${t("Pas encore assez de séances ce mois-ci pour mesurer ta progression.")}</p>` : "";
  }
  const row = (x) => `<div class="pf-trend-row"><span class="pf-trend-ex">${esc(x.exercise)}</span>${trendBadgeHtml(x)}<span class="pf-trend-detail">${esc(trendDetail(x))}</span></div>`;
  return `
    <div class="profile-section-title">📈 ${t("Progression du mois")}</div>
    <div class="pf-trend-counts">
      <div class="pf-tc up"><b>${pr.up}</b><span>▲ ${t("en progression")}</span></div>
      <div class="pf-tc flat"><b>${pr.flat}</b><span>▬ ${t("stables")}</span></div>
      <div class="pf-tc down"><b>${pr.down}</b><span>▼ ${t("en baisse")}</span></div>
    </div>
    ${pr.top?.length ? `<div class="pf-trend-h">🚀 ${t("Plus fortes progressions")}</div>${pr.top.map(row).join("")}` : ""}
    ${pr.bottom?.length ? `<div class="pf-trend-h">⚠️ ${t("Plus fortes régressions")}</div>${pr.bottom.map(row).join("")}` : ""}
    ${isMe && full?.length ? `<button class="btn btn-secondary btn-sm" data-pf-all style="margin-top:8px;">${t("Voir tous mes exercices ({n})", { n: full.length })}</button>
      <div class="pf-trend-all" hidden>${full.map(row).join("")}</div>` : ""}
    <p class="muted" style="font-size:12px; margin:6px 0 0;">${t("Sur {n} jours : RM de Lombardi (ou reps sans charge) des dernières séances comparée au début du mois.", { n: TREND_DAYS })}${updatedAt ? ` ${t("Calculé le {date}.", { date: new Date(updatedAt).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) })}` : ""}</p>`;
}
function bindProgressToggle(root) {
  const btn = root.querySelector("[data-pf-all]");
  if (btn) btn.onclick = () => { const list = root.querySelector(".pf-trend-all"); list.hidden = !list.hidden; };
}

// Lien de l'app à partager (menu de partage du téléphone, sinon copie).
async function inviteFriends(name) {
  const url = location.origin + location.pathname;
  const text = t("{name} s'entraîne avec Skullcrusher 🤘 Rejoins-moi pour suivre tes séances, ton cardio et ton alimentation :", { name: name || t("Je") });
  if (navigator.share) {
    try { await navigator.share({ title: "Skullcrusher", text, url }); return; }
    catch (e) { if (e?.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast(t("Lien copié : colle-le où tu veux")); }
  catch (_) { toast(url, 6000); }
}

export async function openProfile(uid) {
  const myUid = db.getCurrentUser()?.uid;
  let profile;
  try {
    profile = await db.getProfile(uid);
  } catch (err) {
    console.error("[Skullcrusher] Profil introuvable", err);
    toast(t("Impossible d'ouvrir ce profil"));
    return;
  }
  profile = profile || {};
  const isMe = uid === myUid;
  const chips = [
    profile.level && db.ROUTINE_LEVELS[profile.level],
    profile.goal && db.ROUTINE_GOALS[profile.goal],
    profile.gym && `📍 ${profile.gym}`,
    profile.since_year && t("Muscu depuis {year}", { year: profile.since_year })
  ].filter(Boolean);
  const st = profile.show_stats ? profile.public_stats : null;
  const highlights = (profile.highlights || []).filter(h => h?.exercise);

  const mods = profileModules(profile);
  const showcase = profile.showcase || {};
  openModal(`
    <div class="pf-banner">
      <div class="pf-brand"><img src="icons/icon-192.png" alt=""><span>SKULLCRUSHER</span></div>
      <div class="pf-ident">
        ${avatarHtml(profile, 76)}
        <div style="min-width:0;">
          <div class="pf-name">${esc(profile.display_name || t("Utilisateur"))}${isMe ? ` <span class="pf-me">${t("toi")}</span>` : ""}</div>
          ${profile.bio ? `<p class="pf-bio">${esc(profile.bio)}</p>` : ""}
        </div>
      </div>
      ${chips.length ? `<div class="chip-row" style="margin:10px 0 0;">${chips.map(c => `<span class="routine-badge">${esc(c)}</span>`).join("")}</div>` : ""}
      <div id="pf-banner-extra">${bannerExtraHtml(showcase, mods)}</div>
    </div>
    ${isMe ? `<div class="pf-share-row">
      <button class="btn btn-primary btn-sm" id="pf-share-card">📸 ${t("Partager ma carte")}</button>
      <button class="btn btn-secondary btn-sm" id="pf-invite">🔗 ${t("Inviter des potes")}</button>
    </div>` : ""}

    ${st ? `<div class="stat-grid" style="margin-top:14px;">
      <div class="stat-box"><span class="num">${esc(st.workouts)}</span><span class="lbl">${t("séances")}</span></div>
      <div class="stat-box"><span class="num">${esc(st.tonnes)}</span><span class="lbl">${t("tonnes")}</span></div>
      <div class="stat-box"><span class="num">${esc(st.per_week)}</span><span class="lbl">${t("séances / sem.")}</span></div>
    </div>` : ""}

    ${mods.progress ? `<div id="pf-progress">${progressHtml(showcase.progress, null, isMe, showcase.updated_at || showcase.updated)}</div>` : ""}

    ${mods.highlights && highlights.length ? `<div class="profile-section-title">🏆 ${t("Exercices phares")}</div>${highlights.map(highlightCard).join("")}` : ""}

    ${!highlights.length && !st && !profile.bio && !chips.length && !(showcase.best_lifts || []).length && !(isMe && mods.progress)
      ? `<p class="muted" style="margin-top:14px;">${isMe ? t("Ton profil est encore vide : ajoute tes exercices phares.") : t("Ce profil n'a encore rien mis en avant.")}</p>` : ""}

    <div class="btn-row" style="margin-top:16px;">
      <button class="btn btn-secondary" id="pf-close">${t("Fermer")}</button>
      ${isMe ? `<button class="btn btn-primary" id="pf-edit">${t("Modifier")}</button>` : ""}
    </div>
    ${!isMe ? `<button class="report-link" id="pf-report">🚩 ${t("Signaler ce profil")}</button>` : ""}
  `, (modalEl) => {
    modalEl.querySelector("#pf-close").onclick = closeModal;
    bindProgressToggle(modalEl);
    if (isMe) {
      modalEl.querySelector("#pf-share-card").onclick = async () => {
        closeModal();
        (await import("./share-card.js")).openShareCard({ kind: "profile", profileData: { showcase: profile.showcase || {}, modules: mods } });
      };
      modalEl.querySelector("#pf-invite").onclick = () => inviteFriends(profile.display_name);
      // Vitrine recalculée à l'ouverture (et enregistrée) : toujours à jour,
      // avec la liste complète des tendances pour soi.
      computeShowcase().then(({ showcase: fresh, full }) => {
        profile.showcase = fresh;
        const extra = modalEl.querySelector("#pf-banner-extra");
        if (extra) extra.innerHTML = bannerExtraHtml(fresh, mods);
        const prog = modalEl.querySelector("#pf-progress");
        if (prog) { prog.innerHTML = progressHtml(fresh.progress, full, true, fresh.updated_at); bindProgressToggle(prog); }
        db.updatePublicProfile({ showcase: fresh }).catch(e => console.warn("[Skullcrusher] Vitrine non enregistrée", e));
      }).catch(e => console.warn("[Skullcrusher] Vitrine du profil", e));
    }
    const reportBtn = modalEl.querySelector("#pf-report");
    if (reportBtn) reportBtn.onclick = () => openReportDialog(uid, profile.display_name || t("Utilisateur"));
    const edit = modalEl.querySelector("#pf-edit");
    if (edit) edit.onclick = () => { closeModal(); openProfileEditor(() => openProfile(uid)); };
  });
}

// ---------- Signaler un profil à l'administrateur ----------
// i18n-keys: "Contenu inapproprié", "Faux profil / usurpation", "Harcèlement ou insultes", "Spam ou publicité", "Autre"
const REPORT_LABELS = { inappropriate: "Contenu inapproprié", fake: "Faux profil / usurpation", harassment: "Harcèlement ou insultes", spam: "Spam ou publicité", other: "Autre" };
export const reportReasonLabel = (r) => t(REPORT_LABELS[r] || "Autre");

function openReportDialog(targetUid, name) {
  closeModal();
  openModal(`
    <h3>🚩 ${t("Signaler {name}", { name: esc(name) })}</h3>
    <p class="muted" style="margin-top:0;">${t("Le signalement est envoyé à l'administrateur de l'app, qui le verra seul. La personne signalée n'est pas prévenue.")}</p>
    <label>${t("Motif")}</label>
    <div id="rp-reasons">
      ${db.REPORT_REASONS.map((r, i) => `<label class="list-row" style="cursor:pointer;"><span>${reportReasonLabel(r)}</span><input type="radio" name="rp-reason" value="${r}" ${i === 0 ? "checked" : ""} style="width:auto;"></label>`).join("")}
    </div>
    <label>${t("Précisions (facultatif)")}</label>
    <textarea id="rp-comment" rows="3" maxlength="300" placeholder="${t("Qu'est-ce qui pose problème ?")}"></textarea>
    <p id="rp-error" style="color:var(--red); min-height:1em; margin:4px 0;"></p>
    <div class="btn-row">
      <button class="btn btn-secondary" id="rp-cancel">${t("Annuler")}</button>
      <button class="btn btn-danger" id="rp-send">${t("Envoyer le signalement")}</button>
    </div>
  `, (m) => {
    m.querySelector("#rp-cancel").onclick = closeModal;
    m.querySelector("#rp-send").onclick = async (e) => {
      const comment = m.querySelector("#rp-comment").value.trim();
      if (/[<>]/.test(comment)) { m.querySelector("#rp-error").textContent = t("Les caractères < et > ne sont pas autorisés."); return; }
      e.target.disabled = true;
      try {
        await db.reportProfile(targetUid, m.querySelector("[name=rp-reason]:checked").value, comment);
        closeModal();
        toast(t("Signalement envoyé. Merci !"), 3000);
      } catch (err) {
        console.warn("[Skullcrusher] Signalement", err);
        m.querySelector("#rp-error").textContent = /permission/i.test(err?.message || err?.code || "")
          ? t("Tu as déjà signalé ce profil : l'administrateur va l'examiner.")
          : t("Envoi impossible, réessaie.");
        e.target.disabled = false;
      }
    };
  });
}

// ---------- Édition ----------
export async function openProfileEditor(onSaved = () => {}) {
  const uid = db.getCurrentUser()?.uid;
  const [profile, exercises] = await Promise.all([db.getProfile(uid).catch(() => null), getExercises()]);
  const p = profile || {};
  const names = exercises.map(e => e.name);
  const hl = (p.highlights || []).map(h => h.exercise);
  const opt = (map, cur) => `<option value="">—</option>` + Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
  const year = new Date().getFullYear();
  const mods = profileModules(p);

  openModal(`
    <h3>${t("Mon profil public")}</h3>
    <p class="muted" style="margin-top:-6px;">${t("Visible par les utilisateurs de l'app. Tes séances restent privées.")}</p>

    <label>${t("Bio")}</label>
    <textarea id="pf-bio" rows="2" maxlength="160" placeholder="${t("ex : Powerlifter du dimanche, fan de squat")}">${esc(p.bio || "")}</textarea>
    <div class="field-row">
      <div><label>${t("Niveau")}</label><select id="pf-level">${opt(db.ROUTINE_LEVELS, p.level)}</select></div>
      <div><label>${t("Objectif")}</label><select id="pf-goal">${opt(db.ROUTINE_GOALS, p.goal)}</select></div>
    </div>
    <div class="field-row">
      <div><label>${t("Salle")}</label><input id="pf-gym" maxlength="60" value="${esc(p.gym || "")}" placeholder="${t("ex : Basic-Fit Lyon 7")}"></div>
      <div><label>${t("Muscu depuis")}</label><input id="pf-since" type="number" min="1950" max="${year}" value="${esc(p.since_year || "")}" placeholder="${year - 3}"></div>
    </div>
    <div class="profile-section-title">🧩 ${t("Modules affichés sur mon profil")}</div>
    <div class="pf-modules">
      ${PROFILE_MODULES.map(m => `<label class="pf-module"><input type="checkbox" data-mod="${m.key}" ${mods[m.key] ? "checked" : ""}> <span>${m.icon} ${t(m.label)}</span></label>`).join("")}
      <label class="pf-module"><input type="checkbox" id="pf-stats" ${p.show_stats ? "checked" : ""}> <span>📊 ${t("Mes chiffres (séances, tonnes, rythme)")}</span></label>
    </div>

    <div class="profile-section-title">🏆 ${t("Exercices phares ({n} max)", { n: MAX_HIGHLIGHTS })}</div>
    <p class="muted" style="margin-top:0; font-size:13px;">${t("Pour chacun : ta RM (Lombardi), ta série la plus lourde et ta progression sur 12 mois, mises à jour après chaque séance.")}</p>
    ${Array.from({ length: MAX_HIGHLIGHTS }, (_, i) => `<div style="position:relative; margin-bottom:8px;"><input class="pf-hl" data-i="${i}" value="${esc(hl[i] || "")}" placeholder="${t("Exercice {n}", { n: i + 1 })}"></div>`).join("")}

    <p id="pf-error" style="color:var(--red); min-height:1em;"></p>

    <div class="btn-row">
      <button class="btn btn-secondary" id="pf-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="pf-save">${t("Enregistrer")}</button>
    </div>
  `, (modalEl) => {
    modalEl.querySelectorAll(".pf-hl").forEach(inp => attachAutocomplete(inp, names, () => {}));
    modalEl.querySelector("#pf-cancel").onclick = closeModal;
    modalEl.querySelector("#pf-save").onclick = async () => {
      const val = (id) => modalEl.querySelector(id).value.trim();
      const err = modalEl.querySelector("#pf-error");
      const texts = [val("#pf-bio"), val("#pf-gym")];
      if (texts.some(x => /[<>]/.test(x))) { err.textContent = t("Les caractères < et > ne sont pas autorisés."); return; }
      const since = parseInt(val("#pf-since"), 10);
      const highlightNames = [...new Set([...modalEl.querySelectorAll(".pf-hl")].map(i => i.value.trim()).filter(Boolean))].slice(0, MAX_HIGHLIGHTS);

      const btn = modalEl.querySelector("#pf-save");
      btn.disabled = true;
      btn.textContent = t("Calcul des stats…");
      err.textContent = "";
      try {
        const showStats = modalEl.querySelector("#pf-stats").checked;
        const [highlights, publicStats] = await Promise.all([
          Promise.all(highlightNames.map(computeHighlight)),
          showStats ? computePublicStats() : Promise.resolve(null)
        ]);
        await db.updatePublicProfile({
          bio: val("#pf-bio"),
          level: val("#pf-level"),
          goal: val("#pf-goal"),
          gym: val("#pf-gym"),
          since_year: since >= 1950 && since <= year ? since : null,
          show_stats: showStats,
          public_stats: publicStats,
          highlights,
          profile_modules: Object.fromEntries([...modalEl.querySelectorAll("[data-mod]")].map(c => [c.dataset.mod, c.checked])),
          showcase: (await computeShowcase().catch(() => null))?.showcase || p.showcase || null
        });
        closeModal();
        toast(t("Profil mis à jour"));
        onSaved();
      } catch (e) {
        console.error("[Skullcrusher] Enregistrement du profil public", e);
        err.textContent = t("Enregistrement impossible, réessaie.");
        btn.disabled = false;
        btn.textContent = t("Enregistrer");
      }
    };
  });
}
