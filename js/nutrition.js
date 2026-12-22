// ============================================================
// ALIMENTATION — programmes avec objectif calorique quotidien et, chaque
// jour, une case « objectif tenu » (oui / non). Un jour tenu donne le
// tampon 🥗 du calendrier et compte au palmarès.
// Rangé dans user_private/{uid}.nutrition (privé) :
//   { programs: [{ id, name, kcal, start_date, end_date|null, notes }],
//     log: { "AAAA-MM-JJ": true | false } }
// ============================================================
import * as db from "./db.js";
import { esc, toast, openModal, closeModal, confirmDanger } from "./utils.js";
import { t, locale } from "./i18n.js";

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseDay = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const fmtDay = (s) => parseDay(s).toLocaleDateString(locale(), { day: "numeric", month: "long" });

let cache = null;
const normalize = (n) => ({ programs: Array.isArray(n?.programs) ? n.programs : [], log: n?.log && typeof n.log === "object" ? n.log : {} });
export function getNutrition(force = false) {
  if (!cache || force) cache = db.getPrivateData().then(d => normalize(d?.nutrition)).catch(() => { cache = null; return normalize(null); });
  return cache;
}
async function saveNutrition(n) {
  // Programmes (liste remplacée en entier) ; le journal n'est pas réécrit.
  await db.setPrivateData({ nutrition: { programs: n.programs } });
  cache = Promise.resolve(n);
  window.dispatchEvent(new Event("sc:goals-change"));
}

// Programme qui couvre un jour (le dernier commencé s'ils se chevauchent).
export function programAt(n, day = dayKey()) {
  return n.programs
    .filter(p => p.start_date <= day && (!p.end_date || day <= p.end_date))
    .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))[0] || null;
}
// Objectif tenu ce jour-là ? true, false ou null (pas renseigné).
export const heldOn = (n, day) => (n.log[day] === true ? true : n.log[day] === false ? false : null);

export async function setHeld(day, held) {
  const n = await getNutrition();
  // null = pas renseigné (l'écriture fusionne les champs : on n'efface pas la clé).
  const log = { ...n.log, [day]: held === null ? null : !!held };
  try { await db.setPrivateData({ nutrition: { log: { [day]: log[day] } } }); }
  catch (_) { throw new Error(t("Enregistrement impossible, réessaie.")); }
  cache = Promise.resolve({ ...n, log });
  window.dispatchEvent(new Event("sc:goals-change"));
}

// Carte du jour (onglet Aujourd'hui) : objectif du programme et « tenu ? ».
export function nutritionTodayHtml(n, day = dayKey()) {
  const p = programAt(n, day);
  if (!p) return `<div class="food-today empty"><span>🥗 ${t("Pas de programme d'alimentation en cours.")}</span><button class="btn btn-secondary btn-sm" data-food-new>${t("Créer un programme")}</button></div>`;
  const h = heldOn(n, day);
  return `<div class="food-today">
    <div class="food-today-main"><b>🥗 ${esc(p.name)}</b><span class="muted">${t("Objectif : {kcal} kcal", { kcal: Number(p.kcal).toLocaleString(locale()) })}</span></div>
    <div class="food-held">
      <span class="muted">${t("Objectif tenu aujourd'hui ?")}</span>
      <button class="food-btn ${h === true ? "on yes" : ""}" data-food-held="1">✓ ${t("Oui")}</button>
      <button class="food-btn ${h === false ? "on no" : ""}" data-food-held="0">✕ ${t("Non")}</button>
    </div>
  </div>`;
}
export function bindNutritionToday(root, onChange, day = dayKey()) {
  root.querySelectorAll("[data-food-held]").forEach(b => b.onclick = async () => {
    const n = await getNutrition();
    const want = b.dataset.foodHeld === "1";
    const cur = heldOn(n, day);
    try { await setHeld(day, cur === want ? null : want); onChange?.(); }
    catch (e) { toast(e.message); }
  });
  const nw = root.querySelector("[data-food-new]");
  if (nw) nw.onclick = () => openProgramEditor(null, onChange);
}

