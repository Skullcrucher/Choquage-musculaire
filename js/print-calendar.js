// ============================================================
// CALENDRIER À IMPRIMER — le mois en A3 paysage : mes séances faites,
// les séances prévues de mon plan (avec l'objectif de la semaine) et,
// au choix, les séances de mes amis (celles qu'ils partagent avec moi ou
// avec la communauté), une couleur par personne. Impression ou
// « Enregistrer en PDF » depuis la fenêtre d'impression du navigateur.
// ============================================================
import * as db from "./db.js";
import { esc, toast, weekDows, startOfWeek } from "./utils.js";
import { getWorkouts, getRoutines } from "./cache.js";
import { sessionMinutes } from "./week-sessions.js";
import { t, locale } from "./i18n.js";
import { sessionTonnage } from "./sanity.js";

const ME_COLOR = "#E02424";
const FRIEND_COLORS = ["#2563EB", "#059669", "#D97706", "#7C3AED", "#DB2777", "#0891B2", "#65A30D", "#B45309", "#4B5563", "#0F766E"];
const MAX_FRIENDS = FRIEND_COLORS.length;

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmtMin = (m) => !m ? "" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")}`;

// Thèmes d'impression : chacun met en avant autre chose (historique,
// programme à suivre, affiche murale, économie d'encre) et règle les
// options de départ ; on peut ensuite les changer à la main.
// i18n-keys: "Équilibré", "Bilan", "Objectif", "Affiche", "Éco encre", "Fait et prévu, à parts égales", "Ce que tu as accompli, en grand", "Ce qui reste à faire, à cocher", "Un poster à accrocher au mur", "Noir et blanc, sans aplats"
export const PRINT_THEMES = [
  { id: "equilibre", icon: "⚖️", name: "Équilibré", desc: "Fait et prévu, à parts égales", opts: { mine: true, planned: true, stamps: true, stars: true, recap: true } },
  { id: "bilan", icon: "🏆", name: "Bilan", desc: "Ce que tu as accompli, en grand", opts: { mine: true, planned: false, stamps: false, stars: true, recap: true } },
  { id: "objectif", icon: "🎯", name: "Objectif", desc: "Ce qui reste à faire, à cocher", opts: { mine: true, planned: true, stamps: true, stars: false, recap: false } },
  { id: "affiche", icon: "🔥", name: "Affiche", desc: "Un poster à accrocher au mur", opts: { mine: true, planned: true, stamps: false, stars: true, recap: false } },
  { id: "eco", icon: "🖨️", name: "Éco encre", desc: "Noir et blanc, sans aplats", opts: null }
];
const THEME_KEY = "skullcrusher_print_theme";
const savedTheme = (() => { try { const v = localStorage.getItem(THEME_KEY); return PRINT_THEMES.some(x => x.id === v) ? v : "equilibre"; } catch (_) { return "equilibre"; } })();

// État gardé d'une ouverture à l'autre (mois, options, amis cochés).
const state = { month: null, theme: savedTheme, mine: true, planned: true, stamps: true, stars: true, recap: true, friends: new Set(), friendsLoaded: false };
Object.assign(state, PRINT_THEMES.find(x => x.id === state.theme).opts || {});
const initials = (name) => String(name || "?").trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase() || "?";

