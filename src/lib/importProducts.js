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

/** Lit un fichier .xlsx, .csv ou .txt et renvoie ses lignes (tableaux de textes). */
export async function readTable(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xls')) throw new Error('Ancien format Excel (.xls) : enregistrez le fichier en .xlsx ou en CSV.');
  if (name.endsWith('.pdf')) throw new Error('Les PDF ne peuvent pas être lus ici : utilisez un fichier Excel (.xlsx) ou CSV.');
  const buf = await file.arrayBuffer();
  const u8 = new Uint8Array(buf.slice(0, 2));
  if (u8[0] === 0x50 && u8[1] === 0x4b) return readXlsx(buf);
  return readCsv(dec.decode(buf));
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
};
const isHead = (cell, keys) => { const c = normName(cell); return keys.some((k) => c === k || c.startsWith(k + ' ') || c.startsWith(k + '(')); };

/** Repère les colonnes Nom / Prix / Stock et renvoie les produits trouvés. */
export function parseProducts(table) {
  const rows = table.filter((r) => r.some((c) => String(c).trim()));
  let head = -1;
  let col = {};
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const r = rows[i];
    const name = r.findIndex((c) => isHead(c, HEAD.name));
    if (name >= 0) {
      head = i;
      col = { name, price: r.findIndex((c) => isHead(c, HEAD.price)), stock: -1 };
      // « Recompté » prime sur « Stock » quand il est rempli
      const st = r.findIndex((c) => isHead(c, ['stock', 'quantite', 'qte', 'qty', 'quantity', 'stock actuel']));
      const rec = r.findIndex((c) => isHead(c, ['recompte']));
      col.stock = st;
      col.recount = rec;
      break;
    }
  }
  if (head < 0) {
    // sans en-tête : 1re colonne de texte = nom, puis prix, puis stock
    col = { name: 0, price: 1, stock: 2, recount: -1 };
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
    // une ligne sans prix ni stock est un titre de catégorie
    if (price == null && stock == null && r.filter((c) => String(c).trim()).length === 1) return;
    if (Number.isNaN(price) || (price != null && price < 0)) { errors.push('Ligne ' + line + ' (' + name + ') : prix illisible'); return; }
    if (Number.isNaN(stock) || (stock != null && stock < 0)) { errors.push('Ligne ' + line + ' (' + name + ') : stock illisible'); return; }
    out.push({ name: name.slice(0, 120), price, stock });
  });
  // doublons dans le fichier : la dernière ligne gagne
  const seen = new Map();
  out.forEach((p) => seen.set(normName(p.name), p));
  return { rows: [...seen.values()], errors, hasHeader: head >= 0 };
}

/** Compare le fichier au catalogue : nouveaux produits, mises à jour, inchangés. */
export function planImport(rows, products) {
  const byName = new Map(products.filter((p) => !p.archived).map((p) => [normName(p.name), p]));
  const plan = { add: [], update: [], same: 0 };
  for (const r of rows) {
    const p = byName.get(normName(r.name));
    if (!p) { plan.add.push({ ...r, price: r.price ?? 0 }); continue; }
    const price = r.price != null && r.price !== p.price ? r.price : null;
    const stock = r.stock != null && r.stock !== p.stock ? r.stock : null;
    if (price == null && stock == null) plan.same++;
    else plan.update.push({ id: p.id, name: p.name, price, stock, oldPrice: p.price, oldStock: p.stock });
  }
  return plan;
}