// ---------- Programmes (onglet Plans → Alimentation) ----------
export async function renderNutritionPrograms(container) {
  const n = await getNutrition(true);
  if (!container.isConnected) return;
  const today = dayKey();
  const cur = programAt(n, today);
  const monthKey = today.slice(0, 7);
  const monthDays = Object.entries(n.log).filter(([d]) => d.startsWith(monthKey));
  const held = monthDays.filter(([, v]) => v === true).length;
  const sorted = n.programs.slice().sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
  container.innerHTML = `
    <button class="btn btn-primary" id="food-new">+ ${t("Nouveau programme d'alimentation")}</button>
    <p class="muted" style="font-size:13px; margin:10px 0;">${t("Un objectif de calories par jour. Chaque jour, coche « tenu » sur l'onglet Aujourd'hui : tu gagnes le tampon 🥗 du calendrier.")}</p>
    ${cur ? `<div class="card food-stat"><b>${t("Ce mois-ci : {n} jour(s) tenu(s)", { n: held })}</b><span class="muted">${t("sur {n} renseigné(s)", { n: monthDays.length })}</span></div>` : ""}
    ${sorted.map(p => {
      const status = p.start_date > today ? t("Commence le {date}", { date: fmtDay(p.start_date) })
        : p.end_date && p.end_date < today ? t("Terminé le {date}", { date: fmtDay(p.end_date) })
        : p.end_date ? t("Jusqu'au {date}", { date: fmtDay(p.end_date) }) : t("En cours");
      return `<div class="card food-prog ${cur?.id === p.id ? "plan-active" : ""}">
        <div class="food-prog-head">
          <div><div class="card-title" style="margin:0;">🥗 ${esc(p.name)}</div><div class="muted" style="font-size:13px;">${t("{kcal} kcal / jour", { kcal: Number(p.kcal).toLocaleString(locale()) })} · ${status}</div></div>
          ${cur?.id === p.id ? `<span class="routine-badge">✅ ${t("En cours")}</span>` : ""}
        </div>
        ${p.notes ? `<p class="muted" style="font-size:13px; margin:6px 0 0; white-space:pre-line;">${esc(p.notes)}</p>` : ""}
        <div class="btn-row" style="margin-top:8px;">
          <button class="btn btn-sm btn-secondary" data-food-edit="${esc(p.id)}">${t("Modifier")}</button>
          <button class="btn btn-sm btn-danger" data-food-del="${esc(p.id)}">${t("Supprimer")}</button>
        </div>
      </div>`;
    }).join("") || `<div class="empty-state"><span class="num">🥗</span>${t("Pas encore de programme d'alimentation.")}</div>`}`;
  const refresh = () => renderNutritionPrograms(container);
  container.querySelector("#food-new").onclick = () => openProgramEditor(null, refresh);
  container.querySelectorAll("[data-food-edit]").forEach(b => b.onclick = () => openProgramEditor(n.programs.find(p => p.id === b.dataset.foodEdit), refresh));
  container.querySelectorAll("[data-food-del]").forEach(b => b.onclick = async () => {
    const p = n.programs.find(x => x.id === b.dataset.foodDel);
    if (!await confirmDanger({ title: t("Supprimer ce programme ?"), message: t("Les jours déjà cochés restent dans ton calendrier."), items: [esc(p?.name || "")], cancelLabel: t("Garder"), confirmLabel: t("Supprimer") })) return;
    await saveNutrition({ ...n, programs: n.programs.filter(x => x.id !== p.id) });
    refresh();
  });
}

export async function openProgramEditor(program, onSaved) {
  const n = await getNutrition();
  const p = program || { name: t("Mon alimentation"), kcal: 2200, start_date: dayKey(), end_date: "", notes: "" };
  openModal(`
    <h3>🥗 ${program ? t("Modifier le programme") : t("Nouveau programme d'alimentation")}</h3>
    <label>${t("Nom")}</label><input id="fp-name" maxlength="60" value="${esc(p.name)}">
    <label>${t("Objectif de calories par jour (kcal)")}</label><input id="fp-kcal" type="number" inputmode="numeric" min="800" max="8000" step="50" value="${esc(p.kcal)}">
    <div class="field-row">
      <div><label>${t("Début")}</label><input id="fp-start" type="date" value="${esc(p.start_date)}"></div>
      <div><label>${t("Fin (facultatif)")}</label><input id="fp-end" type="date" value="${esc(p.end_date || "")}"></div>
    </div>
    <label>${t("Consignes (facultatif)")}</label>
    <textarea id="fp-notes" rows="3" maxlength="500" placeholder="${t("ex : 150 g de protéines, pas de sucre le soir…")}">${esc(p.notes || "")}</textarea>
    <p class="muted" id="fp-err" style="color:var(--red); min-height:1em;"></p>
    <div class="btn-row">
      <button class="btn btn-secondary" id="fp-cancel">${t("Annuler")}</button>
      <button class="btn btn-primary" id="fp-save">${t("Enregistrer")}</button>
    </div>
  `, (m) => {
    m.querySelector("#fp-cancel").onclick = closeModal;
    m.querySelector("#fp-save").onclick = async (e) => {
      const name = m.querySelector("#fp-name").value.trim().slice(0, 60);
      const kcal = parseInt(m.querySelector("#fp-kcal").value, 10);
      const start = m.querySelector("#fp-start").value, end = m.querySelector("#fp-end").value;
      const notes = m.querySelector("#fp-notes").value.trim().slice(0, 500);
      const err = m.querySelector("#fp-err");
      if (!name) { err.textContent = t("Donne un nom."); return; }
      if (!(kcal >= 800 && kcal <= 8000)) { err.textContent = t("Objectif entre 800 et 8 000 kcal."); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) { err.textContent = t("Date de début invalide."); return; }
      if (end && end < start) { err.textContent = t("La fin doit être après le début."); return; }
      if (/[<>]/.test(name + notes)) { err.textContent = t("Les caractères < et > ne sont pas autorisés."); return; }
      e.target.disabled = true;
      const item = { id: program?.id || "f" + Date.now().toString(36), name, kcal, start_date: start, end_date: end || null, notes };
      const programs = program ? n.programs.map(x => x.id === program.id ? item : x) : [...n.programs, item];
      try { await saveNutrition({ ...n, programs }); closeModal(); toast(t("Programme enregistré")); onSaved?.(); }
      catch (ex) { console.error("[Skullcrusher] Alimentation", ex); err.textContent = t("Enregistrement impossible, réessaie."); e.target.disabled = false; }
    };
  });
}
