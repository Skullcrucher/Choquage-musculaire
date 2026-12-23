// ============================================================
// AUJOURD'HUI — tuiles personnalisables, façon écran d'accueil :
// appui long sur une tuile → elle se détache ; on la fait glisser et elle
// s'aimante sur la grille (4 colonnes sur téléphone, 6 sur ordinateur).
// Trois tailles : S (1 colonne), M (2), L (4). Les tuiles se rangent
// côte à côte quand la place le permet ; des cases peuvent rester vides.
// Une disposition par type d'écran, mémorisée sur l'appareil.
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
export const SIZES = ["s", "m", "l"];
const SPAN = { s: 1, m: 2, l: 4 };
const BIG = new Set(["hero", "goals", "week"]); // jamais en S
const sizesOf = (id) => BIG.has(id) ? ["m", "l"] : SIZES;

const isDesk = () => window.matchMedia(DESKTOP_QUERY).matches;
const cols = () => isDesk() ? 6 : 4;
const key = () => "skullcrusher_today_grid_" + (isDesk() ? "desk" : "mob");
const DEFAULTS = {
  mob: [["hero", "l", 0, 0], ["week", "l", 1, 0], ["libre", "s", 2, 0], ["seances", "s", 2, 1], ["repmax", "s", 2, 2], ["semaine", "s", 2, 3], ["goals", "l", 3, 0]],
  desk: [["hero", "l", 0, 0], ["goals", "m", 0, 4], ["week", "l", 1, 0], ["volume", "s", 1, 4], ["plans", "s", 1, 5], ["libre", "s", 2, 0], ["seances", "s", 2, 1], ["repmax", "s", 2, 2], ["semaine", "s", 2, 3]]
};

// ---------- Disposition : [{ id, size, r, c }] ----------
const span = (it) => SPAN[it.size] || 1;
const overlaps = (a, b) => a.r === b.r && a.c < b.c + span(b) && b.c < a.c + span(a);
function normalize(items) {
  const rows = [...new Set(items.map(i => i.r))].sort((a, b) => a - b);
  const map = new Map(rows.map((r, k) => [r, k]));
  return items.map(i => ({ ...i, r: map.get(i.r) }));
}
// Remet en ordre une disposition invalide (chevauchement, débordement).
function repair(items) {
  const N = cols(), out = [];
  items.slice().sort((a, b) => a.r - b.r || a.c - b.c).forEach(it => {
    const x = { ...it, size: sizesOf(it.id).includes(it.size) ? it.size : sizesOf(it.id)[0] };
    x.c = Math.max(0, Math.min(x.c | 0, N - span(x)));
    while (out.some(o => overlaps(o, x))) {
      // Première place libre dans la ligne, sinon ligne suivante.
      let placed = false;
      for (let c = 0; c + span(x) <= N; c++) { if (!out.some(o => overlaps(o, { ...x, c }))) { x.c = c; placed = true; break; } }
      if (!placed) { x.r += 1; x.c = 0; }
    }
    out.push(x);
  });
  return normalize(out);
}
export function loadLayout() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(key()) || "null"); } catch (_) {}
  let items = Array.isArray(v?.items) ? v.items : DEFAULTS[isDesk() ? "desk" : "mob"].map(([id, size, r, c]) => ({ id, size, r, c }));
  const seen = new Set();
  items = items.filter(i => BLOCKS[i?.id] && !seen.has(i.id) && seen.add(i.id)).map(i => ({ id: i.id, size: i.size, r: +i.r || 0, c: +i.c || 0 }));
  return repair(items);
}
function saveLayout(items) { try { localStorage.setItem(key(), JSON.stringify({ v: 2, items: normalize(items) })); } catch (_) {} }
function resetLayout() { try { localStorage.removeItem(key()); } catch (_) {} }