const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const loadScript = (src) => new Promise((res, rej) => {
  if (document.querySelector(`script[data-src="${src}"]`)) return res();
  const s = document.createElement("script");
  s.src = src; s.dataset.src = src; s.onload = res; s.onerror = () => { s.remove(); rej(new Error("script " + src)); };
  document.head.appendChild(s);
});
// Feuille A3 paysage dessinée hors écran (mise en page d'impression),
// photographiée puis mise dans un PDF.
async function exportPdf(root, title) {
  const ready = root.querySelector("#pc-pdf-ready");
  const btns = root.querySelectorAll("#pc-print, #pc-pdf");
  btns.forEach(b => b.disabled = true);
  ready.hidden = false; ready.innerHTML = `<span class="muted">${t("Préparation du PDF…")}</span>`;
  const stage = document.createElement("div");
  stage.className = "pc-export-stage";
  try {
    await Promise.all([loadScript("js/vendor/html2canvas-pro.min.js"), loadScript("js/vendor/jspdf.umd.min.js")]);
    const sheet = root.querySelector(".pc-sheet").cloneNode(true);
    sheet.classList.add("pc-export");
    stage.appendChild(sheet);
    document.body.appendChild(stage);
    await document.fonts?.ready;
    const canvas = await window.html2canvas(sheet, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, windowWidth: 1700 });
    const pdf = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a3", compress: true });
    const W = 420, H = 297, M = 8, k = Math.min((W - 2 * M) / canvas.width, (H - 2 * M) / canvas.height);
    const w = canvas.width * k, h = canvas.height * k;
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (W - w) / 2, (H - h) / 2, w, h);
    const name = `skullcrusher-${String(title).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.pdf`;
    const blob = pdf.output("blob");
    const file = new File([blob], name, { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    // Le partage doit partir d'un toucher : un bouton à part, une fois le PDF prêt.
    ready.innerHTML = `<b>✓ ${t("PDF prêt")}</b>
      ${canShare ? `<button type="button" class="btn btn-primary btn-sm" id="pc-share">📤 ${t("Partager / imprimer")}</button>` : ""}
      <a class="btn btn-secondary btn-sm" href="${url}" target="_blank" rel="noopener" download="${name}">📄 ${t("Ouvrir le PDF")}</a>`;
    ready.querySelector("#pc-share")?.addEventListener("click", () => navigator.share({ files: [file], title: name }).catch(() => {}));
  } catch (e) {
    console.warn("[Skullcrusher] PDF calendrier", e);
    ready.innerHTML = `<span class="muted">${t("PDF impossible à créer.")}</span>`;
  } finally {
    stage.remove();
    btns.forEach(b => b.disabled = false);
  }
}

