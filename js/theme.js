// ============================================================
// COULEUR D'ACCENT — choisie dans Réglages → Apparence
// ============================================================
// La couleur est appliquée tout de suite par un petit script de index.html
// (même table, pour éviter un éclair de l'ancienne couleur), puis ici.
// Mémorisée sur l'appareil et dans les données privées du compte, pour la
// retrouver sur ses autres appareils.

// on : couleur du texte posé sur l'accent (lisible dans les deux cas).
// i18n-keys: "Cyan", "Rouge Skullcrusher", "Citron", "Orange", "Violet", "Rose"
export const ACCENTS = [
  { id: "cyan", name: "Cyan", hex: "#5CE1E6", hi: "#8AF0F3", dim: "#2C8C90", on: "#0B0B0C" },
  { id: "rouge", name: "Rouge Skullcrusher", hex: "#E02424", hi: "#F0443F", dim: "#9B0F0F", on: "#FFFFFF" },
  { id: "citron", name: "Citron", hex: "#B6F24A", hi: "#CDF77E", dim: "#6E9A22", on: "#0B0B0C" },
  { id: "orange", name: "Orange", hex: "#FF8A3D", hi: "#FFA86B", dim: "#B2541A", on: "#0B0B0C" },
  { id: "violet", name: "Violet", hex: "#9D7BFF", hi: "#B9A0FF", dim: "#5F43B8", on: "#0B0B0C" },
  { id: "rose", name: "Rose", hex: "#FF5FA2", hi: "#FF8BBD", dim: "#B22F6A", on: "#0B0B0C" }
];
export const DEFAULT_ACCENT = "cyan";
const KEY = "skullcrusher_accent";

const byId = (id) => ACCENTS.find(a => a.id === id) || ACCENTS.find(a => a.id === DEFAULT_ACCENT);
const rgbOf = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(", ");

export function currentAccentId() {
  let id = null;
  try { id = localStorage.getItem(KEY); } catch (_) {}
  return byId(id).id;
}
export const currentAccent = () => byId(currentAccentId());
export const accentHex = () => currentAccent().hex;
// « r, g, b » pour rgba(...) (graphiques, images à partager).
export const accentRgb = () => rgbOf(currentAccent().hex);

export function applyAccent(id = currentAccentId()) {
  const a = byId(id);
  const s = document.documentElement.style;
  s.setProperty("--amber", a.hex);
  s.setProperty("--amber-bright", a.hi);
  s.setProperty("--amber-dim", a.dim);
  s.setProperty("--on-accent", a.on);
  s.setProperty("--accent-rgb", rgbOf(a.hex));
  document.documentElement.dataset.accent = a.id;
  return a;
}

// Choix de l'utilisateur : appliqué, mémorisé, synchronisé (sans bloquer).
export function setAccent(id, { sync = true } = {}) {
  const a = applyAccent(id);
  try { localStorage.setItem(KEY, a.id); } catch (_) {}
  window.dispatchEvent(new CustomEvent("sc:accent-change", { detail: a.id }));
  if (sync) import("./db.js").then(m => m.setPrivateData({ accent: a.id })).catch(e => console.warn("[Skullcrusher] Couleur :", e));
  return a;
}

// Au démarrage : couleur choisie sur un autre appareil.
export async function loadAccentFromAccount() {
  try {
    const p = await (await import("./db.js")).getPrivateData();
    if (p?.accent && ACCENTS.some(a => a.id === p.accent) && p.accent !== currentAccentId()) setAccent(p.accent, { sync: false });
  } catch (e) { console.warn("[Skullcrusher] Couleur :", e); }
}

// ============================================================
// TRANSPARENCE DES TUILES — Opaque / Verre / Fantôme
// ============================================================
// i18n-keys: "Opaque", "Verre", "Fantôme"
export const GLASS = [
  { id: "opaque", name: "Opaque", alpha: 1, blur: 0 },
  { id: "verre", name: "Verre", alpha: 0.55, blur: 14 },
  { id: "fantome", name: "Fantôme", alpha: 0.22, blur: 20 }
];
const GKEY = "skullcrusher_glass";
const glassById = (id) => GLASS.find(g => g.id === id) || GLASS[0];
export function currentGlassId() {
  let id = null;
  try { id = localStorage.getItem(GKEY); } catch (_) {}
  return glassById(id).id;
}
export function applyGlass(id = currentGlassId()) {
  const g = glassById(id);
  const el = document.documentElement;
  el.style.setProperty("--ta", String(g.alpha));
  el.style.setProperty("--tblur", g.blur + "px");
  if (g.id === "opaque") el.removeAttribute("data-glass"); else el.setAttribute("data-glass", g.id);
  return g;
}
export function setGlass(id, { sync = true } = {}) {
  const g = applyGlass(id);
  try { localStorage.setItem(GKEY, g.id); } catch (_) {}
  window.dispatchEvent(new CustomEvent("sc:glass-change", { detail: g.id }));
  if (sync) import("./db.js").then(m => m.setPrivateData({ glass: g.id })).catch(e => console.warn("[Skullcrusher] Transparence :", e));
  return g;
}
export async function loadGlassFromAccount() {
  try {
    const p = await (await import("./db.js")).getPrivateData();
    if (p?.glass && GLASS.some(g => g.id === p.glass) && p.glass !== currentGlassId()) setGlass(p.glass, { sync: false });
  } catch (e) { console.warn("[Skullcrusher] Transparence :", e); }
}
// Sélecteur en tuiles (Réglages et Aujourd'hui → Modifier).
export function glassPickerHtml() {
  const cur = currentGlassId();
  return `<div class="glass-pick" role="radiogroup">${GLASS.map(g => `<button type="button" class="glass-opt ${g.id === cur ? "on" : ""}" data-glass="${g.id}" role="radio" aria-checked="${g.id === cur}" style="--ga:${g.alpha}"><span class="glass-sw"><i></i></span><span>${g.name}</span></button>`).join("")}</div>`;
}
export function bindGlassPicker(root, t = (s) => s) {
  root.querySelectorAll(".glass-opt span:last-child").forEach((s, i) => { s.textContent = t(GLASS[i].name); });
  root.querySelectorAll("[data-glass]").forEach(b => b.onclick = () => {
    setGlass(b.dataset.glass);
    root.querySelectorAll("[data-glass]").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", String(x === b)); });
  });
}

