// ============================================================
// POINT D'ENTRÉE — authentification puis routage entre onglets
// ============================================================
import { renderSeance } from "./workout.js";
import { renderStats } from "./stats.js";
import { renderBiblio } from "./library.js";
import { renderPalmares } from "./palmares.js";
import { renderReglages } from "./settings.js";
import { initAuth, renderLoginGate, renderUnauthorizedGate, isAuthorized } from "./auth.js";
import { t, translateStatic } from "./i18n.js";
import { esc, DESKTOP_QUERY } from "./utils.js";
import { applyAccent, loadAccentFromAccount, applyGlass, loadGlassFromAccount, applyWallpaper } from "./theme.js";
import { EXTRA_RENDER, setupDesktopTabs, visibleTabOrder } from "./desktop-tabs.js";

applyAccent();
applyGlass();
applyWallpaper();

// Chaque écran affiche son propre gros titre : la barre du haut garde
// toujours le nom de l'app.
// Quatre onglets : Aujourd'hui (séance, objectifs du jour), Calendrier
// (historique, stats, impression), Plans (muscu, cardio, alimentation,
// exercices) et Palmarès (classement, amis, profil).
const TABS = {
  today: { render: renderSeance },
  calendrier: { render: renderStats },
  plans: { render: renderBiblio },
  palmares: { render: renderPalmares },
  // Réglages : ouverts par la photo de profil (en haut à droite).
  reglages: { render: renderReglages },
  // Onglets en plus sur ordinateur (barre latérale personnalisable).
  ...Object.fromEntries(Object.entries(EXTRA_RENDER).map(([k, render]) => [k, { render }]))
};
// Anciens onglets (versions précédentes de l'app).
const OLD_TABS = { seance: "today", progres: "calendrier", historique: "calendrier", stats: "calendrier", biblio: "plans", feed: "today", musique: "today", reglages: "today" };
export const HOME_TAB = "today";

// Photo de profil (ou initiale) en haut à droite : ouvre les Réglages.
const topAvatar = document.getElementById("topbar-avatar");
export async function refreshTopAvatar() {
  if (!topAvatar) return;
  try {
    const db = await import("./db.js");
    const u = db.getCurrentUser();
    if (!u) { topAvatar.hidden = true; return; }
    const prof = await db.getProfile(u.uid).catch(() => null);
    // Début de semaine choisi sur un autre appareil.
    if (prof?.stats_scope === "app" || prof?.stats_scope === "all") {
      const { setStatsAppOnly } = await import("./utils.js");
      setStatsAppOnly(prof.stats_scope === "app");
    }
    if (prof?.week_start === "sun" || prof?.week_start === "mon") {
      const { setWeekStartsSunday } = await import("./utils.js");
      setWeekStartsSunday(prof.week_start === "sun");
    }
    const { safeImageUrl } = await import("./utils.js");
    const photo = safeImageUrl(prof?.photo_data_url || u.photoURL || "");
    const name = prof?.display_name || u.displayName || u.email || "?";
    topAvatar.hidden = false;
    topAvatar.setAttribute("aria-label", t("Réglages"));
    topAvatar.style.backgroundImage = photo ? `url('${photo}')` : "";
    topAvatar.textContent = photo ? "" : name.trim()[0].toUpperCase();
  } catch (e) { console.warn("[Skullcrusher] Avatar", e); }
}
topAvatar?.addEventListener("click", () => switchTab("reglages"));

// Ordinateur ou smartphone : deux mises en page (voir style.css, html.desktop).
const desktopMq = window.matchMedia(DESKTOP_QUERY);
const applyLayout = () => document.documentElement.classList.toggle("desktop", desktopMq.matches);
applyLayout();
desktopMq.addEventListener?.("change", applyLayout);

const view = document.getElementById("view");
const tabbar = document.getElementById("tabbar");
let activeTab = localStorage.getItem("skullcrusher_last_tab") || HOME_TAB;
activeTab = OLD_TABS[activeTab] || activeTab;
if (!TABS[activeTab] || (EXTRA_RENDER[activeTab] && !desktopMq.matches)) activeTab = HOME_TAB;
let renderToken = 0;
let appReady = false; // connecté et autorisé : les onglets peuvent s'afficher

