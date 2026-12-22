// ============================================================
// TUILES — briques communes des écrans en tuiles (Aujourd'hui, Plans,
// Séances, Découvrir) : objectif d'une séance ou d'un plan, rangée de
// filtres par objectif, tuile, feuille (modale) et grille d'actions.
// ============================================================
import { esc, openModal, closeModal } from "./utils.js";
import { t } from "./i18n.js";

// Objectifs communs aux séances et aux plans (db.ROUTINE_GOALS) + icône.
// i18n-keys: "Force", "Hypertrophie", "Endurance", "Sèche", "Forme", "Autres"
export const GOALS = {
  force: { icon: "🏋️", label: "Force" },
  hypertrophie: { icon: "💪", label: "Hypertrophie" },
  endurance: { icon: "🔁", label: "Endurance" },
  seche: { icon: "🔥", label: "Sèche" },
  remise: { icon: "🌱", label: "Forme" }
};
const OTHER = { icon: "🏷️", label: "Autres" };
export const goalInfo = (g) => GOALS[g] || OTHER;

// Objectifs des blocs de plan → objectifs communs.
const BLOCK_TO_GOAL = { hypertrophie: "hypertrophie", force: "force", puissance: "force", endurance: "endurance" };
const NAME_WORDS = [
  ["force", /force|strength|5x5|5×5|powerlift/i], ["hypertrophie", /hypertroph|volume|masse|ppl|split|bro/i],
  ["endurance", /endurance|cardio|course|run|circuit|hiit/i], ["seche", /s[èe]che|perte|cut|br[ûu]le/i],
  ["remise", /remise|d[ée]butant|full ?body|forme/i]
];

// Objectif d'une séance : celui choisi, sinon deviné (nom, exercices cardio).
export function routineGoal(r) {
  if (r?.goal && GOALS[r.goal]) return r.goal;
  const hit = NAME_WORDS.find(([, re]) => re.test(r?.name || ""));
  return hit ? hit[0] : "";
}

// Objectif d'un plan : le sien, sinon celui du premier bloc qui en a un,
// sinon celui de la majorité de ses séances, sinon deviné d'après le nom.
export function planGoal(p, routines = []) {
  if (p?.goal && GOALS[p.goal]) return p.goal;
  for (const b of p?.blocks || []) if (BLOCK_TO_GOAL[b.goal]) return BLOCK_TO_GOAL[b.goal];
  const list = (p?.routines || []).length ? p.routines : routines;
  const count = {};
  list.forEach(r => { const g = routineGoal(r); if (g) count[g] = (count[g] || 0) + 1; });
  const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : routineGoal(p);
}

// Rangée de filtres « Tous » + objectifs présents (rien si un seul).
export function goalFilterHtml(goals, active, attr = "data-goal") {
  const present = [...new Set(goals)].sort((a, b) => order(a) - order(b));
  if (present.length < 2) return "";
  return `<div class="goal-filter" role="tablist">
    <button class="gf-chip ${!active ? "on" : ""}" ${attr}="">${t("Tous")}</button>
    ${present.map(g => `<button class="gf-chip ${active === g ? "on" : ""}" ${attr}="${esc(g)}">${goalInfo(g).icon} ${esc(t(goalInfo(g).label))}</button>`).join("")}
  </div>`;
}
const order = (g) => { const i = Object.keys(GOALS).indexOf(g); return i < 0 ? 99 : i; };

// Tuile : icône, titre, petite ligne (chiffres), badge éventuel.
export function tileHtml({ attr = "", icon = "", title = "", sub = "", badge = "", cls = "", bar = null }) {
  return `<button type="button" class="tile ${cls}" ${attr}>
    ${badge ? `<span class="tile-badge">${badge}</span>` : ""}
    <span class="tile-ic">${icon}</span>
    <span class="tile-t">${esc(title)}</span>
    ${sub ? `<span class="tile-s">${sub}</span>` : ""}
    ${bar != null ? `<span class="tile-bar"><i style="width:${Math.max(0, Math.min(100, bar))}%"></i></span>` : ""}
  </button>`;
}

// Grille d'actions d'une feuille : [clé, icône, libellé court, classe].
export function actionsHtml(list) {
  return `<div class="act-grid">${list.filter(Boolean).map(([k, ic, label, cls = ""]) =>
    `<button type="button" class="act ${cls}" data-act="${esc(k)}"><span class="act-ic">${ic}</span><span>${esc(label)}</span></button>`).join("")}</div>`;
}

// Feuille : modale avec en-tête (grosse icône, titre, sous-titre court).
export function openSheet({ icon = "", title = "", sub = "", body = "" }, onMount) {
  return openModal(`
    <div class="sheet-head">
      ${icon ? `<span class="sheet-ic">${icon}</span>` : ""}
      <div class="sheet-title"><h3>${esc(title)}</h3>${sub ? `<div class="sheet-sub">${sub}</div>` : ""}</div>
      <button type="button" class="sheet-x" data-sheet-close aria-label="${t("Fermer")}">✕</button>
    </div>
    ${body}`, (m) => {
    m.classList.add("sheet");
    m.querySelector("[data-sheet-close]").onclick = closeModal;
    if (onMount) onMount(m);
  });
}

// Lie les filtres d'objectif : cb(goal) au clic.
export function bindGoalFilter(root, cb, attr = "data-goal") {
  root.querySelectorAll(`[${attr}]`).forEach(b => b.onclick = () => cb(b.getAttribute(attr)));
}
