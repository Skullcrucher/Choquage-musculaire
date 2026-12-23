// ============================================================
// AUJOURD'HUI — tuiles personnalisables : lesquelles, leur taille
// (S, M, L, XL) et leur place. Une disposition par type d'écran
// (téléphone / ordinateur), mémorisée sur l'appareil.
// ============================================================
import { t } from "./i18n.js";
import { esc, DESKTOP_QUERY } from "./utils.js";

// i18n-keys: "Séance du jour", "Objectifs du jour", "Séances de la semaine", "Libre", "Séances", "Rep max", "Semaine", "Volume", "Plans", "Calendrier"
export const BLOCKS = {
  hero: { icon: "▶", label: "Séance du jour" },
  goals: { icon: "🎯", label: "Objectifs du jour" },
  week: { icon: "📅", label: "Séances de la semaine" },
  libre: { icon: "＋", label: "Libre" },
  seances: { icon: "▤", label: "Séances" },
  repmax: { icon: "🏆", label: "Rep max" },
  semaine: { icon: "3", label: "Semaine" },
  volume: { icon: "🏋️", label: "Volume" },
  plans: { icon: "📚", label: "Plans" },
  calendrier: { icon: "📆", label: "Calendrier" }
};
export const SIZES = ["s", "m", "l", "xl"];
// Blocs larges par nature : jamais en S.
const sizesOf = (id) => ["hero", "goals", "week"].includes(id) ? ["m", "l", "xl"] : SIZES;
const DEFAULTS = {
  mob: [["hero", "xl"], ["week", "xl"], ["libre", "s"], ["seances", "s"], ["repmax", "s"], ["semaine", "s"], ["goals", "xl"]],
  desk: [["hero", "l"], ["goals", "m"], ["week", "xl"], ["libre", "s"], ["seances", "s"], ["repmax", "s"], ["semaine", "s"], ["volume", "s"], ["plans", "s"]]
};
const device = () => window.matchMedia(DESKTOP_QUERY).matches ? "desk" : "mob";
const key = () => "skullcrusher_today_layout_" + device();

// [{ id, size }] dans l'ordre ; les blocs absents sont cachés.
export function loadLayout() {
  let list = null;
  try { list = JSON.parse(localStorage.getItem(key()) || "null"); } catch (_) {}
  if (!Array.isArray(list)) list = DEFAULTS[device()].map(([id, size]) => ({ id, size }));
  const seen = new Set();
  return list.filter(b => BLOCKS[b?.id] && !seen.has(b.id) && seen.add(b.id)).map(b => ({ id: b.id, size: sizesOf(b.id).includes(b.size) ? b.size : sizesOf(b.id)[0] }));
}
export function saveLayout(list) { try { localStorage.setItem(key(), JSON.stringify(list)); } catch (_) {} }
export function resetLayout() { try { localStorage.removeItem(key()); } catch (_) {} }

let editing = false;
export const isEditing = () => editing;
export const setEditing = (v) => { editing = !!v; };

// Grille : html de chaque bloc (parts[id]) placé selon la disposition.
export function layoutHtml(parts) {
  const list = loadLayout();
  const cells = list.map((b, i) => {
    const html = parts[b.id] || "";
    if (!html && !editing) return "";
    const info = BLOCKS[b.id];
    return `<div class="tb tb-${b.size} ${html ? "" : "tb-empty"}" data-tb="${b.id}">
      <div class="tb-body">${html || `<div class="tb-placeholder">${info.icon} ${esc(t(info.label))}</div>`}</div>
      ${editing ? `<button type="button" class="tb-hide" data-tb-hide="${b.id}" aria-label="✕">✕</button>
      <div class="tb-ctl">
        <button type="button" data-tb-mv="-1" data-id="${b.id}" ${i === 0 ? "disabled" : ""} aria-label="‹">‹</button>
        <button type="button" class="tb-size" data-tb-size="${b.id}">${b.size.toUpperCase()}</button>
        <button type="button" data-tb-mv="1" data-id="${b.id}" ${i === list.length - 1 ? "disabled" : ""} aria-label="›">›</button>
      </div>` : ""}
    </div>`;
  }).join("");
  const hidden = Object.keys(BLOCKS).filter(id => !list.some(b => b.id === id));
  return `<div class="today-grid ${editing ? "editing" : ""}">${cells}</div>
    ${editing ? `<div class="tb-tray">
      ${hidden.length ? `<div class="tiles-head"><b>＋ ${esc(t("Ajouter"))}</b></div>
      <div class="pick-grid">${hidden.map(id => `<button type="button" class="tile add small" data-tb-add="${id}"><span class="tile-ic">${BLOCKS[id].icon}</span><span class="tile-t">${esc(t(BLOCKS[id].label))}</span></button>`).join("")}</div>` : ""}
      <div class="tiles-head" style="margin-top:14px;"><b>${esc(t("Transparence des tuiles"))}</b></div>
      <div id="tb-glass"></div>
      <div class="tiles-head" style="margin-top:14px;"><b>🖼 ${esc(t("Fond d'écran"))}</b></div>
      <div id="tb-wall"></div>
      <div class="btn-row" style="margin-top:14px;">
        <button type="button" class="btn btn-secondary" id="tb-reset">↺ ${esc(t("Par défaut"))}</button>
        <button type="button" class="btn btn-primary" id="tb-done">✓ ${esc(t("Terminé"))}</button>
      </div>
    </div>` : ""}`;
}

// Boutons du mode édition ; redraw() redessine l'écran.
export async function bindLayoutEditor(root, redraw) {
  if (!editing) return;
  const list = loadLayout();
  const commit = (l) => { saveLayout(l); redraw(); };
  root.querySelectorAll("[data-tb-mv]").forEach(b => b.onclick = () => {
    const i = list.findIndex(x => x.id === b.dataset.id), j = i + Number(b.dataset.tbMv);
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]]; commit(list);
  });
  root.querySelectorAll("[data-tb-size]").forEach(b => b.onclick = () => {
    const x = list.find(y => y.id === b.dataset.tbSize);
    const allowed = sizesOf(x.id);
    x.size = allowed[(allowed.indexOf(x.size) + 1) % allowed.length]; commit(list);
  });
  root.querySelectorAll("[data-tb-hide]").forEach(b => b.onclick = () => commit(list.filter(x => x.id !== b.dataset.tbHide)));
  root.querySelectorAll("[data-tb-add]").forEach(b => b.onclick = () => commit([...list, { id: b.dataset.tbAdd, size: ["hero", "goals", "week"].includes(b.dataset.tbAdd) ? "xl" : "s" }]));
  root.querySelector("#tb-reset")?.addEventListener("click", () => { resetLayout(); redraw(); });
  root.querySelector("#tb-done")?.addEventListener("click", () => { editing = false; redraw(); });
  const g = root.querySelector("#tb-glass");
  if (g) {
    const theme = await import("./theme.js");
    g.innerHTML = theme.glassPickerHtml();
    theme.bindGlassPicker(g, t);
    const { toast } = await import("./utils.js");
    theme.bindWallpaperPicker(root.querySelector("#tb-wall"), t, (m) => toast(m));
  }
}