// ---------- Bouton « retour » (Android) ----------
// Le retour ferme d'abord la fenêtre ouverte, sinon ramène sur l'onglet
// Aujourd'hui ; depuis Aujourd'hui, il quitte l'application.
//
// Chrome sur Android ignore les entrées d'historique ajoutées sans action de
// l'utilisateur : on utilise donc CloseWatcher, l'API prévue pour le bouton
// retour (Chrome 120+). Une seule « veille » active à la fois, recréée après
// chaque retour tant qu'il reste quelque chose à fermer. Sans CloseWatcher
// (Firefox, Safari…), repli sur une entrée d'historique « garde ».
const needsBackIntercept = () => activeTab !== HOME_TAB || !!document.querySelector(".modal-backdrop");

function handleBack() {
  const backdrop = [...document.querySelectorAll(".modal-backdrop")].pop();
  if (backdrop) {
    // Même effet qu'un appui à côté de la fenêtre (annule proprement).
    backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return;
  }
  if (activeTab !== HOME_TAB) switchTab(HOME_TAB);
}

const hasCloseWatcher = typeof window.CloseWatcher === "function";
let closeWatcher = null;
let backGuard = false;
let ignoreNextPop = false;

function syncBackHandling() {
  const need = needsBackIntercept();
  if (hasCloseWatcher) {
    if (need && !closeWatcher) {
      try {
        closeWatcher = new CloseWatcher();
        closeWatcher.onclose = () => { closeWatcher = null; handleBack(); setTimeout(syncBackHandling, 0); };
      } catch (_) { closeWatcher = null; }
    } else if (!need && closeWatcher) {
      const w = closeWatcher; closeWatcher = null; w.onclose = null; w.destroy();
    }
    return;
  }
  if (need && !backGuard) {
    backGuard = true;
    history.pushState({ skullcrusher: "guard" }, "");
  } else if (!need && backGuard) {
    // Sur Aujourd'hui sans fenêtre : la garde est retirée sans bruit pour que
    // le premier retour quitte l'app.
    backGuard = false;
    ignoreNextPop = true;
    history.back();
  }
}
if (!hasCloseWatcher) {
  window.addEventListener("popstate", (e) => {
    if (ignoreNextPop) { ignoreNextPop = false; return; }
    // Retour sur une entrée qui n'est pas notre garde alors qu'aucune n'était
    // posée (Firefox) : rien à fermer, on laisse le navigateur faire.
    if (!backGuard && !needsBackIntercept()) return;
    backGuard = false;
    handleBack();
    setTimeout(syncBackHandling, 0);
    // Jamais d'écran vide après un retour.
    setTimeout(() => { if (view && !view.children.length && appReady) switchTab(activeTab); }, 50);
  });
}
// Retour vers l'app restaurée depuis le cache du navigateur (Firefox) :
// si l'écran est resté vide, on redessine l'onglet au lieu d'un écran noir.
window.addEventListener("pageshow", (e) => {
  if (e.persisted && view && !view.children.length && appReady) switchTab(activeTab);
});
window.addEventListener("sc:modal-open", () => setTimeout(syncBackHandling, 0));
window.addEventListener("sc:modal-close", () => setTimeout(syncBackHandling, 0));
// Chaque appui de l'utilisateur donne l'occasion de (re)poser la veille avec
// une « activation utilisateur », ce que Chrome exige pour la respecter.
document.addEventListener("pointerdown", () => setTimeout(syncBackHandling, 0), true);

// ---------- Transitions entre onglets ----------
// L'écran quitté glisse et s'efface du côté opposé à l'onglet choisi ;
// le nouveau arrive de l'autre côté. La pastille de la barre suit l'onglet.
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const tabPill = document.getElementById("tab-pill");

