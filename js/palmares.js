// ============================================================
// PALMARÈS — classement de la semaine, du mois et de l'année entre amis,
// au nombre de tampons gagnés (🏋️ salle, 🏃 cardio, 🥗 alimentation :
// 1 point chacun, 3 par jour au plus). Chacun publie ses totaux dans son
// profil (stamps) ; les séances restent privées.
// En dessous : ses amis (ajouter, demandes) et son profil.
// ============================================================
import * as db from "./db.js";
import { esc, safeImageUrl } from "./utils.js";
import { segHtml } from "./icons.js";
import { t, locale } from "./i18n.js";
import { computeMyStampTotals, periodKeys, publishMyStamps, STAMP_KINDS } from "./stamps.js";

let period = "week"; // week | month | year

function avatar(p, size = 36) {
  const photo = safeImageUrl(p?.photo_data_url);
  return photo
    ? `<div class="profile-avatar" style="width:${size}px; height:${size}px; background-image:url('${photo}');"></div>`
    : `<div class="profile-avatar" style="width:${size}px; height:${size}px; font-size:${Math.round(size * 0.4)}px;">${esc((p?.display_name || "?")[0].toUpperCase())}</div>`;
}

// Totaux publiés pour la période en cours (0 si périmés).
function totalsOf(stamps, per) {
  const keys = periodKeys();
  const ok = per === "week" ? stamps?.week === keys.week : per === "month" ? stamps?.month === keys.month : stamps?.year === keys.year;
  const r = ok ? stamps[per === "week" ? "w" : per === "month" ? "m" : "y"] : null;
  const v = { gym: +r?.gym || 0, cardio: +r?.cardio || 0, food: +r?.food || 0 };
  return { ...v, total: v.gym + v.cardio + v.food };
}

export async function renderPalmares(container) {
  container.innerHTML = `
    <h1 class="section-title">${t("Palmarès")}</h1>
    <div id="pal-tabs">${segHtml([["week", t("Semaine"), ""], ["month", t("Mois"), ""], ["year", t("Année"), ""]], period, "data-pal")}</div>
    <div id="pal-board"><div class="empty-state"><span class="num">···</span>${t("Chargement")}</div></div>
    <div class="btn-row" style="margin:14px 0 4px;">
      <button class="btn btn-secondary" id="pal-profile">👤 ${t("Mon profil")}</button>
    </div>
    <div class="profile-section-title">👥 ${t("Mes amis")}</div>
    <div id="pal-friends"></div>`;
  container.querySelectorAll("[data-pal]").forEach(b => b.onclick = () => {
    period = b.dataset.pal;
    container.querySelectorAll("[data-pal]").forEach(x => x.classList.toggle("active", x === b));
    drawBoard(container.querySelector("#pal-board"));
  });
  container.querySelector("#pal-profile").onclick = async () => (await import("./profile.js")).openProfile(db.getCurrentUser()?.uid);
  const friendsEl = container.querySelector("#pal-friends");
  import("./friends.js").then(m => m.renderFriends(friendsEl)).catch(e => { console.warn("[Skullcrusher] Amis", e); friendsEl.innerHTML = ""; });
  await drawBoard(container.querySelector("#pal-board"));
}

let boardCache = null; // { at, rows } — amis et moi, rechargé toutes les 2 min
async function loadRows() {
  if (boardCache && Date.now() - boardCache.at < 120000) return boardCache.rows;
  const me = db.getCurrentUser();
  const [mine, friendUids, myProfile] = await Promise.all([
    computeMyStampTotals(), db.listFriendUids().catch(() => []), db.getProfile(me?.uid).catch(() => null)
  ]);
  publishMyStamps(true).catch(e => console.warn("[Skullcrusher] Palmarès : publication", e));
  const profiles = friendUids.length ? await db.getProfiles(friendUids).catch(() => ({})) : {};
  const rows = [
    { uid: me?.uid, me: true, profile: { ...(myProfile || {}), display_name: myProfile?.display_name || me?.displayName || t("Moi") }, stamps: mine },
    ...friendUids.map(uid => ({ uid, profile: profiles[uid] || {}, stamps: profiles[uid]?.stamps || null }))
  ];
  boardCache = { at: Date.now(), rows };
  return rows;
}

async function drawBoard(el) {
  let rows;
  try { rows = await loadRows(); }
  catch (e) { console.error("[Skullcrusher] Palmarès", e); el.innerHTML = `<p class="muted">${t("Palmarès indisponible pour le moment.")}</p>`; return; }
  if (!el.isConnected) return;
  const list = rows.map(r => ({ ...r, v: totalsOf(r.stamps, period) }))
    .sort((a, b) => (b.v.total - a.v.total) || (b.v.gym - a.v.gym) || String(a.profile.display_name || "").localeCompare(String(b.profile.display_name || ""), "fr"));
  const now = new Date();
  const label = period === "week" ? t("Semaine du {date}", { date: (() => { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString(locale(), { day: "numeric", month: "long" }); })() })
    : period === "month" ? now.toLocaleDateString(locale(), { month: "long", year: "numeric" }) : String(now.getFullYear());
  const medal = (i, v) => (v.total ? ["🥇", "🥈", "🥉"][i] || `${i + 1}` : "–");
  // Podium (2e, 1er, 3e) dès qu'il y a au moins deux classés, puis la suite.
  const podium = list.length >= 2 ? list.slice(0, 3) : [];
  const rankName = (i) => [t("1er"), t("2e"), t("3e")][i];
  const step = (r, i) => r ? `<button type="button" class="pod-step pod-${i + 1} ${r.me ? "me" : ""}" ${r.uid && !r.me ? `data-pal-profile="${esc(r.uid)}"` : ""}>
      ${avatar(r.profile, 38)}
      <span class="pod-name">${esc(r.profile.display_name || t("Un ami"))}</span>
      <span class="pod-total">${r.v.total}</span>
      <span class="pod-rank">${rankName(i)}${r.me ? ` · ${t("toi")}` : ""}</span>
    </button>` : `<span></span>`;
  el.innerHTML = `
    <p class="muted pal-period">${esc(label.charAt(0).toUpperCase() + label.slice(1))} · ${t("1 point par tampon : salle, cardio, alimentation")}</p>
    ${podium.length ? `<div class="podium">${step(podium[1], 1)}${step(podium[0], 0)}${step(podium[2], 2)}</div>` : ""}
    ${list.map((r, i) => i < podium.length ? "" : `
      <div class="pal-row ${r.me ? "me" : ""} ${i < 3 && r.v.total ? "top" : ""}" ${r.uid && !r.me ? `data-pal-profile="${esc(r.uid)}"` : ""}>
        <span class="pal-rank">${medal(i, r.v)}</span>
        ${avatar(r.profile, 34)}
        <div class="pal-who"><b>${esc(r.profile.display_name || t("Un ami"))}${r.me ? ` <span class="pf-me">${t("toi")}</span>` : ""}</b>
          <span class="muted">${STAMP_KINDS.map(k => `${k.icon} ${r.v[k.key]}`).join(" · ")}</span></div>
        <span class="pal-total">${r.v.total}</span>
      </div>`).join("")}
    ${list.length < 2 ? `<p class="muted" style="font-size:13px;">${t("Ajoute des amis ci-dessous pour vous classer ensemble.")}</p>` : ""}`;
  el.querySelectorAll("[data-pal-profile]").forEach(x => x.onclick = async () => (await import("./profile.js")).openProfile(x.dataset.palProfile));
}
