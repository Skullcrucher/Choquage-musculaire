// ============================================================
// UTILITAIRES PARTAGÉS
// ============================================================
import { t, locale } from "./i18n.js";

// Version de l'app, à changer à CHAQUE mise en ligne :
//   APP_VERSION : numéro affiché, format 0.xx.yy — xx = nouvelles
//     fonctionnalités, yy = corrections (0.72.01, 0.72.02, puis 0.73.00…) ;
//   APP_BUILD : numéro interne, +1 à chaque mise en ligne, sans jamais
//     revenir en arrière. Il sert à détecter les mises à jour
//     (version.json), à versionner les modules et le cache du service
//     worker (CACHE_NAME dans service-worker.js doit valoir
//     skullcrusher-cache-v<APP_BUILD>).
// Puis : node tools/stamp-version.mjs
export const APP_VERSION = "0.99.05";
export const APP_BUILD = 126;

const HORNS_SVG = `<img class="toast-horns" src="icons/horns.png" alt="">`;

export function toast(msg, duration = 2200, options = {}) {
  const el = document.getElementById("toast");
  el.innerHTML = options.horns ? HORNS_SVG + `<span>${msg}</span>` : "";
  if (!options.horns) el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), duration);
}

// Échappe un texte avant de l'insérer dans du HTML (contenu ou attribut).
// Indispensable pour tout ce qui vient d'un autre utilisateur : pseudo,
// titre de séance, nom de routine ou d'exercice...
export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Petit rappel sous les chiffres « sensibles » (1RM estimée, progression,
// calories, plans) : ce sont des estimations, pas un avis de professionnel.
export function healthNoteHtml() {
  return `<p class="health-note">⚠️ ${t("Estimations indicatives : elles ne remplacent pas l'avis d'un coach diplômé ni d'un médecin. Tu restes responsable de l'usage que tu en fais.")} <a href="conditions.html" target="_blank" rel="noopener">${t("Conditions d'utilisation")}</a></p>`;
}

// Vide le service worker et les caches puis recharge la dernière version.
// ?refresh= contourne le cache HTTP de index.html (retiré ensuite par app.js).
export async function forceUpdate() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) || [];
    await Promise.all(regs.map(r => r.unregister()));
    const keys = (await window.caches?.keys()) || [];
    await Promise.all(keys.map(k => caches.delete(k)));
  } catch (e) {
    console.warn("[Skullcrusher] Mise à jour forcée incomplète :", e);
  }
  location.replace(location.pathname + "?refresh=" + Date.now() + location.hash);
}

// Type des nouvelles séries : « échec » par défaut (réglable dans Réglages
// → Minuteur de repos). Un RPE < 10 la repasse en série normale.
const LS_DEFAULT_SET_TYPE = "skullcrusher_default_set_type";
export function defaultSetType() {
  try { return localStorage.getItem(LS_DEFAULT_SET_TYPE) === "normal" ? "normal" : "failure"; } catch (_) { return "failure"; }
}
export function setDefaultSetType(type) {
  try { localStorage.setItem(LS_DEFAULT_SET_TYPE, type === "normal" ? "normal" : "failure"); } catch (_) {}
}