export function placeTabPill(animate = true) {
  if (!tabPill || !tabbar) return;
  const btn = tabbar.querySelector(`.tab-btn[data-tab="${activeTab}"]`);
  if (!btn || !btn.offsetWidth) { tabPill.style.opacity = "0"; return; }
  if (!animate) tabPill.style.transition = "none";
  tabPill.style.opacity = "1";
  tabPill.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`;
  tabPill.style.width = `${btn.offsetWidth}px`;
  tabPill.style.height = `${btn.offsetHeight}px`;
  if (!animate) { void tabPill.offsetWidth; tabPill.style.transition = ""; }
}
window.addEventListener("resize", () => placeTabPill(false));
desktopMq.addEventListener?.("change", () => setTimeout(() => placeTabPill(false), 50));

function animateTabChange(from, to) {
  if (!view || from === to || reduceMotion.matches || !view.children.length) return;
  const order = [...visibleTabOrder(tabbar), "reglages"];
  const dir = order.indexOf(to) >= order.indexOf(from) ? 1 : -1;
  // Ancien écran : déplacé (pas copié) dans un calque qui s'efface.
  const r = view.getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.className = "view view-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.cssText = `top:${r.top}px; left:${r.left}px; width:${r.width}px; height:${r.height}px;`;
  const inner = document.createElement("div");
  inner.style.transform = `translateY(${-view.scrollTop}px)`;
  while (view.firstChild) inner.appendChild(view.firstChild);
  ghost.appendChild(inner);
  view.after(ghost);
  ghost.style.setProperty("--dir", dir);
  view.style.setProperty("--dir", dir);
  view.classList.remove("view-enter"); void view.offsetWidth; view.classList.add("view-enter");
  setTimeout(() => ghost.remove(), 420);
  setTimeout(() => view.classList.remove("view-enter"), 560);
}

async function switchTab(tab) {
  // En quittant les Réglages : la photo de profil a peut-être changé.
  if (activeTab === "reglages" && tab !== "reglages") refreshTopAvatar();
  const prevTab = activeTab;
  activeTab = tab;
  if (appReady) animateTabChange(prevTab, tab);
  topAvatar?.classList.toggle("active", tab === "reglages");
  setTimeout(syncBackHandling, 0);
  const myToken = ++renderToken;
  localStorage.setItem("skullcrusher_last_tab", tab);
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  placeTabPill();
  view.innerHTML = `<div class="empty-state"><span class="num">···</span>${t("Chargement")}</div>`;
  view.scrollTop = 0; // #view est le conteneur qui défile (voir style.css)
  try {
    await Promise.race([
      TABS[tab].render(view),
      new Promise((_, reject) => setTimeout(() => reject(new Error(t("Ça prend trop de temps à charger. Vérifie ta connexion, ou qu'aucun bloqueur de contenu ne bride ce site."))), 20000))
    ]);
  } catch (e) {
    console.error(e);
    if (myToken === renderToken) {
      view.innerHTML = `<div class="empty-state">${t("Erreur de chargement.")}<br><span class="muted">${esc(e.message)}</span><br><br><button class="btn btn-secondary" id="retry-tab" style="width:auto; display:inline-flex;">${t("Réessayer")}</button></div>`;
      const retryBtn = document.getElementById("retry-tab");
      if (retryBtn) retryBtn.onclick = () => switchTab(tab);
    }
  }
}

translateStatic();

// Adresse propre après une réparation automatique (?refresh=…).
if (/[?&]refresh=/.test(location.search)) {
  history.replaceState(history.state, "", location.pathname + location.search.replace(/[?&]refresh=\d+/, "").replace(/^&/, "?") + location.hash);
}

document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
// Ordinateur : onglets en plus, montrés / cachés / réordonnés.
setupDesktopTabs(tabbar, (tab) => switchTab(tab), () => {
  // Onglet devenu caché (passage sur téléphone, ou retiré) : retour à l'accueil.
  const btn = tabbar.querySelector(`.tab-btn[data-tab="${activeTab}"]`);
  if (activeTab !== "reglages" && (!btn || btn.hidden) && appReady) switchTab(HOME_TAB);
  else setTimeout(() => placeTabPill(false), 30);
});

function updateSyncStatus() {
  const el = document.getElementById("sync-status");
  el.classList.toggle("offline", !navigator.onLine);
  el.textContent = navigator.onLine ? "" : "";
}
window.addEventListener("online", updateSyncStatus);
window.addEventListener("offline", updateSyncStatus);
updateSyncStatus();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js").catch(err => console.warn("SW registration failed", err));
  });
}

let appStarted = false;

initAuth((user) => {
  if (user) {
    // Diagnostic temporaire : compare l'email du token réel à la liste
    // blanche des règles Firestore, pour repérer un éventuel décalage
    // (email non vérifié, compte différent, jeton périmé...).
    user.getIdTokenResult().then((token) => {
      console.log("[Skullcrusher] Diagnostic connexion → email:", JSON.stringify(user.email), "| email_verified:", token.claims.email_verified, "| uid:", user.uid, "| token émis:", token.issuedAtTime, "| token expire:", token.expirationTime);
    }).catch((e) => console.error("[Skullcrusher] Diagnostic connexion → erreur lecture token:", e));
  }
  appReady = !!(user && isAuthorized(user));
  if (user && isAuthorized(user)) {
    tabbar.style.display = "flex";
    if (!appStarted) {
      appStarted = true;
      loadAccentFromAccount();
      loadGlassFromAccount();
      switchTab(activeTab);
      refreshTopAvatar();
      // Administrateur : pastille des signalements en attente.
      import("./settings.js").then(m => m.checkReportsBadge()).catch(() => null);
      // Doublons fusionnés par d'autres (administrateur…) : appliqués à ses données.
      import("./cache.js").then(async c => {
        await c.getExercises();
        const n = await (await import("./db.js")).applyExerciseMerges();
        if (n) c.invalidate("sets", "routines");
      }).catch(e => console.warn("[Skullcrusher] Fusion des doublons :", e));
      // Nouvelle version publiée ? Proposée d'abord, puis les conditions
      // d'utilisation (avertissement santé : accord une fois par compte).
      import("./update-check.js").then(m => m.checkForUpdate({ force: true })).catch(() => null)
        .then(() => import("./terms.js")).then(m => m.ensureTermsAccepted(user)).catch(e => console.warn("[Skullcrusher] Conditions :", e));
      // Musique retirée de l'app : jeton et données Spotify effacés (une fois).
      import("./db.js").then(async m => {
        const p = await m.getPrivateData().catch(() => null);
        if (p?.spotify_refresh_token || p?.spotify_client_id || p?.spotify_token_client_id) await m.purgeSpotifyData();
      }).catch(e => console.warn("[Skullcrusher] Nettoyage Spotify :", e));
      // Totaux d'objectifs (palmarès des amis), à jour à chaque ouverture.
      setTimeout(() => import("./stamps.js").then(m => m.publishMyStamps(true)).catch(e => console.warn("[Skullcrusher] Palmarès :", e)), 5000);
      // Préférences synchronisées (temps de repos, exercices unilatéraux),
      // puis, une fois par jour, vitrine et progression du profil public
      // recalculées : les visiteurs voient des chiffres à jour.
      import("./db.js").then(m => m.loadRestPrefs()).catch(() => null).then(() => {
        const key = "skullcrusher_profile_refresh_day", today = new Date().toDateString();
        let last = null; try { last = localStorage.getItem(key); } catch (_) {}
        if (last === today) return;
        // Liste d'amis lisible par ses amis (suggestions « amis d'amis »).
        import("./db.js").then(async m => m.syncMyFriendList(await m.listFriendUids())).catch(e => console.warn("[Skullcrusher] Liste d'amis :", e));
        setTimeout(() => import("./profile.js").then(m => m.refreshMyProfileHighlights())
          .then(() => { try { localStorage.setItem(key, today); } catch (_) {} })
          .catch(e => console.warn("[Skullcrusher] Profil public non mis à jour :", e)), 8000);
      });
    }
    // si on revient d'une déconnexion suivie d'une reconnexion, on est déjà sur un onglet valide
  } else {
    appStarted = false;
    tabbar.style.display = "none";
    if (topAvatar) topAvatar.hidden = true;
    renderToken++; // invalide tout rendu en cours
    if (user) renderUnauthorizedGate(view, user);
    else renderLoginGate(view);
  }
});


// Retour dans l'app (ouverte en arrière-plan depuis longtemps) : nouvelle
// version publiée entre-temps ? (au plus une vérification toutes les 5 min)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && appStarted) {
    import("./update-check.js").then(m => m.checkForUpdate()).catch(() => null);
  }
});

// iPhone : à l'ouverture du clavier, Safari fait glisser toute la page
// (même non défilable) et ne la remet pas toujours en place à la
// fermeture — la barre d'onglets se retrouve alors au milieu de l'écran.
// On la recale dès qu'aucun champ n'est plus en saisie.
function resetPageScroll() {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) {
    window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0;
  }
}
document.addEventListener("focusout", () => setTimeout(resetPageScroll, 60));
window.visualViewport?.addEventListener("resize", () => setTimeout(resetPageScroll, 60));


