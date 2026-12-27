// Notifications Yaltris, rangées par onglet.
// Chaque personne choisit dans Réglages celles qu'elle veut recevoir sur ce téléphone.
import { fmt, todayIso } from './format.js';

export const NOTIF_CATS = [
  { id: 'sale', label: 'Ventes', icon: 'sale', desc: "Nouvelle vente faite par l'équipe, livraisons en attente" },
  { id: 'products', label: 'Produits', icon: 'box', desc: 'Produits en rupture et stocks faibles' },
  { id: 'clients', label: 'Clients', icon: 'users', desc: 'Clients et prospects à relancer, dettes en retard' },
  { id: 'sales', label: 'Synthèse', icon: 'chart', desc: 'Bilan du jour le soir, bilan de la semaine le lundi' },
  { id: 'equipe', label: "Demandes d'accès", icon: 'users', desc: 'Un vendeur demande à rejoindre votre équipe', owner: true },
  { id: 'messages', label: 'Chat Yaltris', icon: 'chat', desc: "Réponses de l'équipe Yaltris dans le chat" },
  { id: 'promax', label: 'Pro Max', icon: 'shield', desc: 'Créateurs : nouveaux messages du chat, avis, nouvelles adhésions', admin: true },
];

const PREFS = 'yak_notif';
const SEEN = 'yak_notif_seen';
const SNAP = './__yak-notif.json'; // lu par le service worker (rappels quand l'appli est fermée)

export const notifSupported = () => typeof window !== 'undefined' && typeof window.Notification === 'function' && 'serviceWorker' in navigator;
export const notifPermission = () => (notifSupported() ? Notification.permission : 'unsupported');

export function getPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || 'null');
    if (p && typeof p === 'object') return { sale: true, products: true, clients: true, sales: true, messages: true, promax: true, ...p };
  } catch (e) { /* stockage indisponible */ }
  return { on: false, sale: true, products: true, clients: true, sales: true, messages: true, promax: true };
}
export function setPrefs(p) {
  try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch (e) { /* stockage indisponible */ }
}

function seen() {
  try { return JSON.parse(localStorage.getItem(SEEN) || '{}') || {}; } catch (e) { return {}; }
}
function markSeen(key) {
  const s = seen();
  s[key] = Date.now();
  // on garde 30 jours d'historique pour ne pas répéter une notification
  const limit = Date.now() - 30 * 86400000;
  Object.keys(s).forEach((k) => { if (s[k] < limit) delete s[k]; });
  try { localStorage.setItem(SEEN, JSON.stringify(s)); } catch (e) { /* stockage indisponible */ }
}

// Demande l'autorisation au téléphone (doit venir d'un appui sur un bouton)
export async function askPermission() {
  if (!notifSupported()) return 'unsupported';
  const r = await Notification.requestPermission();
  if (r === 'granted') {
    setPrefs({ ...getPrefs(), on: true });
    registerPeriodic();
  }
  return r;
}

// Affiche une notification (une seule fois par clé), si la catégorie est activée
export async function notify(cat, key, title, body, force) {
  const prefs = getPrefs();
  if (!force && (!prefs.on || prefs[cat] === false)) return false;
  if (notifPermission() !== 'granted') return false;
  if (!force && seen()[key]) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(title, {
      body,
      tag: key,
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { tab: cat },
    });
    if (!force) markSeen(key);
    return true;
  } catch (e) {
    return false;
  }
}

