// Import d'une liste de produits depuis un fichier Excel (.xlsx) ou CSV,
// sans bibliothèque : le .xlsx est un zip, décompressé par le navigateur.

const dec = new TextDecoder('utf-8');

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Lit les fichiers d'une archive zip (répertoire central)
async function unzip(buf) {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Fichier Excel illisible.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    files[name] = { method, csize, local };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return async (name) => {
    const f = files[name];
    if (!f) return null;
    const start = f.local + 30 + dv.getUint16(f.local + 26, true) + dv.getUint16(f.local + 28, true);
    const data = u8.subarray(start, start + f.csize);
    return dec.decode(f.method === 8 ? await inflateRaw(data) : data);
  };
}

const colIndex = (ref) => {
  const letters = String(ref || '').replace(/[^A-Z]/gi, '').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

async function readXlsx(buf) {
  const get = await unzip(buf);
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const shared = [];
  const ss = await get('xl/sharedStrings.xml');
  if (ss) {
    for (const si of xml(ss).getElementsByTagName('si')) {
      shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
    }
  }
  // première feuille du classeur
  let sheetPath = 'xl/worksheets/sheet1.xml';
  try {
    const wb = xml(await get('xl/workbook.xml'));
    const first = wb.getElementsByTagName('sheet')[0];
    const rid = first && (first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
    const rels = xml(await get('xl/_rels/workbook.xml.rels'));
    for (const r of rels.getElementsByTagName('Relationship')) {
      if (r.getAttribute('Id') === rid) {
        const t = r.getAttribute('Target').replace(/^\//, '');
        sheetPath = t.startsWith('xl/') ? t : 'xl/' + t;
      }
    }
  } catch { /* feuille 1 par défaut */ }
  const sheet = await get(sheetPath);
  if (!sheet) throw new Error('Aucune feuille trouvée dans le fichier Excel.');
  const rows = [];
  for (const row of xml(sheet).getElementsByTagName('row')) {
    const out = [];
    let next = 0;
    for (const c of row.getElementsByTagName('c')) {
      const r = c.getAttribute('r');
      const i = r ? colIndex(r) : next;
      next = i + 1;
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0];
      let val = '';
      if (t === 's') val = shared[Number(v && v.textContent)] || '';
      else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
      else val = v ? v.textContent : '';
      out[i] = val;
    }
    rows.push(Array.from(out, (x) => (x == null ? '' : String(x))));
  }
  return rows;
}

function readCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Une ligne de texte libre (Word, PDF) : « Savon karité   1 500 F   20 » ou « Savon karité : 1500 F, stock 20 »
const NUM = String.raw`(?:\d{1,3}(?:[\s\u00a0\u202f.]\d{3})+|\d+)`;
const LINE_RE = new RegExp(String.raw`^(.+?)\s*[:–-]?\s+(` + NUM + String.raw`)\s*(?:f\b|fcfa\b|cfa\b|francs?\b)?\s*(?:[,;/|–-]\s*)?(?:(?:stock|qt[ée]|quantit[ée]|x)\s*:?\s*)?(` + NUM + String.raw`|\?)?\s*(?:pi[eè]ces?|unit[ée]s?|pcs?)?\s*$`, 'i');
export function lineToCells(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  const parts = t.split(/\t+|\s{2,}|\s\|\s/).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1) return parts;
  const m = t.match(LINE_RE);
  return m ? [m[1].trim(), m[2].trim(), (m[3] || '').trim()] : [t];
}

async function readDocx(buf) {
  const get = await unzip(buf);
  const x = await get('word/document.xml');
  if (!x) throw new Error('Document Word illisible.');
  const doc = new DOMParser().parseFromString(x, 'application/xml');
  const text = (node) => {
    let out = '';
    for (const el of node.getElementsByTagName('*')) {
      if (el.nodeName === 'w:t') out += el.textContent;
      else if (el.nodeName === 'w:tab') out += '\t';
      else if ((el.nodeName === 'w:p' || el.nodeName === 'w:br') && out && !/\s$/.test(out)) out += ' ';
    }
    return out.replace(/ {2,}/g, '  ').trim();
  };
  const rows = [];
  for (const tr of doc.getElementsByTagName('w:tr')) {
    rows.push([...tr.childNodes].filter((c) => c.nodeName === 'w:tc').map(text));
  }
  // les paragraphes hors tableau (listes écrites ligne par ligne)
  for (const p of doc.getElementsByTagName('w:p')) {
    let inTable = false;
    for (let n = p.parentNode; n; n = n.parentNode) if (n.nodeName === 'w:tbl') { inTable = true; break; }
    if (!inTable) {
      const cells = lineToCells(text(p));
      if (cells.length) rows.push(cells);
    }
  }
  return rows;
}

// PDF : lecture du texte avec pdf.js (chargé seulement quand on importe un PDF)
let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    const base = new URL('pdfjs/', document.baseURI).href;
    pdfjsPromise = import(/* @vite-ignore */ base + 'pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
      return m;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}

async function readPdf(buf) {
  let pdfjs;
  try { pdfjs = await loadPdfjs(); } catch { throw new Error('Lecture des PDF impossible : vérifiez votre connexion internet et réessayez.'); }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  const lines = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const tc = await page.getTextContent();
    const items = tc.items
      .filter((i) => i.str && i.str.trim())
      .map((i) => ({ x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.abs(i.transform[3]) || i.height || 10, s: i.str }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const pageLines = [];
    for (const it of items) {
      const l = pageLines.find((L) => Math.abs(L.y - it.y) < Math.max(2, it.h * 0.45));
      if (l) l.items.push(it); else pageLines.push({ y: it.y, items: [it] });
    }
    pageLines.sort((a, b) => b.y - a.y);
    for (const L of pageLines) {
      L.items.sort((a, b) => a.x - b.x);
      const cells = [];
      for (const it of L.items) {
        const c = cells[cells.length - 1];
        const gap = c ? it.x - c.x1 : Infinity;
        if (c && gap < it.h * 0.45) { c.s += (gap > it.h * 0.12 && !/\s$/.test(c.s) ? ' ' : '') + it.s; c.x1 = Math.max(c.x1, it.x + it.w); }
        else cells.push({ x0: it.x, x1: it.x + it.w, s: it.s });
      }
      cells.forEach((c) => { c.s = c.s.replace(/\s+/g, ' ').trim(); });
      lines.push(cells.filter((c) => c.s));
    }
  }
  // en-tête : on range chaque texte dans la colonne de l'en-tête qui lui correspond
  const hi = lines.findIndex((l) => l.some((c) => isHead(c.s, HEAD.name)) && l.length >= 2);
  if (hi < 0) return lines.map((l) => (l.length === 1 ? lineToCells(l[0].s) : l.map((c) => c.s)));
  const head = lines[hi];
  const out = [head.map((c) => c.s)];
  const nameCol = head.findIndex((c) => isHead(c.s, HEAD.name));
  for (const l of lines.slice(hi + 1)) {
    if (l.some((c) => isHead(c.s, HEAD.name)) && l.some((c) => isHead(c.s, HEAD.price) || isHead(c.s, HEAD.stock))) continue; // en-tête répété
    const row = head.map(() => '');
    const priceCol = head.findIndex((h) => isHead(h.s, HEAD.price));
    let last = -1;
    l.forEach((c, k) => {
      let best = -1;
      if (k === 0 && c.x0 <= head[nameCol].x1) best = nameCol;
      else if (priceCol > last && (/\d\s*(f|fcfa|cfa)\b/i.test(c.s) || /^[—–-]$/.test(c.s.trim()))) best = priceCol;
      else {
        let score = -Infinity;
        head.forEach((h, j) => {
          if (j <= last) return; // les colonnes se suivent de gauche à droite
          const overlap = Math.min(c.x1, h.x1) - Math.max(c.x0, h.x0);
          // alignement à gauche, centré ou à droite : on garde le plus proche
          const dist = -Math.min(Math.abs((c.x0 + c.x1) / 2 - (h.x0 + h.x1) / 2), Math.abs(c.x1 - h.x1), Math.abs(c.x0 - h.x0));
          const sc = overlap > 0 ? 10000 + overlap : dist;
          if (sc > score) { score = sc; best = j; }
        });
        if (best < 0) best = head.length - 1;
      }
      row[best] = row[best] ? row[best] + ' ' + c.s : c.s;
      last = Math.max(last, best);
    });
    out.push(row);
  }
  return out;
}

/** Lit un fichier Excel (.xlsx), CSV, Word (.docx) ou PDF et renvoie ses lignes (tableaux de textes). */
export async function readTable(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xls')) throw new Error('Ancien format Excel (.xls) : enregistrez le fichier en .xlsx.');
  if (name.endsWith('.doc')) throw new Error('Ancien format Word (.doc) : enregistrez le document en .docx ou en PDF.');
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 5));
  const sig = String.fromCharCode(...head);
  if (sig === '%PDF-' || name.endsWith('.pdf')) return readPdf(buf);
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const get = await unzip(buf);
    if (await get('word/document.xml')) return readDocx(buf);
    return readXlsx(buf);
  }
  return readCsv(dec.decode(buf)).map((r) => (r.length === 1 ? lineToCells(r[0]) : r));
}

