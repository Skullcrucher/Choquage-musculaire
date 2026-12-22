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