// Pose une tuile à (r, c) dans une ligne existante (mode "in") ou dans une
// nouvelle ligne insérée à r (mode "new"). Les voisines se décalent dans la
// ligne si la place le permet, sinon la tuile part sur une nouvelle ligne.
export function place(items, id, size, r, c, mode) {
  const N = cols();
  const me = { id, size, r, c: 0 };
  const sp = span(me);
  c = Math.max(0, Math.min(c, N - sp));
  let others = items.filter(i => i.id !== id).map(i => ({ ...i }));
  if (mode === "new") {
    others.forEach(i => { if (i.r >= r) i.r += 1; });
    return normalize([...others, { ...me, r, c }]);
  }
  const row = others.filter(i => i.r === r).sort((a, b) => a.c - b.c);
  const used = row.reduce((n, i) => n + span(i), 0);
  if (!row.some(i => overlaps(i, { ...me, r, c }))) return normalize([...others, { ...me, r, c }]);
  if (N - used < sp) return place(items, id, size, r + 1, c, "new");
  // Repack : voisines de gauche poussées à gauche, de droite à droite.
  const left = row.filter(i => i.c + span(i) / 2 <= c + sp / 2), right = row.filter(i => !left.includes(i));
  let cursor = c, ok = true;
  for (const i of left.slice().reverse()) { i.c = Math.min(i.c, cursor - span(i)); cursor = i.c; if (i.c < 0) ok = false; }
  cursor = c + sp;
  for (const i of right) { i.c = Math.max(i.c, cursor); cursor = i.c + span(i); if (cursor > N) ok = false; }
  if (!ok) {
    // Tout tasser depuis la gauche dans l'ordre, la tuile à sa place relative.
    let x = 0;
    for (const i of [...left, me, ...right]) { i.c = x; x += span(i); }
    c = me.c;
  }
  return normalize([...others, { ...me, r, c }]);
}

// ---------- Rendu ----------
let editing = false, lastParts = {}, drag = null;
export const isEditing = () => editing;
export const setEditing = (v) => { editing = !!v; };

