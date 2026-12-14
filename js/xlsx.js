// ============================================================
// EXCEL (.xlsx) — écriture et lecture minimales, sans bibliothèque :
//   - buildXlsx : classeur avec plusieurs feuilles, en-têtes en gras,
//     largeurs de colonnes, volet figé et listes déroulantes (validation
//     de données « liste », saisie libre toujours possible) ;
//   - readXlsxRows : lignes de la première feuille (valeurs texte).
// Un .xlsx est une archive zip de fichiers XML : on l'écrit sans
// compression ; à la lecture, les fichiers compressés (Excel, Numbers,
// Google Sheets) sont décompressés par le navigateur (DecompressionStream).
// ============================================================

const enc = new TextEncoder();
const xmlEsc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
  // Caractères de contrôle interdits en XML.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

// Colonne n (0 = A) -> lettres.
export function colName(n) {
  let s = "";
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const colIndex = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// ---------- Zip (méthode « stockée », sans compression) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 1er janvier 2026 (date des fichiers du zip)
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); local.setUint16(12, DOS_DATE, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(14, DOS_DATE, true); cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cenSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ---------- Écriture ----------
// sheets : [{ name, rows: [[cellule…]…], widths: [nb de caractères…],
//   freeze: true (1re ligne figée), lists: [{ col, from, to, source }] }]
// source d'une liste : plage d'une autre feuille (« Exercices!$A$2:$A$300 »)
// ou valeurs (['"Débutant,Intermédiaire"'] → formule entre guillemets).
export function buildXlsx(sheets) {
  const sheetXml = (s) => {
    const rows = s.rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
      if (v === null || v === undefined || v === "") return "";
      const ref = `${colName(c)}${r + 1}`;
      const style = r === 0 && s.header !== false ? ` s="1"` : "";
      return typeof v === "number" && Number.isFinite(v)
        ? `<c r="${ref}"${style}><v>${v}</v></c>`
        : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    }).join("")}</row>`).join("");
    const cols = s.widths?.length ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
    const views = s.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : "";
    const lists = (s.lists || []).filter(l => l.source);
    const dv = lists.length ? `<dataValidations count="${lists.length}">${lists.map(l =>
      `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="0" sqref="${colName(l.col)}${l.from}:${colName(l.col)}${l.to}"><formula1>${xmlEsc(l.source)}</formula1></dataValidation>`).join("")}</dataValidations>` : "";
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${views}${cols}<sheetData>${rows}</sheetData>${dv}</worksheet>`;
  };
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE02424"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
  ];
  return zip(files.map(([name, text]) => ({ name, data: enc.encode(text) })));
}

// ---------- Lecture ----------
async function unzip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // Fin du répertoire central (en partant de la fin, commentaire possible).
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("zip");
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("zip");
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true), extraLen = view.getUint16(p + 30, true), commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    out.set(name, async () => {
      if (method === 0) return dec.decode(raw);
      if (method !== 8 || typeof DecompressionStream === "undefined") throw new Error("deflate");
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Response(stream).text();
    });
  }
  return out;
}

// Lignes de la 1re feuille du classeur, en texte. dateCols : index des
// colonnes dont un nombre est une date Excel (numéro de série → AAAA-MM-JJ).
export async function readXlsxRows(buffer, { isDateHeader = () => false } = {}) {
  const files = await unzip(buffer);
  const read = async (name) => (files.has(name) ? files.get(name)() : null);
  const parse = (xml) => new DOMParser().parseFromString(xml, "application/xml");
  const textOf = (el) => [...el.getElementsByTagName("t")].map(x => x.textContent).join("");
  // Première feuille : celle du classeur, sinon sheet1.xml.
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = await read("xl/workbook.xml"), rels = await read("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const first = parse(wb).getElementsByTagName("sheet")[0];
    const rid = first?.getAttribute("r:id") || first?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const rel = [...parse(rels).getElementsByTagName("Relationship")].find(r => r.getAttribute("Id") === rid);
    if (rel) sheetPath = "xl/" + rel.getAttribute("Target").replace(/^\/?xl\//, "").replace(/^\//, "");
  }
  const sharedXml = await read("xl/sharedStrings.xml");
  const shared = sharedXml ? [...parse(sharedXml).getElementsByTagName("si")].map(textOf) : [];
  const sheetXml = await read(sheetPath);
  if (!sheetXml) throw new Error("sheet");
  const rows = [];
  for (const rowEl of parse(sheetXml).getElementsByTagName("row")) {
    const r = (+rowEl.getAttribute("r") || rows.length + 1) - 1;
    const row = [];
    let next = 0;
    for (const c of rowEl.getElementsByTagName("c")) {
      const m = (c.getAttribute("r") || "").match(/^([A-Z]+)/);
      const ci = m ? colIndex(m[1]) : next;
      next = ci + 1;
      const type = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      row[ci] = type === "s" ? (shared[+v] ?? "") : type === "inlineStr" ? textOf(c) : type === "b" ? (v === "1" ? "VRAI" : "FAUX") : v;
    }
    rows[r] = row;
  }
  const out = Array.from({ length: rows.length }, (_, i) => Array.from(rows[i] || [], x => x ?? ""));
  // Dates Excel (numéro de série) dans les colonnes de date.
  const header = out[0] || [];
  header.forEach((h, ci) => {
    if (!isDateHeader(h)) return;
    for (let r = 1; r < out.length; r++) {
      const v = out[r]?.[ci];
      if (/^\d{4,6}(\.\d+)?$/.test(String(v || ""))) {
        const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+v) * 86400000);
        out[r][ci] = d.toISOString().slice(0, 10);
      }
    }
  });
  return out.filter(row => row.some(v => String(v).trim() !== ""));
}

// Lignes → CSV (point-virgule, guillemets si besoin), pour réutiliser les
// imports CSV existants.
export function rowsToCsv(rows) {
  const cell = (v) => { const s = String(v ?? ""); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const width = Math.max(0, ...rows.map(r => r.length));
  return rows.map(r => Array.from({ length: width }, (_, i) => cell(r[i])).join(";")).join("\r\n");
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