export const normName = (s) =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Nombre écrit à la française : « 1 500 F », « 2,5 », « 21 850 ». Vide ou « ? » : null. */
export function parseNum(v) {
  const s = String(v ?? '').replace(/[\s  ]/g, '').replace(/fcfa|cfa|f$/i, '').replace(',', '.');
  if (!s || s === '?' || s === '-' || s === '—' || /illimit|unlimited/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

const HEAD = {
  name: ['nom', 'produit', 'designation', 'article', 'libelle', 'name', 'product'],
  price: ['prix', 'pu', 'price', 'tarif', 'prix de vente', 'prix unitaire'],
  stock: ['stock', 'quantite', 'qte', 'qty', 'quantity', 'recompte', 'stock actuel'],
  duration: ['duree', 'temps', 'duration', 'minutes', 'min'],
};
const SERVICE_NAME = ['prestation', 'service', 'soin', 'coiffure'];

/** Durée d'une prestation en minutes : « 1h30 », « 2 h », « 45 min », « 90 », « 1:30 ». Vide : null. */
export function parseDuration(v) {
  const s = normName(v).replace(/\s+/g, '');
  if (!s || s === '-' || s === '?') return null;
  let m = s.match(/^(\d+)(?:h|heures?|:)(\d{1,2})?(?:min|mn|m)?$/);
  if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
  m = s.match(/^(\d+(?:[.,]\d+)?)(min|mn|minutes?|m)?$/);
  if (m) {
    const n = Number(m[1].replace(',', '.'));
    if (!Number.isFinite(n)) return NaN;
    // sans unité, un petit nombre veut dire des heures (« 2 » = 2 h, « 1,5 » = 1 h 30)
    return Math.round(!m[2] && n <= 12 ? n * 60 : n);
  }
  return NaN;
}
const isHead = (cell, keys) => { const c = normName(cell); return keys.some((k) => c === k || c.startsWith(k + ' ') || c.startsWith(k + '(')); };

/** Repère les colonnes Nom / Prix / Stock et renvoie les produits trouvés. */
export function parseProducts(table, opts = {}) {
  const service = !!opts.service;
  const rows = table.filter((r) => r.some((c) => String(c).trim()));
  let head = -1;
  let col = {};
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const r = rows[i];
    const name = r.findIndex((c) => isHead(c, service ? [...SERVICE_NAME, ...HEAD.name] : HEAD.name));
    if (name >= 0) {
      head = i;
      col = { name, price: r.findIndex((c) => isHead(c, HEAD.price)), stock: -1 };
      // « Recompté » prime sur « Stock » quand il est rempli
      const st = r.findIndex((c) => isHead(c, ['stock', 'quantite', 'qte', 'qty', 'quantity', 'stock actuel']));
      const rec = r.findIndex((c) => isHead(c, ['recompte']));
      col.stock = st;
      col.recount = rec;
      col.duration = service ? r.findIndex((c) => isHead(c, HEAD.duration)) : -1;
      if (service) { col.stock = -1; col.recount = -1; }
      break;
    }
  }
  if (head < 0) {
    // sans en-tête : 1re colonne de texte = nom, puis prix, puis stock
    col = service ? { name: 0, price: 1, stock: -1, recount: -1, duration: 2 } : { name: 0, price: 1, stock: 2, recount: -1, duration: -1 };
  }
  const out = [];
  const errors = [];
  rows.slice(head + 1).forEach((r, k) => {
    const line = head + 2 + k;
    const name = String(r[col.name] || '').trim();
    if (!name) return;
    const price = col.price >= 0 ? parseNum(r[col.price]) : null;
    let stock = col.stock >= 0 ? parseNum(r[col.stock]) : null;
    if (col.recount >= 0) { const rc = parseNum(r[col.recount]); if (rc != null && !Number.isNaN(rc)) stock = rc; }
    const duration = col.duration >= 0 ? parseDuration(r[col.duration]) : null;
    // une ligne sans prix ni stock est un titre de catégorie
    if (price == null && stock == null && duration == null && r.filter((c) => String(c).trim()).length === 1) return;
    if (Number.isNaN(price) || (price != null && price < 0)) { errors.push('Ligne ' + line + ' (' + name + ') : prix illisible'); return; }
    if (Number.isNaN(stock) || (stock != null && stock < 0)) { errors.push('Ligne ' + line + ' (' + name + ') : stock illisible'); return; }
    if (Number.isNaN(duration) || (duration != null && (duration < 5 || duration > 1440))) { errors.push('Ligne ' + line + ' (' + name + ') : durée illisible'); return; }
    out.push(service ? { name: name.slice(0, 120), price, stock: null, duration } : { name: name.slice(0, 120), price, stock });
  });
  // doublons dans le fichier : la dernière ligne gagne
  const seen = new Map();
  out.forEach((p) => seen.set(normName(p.name), p));
  return { rows: [...seen.values()], errors, hasHeader: head >= 0 };
}

/** Compare le fichier au catalogue : nouveaux produits, mises à jour, inchangés. */
export function planImport(rows, products, opts = {}) {
  const service = !!opts.service;
  const list = products.filter((p) => !p.archived && (service ? p.kind === 'service' : p.kind !== 'service'));
  const byName = new Map(list.map((p) => [normName(p.name), p]));
  const plan = { add: [], update: [], same: 0, service };
  for (const r of rows) {
    const p = byName.get(normName(r.name));
    if (!p) { plan.add.push({ ...r, price: r.price ?? 0, ...(service ? { duration: r.duration || 60 } : {}) }); continue; }
    if (service) {
      const price = r.price != null && r.price !== p.price ? r.price : null;
      const duration = r.duration != null && r.duration !== p.duration_min ? r.duration : null;
      if (price == null && duration == null) plan.same++;
      else plan.update.push({ id: p.id, name: p.name, price, duration, oldPrice: p.price, oldDuration: p.duration_min, stock: null });
      continue;
    }
    const price = r.price != null && r.price !== p.price ? r.price : null;
    const stock = r.stock != null && r.stock !== p.stock ? r.stock : null;
    if (price == null && stock == null) plan.same++;
    else plan.update.push({ id: p.id, name: p.name, price, stock, oldPrice: p.price, oldStock: p.stock });
  }
  return plan;
}
