import { fmtDate, fmtTime, paymentLabel, receiptNo, todayIso } from './format.js';
import { downloadFile } from './receipt.js';

// Fichiers CSV lisibles directement par Excel (séparateur ; et accents conservés)
function toCsv(rows) {
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
function save(name, rows) {
  downloadFile(new File([toCsv(rows)], name + '-' + todayIso() + '.csv', { type: 'text/csv;charset=utf-8' }));
}

/** Ventes des 6 derniers mois maximum. */
export function exportSales(sales, months = 6) {
  const from = new Date();
  from.setMonth(from.getMonth() - Math.min(6, months));
  const list = sales.filter((s) => Date.parse(s.created_at) >= from.getTime());
  save('ventes-' + Math.min(6, months) + '-mois', [
    ['Reçu', 'Date', 'Heure', 'Client', 'Vendeuse', 'Paiement', 'Statut', 'Articles', 'Total (FCFA)', 'Reste à payer (FCFA)'],
    ...list.map((s) => [
      receiptNo(s),
      fmtDate(s.created_at),
      fmtTime(s.created_at),
      s.customer_name,
      s.staff_name || '',
      paymentLabel(s.payment_method),
      s.status === 'cancelled' ? 'Annulée' : 'Payée',
      (s.sale_items || []).filter((i) => i.qty - (i.cancelled_qty || 0) > 0).map((i) => (i.qty - (i.cancelled_qty || 0)) + ' x ' + i.name).join(', '),
      s.total,
      s.status === 'paid' ? Math.max(0, s.total - (s.amount_paid ?? s.total)) : 0,
    ]),
  ]);
  return list.length;
}

export function exportProducts(products) {
  save('stock', [
    ['Produit', 'Prix (FCFA)', 'Code-barres', 'Stock'],
    ...products.map((p) => [p.name, p.price, p.barcode || '', p.stock == null ? 'Illimité' : p.stock]),
  ]);
}
