import { fmt, fmtDate, fmtIso, fmtTime, paymentLabel, prettyPhone, receiptNo, waLink } from './format.js';

// Les polices standard du PDF ne connaissent que l'alphabet latin
const clean = (s) =>
  String(s == null ? '' : s)
    .replace(/[  ]/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');

/** Fabrique le reçu au format ticket (80 mm) et renvoie un File PDF. */
export async function buildReceiptPdf(sale, shop) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const items = (sale.sale_items || []).filter((it) => sale.status === 'cancelled' || it.qty - (it.cancelled_qty || 0) > 0);
  const W = 226; // 80 mm
  const M = 14;
  const H = 290 + items.length * 30 + (shop && shop.receipt_note ? 30 : 0);
  const page = doc.addPage([W, H]);
  const brand = rgb(0.122, 0.388, 0.839);
  const muted = rgb(0.36, 0.42, 0.5);
  let y = H - 28;

  const text = (s, x, size, f = font, color = rgb(0.11, 0.1, 0.13)) =>
    page.drawText(clean(s), { x, y, size, font: f, color });
  const right = (s, size, f = font) => {
    const w = f.widthOfTextAtSize(clean(s), size);
    page.drawText(clean(s), { x: W - M - w, y, size, font: f });
  };
  const center = (s, size, f = font, color) => {
    const w = f.widthOfTextAtSize(clean(s), size);
    text(s, (W - w) / 2, size, f, color);
  };
  const wrap = (s, size, maxW, f = font) => {
    const words = clean(s).split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (f.widthOfTextAtSize(t, size) > maxW && cur) {
        lines.push(cur);
        cur = w;
      } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  };
  const rule = () => {
    page.drawLine({ start: { x: M, y: y + 4 }, end: { x: W - M, y: y + 4 }, thickness: 0.6, color: rgb(0.85, 0.83, 0.87) });
    y -= 10;
  };

  center((shop && shop.company) || 'Yaltris', 14, bold, brand);
  y -= 14;
  if (shop && shop.address) { center(shop.address, 8, font, muted); y -= 11; }
  if (shop && shop.phone) { center('Tél. ' + shop.phone, 8, font, muted); y -= 11; }
  y -= 6;
  rule();
  text('Reçu de paiement', M, 10, bold);
  right(receiptNo(sale), 10, bold);
  y -= 13;
  text(fmtDate(sale.created_at) + ' à ' + fmtTime(sale.created_at), M, 8, font, muted);
  y -= 12;
  if (sale.date_changed && sale.entered_at) { text('Saisie le ' + fmtDate(sale.entered_at) + ' à ' + fmtTime(sale.entered_at), M, 7, font, muted); y -= 11; }
  text('Client : ' + sale.customer_name + (sale.customer_phone ? ' - ' + prettyPhone(sale.customer_phone) : ''), M, 8, font, muted);
  y -= 12;
  text('Vendeur : ' + (sale.staff_name || (shop && shop.owner_name) || "Chef d'entreprise"), M, 8, font, muted); y -= 12;
  y -= 4;
  rule();

  for (const it of items) {
    const lines = wrap(it.name, 9, W - 2 * M - 70);
    lines.forEach((l, i) => {
      text(l, M, 9, i === 0 ? bold : font);
      const q = sale.status === 'cancelled' ? it.qty : it.qty - (it.cancelled_qty || 0);
      if (i === 0) right(fmt(q * it.unit_price), 9);
      y -= 11;
    });
    const q2 = sale.status === 'cancelled' ? it.qty : it.qty - (it.cancelled_qty || 0);
    text(q2 + ' x ' + fmt(it.unit_price) + (it.cancelled_qty && sale.status !== 'cancelled' ? '  (' + it.cancelled_qty + ' annule)' : ''), M, 8, font, muted);
    y -= 15;
  }
  rule();
  if (sale.status !== 'cancelled' && (sale.discount > 0 || sale.goodwill > 0 || sale.delivery_fee > 0)) {
    text('Sous-total', M, 9, font, muted);
    right(fmt(sale.total + (sale.discount || 0) + (sale.goodwill || 0) - (sale.delivery_fee || 0)), 9, font);
    y -= 12;
    if (sale.delivery_fee > 0) {
      text('Livraison', M, 9, font, muted);
      right('+ ' + fmt(sale.delivery_fee), 9, font);
      y -= 12;
    }
    if (sale.discount > 0) {
      text('Remise', M, 9, font, muted);
      right('- ' + fmt(sale.discount), 9, font);
      y -= 12;
    }
    if (sale.goodwill > 0) {
      text('Geste commercial', M, 9, font, muted);
      right('- ' + fmt(sale.goodwill), 9, font);
      y -= 12;
    }
    y -= 3;
  }
  text('TOTAL', M, 12, bold);
  right(fmt(sale.total), 12, bold);
  y -= 15;
  text('Payé par : ' + paymentLabel(sale.payment_method), M, 8, font, muted);
  y -= 12;
  if (sale.payment_method === 'credit') {
    const paid = sale.amount_paid || 0;
    text('Déjà payé : ' + fmt(paid), M, 8, font, muted);
    y -= 12;
    text('Reste à payer : ' + fmt(Math.max(0, sale.total - paid)) + (sale.due_date ? ' (avant le ' + fmtIso(sale.due_date) + ')' : ''), M, 8, bold, brand);
    y -= 12;
  }
  if (sale.status === 'cancelled') { text('VENTE ANNULÉE', M, 10, bold, brand); y -= 14; }
  y -= 8;
  if (shop && shop.receipt_note) {
    wrap(shop.receipt_note, 8, W - 2 * M).forEach((l) => { center(l, 8, font, muted); y -= 11; });
  }
  center('Reçu généré avec Yaltris by Madeyla', 6, font, muted);
  const bottom = Math.max(0, y - 16);
  page.setMediaBox(0, bottom, W, H - bottom);
  page.setCropBox(0, bottom, W, H - bottom);

  const bytes = await doc.save();
  return new File([bytes], 'Recu-' + receiptNo(sale) + '.pdf', { type: 'application/pdf' });
}

export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Envoie le reçu PDF : sur téléphone, ouvre le partage (choisir WhatsApp) ;
 * sinon télécharge le PDF et ouvre la discussion WhatsApp de le client.
 */
export async function shareReceipt(sale, shop, message) {
  const file = await buildReceiptPdf(sale, shop);
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: message, title: file.name });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'aborted';
    }
  }
  downloadFile(file);
  if (sale.customer_phone) window.open(waLink(sale.customer_phone, message), '_blank', 'noopener');
  return 'downloaded';
}

/**
 * Met le reçu PDF en ligne (espace « recus » de la boutique) et renvoie son lien,
 * pour l'envoyer directement dans la discussion WhatsApp du client.
 */
export async function uploadReceipt(sale, shop) {
  const { sb } = await import('./supabase.js');
  const file = await buildReceiptPdf(sale, shop);
  const shopId = sale.shop_id || (shop && shop.user_id);
  const path = shopId + '/' + sale.id + '.pdf';
  const { error } = await sb.storage.from('recus').upload(path, file, { upsert: true, contentType: 'application/pdf', cacheControl: '60' });
  if (error) throw error;
  const { data } = sb.storage.from('recus').getPublicUrl(path);
  return data.publicUrl + '?v=' + Date.now().toString(36);
}
