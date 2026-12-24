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
// Cadrage : point de l'image au centre de l'écran (cx, cy entre 0 et 1)
// et zoom (1 = l'image couvre juste l'écran). Un cadrage pour le
// téléphone, un autre pour l'ordinateur.
const WFKEY = "skullcrusher_wall_frame", WSKEY = "skullcrusher_wall_size";
const frameDev = () => window.matchMedia(DESKTOP_QUERY_THEME).matches ? "desk" : "mob";
const DESKTOP_QUERY_THEME = "(min-width: 1000px) and (hover: hover) and (pointer: fine)"; // = DESKTOP_QUERY (utils.js)
export function getWallFrame() {
  let all = null;
  try { all = JSON.parse(localStorage.getItem(WFKEY) || "null"); } catch (_) {}
  const f = all?.[frameDev()] || {};
  return { cx: Number.isFinite(f.cx) ? f.cx : 0.5, cy: Number.isFinite(f.cy) ? f.cy : 0.5, z: Number.isFinite(f.z) ? Math.min(4, Math.max(1, f.z)) : 1 };
}
function setWallFrame(f) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(WFKEY) || "{}") || {}; } catch (_) {}
  all[frameDev()] = { cx: +f.cx.toFixed(4), cy: +f.cy.toFixed(4), z: +f.z.toFixed(3) };
  try { localStorage.setItem(WFKEY, JSON.stringify(all)); } catch (_) {}
}
let wallSize = null;
async function getWallSize() {
  if (wallSize) return wallSize;
  try { const v = (localStorage.getItem(WSKEY) || "").split(",").map(Number); if (v[0] > 0 && v[1] > 0) return (wallSize = { w: v[0], h: v[1] }); } catch (_) {}
  const data = wallData(); if (!data) return null;
  const img = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = data; });
  if (!img) return null;
  wallSize = { w: img.naturalWidth, h: img.naturalHeight };
  try { localStorage.setItem(WSKEY, `${wallSize.w},${wallSize.h}`); } catch (_) {}
  return wallSize;
}
// Taille et position du fond pour une zone W × H (bords toujours couverts).
export function frameCss(W, H, iw, ih, f) {
  const s = Math.max(W / iw, H / ih) * f.z, sw = iw * s, sh = ih * s;
  const x = Math.min(0, Math.max(W - sw, W / 2 - f.cx * sw)), y = Math.min(0, Math.max(H - sh, H / 2 - f.cy * sh));
  return { size: `${sw.toFixed(1)}px ${sh.toFixed(1)}px`, pos: `${x.toFixed(1)}px ${y.toFixed(1)}px`, sw, sh, x, y };
}
// Ramène cx, cy dans les limites (l'image doit toujours couvrir la zone).
function clampFrame(W, H, iw, ih, f) {
  const c = frameCss(W, H, iw, ih, f);
  return { cx: (W / 2 - c.x) / c.sw, cy: (H / 2 - c.y) / c.sh, z: f.z };
}
export function applyWallpaper() {
  const el = document.documentElement, data = wallData();
  if (!data) { el.removeAttribute("data-wall"); ["--wall", "--wsize", "--wpos"].forEach(v => el.style.removeProperty(v)); return; }
  el.style.setProperty("--wall", `url("${data}")`);
  el.style.setProperty("--wdim", String(WALL_DIMS.find(d => d.id === currentWallDim()).v));
  el.setAttribute("data-wall", "");
  getWallSize().then(sz => {
    if (!sz || !wallData()) return;
    const c = frameCss(window.innerWidth, document.body?.clientHeight || window.innerHeight, sz.w, sz.h, getWallFrame());
    el.style.setProperty("--wsize", c.size);
    el.style.setProperty("--wpos", c.pos);
  });
}
if (typeof window !== "undefined" && !window.__wallResize) {
  window.__wallResize = true;
  let tm = null;
  window.addEventListener("resize", () => { clearTimeout(tm); tm = setTimeout(() => { if (hasWallpaper()) applyWallpaper(); }, 120); });
}
// Réduit la photo (2000 px max, JPEG) pour tenir dans la mémoire de l'appareil.
export async function setWallpaperFromFile(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error("image");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    let q = 0.82, max = 2000, data = "", w = 0, h = 0;
    for (let k = 0; k < 5; k++) {
      const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = w = Math.round(img.naturalWidth * sc); c.height = h = Math.round(img.naturalHeight * sc);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      data = c.toDataURL("image/jpeg", q);
      if (data.length < 1_600_000) break;
      max = Math.round(max * 0.8); q -= 0.08;
    }
    localStorage.setItem(WKEY, data);
    localStorage.setItem(WSKEY, `${w},${h}`);
    localStorage.removeItem(WFKEY);
    wallSize = { w, h };
  } finally { URL.revokeObjectURL(url); }
  applyWallpaper();
}

