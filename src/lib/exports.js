import { fmtDate, fmtTime, paymentLabel, prettyPhone, receiptNo, todayIso } from './format.js';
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

export function exportSales(sales) {
  save('ventes', [
    ['Reçu', 'Date', 'Heure', 'Cliente', 'Téléphone', 'Vendeuse', 'Paiement', 'Statut', 'Articles', 'Total (FCFA)'],
    ...sales.map((s) => [
      receiptNo(s),
      fmtDate(s.created_at),
      fmtTime(s.created_at),
      s.customer_name,
      prettyPhone(s.customer_phone),
      s.staff_name || '',
      paymentLabel(s.payment_method),
      s.status === 'cancelled' ? 'Annulée' : 'Payée',
      (s.sale_items || []).map((i) => i.qty + ' x ' + i.name).join(', '),
      s.total,
    ]),
  ]);
}

export function exportProducts(products) {
  save('produits', [
    ['Produit', 'Prix (FCFA)', 'Code-barres', 'Stock'],
    ...products.map((p) => [p.name, p.price, p.barcode || '', p.stock == null ? 'Illimité' : p.stock]),
  ]);
}

export function exportCustomers(customers, sales) {
  save('clientes', [
    ['Nom', 'Téléphone', 'Achats', 'Total dépensé (FCFA)', 'Dernier achat', 'Notes', 'Date de relance'],
    ...customers.map((c) => {
      const mine = sales.filter((s) => s.customer_id === c.id && s.status === 'paid');
      const last = mine.reduce((m, s) => Math.max(m, Date.parse(s.created_at)), 0);
      return [
        c.name,
        prettyPhone(c.phone),
        mine.length,
        mine.reduce((t, s) => t + s.total, 0),
        last ? fmtDate(last) : '',
        c.notes || '',
        c.follow_up || '',
      ];
    }),
  ]);
}