// N'accepte comme image que les data URL d'image (photos de profil) ou les
// URL https — jamais du texte qui pourrait sortir du `url('...')`.
export function safeImageUrl(url) {
  if (typeof url !== "string") return "";
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url)) return url;
  if (/^https:\/\/[^\s'"()<>\\]+$/.test(url)) return url;
  return "";
}

// options.onDismiss : appelé si l'utilisateur ferme en touchant à côté.
// options.locked : ne se ferme ni en touchant à côté ni avec le bouton retour.
export function openModal(innerHtml, onMount, options = {}) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<div class="modal">${innerHtml}</div>`;
  if (options.locked) backdrop.dataset.locked = "1";
  backdrop.addEventListener("click", (e) => {
    if (e.target !== backdrop || options.locked) return;
    closeModal();
    if (options.onDismiss) options.onDismiss();
  });
  document.body.appendChild(backdrop);
  document.body.style.overflow = "hidden";
  window.dispatchEvent(new Event("sc:modal-open")); // bouton retour Android (app.js)
  if (onMount) onMount(backdrop.querySelector(".modal"));
  return backdrop;
}

export function closeModal() {
  document.body.style.overflow = "";
  document.querySelectorAll(".modal-backdrop:not([data-locked])").forEach(el => el.remove());
  if (document.querySelector(".modal-backdrop")) document.body.style.overflow = "hidden";
  window.dispatchEvent(new Event("sc:modal-close"));
}

// Affichage ordinateur : écran large ET souris/trackpad (pas une tablette
// tactile). Classe « desktop » sur <html> (voir app.js et style.css).
export const DESKTOP_QUERY = "(min-width: 1000px) and (hover: hover) and (pointer: fine)";
export const isDesktop = () => document.documentElement.classList.contains("desktop");

// Cartes repliables (.fold, en-tête .fold-head) : un toucher sur l'en-tête
// déplie le détail. openSet garde les cartes ouvertes d'un affichage à l'autre.
export function bindFolds(root, openSet = null) {
  root.querySelectorAll(".fold").forEach(card => {
    const key = card.dataset.fold;
    if (openSet?.has(key)) card.classList.add("open");
    const head = card.querySelector(".fold-head");
    if (!head) return;
    head.setAttribute("role", "button");
    head.setAttribute("aria-expanded", card.classList.contains("open"));
    head.onclick = () => {
      const open = card.classList.toggle("open");
      head.setAttribute("aria-expanded", open);
      if (openSet) { if (open) openSet.add(key); else openSet.delete(key); }
    };
  });
}

// Avertissement avant une action qui arrête ou supprime quelque chose en
// cours (séance, routine du plan, plan actif). Se superpose à une fenêtre
// déjà ouverte sans la fermer. Résout true si l'utilisateur confirme.
// Le bouton par défaut (en rouge plein) est celui qui ANNULE l'action.
export function confirmDanger({ title, message = "", items = [], confirmLabel, cancelLabel }) {
  return new Promise((resolve) => {
    const backdrop = openModal(`
      <div class="danger-confirm">
        <div class="danger-icon">⚠️</div>
        <h3>${title}</h3>
        ${message ? `<p>${message}</p>` : ""}
        ${items.length ? `<ul>${items.map(i => `<li>${i}</li>`).join("")}</ul>` : ""}
        <button class="btn btn-primary" data-dc="keep">${cancelLabel || t("Annuler")}</button>
        <button class="btn btn-danger" data-dc="go" style="margin-top:8px;">${confirmLabel || t("Confirmer")}</button>
      </div>`, null, { locked: true });
    const done = (ok) => {
      backdrop.remove();
      if (!document.querySelector(".modal-backdrop")) document.body.style.overflow = "";
      window.dispatchEvent(new Event("sc:modal-close"));
      resolve(ok);
    };
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) done(false); });
    backdrop.querySelector('[data-dc="keep"]').onclick = () => done(false);
    backdrop.querySelector('[data-dc="go"]').onclick = () => done(true);
  });
}

export function fmtDate(iso, opts = {}) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric", ...opts });
}

export function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtDuration(startIso, endIso) {
  if (!startIso || !endIso) return "";
  const mins = Math.round((new Date(endIso) - new Date(startIso)) / 60000);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

// RM (charge maximale sur 1 rép.) — formule de Lombardi, d'après le tableau
// répétitions / coefficient : RM = poids × coefficient (ex. 65 kg × 7 →
// 65 × 1,23 = 80 kg). Au-delà de 10 reps, le tableau s'arrête : la série
// ne sert pas à estimer la RM (0).
export const LOMBARDI = [0, 1.00, 1.07, 1.10, 1.13, 1.16, 1.20, 1.23, 1.27, 1.32, 1.36];
export const RM_MAX_REPS = 10;
export function estimate1RM(weight, reps) {
  weight = Number(weight); reps = Math.round(Number(reps));
  if (!(weight > 0) || !(reps >= 1) || reps > RM_MAX_REPS) return 0;
  return Math.round(weight * LOMBARDI[reps] * 10) / 10;
}

// RM d'une liste de séries : la série la plus LOURDE (1 à 10 reps, hors
// échauffement), à charge égale celle qui a le plus de reps, × coefficient.
// → { kg, reps, rm, set } ou null.
export function rmBest(sets) {
  let best = null;
  for (const s of sets || []) {
    const kg = Number(s.weight_kg), reps = Math.round(Number(s.reps));
    if (!(kg > 0) || !(reps >= 1) || reps > RM_MAX_REPS || s.set_type === "warmup") continue;
    if (!best || kg > best.kg || (kg === best.kg && reps > best.reps)) best = { kg, reps, set: s };
  }
  return best ? { ...best, rm: estimate1RM(best.kg, best.reps) } : null;
}
export const rmOf = (sets) => rmBest(sets)?.rm || 0;

// RM par groupe (semaine, mois, séance) : { clé: RM }.
export function rmByKey(sets, keyFn) {
  const groups = {};
  (sets || []).forEach(s => { const k = keyFn(s); (groups[k] ||= []).push(s); });
  const out = {};
  Object.entries(groups).forEach(([k, list]) => { const v = rmOf(list); if (v) out[k] = v; });
  return out;
}

// Charge à proposer pour un nombre de reps visé, d'après la RM :
// RM ÷ coefficient (ex. RM 80 kg, 8 reps → 80 ÷ 1,27 = 63 kg), arrondie
// au pas de charge (step, 2,5 kg par défaut).
export function kgForReps(rm, reps, step = 2.5) {
  reps = Math.min(RM_MAX_REPS, Math.max(1, Math.round(Number(reps) || 0)));
  if (!(rm > 0) || !reps) return null;
  const v = rm / LOMBARDI[reps];
  return Math.max(step, Math.floor(v / step) * step);
}

// Part de la RM à utiliser pour un nombre de reps : 1 / coefficient de
// Lombardi jusqu'à 10 reps, puis environ 70 % à 12 reps, 60 % à 20 reps.
export function loadPct(reps) {
  const r = Math.max(1, Math.round(Number(reps) || 0));
  if (r <= RM_MAX_REPS) return 1 / LOMBARDI[r];
  return Math.max(0.5, 0.7 - (r - 12) * 0.0125);
}

// Début de semaine choisi dans Réglages : lundi (par défaut) ou dimanche.
// Sert au compteur « Cette semaine », aux semaines des plans et au
// calendrier. Le défi de la semaine reste du lundi au dimanche (commun à
// toute la communauté).
const LS_WEEK_START = "skullcrusher_week_start";
export function weekStartsSunday() {
  try { return localStorage.getItem(LS_WEEK_START) === "sun"; } catch (_) { return false; }
}
export function setWeekStartsSunday(on) {
  try { localStorage.setItem(LS_WEEK_START, on ? "sun" : "mon"); } catch (_) {}
}
// Statistiques : tout l'historique (imports Hevy… compris, par défaut) ou
// seulement les séances faites dans Skullcrusher.
const LS_STATS_SCOPE = "skullcrusher_stats_scope";
export function statsAppOnly() {
  try { return localStorage.getItem(LS_STATS_SCOPE) === "app"; } catch (_) { return false; }
}
export function setStatsAppOnly(on) {
  try { localStorage.setItem(LS_STATS_SCOPE, on ? "app" : "all"); } catch (_) {}
}
// Séances retenues pour les statistiques selon ce réglage.
export function statsWorkouts(workouts) {
  // Séances de test REP MAX : jamais dans les statistiques.
  const list = (workouts || []).filter(w => !w.rm_test);
  return statsAppOnly() ? list.filter(w => !w.imported_at) : list;
}

// Premier jour (minuit) de la semaine contenant `date`.
export function startOfWeek(date = new Date(), { iso = false } = {}) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const sunday = !iso && weekStartsSunday();
  d.setDate(d.getDate() - (sunday ? d.getDay() : (d.getDay() + 6) % 7));
  return d;
}
// Jours de la semaine dans l'ordre d'affichage (1 = lundi … 7 = dimanche).
export function weekDows() {
  return weekStartsSunday() ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];
}

export function isoWeek(dateIso) {
  const d = new Date(dateIso);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const week1 = new Date(d.getFullYear(), 0, 4);
  return d.getFullYear() + "-W" + String(1 + Math.round(((d - week1) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7)).padStart(2, "0");
}

export function uniqueSorted(arr) {
  return [...new Set(arr)].sort();
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// Redimensionne une image (fichier choisi par l'utilisateur) en petit carré
// compressé, encodé en data URL — assez léger pour tenir directement dans
// un document Firestore (pas besoin de Cloud Storage, donc pas de coût).
export function resizeImageFile(file, maxSize = 160, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(t("Lecture du fichier impossible")));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error(t("Image invalide")));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        const canvas = document.createElement("canvas");
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Notifications (fin de minuteur de repos) ----------
const LS_NOTIFY_KEY = "skullcrusher_notify_rest";

export function restNotificationsEnabled() {
  return localStorage.getItem(LS_NOTIFY_KEY) === "1";
}

export async function setRestNotificationsEnabled(enabled) {
  if (enabled) {
    if (!("Notification" in window)) return false;
    let perm = Notification.permission;
    if (perm === "default") perm = await Notification.requestPermission();
    if (perm !== "granted") return false;
  }
  localStorage.setItem(LS_NOTIFY_KEY, enabled ? "1" : "0");
  return true;
}

export async function fireRestEndNotification(body = "") {
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  if (!restNotificationsEnabled()) return;
  // Avec le push, c'est le serveur qui envoie la notification (même app
  // fermée) : on n'en affiche pas une deuxième ici.
  // (drapeau posé par timer-sync.js ; lu directement pour ne pas dépendre
  // de ce module, qu'un bloqueur de contenu pourrait empêcher de charger)
  try { if (localStorage.getItem("skullcrusher_push_enabled") === "1") return; } catch (_) {}
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(t("Repos terminé") + " 🤘", {
        body: body || t("C'est reparti pour la série suivante."),
        icon: "icons/icon-192.png",
        badge: "icons/icon-192.png",
        tag: "skullcrusher-rest-timer",
        renotify: true,
        silent: false,
        vibrate: [200, 100, 200]
      });
    } else {
      new Notification(t("Repos terminé"), { body: t("C'est reparti pour la série suivante.") });
    }
  } catch (e) {
    console.warn("[Skullcrusher] Notification impossible :", e);
  }
}

// ---------- Autocomplete léger ----------
// Remplace <datalist>, peu fiable sur Safari iOS. Affiche une liste
// filtrée (préfixe d'abord, puis sous-chaîne) sous le champ, au tap.
// Autocomplétion des noms d'exercices. Recherche bilingue : un terme
// anglais (« bench press ») trouve l'exercice français (voir exercise-search.js).
export function attachAutocomplete(inputEl, items, onSelect) {
  const wrap = document.createElement("div");
  wrap.className = "autocomplete-list";
  const parent = inputEl.parentElement;
  if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
  parent.appendChild(wrap);
  inputEl.setAttribute("autocomplete", "off");
  let search = null;
  import("./exercise-search.js").then(m => { search = m; m.loadAliases().then(() => { if (document.activeElement === inputEl) render(inputEl.value); }); }).catch(() => null);

  function render(filter) {
    const q = filter.trim().toLowerCase();
    if (!q) { wrap.innerHTML = ""; wrap.classList.remove("show"); return; }
    let matches;
    if (search) matches = search.searchExercises(q, items, 8);
    else {
      const starts = items.filter(i => i.toLowerCase().startsWith(q));
      const rest = items.filter(i => !i.toLowerCase().startsWith(q) && i.toLowerCase().includes(q));
      matches = [...starts, ...rest].slice(0, 8).map(name => ({ name }));
    }
    if (!matches.length) { wrap.innerHTML = ""; wrap.classList.remove("show"); return; }
    wrap.innerHTML = matches.map(m => `<div class="autocomplete-item" data-name="${esc(m.name)}">${esc(m.name)}${m.via ? ` <span class="autocomplete-via" title="${esc(filter.trim())}">EN</span>` : ""}</div>`).join("");
    wrap.classList.add("show");
    wrap.querySelectorAll(".autocomplete-item").forEach(el => {
      el.onmousedown = (e) => e.preventDefault(); // évite que le blur ferme avant le clic
      el.onclick = () => {
        inputEl.value = el.dataset.name;
        wrap.innerHTML = "";
        wrap.classList.remove("show");
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        wrap.innerHTML = "";
        wrap.classList.remove("show");
        onSelect(el.dataset.name);
      };
    });
  }
  inputEl.addEventListener("input", () => render(inputEl.value));
  inputEl.addEventListener("focus", () => render(inputEl.value));
  inputEl.addEventListener("blur", () => setTimeout(() => { wrap.innerHTML = ""; wrap.classList.remove("show"); }, 120));
}
