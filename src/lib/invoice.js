import { fmt, fmtDate, fmtIso, fmtTime, paymentLabel, prettyPhone, receiptNo } from './format.js';

// Les polices standard du PDF ne connaissent que l'alphabet latin
const clean = (s) =>
  String(s == null ? '' : s)
    .replace(/[  ]/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[−–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
const money = (n) => clean(fmt(n));

async function embedImage(doc, dataUrl) {
  if (!dataUrl || !/^data:image\//.test(dataUrl)) return null;
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1] || ''), (c) => c.charCodeAt(0));
  try {
    return /^data:image\/png/.test(dataUrl) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch {
    return null;
  }
}

/** Facture A4 avec logo, NINEA, RCCM et signature (abonnement Premium). Renvoie un File PDF. */
export async function buildInvoicePdf(sale, shop, invoiceNo) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle('Facture ' + invoiceNo);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 44;
  let page = doc.addPage([W, H]);
  const ink = rgb(0.11, 0.1, 0.16);
  const muted = rgb(0.4, 0.42, 0.5);
  const brand = rgb(0.43, 0.16, 0.66);
  const line = rgb(0.86, 0.84, 0.9);
  let y = H - M;

  const text = (s, x, yy, size, f = font, color = ink) => page.drawText(clean(s), { x, y: yy, size, font: f, color });
  const right = (s, xr, yy, size, f = font, color = ink) => text(s, xr - f.widthOfTextAtSize(clean(s), size), yy, size, f, color);
  const wrap = (s, size, maxW, f = font) => {
    const words = clean(s).split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (f.widthOfTextAtSize(t, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  };

  // En-tête : logo + entreprise à gauche, « FACTURE » à droite
  const logo = await embedImage(doc, shop && shop.logo);
  let leftX = M;
  if (logo) {
    const s = Math.min(70 / logo.height, 120 / logo.width);
    page.drawImage(logo, { x: M, y: y - logo.height * s, width: logo.width * s, height: logo.height * s });
    leftX = M + logo.width * s + 14;
  }
  let ly = y - 14;
  text((shop && shop.company) || 'Entreprise', leftX, ly, 15, bold, brand); ly -= 16;
  const info = [
    shop && shop.address,
    shop && shop.phone ? 'Tél. ' + shop.phone : '',
    shop && shop.ninea ? 'NINEA : ' + shop.ninea : '',
    shop && shop.rccm ? 'RCCM : ' + shop.rccm : '',
  ].filter(Boolean);
  info.forEach((l) => { text(l, leftX, ly, 9, font, muted); ly -= 12; });

  right('FACTURE', W - M, y - 16, 22, bold, ink);
  right('N° ' + invoiceNo, W - M, y - 34, 11, bold, brand);
  right('Date : ' + fmtDate(sale.created_at), W - M, y - 49, 9, font, muted);
  right('Reçu lié : ' + receiptNo(sale), W - M, y - 61, 9, font, muted);
  const entered = sale.date_changed && sale.entered_at;
  if (entered) right('Saisie le ' + fmtDate(sale.entered_at) + ' à ' + fmtTime(sale.entered_at), W - M, y - 73, 8, font, muted);
  y = Math.min(ly, y - (entered ? 86 : 74)) - 14;

  // Client
  page.drawRectangle({ x: M, y: y - 52, width: W - 2 * M, height: 52, color: rgb(0.97, 0.96, 0.99), borderColor: line, borderWidth: 0.6 });
  text('Facturé à', M + 12, y - 16, 8, bold, muted);
  text(sale.customer_name || 'Client', M + 12, y - 31, 11, bold);
  if (sale.customer_phone) text('Tél. ' + prettyPhone(sale.customer_phone), M + 12, y - 44, 9, font, muted);
  right('Vendeur : ' + (sale.staff_name || (shop && shop.owner_name) || "Chef d'entreprise"), W - M - 12, y - 31, 9, font, muted);
  y -= 74;

  // Tableau des articles
  const cols = { desc: M + 8, qty: W - M - 210, pu: W - M - 110, tot: W - M - 8 };
  const head = () => {
    page.drawRectangle({ x: M, y: y - 20, width: W - 2 * M, height: 20, color: brand });
    const white = rgb(1, 1, 1);
    text('Désignation', cols.desc, y - 14, 9, bold, white);
    right('Qté', cols.qty + 20, y - 14, 9, bold, white);
    right('Prix unitaire', cols.pu + 40, y - 14, 9, bold, white);
    right('Montant', cols.tot, y - 14, 9, bold, white);
    y -= 28;
  };
  head();
  const items = (sale.sale_items || [])
    .map((it) => ({ ...it, q: it.qty - (it.cancelled_qty || 0) }))
    .filter((it) => it.q > 0);
  items.forEach((it, i) => {
    const lines = wrap(it.name, 9.5, cols.qty - cols.desc - 30);
    const h = lines.length * 12 + 8;
    if (y - h < M + 200) { page = doc.addPage([W, H]); y = H - M; head(); }
    if (i % 2 === 1) page.drawRectangle({ x: M, y: y - h + 10, width: W - 2 * M, height: h, color: rgb(0.985, 0.98, 0.995) });
    lines.forEach((l, k) => text(l, cols.desc, y - k * 12, 9.5));
    right(String(it.q), cols.qty + 20, y, 9.5);
    right(money(it.unit_price), cols.pu + 40, y, 9.5);
    right(money(it.q * it.unit_price), cols.tot, y, 9.5, bold);
    y -= h;
  });
  page.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.8, color: line });
  y -= 8;

  // Totaux
  const tx = W - M - 220;
  const row = (label, value, f = font, size = 10, color = ink) => { text(label, tx, y, size, f, color); right(value, W - M - 8, y, size, f, color); y -= size + 6; };
  const sub = sale.total + (sale.discount || 0) + (sale.goodwill || 0) - (sale.delivery_fee || 0);
  if (sale.discount > 0 || sale.goodwill > 0 || sale.delivery_fee > 0) {
    row('Sous-total', money(sub));
    if (sale.delivery_fee > 0) row('Livraison', '+ ' + money(sale.delivery_fee));
    if (sale.discount > 0) row('Remise', '- ' + money(sale.discount));
    if (sale.goodwill > 0) row('Geste commercial', '- ' + money(sale.goodwill));
  }
  page.drawRectangle({ x: tx - 10, y: y - 8, width: W - M - tx + 10, height: 24, color: rgb(0.95, 0.93, 0.99) });
  row('TOTAL', money(sale.total), bold, 13, brand);
  y -= 4;
  const paid = sale.payment_method === 'credit' ? (sale.amount_paid || 0) : sale.total;
  row('Payé (' + paymentLabel(sale.payment_method) + ')', money(paid), font, 9.5, muted);
  if (sale.total - paid > 0) row('Reste à payer' + (sale.due_date ? ' avant le ' + fmtIso(sale.due_date) : ''), money(sale.total - paid), bold, 10, rgb(0.75, 0.2, 0.15));
  else row('Statut', 'Facture acquittée', bold, 9.5, rgb(0.1, 0.55, 0.3));

  // Signature
  const sig = await embedImage(doc, shop && shop.signature);
  const sy = Math.max(M + 70, y - 20);
  text('Signature et cachet', W - M - 170, sy, 9, bold, muted);
  if (sig) {
    const s = Math.min(60 / sig.height, 160 / sig.width);
    page.drawImage(sig, { x: W - M - 170, y: sy - 8 - sig.height * s, width: sig.width * s, height: sig.height * s });
  }

  // Pied de page
  const foot = [shop && shop.receipt_note, 'Facture établie avec Yaltris by Madeyla'].filter(Boolean);
  let fy = M - 4;
  foot.reverse().forEach((l) => { wrap(l, 8, W - 2 * M).reverse().forEach((w) => { text(w, (W - font.widthOfTextAtSize(w, 8)) / 2, fy, 8, font, muted); fy += 11; }); });

  const bytes = await doc.save();
  return new File([bytes], 'Facture-' + invoiceNo + '.pdf', { type: 'application/pdf' });
}

/** Met la facture en ligne pour l'envoyer par lien WhatsApp. */
export async function uploadInvoice(sale, shop, invoiceNo) {
  const { sb } = await import('./supabase.js');
  const file = await buildInvoicePdf(sale, shop, invoiceNo);
  const shopId = sale.shop_id || (shop && shop.user_id);
  const path = shopId + '/' + sale.id + '-facture.pdf';
  const { error } = await sb.storage.from('recus').upload(path, file, { upsert: true, contentType: 'application/pdf', cacheControl: '60' });
  if (error) throw error;
  const { data } = sb.storage.from('recus').getPublicUrl(path);
  return { url: data.publicUrl + '?v=' + Date.now().toString(36), file };
}