// ---------- Cadrer : glisser pour déplacer, pincer / molette / curseur pour zoomer ----------
export async function openWallFramer(t = (s) => s, onDone = () => {}) {
  const sz = await getWallSize();
  if (!sz) return;
  const { openModal, closeModal } = await import("./utils.js");
  const W = window.innerWidth, H = document.body?.clientHeight || window.innerHeight;
  let f = getWallFrame();
  openModal(`
    <div class="sheet-head"><span class="sheet-ic">✂</span><div class="sheet-title"><h3>${t("Cadrer le fond")}</h3><div class="sheet-sub">${t("Glisse pour cadrer, pince pour zoomer")}</div></div><button type="button" class="sheet-x" id="wf-x">✕</button></div>
    <div class="wf-stage"><div class="wf-frame" id="wf-frame"><div class="wf-img"></div><div class="wf-dim"></div><div class="wf-mock"><i></i><i></i><i></i><i></i></div></div></div>
    <div class="wf-zoom"><span>−</span><input type="range" id="wf-z" min="100" max="400" step="1"><span>＋</span><b id="wf-zv"></b></div>
    <div class="btn-row"><button type="button" class="btn btn-secondary" id="wf-reset">↺ ${t("Recentrer")}</button><button type="button" class="btn btn-primary" id="wf-ok">✓ ${t("Valider")}</button></div>
  `, (m) => {
    m.classList.add("sheet", "wf-modal");
    const frame = m.querySelector("#wf-frame"), img = m.querySelector(".wf-img"), zr = m.querySelector("#wf-z"), zv = m.querySelector("#wf-zv");
    // Cadre aux proportions de l'écran, aussi grand que la fenêtre le permet.
    const maxW = Math.min((m.clientWidth || 380) - 44, 560), maxH = Math.min(window.innerHeight * 0.55, 520);
    const k = Math.min(maxW / W, maxH / H), fw = Math.round(W * k), fh = Math.round(H * k);
    Object.assign(frame.style, { width: fw + "px", height: fh + "px" });
    img.style.backgroundImage = `url("${wallData()}")`;
    m.querySelector(".wf-dim").style.background = `rgba(7, 8, 10, ${WALL_DIMS.find(d => d.id === currentWallDim()).v})`;
    const paint = () => {
      f = clampFrame(fw, fh, sz.w, sz.h, f);
      const c = frameCss(fw, fh, sz.w, sz.h, f);
      img.style.backgroundSize = c.size; img.style.backgroundPosition = c.pos;
      zr.value = String(Math.round(f.z * 100)); zv.textContent = `×${f.z.toFixed(1)}`;
    };
    const zoomTo = (z, px = fw / 2, py = fh / 2) => {
      // Zoom autour du point visé (doigts, souris) : ce point reste sous le doigt.
      const c = frameCss(fw, fh, sz.w, sz.h, f);
      const ix = (px - c.x) / c.sw, iy = (py - c.y) / c.sh;
      f.z = Math.min(4, Math.max(1, z));
      const c2 = frameCss(fw, fh, sz.w, sz.h, { ...f, cx: 0.5, cy: 0.5 });
      f.cx = ix + (fw / 2 - px) / c2.sw; f.cy = iy + (fh / 2 - py) / c2.sh;
      paint();
    };
    const pts = new Map();
    let last = null;
    frame.addEventListener("pointerdown", (e) => { frame.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); last = null; });
    frame.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const r = frame.getBoundingClientRect();
      if (pts.size === 1) {
        const c = frameCss(fw, fh, sz.w, sz.h, f);
        f.cx -= (e.clientX - prev.x) / c.sw; f.cy -= (e.clientY - prev.y) / c.sh; paint();
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        if (last) zoomTo(f.z * d / last, mx, my);
        last = d;
      }
    });
    const lift = (e) => { pts.delete(e.pointerId); last = null; };
    frame.addEventListener("pointerup", lift); frame.addEventListener("pointercancel", lift);
    frame.addEventListener("wheel", (e) => { e.preventDefault(); const r = frame.getBoundingClientRect(); zoomTo(f.z * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    zr.addEventListener("input", () => zoomTo(+zr.value / 100));
    m.querySelector("#wf-reset").onclick = () => { f = { cx: 0.5, cy: 0.5, z: 1 }; paint(); };
    m.querySelector("#wf-x").onclick = closeModal;
    m.querySelector("#wf-ok").onclick = () => { setWallFrame(f); applyWallpaper(); closeModal(); onDone(); };
    paint();
  });
}
export function removeWallpaper() { try { [WKEY, WSKEY, WFKEY].forEach(k => localStorage.removeItem(k)); } catch (_) {} wallSize = null; applyWallpaper(); }
export function setWallDim(id) { try { localStorage.setItem(WDKEY, id); } catch (_) {} applyWallpaper(); }