export async function openPrintCalendar(month = new Date()) {
  state.month = new Date(month.getFullYear(), month.getMonth(), 1);
  document.getElementById("print-cal")?.remove();
  const root = document.createElement("div");
  root.id = "print-cal";
  root.innerHTML = `<div class="pc-controls"><p class="muted">${t("Chargement")}…</p></div>`;
  document.body.appendChild(root);
  document.body.classList.add("printing");
  const close = () => { root.remove(); document.body.classList.remove("printing"); window.removeEventListener("popstate", close); };
  history.pushState({ printCal: true }, "");
  window.addEventListener("popstate", close);

  const me = db.getCurrentUser();
  const [myWorkouts, friendships, myProfile, planCtx, stampsMod, nutrition] = await Promise.all([
    getWorkouts().catch(() => []), db.listFriendships().catch(() => []),
    db.getProfile(me?.uid).catch(() => null), loadPlan(),
    import("./stamps.js").catch(() => null), import("./nutrition.js").then(m => m.getNutrition(true)).catch(() => null)
  ]);
  // Celui qui imprime : son pseudo (jamais « moi »).
  const myName = myProfile?.display_name || me?.displayName || t("Mon calendrier");
  const friendUids = friendships.filter(f => f.status === "accepted").map(f => f.other_uid);
  const profiles = friendUids.length ? await db.getProfiles(friendUids).catch(() => ({})) : {};
  const friends = friendUids.map(uid => ({ uid, name: profiles[uid]?.display_name || t("Un ami") }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  // Couleur fixe par ami (ordre alphabétique).
  friends.forEach((f, i) => { f.color = FRIEND_COLORS[i % FRIEND_COLORS.length]; });
  if (!state.friendsLoaded) { friends.slice(0, MAX_FRIENDS).forEach(f => state.friends.add(f.uid)); state.friendsLoaded = true; }
  const friendCache = new Map(); // "uid|AAAA-MM" → séances
  const calCache = new Map(); // uid → calendrier partagé (ou null)

  const draw = async () => {
    const y = state.month.getFullYear(), m = state.month.getMonth();
    const from = new Date(y, m, 1), to = new Date(y, m + 1, 1);
    const monthKey = dayKey(from).slice(0, 7);
    const picked = friends.filter(f => state.friends.has(f.uid));
    // Séances des amis du mois (chargées une fois par mois et par ami).
    const missing = picked.filter(f => !friendCache.has(`${f.uid}|${monthKey}`));
    if (missing.length) {
      root.querySelector("#pc-status")?.replaceChildren(document.createTextNode(t("Chargement des séances de tes amis…")));
      const list = await db.listFriendWorkoutsBetween(missing.map(f => f.uid), dayKey(from), dayKey(to)).catch(e => { console.warn("[Skullcrusher] Calendrier : séances des amis", e); return []; });
      missing.forEach(f => friendCache.set(`${f.uid}|${monthKey}`, list.filter(w => w.owner_uid === f.uid)));
    }
    // Calendriers partagés des amis (objectifs remplis, séances prévues).
    const needCal = picked.filter(f => !calCache.has(f.uid));
    if (needCal.length) {
      const cals = (await db.getCalendars(needCal.map(f => f.uid)).catch(() => null)) || {};
      needCal.forEach(f => calCache.set(f.uid, cals[f.uid] || null));
    }
    // Mois d'avant : séances des amis (salle, cardio) si leur calendrier
    // partagé ne remonte pas jusque-là.
    const pFrom = new Date(y, m - 1, 1), pKey = dayKey(pFrom).slice(0, 7);
    const needPrev = state.recap ? picked.filter(f => !friendCache.has(`${f.uid}|${pKey}`)) : [];
    if (needPrev.length) {
      const list = (await db.listFriendWorkoutsBetween(needPrev.map(f => f.uid), dayKey(pFrom), dayKey(from)).catch(() => null)) || [];
      needPrev.forEach(f => friendCache.set(`${f.uid}|${pKey}`, list.filter(w => w.owner_uid === f.uid)));
    }
    if (!root.isConnected) return;

    // Entrées par jour.
    const byDay = new Map();
    const add = (k, e) => { if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); };
    const now = new Date();
    const inMonth = (w) => { const d = new Date(w.start_time); return d >= from && d < to && d <= now && w.end_time; };
    if (state.mine) myWorkouts.filter(inMonth).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
      .forEach(w => add(dayKey(new Date(w.start_time)), { who: "me", pname: myName, color: ME_COLOR, min: sessionMinutes(w), kg: sessionTonnage(w), text: `${w.rm_test ? "🏆 " : ""}${w.title || t("Séance")}`, sub: fmtMin(sessionMinutes(w)) }));
    if (state.planned && planCtx) plannedOf(planCtx, y, m, myWorkouts).forEach(([k, name]) => add(k, { who: "plan", pname: myName, color: ME_COLOR, text: name, planned: true }));
    picked.forEach(f => (friendCache.get(`${f.uid}|${monthKey}`) || []).filter(inMonth)
      .forEach(w => add(dayKey(new Date(w.start_time)), { who: f.uid, pname: f.name, color: f.color, text: `${f.name} · ${w.title || t("Séance")}`, sub: fmtMin(sessionMinutes(w)) })));
    // Séances prévues des amis (leur plan), à partir d'aujourd'hui.
    if (state.planned) picked.forEach(f => Object.entries(calCache.get(f.uid)?.planned || {}).forEach(([k, names]) => {
      if (k < dayKey(now) || !k.startsWith(monthKey) || !Array.isArray(names)) return;
      names.forEach(n => add(k, { who: f.uid + ":plan", pname: f.name, color: f.color, text: `${f.name} · ${n}`, planned: true }));
    }));

    // Étoiles : une par personne et par jour où elle a rempli au moins un
    // objectif. Rien n'est marqué les autres jours.
    const people = [
      ...(state.mine || state.planned ? [{ uid: "me", name: myName, color: ME_COLOR }] : []),
      ...picked
    ];
    const daysOf = (person, a, b) => {
      if (person.uid === "me") return stampsMod ? stampsMod.stampsByDay(myWorkouts, nutrition, a, b) : new Map();
      const out = new Map();
      const cal = calCache.get(person.uid);
      Object.entries(cal?.days || {}).forEach(([k, v]) => { const d = new Date(k + "T12:00"); if (d >= a && d < b && stampsMod) out.set(k, stampsMod.stampsFromLetters(v)); });
      // Séances visibles : salle / cardio (si le calendrier partagé manque).
      const key = `${person.uid}|${dayKey(a).slice(0, 7)}`;
      (friendCache.get(key) || []).forEach(w => {
        const d = new Date(w.start_time);
        if (!w.end_time || d < a || d >= b || d > now || !stampsMod) return;
        const k = dayKey(d), kinds = stampsMod.workoutKinds(w), cur = out.get(k) || { gym: false, cardio: false, food: false };
        out.set(k, { ...cur, gym: cur.gym || kinds.gym, cardio: cur.cardio || kinds.cardio });
      });
      return out;
    };
    const starDays = new Map(people.map(pp => [pp.uid, daysOf(pp, from, to)]));
    const starCount = (map) => [...map.values()].filter(st => st.gym || st.cardio || st.food).length;

    // Grille : semaines du mois (lundi ou dimanche en premier).
    const weeks = [];
    for (let d = startOfWeek(from); d < to; d.setDate(d.getDate() + 7)) weeks.push(new Date(d));
    const dows = weekDows();
    const dowNames = dows.map(dow => new Date(2024, 0, dow).toLocaleDateString(locale(), { weekday: "long" }));
    const todayK = dayKey(now);
    const weekLabel = (monday) => {
      if (!planCtx) return "";
      const plan = planOfWeek(planCtx, monday);
      if (!plan) return "";
      const pos = planCtx.planPosition(plan, monday, { byWeek: true });
      if (pos.status !== "running") return "";
      const g = planCtx.BLOCK_GOALS[planCtx.blockGoal(pos.block)];
      return `<div class="pc-week"><b>${t("Sem. {n}", { n: pos.week })}</b>${g ? `<span>${g.icon} ${esc(t(g.label))}</span>` : ""}${pos.block?.name && (!g || pos.block.name.trim().toLowerCase() !== t(g.label).toLowerCase()) ? `<small>${esc(pos.block.name)}</small>` : ""}</div>`;
    };
    // Tampons : objectifs remplis (pleins) et zones à tamponner à la main.
    const stampMap = stampsMod ? stampsMod.stampsByDay(myWorkouts, nutrition, from, to) : new Map();
    const stampZone = (k) => stampsMod ? `<div class="pc-stamps">${stampsMod.STAMP_KINDS.map(x => `<span class="pc-stamp ${stampMap.get(k)?.[x.key] ? "on" : ""}" title="${esc(t(x.label))}">${x.icon}</span>`).join("")}</div>` : "";
    const counts = { me: 0, plan: 0 };
    byDay.forEach(list => list.forEach(e => { counts[e.who] = (counts[e.who] || 0) + 1; }));
    const title = state.month.toLocaleDateString(locale(), { month: "long", year: "numeric" });

    // Mois d'avant, même période : objectifs remplis par chacun.
    const recapHtml = () => {
      const pTo = from, nDays = new Date(y, m, 0).getDate();
      const pTitle = pFrom.toLocaleDateString(locale(), { month: "long" });
      return `<section class="pc-recap">
        <div class="pc-recap-title">${esc(t("Mois d'avant : {month}", { month: pTitle }))}</div>
        ${people.map(pp => {
          const map = daysOf(pp, pFrom, pTo);
          const tot = { gym: 0, cardio: 0, food: 0 };
          map.forEach(st => { tot.gym += st.gym ? 1 : 0; tot.cardio += st.cardio ? 1 : 0; tot.food += st.food ? 1 : 0; });
          return `<div class="pc-recap-row">
            <b style="color:${pp.color}">${esc(pp.name)}</b>
            <div class="pc-recap-days">${Array.from({ length: nDays }, (_, i) => { const st = map.get(dayKey(new Date(y, m - 1, i + 1))); const on = st && (st.gym || st.cardio || st.food); return `<span class="${on ? "on" : ""}" style="--c:${pp.color}">${on ? "★" : i + 1}</span>`; }).join("")}</div>
            <span class="pc-recap-tot">★ ${starCount(map)} · 🏋️ ${tot.gym} · 🏃 ${tot.cardio} · 🥗 ${tot.food}</span>
          </div>`;
        }).join("")}
      </section>`;
    };

    // ---------- Thème ----------
    const th = state.theme;
    const myDays = new Map(); // jour → minutes, tonnage, séances (les miennes, faites)
    byDay.forEach((list, k) => list.forEach(e => { if (e.who !== "me") return; const c = myDays.get(k) || { min: 0, kg: 0, n: 0 }; c.min += e.min || 0; c.kg += e.kg || 0; c.n++; myDays.set(k, c); }));
    const maxMin = Math.max(0, ...[...myDays.values()].map(v => v.min || v.n * 45));
    const bestK = maxMin ? [...myDays.entries()].sort((a, b) => (b[1].min || b[1].n * 45) - (a[1].min || a[1].n * 45))[0][0] : "";
    const heat = (k) => { const v = myDays.get(k); if (!v) return 0; return Math.max(1, Math.ceil(((v.min || v.n * 45) / (maxMin || 1)) * 4)); };
    const myStar = starDays.get("me") || new Map();
    const active = (k) => myDays.has(k) || (() => { const st = myStar.get(k); return st && (st.gym || st.cardio || st.food); })();
    let streak = 0, run = 0;
    for (let d = new Date(from); d < to && d <= now; d.setDate(d.getDate() + 1)) { run = active(dayKey(d)) ? run + 1 : 0; streak = Math.max(streak, run); }
    const tot = [...myDays.values()].reduce((a, v) => ({ min: a.min + v.min, kg: a.kg + v.kg, n: a.n + v.n }), { min: 0, kg: 0, n: 0 });
    const activeDays = (() => { let n = 0; for (let d = new Date(from); d < to && d <= now; d.setDate(d.getDate() + 1)) n += active(dayKey(d)) ? 1 : 0; return n; })();
    const todo = [...byDay.values()].flat().filter(e => e.who === "plan").length;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const band = (items) => `<div class="pc-band">${items.filter(Boolean).map(([v, l]) => `<div><b>${v}</b><span>${esc(l)}</span></div>`).join("")}</div>`;
    const kgTxt = tot.kg >= 1000 ? `${(tot.kg / 1000).toLocaleString(locale(), { maximumFractionDigits: 1 })} t` : `${Math.round(tot.kg)} kg`;
    const bandHtml = th === "bilan" ? band([[tot.n, t("séances")], [fmtMin(tot.min) || "0", t("d'entraînement")], [kgTxt, t("soulevés")], [activeDays, t("jours actifs")], [streak, t("jours d'affilée (record)")]])
      : th === "objectif" ? band([[todo, t("séances à faire")], [tot.n, t("déjà faites")], [`${daysInMonth - Math.min(daysInMonth, Math.max(0, Math.round((Math.min(+now, +to) - +from) / 86400000)))}`, t("jours restants")]])
      : th === "affiche" ? `<div class="pc-poster-line"><b>${activeDays}</b><span>/ ${daysInMonth} ${esc(t("jours actifs"))}</span><div class="pc-poster-dots">${Array.from({ length: daysInMonth }, (_, i) => `<i class="${active(dayKey(new Date(y, m, i + 1))) ? "on" : ""}"></i>`).join("")}</div><em>${esc(t("Chaque case cochée compte."))}</em></div>`
      : "";
    // Une entrée selon le thème.
    const entryHtml = (e, k) => {
      if (th === "affiche") return `<span class="pc-dot ${e.planned ? "ring" : ""}" style="--c:${e.color}" title="${esc(e.text)}">${esc(initials(e.pname))}</span>`;
      if (th === "objectif" && e.planned) return `<div class="pc-entry planned todo" style="--c:${e.color}"><i class="pc-box"></i><span>${esc(e.text)}</span></div>`;
      if (th === "objectif") return `<div class="pc-entry done-lite" style="--c:${e.color}"><span>✓ ${esc(e.text)}</span></div>`;
      const ini = th === "eco" ? `<b class="pc-ini">${esc(initials(e.pname))}</b>` : "";
      return `<div class="pc-entry ${e.planned ? "planned" : ""}" style="--c:${e.color}">${ini}<span>${e.planned ? `${t("Prévu")} : ` : ""}${esc(e.text)}</span>${e.sub ? `<small>${esc(e.sub)}</small>` : ""}</div>`;
    };
    const dayStyle = (k, out) => th === "bilan" && !out && heat(k) ? ` style="background:rgba(224,36,36,${(0.05 + heat(k) * 0.07).toFixed(2)})"` : "";
    const notes = (k, list, out) => th === "objectif" && !out && k >= todayK && !list.some(e => e.planned) ? `<div class="pc-lines"><i></i><i></i></div>` : "";

    root.innerHTML = `
      <div class="pc-controls">
        <div class="pc-bar">
          <button class="btn btn-secondary btn-sm" id="pc-close">✕ ${t("Fermer")}</button>
          <div class="pc-month">
            <button class="btn btn-secondary btn-sm" data-pc-step="-1">‹</button>
            <b>${esc(title)}</b>
            <button class="btn btn-secondary btn-sm" data-pc-step="1">›</button>
          </div>
          <div class="pc-actions">
            ${IOS ? "" : `<button class="btn btn-secondary btn-sm" id="pc-pdf">📄 ${t("PDF A3")}</button>`}
            <button class="btn btn-primary btn-sm" id="pc-print">${IOS ? `📄 ${t("PDF A3")}` : `🖨️ ${t("Imprimer (A3)")}`}</button>
          </div>
        </div>
        <div class="pc-themes">${PRINT_THEMES.map(x => `<button type="button" class="pc-theme ${x.id === th ? "on" : ""}" data-pc-theme="${x.id}"><span>${x.icon}</span><b>${esc(t(x.name))}</b><small>${esc(t(x.desc))}</small></button>`).join("")}</div>
        <div class="pc-opts">
          <label><input type="checkbox" id="pc-mine" ${state.mine ? "checked" : ""}> ${t("Mes séances faites")}</label>
          ${planCtx ? `<label><input type="checkbox" id="pc-planned" ${state.planned ? "checked" : ""}> ${t("Séances prévues (plan)")}</label>` : ""}
          <label><input type="checkbox" id="pc-stamps" ${state.stamps ? "checked" : ""}> ${t("Zones à tamponner")}</label>
          <label><input type="checkbox" id="pc-stars" ${state.stars ? "checked" : ""}> ★ ${t("Étoiles")}</label>
          <label><input type="checkbox" id="pc-recap" ${state.recap ? "checked" : ""}> ${t("Mois d'avant")}</label>
        </div>
        ${friends.length ? `<div class="pc-friends"><span class="muted">${t("Amis :")}</span>
          ${friends.map(f => `<button type="button" class="pc-friend ${state.friends.has(f.uid) ? "on" : ""}" data-pc-friend="${esc(f.uid)}" style="--c:${f.color}">${esc(f.name)}</button>`).join("")}
        </div>
        <p class="muted pc-help">${t("Seules les séances que tes amis leur montrent apparaissent.")}</p>` : `<p class="muted pc-help">${t("Ajoute des amis pour voir aussi leurs séances.")}</p>`}
        ${IOS ? `<p class="muted pc-help">${t("Sur iPhone : touche PDF A3 puis « Partager / imprimer » et choisis Imprimer.")}</p>` : ""}
        <div class="pc-pdf-ready" id="pc-pdf-ready" hidden></div>
        <p class="muted pc-help" ${IOS ? "hidden" : ""}>${t("Dans la fenêtre d'impression, choisis le format A3 et l'orientation paysage (ou « Enregistrer en PDF »).")} <span id="pc-status"></span></p>
      </div>
      <div class="pc-sheet pc-t-${th}">
        <header class="pc-head">
          <div><div class="pc-title">${esc(title)}</div><div class="pc-subtitle">SKULLCRUSHER · ${esc(myName)}</div></div>
          <div class="pc-legend">
            ${state.mine || state.planned ? `<span>${th === "eco" ? `<b class="pc-ini">${esc(initials(myName))}</b>` : `<i style="background:${ME_COLOR}"></i>`}${esc(myName)}${counts.me ? ` (${counts.me})` : ""}</span>` : ""}
            ${state.planned && planCtx ? `<span><i class="pc-dash" style="border-color:${ME_COLOR}"></i>${t("Prévue")}</span>` : ""}
            ${picked.map(f => `<span>${th === "eco" ? `<b class="pc-ini">${esc(initials(f.name))}</b>` : `<i style="background:${f.color}"></i>`}${esc(f.name)}${counts[f.uid] ? ` (${counts[f.uid]})` : ""}</span>`).join("")}
            ${state.stars ? `<span class="pc-legend-stars">${people.map(pp => `<b style="color:${pp.color}">★ ${starCount(starDays.get(pp.uid))}</b>`).join(" ")}</span>` : ""}
            ${state.stamps && stampsMod ? `<span class="pc-legend-stamps">${stampsMod.STAMP_KINDS.map(x => `${x.icon} ${esc(t(x.label))}`).join(" · ")} — ${t("tamponne tes objectifs remplis")}</span>` : ""}
          </div>
        </header>
        ${bandHtml}
        <div class="pc-grid ${planCtx ? "with-weeks" : ""}">
          ${planCtx ? `<div class="pc-dow"></div>` : ""}${dowNames.map(n => `<div class="pc-dow">${esc(n)}</div>`).join("")}
          ${weeks.map(monday => `${planCtx ? weekLabel(monday) || `<div class="pc-week"></div>` : ""}${dows.map((_, i) => {
            const d = new Date(monday); d.setDate(monday.getDate() + i);
            const k = dayKey(d), out = d.getMonth() !== m;
            const list = out ? [] : (byDay.get(k) || []);
            return `<div class="pc-day ${out ? "out" : ""} ${k === todayK ? "today" : ""} ${!out && k < todayK ? "past" : ""}"${dayStyle(k, out)}>
              <div class="pc-num">${d.getDate()}${th === "bilan" && k === bestK ? ` <span class="pc-crown" title="${esc(t("Ta plus grosse séance"))}">👑</span>` : ""}</div>
              ${th === "affiche" ? `<div class="pc-dots">${list.map(e => entryHtml(e, k)).join("")}</div>` : list.map(e => entryHtml(e, k)).join("")}
              ${notes(k, list, out)}
              ${state.stars && !out ? `<div class="pc-stars">${people.map(pp => { const st = starDays.get(pp.uid)?.get(k); return st && (st.gym || st.cardio || st.food) ? `<span style="color:${pp.color}" title="${esc(pp.name)}">★</span>` : ""; }).join("")}</div>` : ""}
              ${state.stamps && !out ? stampZone(k) : ""}
            </div>`;
          }).join("")}`).join("")}
        </div>
        ${state.recap ? recapHtml() : ""}
        <footer class="pc-foot">${t("Imprimé le {date}", { date: now.toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" }) })}</footer>
      </div>`;

    root.querySelector("#pc-close").onclick = () => history.back();
    // iPhone / iPad : window.print() ne fait rien dans l'app installée →
    // on fabrique un PDF A3 et on l'ouvre dans la feuille de partage
    // (Imprimer, Enregistrer dans Fichiers…).
    root.querySelector("#pc-print").onclick = () => IOS ? exportPdf(root, title) : window.print();
    root.querySelector("#pc-pdf")?.addEventListener("click", () => exportPdf(root, title));
    root.querySelectorAll("[data-pc-step]").forEach(b => b.onclick = () => { state.month = new Date(y, m + +b.dataset.pcStep, 1); draw(); });
    root.querySelectorAll("[data-pc-theme]").forEach(b => b.onclick = () => {
      const x = PRINT_THEMES.find(z => z.id === b.dataset.pcTheme);
      state.theme = x.id;
      try { localStorage.setItem(THEME_KEY, x.id); } catch (_) {}
      if (x.opts) Object.assign(state, x.opts);
      draw();
    });
    root.querySelector("#pc-mine").onchange = (e) => { state.mine = e.target.checked; draw(); };
    root.querySelector("#pc-stamps").onchange = (e) => { state.stamps = e.target.checked; draw(); };
    root.querySelector("#pc-stars").onchange = (e) => { state.stars = e.target.checked; draw(); };
    root.querySelector("#pc-recap").onchange = (e) => { state.recap = e.target.checked; draw(); };
    const pl = root.querySelector("#pc-planned");
    if (pl) pl.onchange = (e) => { state.planned = e.target.checked; draw(); };
    root.querySelectorAll("[data-pc-friend]").forEach(b => b.onclick = () => {
      const uid = b.dataset.pcFriend;
      if (state.friends.has(uid)) state.friends.delete(uid);
      else if (state.friends.size >= MAX_FRIENDS) { toast(t("{n} amis au plus sur un même calendrier.", { n: MAX_FRIENDS })); return; }
      else state.friends.add(uid);
      draw();
    });
  };
  await draw();
}

// Plans programmés (séances prévues et objectif de chaque semaine).
async function loadPlan() {
  try {
    const m = await import("./plans.js");
    const state = await m.getPlans();
    if (!state.activeIds?.length) return null;
    return { state, routines: await getRoutines(), planWeek: m.planWeek, planPosition: m.planPosition, planAt: m.planAt, plansAt: m.plansAt, blockGoal: m.blockGoal, BLOCK_GOALS: m.BLOCK_GOALS };
  } catch (e) { console.warn("[Skullcrusher] Calendrier : plan", e); return null; }
}
// Plan qui couvre la semaine du lundi donné.
const planOfWeek = (ctx, monday) => {
  // Le plan peut commencer en milieu de semaine : on regarde chaque jour.
  for (const k of [3, 0, 1, 2, 4, 5, 6]) { const d = new Date(monday); d.setDate(monday.getDate() + k); const p = ctx.planAt(ctx.state, d); if (p) return p; }
  return null;
};
// Séances prévues (à partir d'aujourd'hui) du mois : [["AAAA-MM-JJ", routine]].
function plannedOf(ctx, y, m, workouts) {
  const out = [];
  const todayK = dayKey(new Date());
  const last = new Date(y, m + 1, 0);
  for (let d = startOfWeek(new Date(y, m, 1)); d <= last; d.setDate(d.getDate() + 7)) {
    const end = new Date(d); end.setDate(d.getDate() + 6);
    if (dayKey(end) < todayK) continue;
    // Plan principal et plans suivis en parallèle (ex. cardio).
    const mid = new Date(d); mid.setDate(d.getDate() + 3);
    const list = ctx.plansAt(ctx.state, mid);
    (list.length ? list : ctx.plansAt(ctx.state, new Date(d))).forEach(plan => ctx.planWeek(plan, new Date(d), ctx.routines, workouts).cells.forEach(c => {
      if (c.routine && !c.done && dayKey(c.date) >= todayK && c.date.getMonth() === m) out.push([dayKey(c.date), c.routine.name]);
    }));
  }
  return out;
}