// Rappels du jour, calculés à partir des données de la boutique
export function dailyReminders({ products, sales, customers, prospects, stats }) {
  const today = todayIso();
  const out = [];
  const listNames = (arr) => arr.slice(0, 3).map((x) => x.name).join(', ') + (arr.length > 3 ? '…' : '');

  // Ventes : livraisons en attente
  const toDeliver = sales.filter((s) => s.status === 'paid' && s.delivery_status && s.delivery_status !== 'livree');
  if (toDeliver.length) {
    out.push({ cat: 'sale', key: 'deliver-' + today + '-' + toDeliver.length, title: 'Livraisons en attente',
      body: toDeliver.length + (toDeliver.length > 1 ? ' commandes sont' : ' commande est') + ' à livrer.' });
  }
  // Produits : ruptures et stocks faibles
  const live = products.filter((p) => !p.archived && p.stock != null);
  const rupture = live.filter((p) => p.stock <= 0);
  const low = live.filter((p) => p.stock > 0 && p.stock <= (p.low_stock || 0));
  if (rupture.length || low.length) {
    const parts = [];
    if (rupture.length) parts.push(rupture.length + ' en rupture');
    if (low.length) parts.push(low.length + ' presque épuisé' + (low.length > 1 ? 's' : ''));
    out.push({ cat: 'products', key: 'stock-' + today + '-' + rupture.length + '-' + low.length, title: 'Stock : ' + parts.join(', '),
      body: 'À réapprovisionner : ' + listNames([...rupture, ...low]) });
  }
  // Clients : relances et dettes en retard
  const follow = (stats || []).filter(({ c }) => c.follow_up && c.follow_up <= today).map(({ c }) => c);
  const followP = prospects.filter((p) => p.follow_up && p.follow_up <= today);
  const late = (stats || []).filter(({ st }) => st.ledger && st.ledger.status === 'late').map(({ c }) => c);
  if (follow.length + followP.length) {
    out.push({ cat: 'clients', key: 'follow-' + today + '-' + (follow.length + followP.length), title: 'Relances du jour',
      body: 'À relancer : ' + listNames([...follow, ...followP]) });
  }
  if (late.length) {
    out.push({ cat: 'clients', key: 'late-' + today + '-' + late.length, title: 'Dettes en retard',
      body: late.length + ' client' + (late.length > 1 ? 's ont' : ' a') + ' dépassé la date de paiement : ' + listNames(late) });
  }
  // Synthèse : bilan du jour (à partir de 19 h) et de la semaine (le lundi)
  const now = new Date();
  const paid = sales.filter((s) => s.status === 'paid');
  if (now.getHours() >= 19) {
    const day = paid.filter((s) => s.created_at && s.created_at.slice(0, 10) === today);
    out.push({ cat: 'sales', key: 'day-' + today, title: 'Bilan du jour',
      body: day.length ? day.length + ' vente' + (day.length > 1 ? 's' : '') + ' pour ' + fmt(day.reduce((t, s) => t + s.total, 0)) + '.' : "Pas de vente enregistrée aujourd'hui." });
  }
  if (now.getDay() === 1) {
    const from = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
    const week = paid.filter((s) => s.created_at && s.created_at.slice(0, 10) >= from && s.created_at.slice(0, 10) < today);
    if (week.length) out.push({ cat: 'sales', key: 'week-' + today, title: 'Bilan de la semaine dernière',
      body: week.length + ' vente' + (week.length > 1 ? 's' : '') + ' pour ' + fmt(week.reduce((t, s) => t + s.total, 0)) + '.' });
  }
  return out;
}

// Rappels datés à venir : le service worker les affiche à leur date, même appli fermée
export function futureReminders({ customers, prospects, sales }) {
  const today = todayIso();
  const items = [];
  [...customers, ...prospects].forEach((c) => {
    if (c.follow_up && c.follow_up > today) {
      items.push({ cat: 'clients', date: c.follow_up, key: 'follow1-' + c.id + '-' + c.follow_up, title: 'Relance prévue aujourd\'hui', body: 'Pensez à relancer ' + c.name + '.' });
    }
  });
  sales.forEach((s) => {
    if (s.status === 'paid' && s.payment_method === 'credit' && s.due_date && s.due_date >= today && (s.amount_paid || 0) < s.total) {
      items.push({ cat: 'clients', date: s.due_date, key: 'due-' + s.id + '-' + s.due_date, title: 'Dette à encaisser aujourd\'hui',
        body: (s.customer_name || 'Un client') + ' doit payer ' + fmt(s.total - (s.amount_paid || 0)) + ' aujourd\'hui.' });
    }
  });
  return items.slice(0, 200);
}

// Sauvegarde les préférences et les rappels pour le service worker
export async function saveSnapshot(items) {
  if (!('caches' in window)) return;
  try {
    const c = await caches.open('yak-notif');
    await c.put(SNAP, new Response(JSON.stringify({ prefs: getPrefs(), items: items || [] }), { headers: { 'Content-Type': 'application/json' } }));
  } catch (e) { /* cache indisponible */ }
}

// Vérification quotidienne en arrière-plan (Android, appli installée sur l'écran d'accueil)
export async function registerPeriodic() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg.periodicSync) await reg.periodicSync.register('yak-daily', { minInterval: 12 * 60 * 60 * 1000 });
  } catch (e) { /* pas disponible sur ce téléphone */ }
}