// Bloc de réglage (Réglages → Apparence et Aujourd'hui → ✎).
export function wallpaperPickerHtml(t = (s) => s) {
  const on = hasWallpaper(), dim = currentWallDim();
  return `<div class="wall-pick">
    <label class="wall-thumb ${on ? "on" : ""}">${on ? "" : "🖼"}<input type="file" accept="image/*" class="wall-file" hidden></label>
    <div class="wall-side">
      <div class="wall-btns">
        <button type="button" class="btn btn-secondary btn-sm wall-choose">🖼 ${on ? t("Changer") : t("Choisir une photo")}</button>
        ${on ? `<button type="button" class="btn btn-secondary btn-sm wall-frame">✂ ${t("Cadrer")}</button>
        <button type="button" class="btn btn-secondary btn-sm wall-remove">✕ ${t("Retirer")}</button>` : ""}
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
      try { await setWallpaperFromFile(input.files[0]); draw(); openWallFramer(t, draw); }
      catch (e) { console.warn("[Skullcrusher] Fond d'écran", e); onToast(t("Photo impossible à utiliser (trop lourde ou illisible).")); }
    };
    box.querySelector(".wall-remove")?.addEventListener("click", () => { removeWallpaper(); draw(); });
    box.querySelector(".wall-frame")?.addEventListener("click", () => openWallFramer(t, draw));
    // Vignette : même cadrage que l'écran.
    const th = box.querySelector(".wall-thumb.on");
    if (th) getWallSize().then(sz => {
      if (!sz) return;
      const tw = th.clientWidth || 74, thh = th.clientHeight || 110;
      const c = frameCss(tw, thh, sz.w, sz.h, getWallFrame());
      th.style.backgroundSize = `auto, ${c.size}`; th.style.backgroundPosition = `0 0, ${c.pos}`;
    });
    box.querySelectorAll("[data-wdim]").forEach(b => b.onclick = () => { setWallDim(b.dataset.wdim); draw(); });
  };
  draw();
}
