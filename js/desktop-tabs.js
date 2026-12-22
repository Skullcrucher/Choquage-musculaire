// ============================================================
// ONGLETS SUR ORDINATEUR — la barre latérale peut afficher des onglets
// en plus (Stats, Historique, Séances, Repas, Découvrir), à montrer,
// cacher et réordonner. Sur téléphone : les 4 onglets habituels.
// ============================================================
import { t } from "./i18n.js";
import { icon } from "./icons.js";
import { esc, DESKTOP_QUERY } from "./utils.js";

const LS = "skullcrusher_desktop_tabs";
const CORE = ["today", "calendrier", "plans", "palmares"];
// i18n-keys: "Stats", "Historique", "Séances", "Repas", "Découvrir"
export const EXTRA = {
  stats: { label: "Stats", icon: "general" },
  historique: { label: "Historique", icon: "history" },
  seances: { label: "Séances", icon: "routines" },
  repas: { label: "Repas", icon: "flame" },
  decouvrir: { label: "Découvrir", icon: "discover" }
};
const DEFAULT = [...CORE, "stats", "seances"];

const page = (title, fill) => async (container) => {
  container.innerHTML = `<h1 class="section-title">${esc(t(title))}</h1><div class="desk-page"></div>`;
  await fill(container.querySelector(".desk-page"));
};
export const EXTRA_RENDER = {
  stats: page("Stats", async (el) => (await import("./stats.js")).renderGeneralStats(el)),
  historique: page("Historique", async (el) => (await import("./history.js")).renderHistorique(el, { embedded: true })),
  seances: page("Séances", async (el) => (await import("./routines.js")).renderMyRoutines(el)),
  repas: page("Repas", async (el) => (await import("./nutrition.js")).renderNutritionPrograms(el)),
  decouvrir: page("Découvrir", async (el) => { const m = await import("./routine-discover.js"); await m.renderDiscover(el, () => {}); })
};

const all = () => [...CORE, ...Object.keys(EXTRA)];
export function desktopTabsConfig() {
  let list = null;
  try { list = JSON.parse(localStorage.getItem(LS) || "null"); } catch (_) {}
  if (!Array.isArray(list)) list = DEFAULT;
  list = list.filter(id => all().includes(id));
  if (!list.length) list = DEFAULT;
  return list;
}
function save(list) { try { localStorage.setItem(LS, JSON.stringify(list)); } catch (_) {} }

// Crée les boutons des onglets en plus et applique ordre / visibilité.
export function setupDesktopTabs(tabbar, onSwitch, onChange) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  Object.entries(EXTRA).forEach(([id, x]) => {
    if (tabbar.querySelector(`.tab-btn[data-tab="${id}"]`)) return;
    const b = document.createElement("button");
    b.className = "tab-btn desk-only";
    b.dataset.tab = id;
    b.innerHTML = `${icon(x.icon).replace('class="ico"', 'class="tab-icon"')}<span class="tab-label">${esc(t(x.label))}</span>`;
    b.addEventListener("click", () => onSwitch(id));
    tabbar.appendChild(b);
  });
  let edit = tabbar.querySelector("#tab-edit");
  if (!edit) {
    edit = document.createElement("button");
    edit.id = "tab-edit"; edit.className = "tab-edit"; edit.type = "button";
    edit.innerHTML = `✎ <span>${esc(t("Personnaliser"))}</span>`;
    edit.addEventListener("click", () => openTabsEditor(() => { apply(); onChange?.(); }));
    tabbar.appendChild(edit);
  }
  const apply = () => {
    const desk = mq.matches;
    const list = desk ? desktopTabsConfig() : CORE;
    const btns = [...tabbar.querySelectorAll(".tab-btn")];
    btns.forEach(b => { b.hidden = !list.includes(b.dataset.tab); });
    list.forEach(id => { const b = tabbar.querySelector(`.tab-btn[data-tab="${id}"]`); if (b) tabbar.insertBefore(b, edit); });
    edit.hidden = !desk;
  };
  apply();
  mq.addEventListener?.("change", () => { apply(); onChange?.(); });
  return apply;
}

// Ordre courant des onglets visibles (transitions gauche / droite).
export const visibleTabOrder = (tabbar) => [...tabbar.querySelectorAll(".tab-btn:not([hidden])")].map(b => b.dataset.tab);

// Éditeur : tuiles à cocher, flèches pour l'ordre.
async function openTabsEditor(onDone) {
  const { openSheet } = await import("./tiles.js");
  const labels = { today: "Aujourd'hui", calendrier: "Calendrier", plans: "Plans", palmares: "Palmarès", ...Object.fromEntries(Object.entries(EXTRA).map(([k, v]) => [k, v.label])) };
  const icons = { today: "workouts", calendrier: "plan", plans: "book", palmares: "trophy", ...Object.fromEntries(Object.entries(EXTRA).map(([k, v]) => [k, v.icon])) };
  let list = desktopTabsConfig();
  openSheet({ icon: "✎", title: t("Onglets") }, (m) => {
    const box = document.createElement("div");
    m.appendChild(box);
    const draw = () => {
      const order = [...list, ...all().filter(id => !list.includes(id))];
      box.innerHTML = `<div class="tabs-edit">${order.map(id => {
        const on = list.includes(id), i = list.indexOf(id);
        return `<div class="tabs-edit-row ${on ? "on" : ""}">
          <button type="button" class="tabs-edit-main" data-tog="${id}">${icon(icons[id])}<span>${esc(t(labels[id]))}</span><b>${on ? "✓" : "＋"}</b></button>
          <button type="button" class="tabs-edit-mv" data-up="${id}" ${!on || i === 0 ? "disabled" : ""} aria-label="↑">↑</button>
          <button type="button" class="tabs-edit-mv" data-down="${id}" ${!on || i === list.length - 1 ? "disabled" : ""} aria-label="↓">↓</button>
        </div>`;
      }).join("")}</div>
      <button type="button" class="btn btn-secondary btn-sm" id="tabs-reset" style="margin-top:12px;">↺ ${esc(t("Par défaut"))}</button>`;
      const commit = () => { save(list); draw(); onDone(); };
      box.querySelectorAll("[data-tog]").forEach(b => b.onclick = () => {
        const id = b.dataset.tog;
        if (list.includes(id)) { if (list.length > 1 && id !== "today") list = list.filter(x => x !== id); }
        else list = [...list, id];
        commit();
      });
      box.querySelectorAll("[data-up]").forEach(b => b.onclick = () => { const i = list.indexOf(b.dataset.up); [list[i - 1], list[i]] = [list[i], list[i - 1]]; commit(); });
      box.querySelectorAll("[data-down]").forEach(b => b.onclick = () => { const i = list.indexOf(b.dataset.down); [list[i + 1], list[i]] = [list[i], list[i + 1]]; commit(); });
      box.querySelector("#tabs-reset").onclick = () => { list = DEFAULT.slice(); commit(); };
    };
    draw();
  });
}