function cellsHtml(items) {
  const shown = editing ? items : normalize(items.filter(i => lastParts[i.id]));
  return shown.map(it => {
    const pos = `grid-row:${it.r + 1}; grid-column:${it.c + 1} / span ${span(it)};`;
    const html = lastParts[it.id] || "";
    const info = BLOCKS[it.id];
    return `<div class="tb tb-${it.size} ${html ? "" : "tb-empty"}" data-tb="${it.id}" data-r="${it.r}" style="${pos}">
      <div class="tb-body">${html || `<div class="tb-placeholder">${info.icon} ${esc(t(info.label))}</div>`}</div>
      ${editing ? `<button type="button" class="tb-hide" data-tb-hide="${it.id}" aria-label="✕">✕</button>
      <div class="tb-sizes">${SIZES.map(s => `<button type="button" data-tb-size="${it.id}" data-s="${s}" class="${s === it.size ? "on" : ""}" ${sizesOf(it.id).includes(s) ? "" : "disabled"}>${s.toUpperCase()}</button>`).join("")}</div>` : ""}
    </div>`;
  }).join("");
}
export function layoutHtml(parts) {
  lastParts = parts;
  const items = loadLayout();
  const hidden = Object.keys(BLOCKS).filter(id => !items.some(i => i.id === id));
  return `<div class="today-grid ${editing ? "editing" : ""}" style="--cols:${cols()}">${cellsHtml(items)}</div>
    ${editing ? `<div class="tb-tray">
      <p class="tb-hint">✋ ${esc(t("Maintiens une tuile et fais-la glisser"))}</p>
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

// ---------- Glisser-déposer ----------
const LONG_PRESS = 420, MOVE_TOL = 10;
let swallowClickUntil = 0;
if (typeof window !== "undefined" && !window.__tbClickGuard) {
  window.__tbClickGuard = true;
  // Après un appui long ou un glisser, le « clic » qui suit ne lance rien.
  window.addEventListener("click", (e) => { if (Date.now() < swallowClickUntil) { e.preventDefault(); e.stopPropagation(); } }, true);
  // Pendant un glisser au doigt, la page ne défile pas.
  // Le navigateur peut interrompre le pointeur (pointercancel) : on suit
  // alors le doigt avec les événements tactiles jusqu'au lâcher.
  window.addEventListener("touchmove", (e) => {
    if (!drag?.active) return;
    if (e.cancelable) e.preventDefault();
    const tp = e.touches[0];
    if (tp) { drag.x = tp.clientX; drag.y = tp.clientY; renderDrag(); }
  }, { passive: false });
  const touchEnd = () => { if (drag?.active) endDrag(true); };
  window.addEventListener("touchend", touchEnd);
  window.addEventListener("touchcancel", touchEnd);
  window.addEventListener("contextmenu", (e) => { if (drag || e.target.closest?.(".today-grid .tb")) e.preventDefault(); });
}

// Case visée par le pointeur : ligne existante (« in ») ou nouvelle ligne
// entre deux autres (« new »), et colonne aimantée.
function targetAt(grid, x, y, it) {
  const N = cols(), rect = grid.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 10;
  const colW = (rect.width - gap * (N - 1)) / N;
  const sp = SPAN[it.size];
  const c = Math.max(0, Math.min(N - sp, Math.round((x - drag.dx - rect.left) / (colW + gap))));
  const rows = new Map();
  grid.querySelectorAll(".tb").forEach(el => {
    const r = +el.dataset.r, b = el.getBoundingClientRect();
    const cur = rows.get(r) || { top: Infinity, bottom: -Infinity };
    rows.set(r, { top: Math.min(cur.top, b.top), bottom: Math.max(cur.bottom, b.bottom) });
  });
  const list = [...rows.entries()].sort((a, b) => a[0] - b[0]);
  if (!list.length || y < list[0][1].top) return { r: 0, c, mode: list.length ? "new" : "in" };
  for (let k = 0; k < list.length; k++) {
    const [r, g] = list[k];
    const edge = Math.min(18, (g.bottom - g.top) * 0.18);
    if (y >= g.top - 4 && y < g.top + edge && k > 0 && y > list[k - 1][1].bottom) return { r, c, mode: "new" };
    if (y >= g.top && y <= g.bottom) return { r, c, mode: "in" };
    const next = list[k + 1];
    if (next && y > g.bottom && y < next[1].top) return { r: next[0], c, mode: "new" };
  }
  return { r: list[list.length - 1][0] + 1, c, mode: "new" };
}

function startDrag(el, x, y, redraw) {
  const id = el.dataset.tb, b = el.getBoundingClientRect();
  const items = loadLayout(), it = items.find(i => i.id === id);
  if (!it) return;
  const ghost = el.cloneNode(true);
  ghost.classList.add("tb-ghost"); ghost.removeAttribute("data-tb"); ghost.querySelectorAll(".tb-hide, .tb-sizes").forEach(n => n.remove());
  Object.assign(ghost.style, { position: "fixed", left: b.left + "px", top: b.top + "px", width: b.width + "px", height: b.height + "px", gridRow: "", gridColumn: "" });
  document.body.appendChild(ghost);
  drag = { id, it, items, start: items, ghost, src: el, dx: x - b.left, dy: y - b.top, h: b.height, x, y, keyT: "", active: true, redraw };
  // La tuile d'origine reste dans la page (le doigt y est « accroché ») :
  // elle devient la case d'arrivée, en pointillés.
  el.classList.add("tb-drop"); el.style.minHeight = b.height + "px";
  el.closest(".today-grid")?.classList.add("editing");
  navigator.vibrate?.(12);
  document.documentElement.classList.add("tb-dragging");
  renderDrag();
  autoScroll();
}
function renderDrag() {
  const grid = document.querySelector(".today-grid");
  if (!grid || !drag) return;
  drag.ghost.style.transform = `translate(${drag.x - drag.dx - parseFloat(drag.ghost.style.left)}px, ${drag.y - drag.dy - parseFloat(drag.ghost.style.top)}px) scale(1.04) rotate(-1deg)`;
  const tg = targetAt(grid, drag.x, drag.y, drag.it);
  const k = `${tg.r}:${tg.c}:${tg.mode}`;
  if (k === drag.keyT) return;
  drag.keyT = k;
  drag.items = place(drag.items, drag.id, drag.it.size, tg.r, tg.c, tg.mode);
  // Déplace les tuiles existantes (sans les recréer).
  drag.items.forEach(it => {
    const el = grid.querySelector(`.tb[data-tb="${it.id}"]`);
    if (!el) return;
    el.style.gridRow = String(it.r + 1);
    el.style.gridColumn = `${it.c + 1} / span ${span(it)}`;
    el.dataset.r = String(it.r);
  });
}
function autoScroll() {
  if (!drag) return;
  const view = document.getElementById("view");
  if (view) {
    const v = view.getBoundingClientRect();
    const d = drag.y < v.top + 70 ? -12 : drag.y > v.bottom - 110 ? 12 : 0;
    if (d) { view.scrollTop += d; drag.keyT = ""; renderDrag(); }
  }
  requestAnimationFrame(autoScroll);
}
function endDrag(commit) {
  if (!drag) return;
  const d = drag; drag = null;
  d.ghost.remove();
  document.documentElement.classList.remove("tb-dragging");
  swallowClickUntil = Date.now() + 350;
  if (commit) saveLayout(d.items);
  d.redraw();
}

// Appui long (hors édition) ou appui (en édition) sur une tuile.
export async function bindLayoutEditor(root, redraw) {
  const grid = root.querySelector(".today-grid");
  if (grid && !grid.dataset.bound) {
    grid.dataset.bound = "1";
    grid.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || drag) return;
      if (e.target.closest(".tb-hide, .tb-sizes")) return;
      const el = e.target.closest(".tb[data-tb]");
      if (!el) return;
      const x0 = e.clientX, y0 = e.clientY, id = el.dataset.tb;
      let x = x0, y = y0, timer = null, armed = true;
      const move = (ev) => {
        x = ev.clientX; y = ev.clientY;
        if (drag) { drag.x = x; drag.y = y; renderDrag(); return; }
        if (Math.hypot(x - x0, y - y0) > MOVE_TOL) {
          // En édition : on bouge → on attrape. Hors édition : c'était un défilement.
          if (editing && armed) { armed = false; clearTimeout(timer); startDrag(el, x0, y0, redraw); drag.x = x; drag.y = y; renderDrag(); }
          else { armed = false; clearTimeout(timer); }
        }
      };
      const up = () => {
        clearTimeout(timer);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        if (drag) endDrag(true);
      };
      const cancel = () => { if (drag && drag.active) return; up(); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      timer = setTimeout(() => {
        if (!armed) return;
        armed = false;
        // Appui long : mode édition (affiché au lâcher), tuile attrapée.
        editing = true;
        startDrag(el, x0, y0, redraw);
        if (drag) { drag.x = x; drag.y = y; renderDrag(); }
      }, editing ? 160 : LONG_PRESS);
    });
  }
  if (!editing) return;
  const items = loadLayout();
  const commit = (l) => { saveLayout(l); redraw(); };
  root.querySelectorAll("[data-tb-size]").forEach(b => b.onclick = () => {
    const it = items.find(i => i.id === b.dataset.tbSize);
    if (!it || it.size === b.dataset.s) return;
    commit(place(items, it.id, b.dataset.s, it.r, it.c, "in"));
  });
  root.querySelectorAll("[data-tb-hide]").forEach(b => b.onclick = () => commit(items.filter(x => x.id !== b.dataset.tbHide)));
  root.querySelectorAll("[data-tb-add]").forEach(b => b.onclick = () => {
    const id = b.dataset.tbAdd, last = items.reduce((m, i) => Math.max(m, i.r), -1);
    commit(place(items, id, BIG.has(id) ? "l" : "s", last + 1, 0, "new"));
  });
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
