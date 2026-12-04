import { DAY, todayIso } from './format.js';

/** Statut d'une cliente selon ses achats. */
export function tierOf(count, total) {
  if (!count) return { id: 'none', label: 'Sans achat', tone: 'neutral' };
  if (count >= 5 || total > 50000) return { id: 'fidele', label: 'Fidèle', tone: 'ok' };
  if (count >= 2) return { id: 'reguliere', label: 'Régulière', tone: 'violet' };
  return { id: 'nouvelle', label: 'Nouvelle', tone: 'neutral' };
}

/** Reste à payer sur une vente (0 si payée ou annulée). */
export const remainingOf = (s) => (s.status === 'paid' ? Math.max(0, (s.total || 0) - (s.amount_paid ?? s.total)) : 0);

/** Ardoise : vert (à jour), orange (en cours), rouge (en retard). */
export function ledgerOf(sales) {
  const open = sales.filter((s) => remainingOf(s) > 0);
  const debt = open.reduce((t, s) => t + remainingOf(s), 0);
  const today = todayIso();
  const late = open.filter((s) => s.due_date && s.due_date < today);
  const hadCredit = sales.some((s) => s.payment_method === 'credit');
  if (!debt) return { debt: 0, late: 0, open, status: hadCredit ? 'ok' : 'none', label: 'À jour', tone: 'ok' };
  if (late.length) return { debt, late: late.reduce((t, s) => t + remainingOf(s), 0), open, status: 'late', label: 'En retard', tone: 'danger' };
  return { debt, late: 0, open, status: 'pending', label: 'Paiement en cours', tone: 'warn' };
}

/** Tout ce qu'il faut savoir sur une cliente. */
export function customerStats(c, sales, inactivityDays = 30) {
  const all = sales.filter((s) => s.customer_id === c.id);
  const paid = all.filter((s) => s.status === 'paid');
  const total = paid.reduce((t, s) => t + s.total, 0);
  const last = paid.reduce((m, s) => Math.max(m, Date.parse(s.created_at)), 0);
  const since = last ? Math.floor((Date.now() - last) / DAY) : null;
  const ledger = ledgerOf(all);
  const followDue = !!(c.follow_up && c.follow_up <= todayIso());
  return {
    all,
    paid,
    count: paid.length,
    total,
    last,
    since,
    tier: tierOf(paid.length, total),
    ledger,
    inactive: since !== null && since >= inactivityDays,
    followDue,
  };
}

/** Prospect sans nouvelles depuis le seuil choisi, ou date de relance dépassée. */
export function prospectAlert(p, inactivityDays = 30) {
  const ref = Date.parse(p.updated_at || p.created_at);
  const days = Math.floor((Date.now() - ref) / DAY);
  const due = !!(p.follow_up && p.follow_up <= todayIso());
  const silent = days >= inactivityDays && !(p.follow_up && p.follow_up > todayIso());
  return { due, silent, days, alert: due || silent };
}

export function zonesOf(customers) {
  const m = {};
  customers.forEach((c) => {
    const z = (c.zone || '').trim();
    if (z) m[z.toLowerCase()] = m[z.toLowerCase()] || z;
  });
  return Object.values(m).sort((a, b) => a.localeCompare(b, 'fr'));
}