// ============================================================
// FOND D'ÉCRAN PERSONNEL — photo choisie sur l'appareil, réduite et
// gardée sur cet appareil seulement (jamais envoyée en ligne).
// ============================================================
// i18n-keys: "Léger", "Moyen", "Fort"
const WKEY = "skullcrusher_wallpaper", WDKEY = "skullcrusher_wall_dim";
export const WALL_DIMS = [{ id: "leger", name: "Léger", v: 0.35 }, { id: "moyen", name: "Moyen", v: 0.55 }, { id: "fort", name: "Fort", v: 0.75 }];
const wallData = () => { try { return localStorage.getItem(WKEY) || ""; } catch (_) { return ""; } };
export const hasWallpaper = () => !!wallData();
export function currentWallDim() { let id = null; try { id = localStorage.getItem(WDKEY); } catch (_) {} return (WALL_DIMS.find(d => d.id === id) || WALL_DIMS[1]).id; }
export function applyWallpaper() {
  const el = document.documentElement, data = wallData();
  if (!data) { el.removeAttribute("data-wall"); el.style.removeProperty("--wall"); return; }
  el.style.setProperty("--wall", `url("${data}")`);
  el.style.setProperty("--wdim", String(WALL_DIMS.find(d => d.id === currentWallDim()).v));
  el.setAttribute("data-wall", "");
}
// Réduit la photo (1600 px max, JPEG) pour tenir dans la mémoire de l'appareil.
export async function setWallpaperFromFile(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error("image");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    let q = 0.82, max = 1600, data = "";
    for (let k = 0; k < 4; k++) {
      const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      data = c.toDataURL("image/jpeg", q);
      if (data.length < 1_400_000) break;
      max = Math.round(max * 0.75); q -= 0.1;
    }
    localStorage.setItem(WKEY, data);
  } finally { URL.revokeObjectURL(url); }
  applyWallpaper();
}
export function removeWallpaper() { try { localStorage.removeItem(WKEY); } catch (_) {} applyWallpaper(); }
export function setWallDim(id) { try { localStorage.setItem(WDKEY, id); } catch (_) {} applyWallpaper(); }

// Bloc de réglage (Réglages → Apparence et Aujourd'hui → ✎).
export function wallpaperPickerHtml(t = (s) => s) {
  const on = hasWallpaper(), dim = currentWallDim();
  return `<div class="wall-pick">
    <label class="wall-thumb ${on ? "on" : ""}">${on ? "" : "🖼"}<input type="file" accept="image/*" class="wall-file" hidden></label>
    <div class="wall-side">
      <div class="wall-btns">
        <button type="button" class="btn btn-secondary btn-sm wall-choose">🖼 ${on ? t("Changer") : t("Choisir une photo")}</button>
        ${on ? `<button type="button" class="btn btn-secondary btn-sm wall-remove">✕ ${t("Retirer")}</button>` : ""}
      </div>
      ${on ? `<div class="goal-filter wall-dims">${WALL_DIMS.map(d => `<button type="button" class="gf-chip ${d.id === dim ? "on" : ""}" data-wdim="${d.id}">${t(d.name)}</button>`).join("")}</div>` : ""}
    </div>
  </div>`;
}
export function bindWallpaperPicker(box, t = (s) => s, onToast = () => {}) {
  if (!box) return;
  const draw = () => { box.innerHTML = wallpaperPickerHtml(t); bind(); };
  const bind = () => {
    const input = box.querySelector(".wall-file");
    box.querySelector(".wall-choose").onclick = () => input.click();
    input.onchange = async () => {
      try { await setWallpaperFromFile(input.files[0]); draw(); }
      catch (e) { console.warn("[Skullcrusher] Fond d'écran", e); onToast(t("Photo impossible à utiliser (trop lourde ou illisible).")); }
    };
    box.querySelector(".wall-remove")?.addEventListener("click", () => { removeWallpaper(); draw(); });
    box.querySelectorAll("[data-wdim]").forEach(b => b.onclick = () => { setWallDim(b.dataset.wdim); draw(); });
  };
  draw();
}
