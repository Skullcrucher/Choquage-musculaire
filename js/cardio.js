// ============================================================
// CARDIO EN DISTANCE / TEMPS — course, marche, randonnée, vélo, rameur… :
// pas de séries × reps × kg, mais distance (km), temps total et vitesse
// (km/h). Deux valeurs suffisent, la troisième est calculée.
// Les séries gardent les champs habituels de l'historique (distance_km,
// duration_seconds, comme les imports Hevy), plus speed_kmh.
// ============================================================

// Exercices mesurés en distance / temps (d'après leur nom). Les autres
// exercices de cardio (burpees, corde à sauter…) restent en reps ; chaque
// exercice peut être basculé à la main (mémorisé sur l'appareil).
// Mots entiers seulement (« Développé » contient « velo », « Gainage » « nage ») ;
// \b ne convient pas avec les lettres accentuées.
const CARDIO_RE = /(?:^|[\s(/'-])(course|running|run|jogging|footing|trail|marche|randonn[^\s)]*|rando|hiking|tapis|treadmill|v[ée]lo|cyclisme|bike|elliptique|rameur|aviron|natation|nage|swim[^\s)]*|ski|stairmaster|escalier|spinning)(?=$|[\s)/'-])/i;
const LS_MODES = "skullcrusher_cardio_modes";
const readModes = () => { try { return JSON.parse(localStorage.getItem(LS_MODES) || "{}"); } catch (_) { return {}; } };
const keyOf = (name) => String(name || "").trim().toLowerCase();

export function isCardio(name) {
  const m = readModes()[keyOf(name)];
  if (m === true || m === false) return m;
  return CARDIO_RE.test(String(name || ""));
}
export function setCardioMode(name, on) {
  const modes = readModes();
  modes[keyOf(name)] = !!on;
  try { localStorage.setItem(LS_MODES, JSON.stringify(modes)); } catch (_) {}
}

// Saisie du temps : « 45 » = 45 min, « 45:30 » = 45 min 30 s,
// « 1:05:00 » = 1 h 05, « 1h05 », « 90min » → secondes (null si illisible).
export function parseDuration(v) {
  const s = String(v ?? "").trim().toLowerCase().replace(",", ".");
  if (!s) return null;
  let m = s.match(/^(\d+):(\d{1,2}):(\d{1,2})$/);
  if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3];
  m = s.match(/^(\d+):(\d{1,2})$/);
  if (m) return +m[1] * 60 + +m[2];
  m = s.match(/^(\d+)\s*h\s*(\d{1,2})?\s*(?:min|m)?$/);
  if (m) return +m[1] * 3600 + (+m[2] || 0) * 60;
  m = s.match(/^(\d+(?:\.\d+)?)\s*(?:min|mn|m)?$/);
  if (m) return Math.round(+m[1] * 60);
  m = s.match(/^(\d+)\s*s(?:ec)?$/);
  return m ? +m[1] : null;
}
// Secondes → « 45:30 » ou « 1:05:00 ».
export function fmtDuration(sec) {
  if (!(sec > 0)) return "";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;

// Allure (min/km) : « 5:30 /km ».
export function pace(km, sec) {
  if (!(km > 0) || !(sec > 0)) return "";
  const p = sec / km;
  return `${Math.floor(p / 60)}:${String(Math.round(p % 60)).padStart(2, "0")} /km`;
}

// Complète la valeur manquante d'une série cardio (distance, temps,
// vitesse) quand les deux autres sont connues. auto : laquelle a été
// calculée (pour la recalculer si l'une des deux autres change).
export function solveCardio(set) {
  const km = set.distance_km > 0 ? +set.distance_km : null;
  const sec = set.duration_seconds > 0 ? +set.duration_seconds : null;
  const kmh = set.speed_kmh > 0 ? +set.speed_kmh : null;
  const auto = set.cardio_auto || null;
  if (km && sec && (!kmh || auto === "speed")) return { ...set, speed_kmh: round1(km / (sec / 3600)), cardio_auto: "speed" };
  if (km && kmh && (!sec || auto === "time")) return { ...set, duration_seconds: Math.round(km / kmh * 3600), cardio_auto: "time" };
  if (sec && kmh && (!km || auto === "distance")) return { ...set, distance_km: round2(kmh * sec / 3600), cardio_auto: "distance" };
  return set;
}

// « 5 km · 30:00 · 10 km/h » (ou ce qui est renseigné).
export function cardioLine(s) {
  const parts = [];
  if (s.distance_km > 0) parts.push(`${String(round2(+s.distance_km)).replace(".", ",")} km`);
  if (s.duration_seconds > 0) parts.push(fmtDuration(+s.duration_seconds));
  const kmh = s.speed_kmh > 0 ? +s.speed_kmh : (s.distance_km > 0 && s.duration_seconds > 0 ? round1(s.distance_km / (s.duration_seconds / 3600)) : 0);
  if (kmh) parts.push(`${String(kmh).replace(".", ",")} km/h`);
  return parts.join(" · ");
}
export const hasCardioData = (s) => s?.distance_km > 0 || s?.duration_seconds > 0;

// Objectif d'un exercice cardio dans une routine : « 5 km », « 30 min »,
// « 10 km/h » (une, deux ou trois valeurs).
export function cardioTargetLine(ex) {
  const parts = [];
  if (ex.target_distance_km > 0) parts.push(`${String(ex.target_distance_km).replace(".", ",")} km`);
  if (ex.target_duration_min > 0) parts.push(`${ex.target_duration_min} min`);
  if (ex.target_speed_kmh > 0) parts.push(`${String(ex.target_speed_kmh).replace(".", ",")} km/h`);
  return parts.join(" · ");
}
