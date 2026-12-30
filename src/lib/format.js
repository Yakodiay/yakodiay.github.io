import { langInfo, t } from './i18n.js';
export const PAYMENTS = [
  { id: 'especes', label: 'Espèces', color: '#1f8a5b', icon: 'cash' },
  { id: 'wave', label: 'Wave', color: '#1dc8f2', mark: 'W' },
  { id: 'orange_money', label: 'Orange Money', color: '#ff7900', mark: 'OM' },
  { id: 'free_money', label: 'Free Money', color: '#cd0067', mark: 'FM' },
  { id: 'carte', label: 'Carte', color: '#15305a', icon: 'card' },
  { id: 'credit', label: 'À crédit', color: '#e0a100', icon: 'clock' },
];
export const paymentLabel = (id) => t((PAYMENTS.find((p) => p.id === id) || { label: id || '—' }).label);

export const DAY = 86400000;

export function fmt(n) {
  return (Number(n) || 0).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ') + ' FCFA';
}
export function fmtDate(ts) {
  return new Date(ts).toLocaleDateString(langInfo().locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}
export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString(langInfo().locale, { hour: '2-digit', minute: '2-digit' });
}
export function dayKey(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}
export function dayLabel(ts) {
  return dayKey(ts) === dayKey(Date.now())
    ? t("Aujourd'hui")
    : new Date(ts).toLocaleDateString(langInfo().locale, { weekday: 'long', day: 'numeric', month: 'long' });
}
export function todayIso() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function fmtIso(s) {
  return s ? s.split('-').reverse().join('/') : '';
}
export function receiptNo(sale) {
  if (!sale || !sale.number) return 'En attente';
  return 'REC-' + new Date(sale.created_at).getFullYear() + '-' + String(sale.number).padStart(4, '0');
}

/** Chiffres uniquement ; un numéro sénégalais à 9 chiffres reçoit l'indicatif 221. */
export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2); // 00 33 … ou 00 221 …
  if (d.length === 9) return (d[0] === '6' ? '224' : '221') + d; // sans indicatif : Guinée (6…) ou Sénégal
  if (d.length === 10 && d[0] === '0') return '33' + d.slice(1); // numéro français 06 / 07 …
  return d;
}
export function prettyPhone(p) {
  const d = normPhone(p);
  if (!d) return '';
  if (d.startsWith('221') && d.length === 12) {
    const l = d.slice(3);
    return l.slice(0, 2) + ' ' + l.slice(2, 5) + ' ' + l.slice(5, 7) + ' ' + l.slice(7);
  }
  return '+' + d;
}
export function waLink(phone, text) {
  return 'https://wa.me/' + normPhone(phone) + '?text=' + encodeURIComponent(text);
}
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
export function plural(n, one, many) {
  return n + ' ' + t(n > 1 ? many : one);
}

export function errMsg(e) {
  const m = (e && (e.message || e.error_description)) || String(e || '');
  if (/fetch|network|Load failed/i.test(m)) return 'Pas de connexion internet. Réessayez.';
  if (/duplicate key.*barcode/i.test(m)) return 'Ce code-barres est déjà utilisé par un autre produit.';
  if (/duplicate key/i.test(m)) return 'Cet élément existe déjà.';
  return m || 'Une erreur est survenue.';
}
export function isNetworkError(e) {
  const m = (e && e.message) || '';
  return (typeof navigator !== 'undefined' && navigator.onLine === false) || /fetch|network|Load failed/i.test(m);
}

/** Réduit une photo à 320 px et la renvoie en data URL JPEG. */
export function imageToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const r = Math.min(1, 320 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * r);
        c.height = Math.round(img.height * r);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export const DEFAULT_MESSAGES = {
  msg_receipt:
    "Bonjour {cliente} 😊 Merci pour votre achat chez {boutique} ! Voici votre reçu n° {recu} d'un montant de {montant}. Au plaisir de vous revoir très bientôt !",
  msg_client:
    "Bonjour {cliente}, j'espère que vous allez bien ! C'est {boutique}. Cela fait un moment qu'on ne vous a pas vue : nous avons reçu de nouveaux articles qui pourraient vous plaire. Voulez-vous que je vous envoie des photos ?",
  msg_prospect:
    "Bonjour {cliente}, c'est {boutique}. Merci encore pour notre échange au sujet de {interet} ! C'est toujours disponible : souhaitez-vous que je vous le réserve ?",
  msg_promo:
    'Bonjour {cliente} ! {boutique} organise une livraison groupée à {zone} : profitez-en, la livraison est à petit prix. Souhaitez-vous que je vous réserve quelque chose ?',
};

export const DELIVERY = [
  { id: 'validee', label: 'Commande validée', short: 'Validée', tone: 'violet', next: 'en_livraison', nextLabel: 'Passer en livraison' },
  { id: 'en_livraison', label: 'En cours de livraison', short: 'En livraison', tone: 'warn', next: 'livree', nextLabel: 'Marquer livrée' },
  { id: 'livree', label: 'Livrée', short: 'Livrée', tone: 'ok', next: null },
];
export const deliveryOf = (id) => DELIVERY.find((d) => d.id === id);

// Anciennes phrases par défaut : remplacées automatiquement par les nouvelles
const OLD_DEFAULTS = [
  "Bonjour {cliente}, merci pour votre achat chez {boutique} ! Voici votre reçu {recu} d'un montant de {montant}. À très bientôt.",
  "Bonjour {cliente}, c'est {boutique}. Cela fait un moment que nous ne vous avons pas vue ! Nous avons de nouveaux produits : souhaitez-vous que je vous les présente ?",
  "Bonjour {cliente}, c'est {boutique}. Ce fut un plaisir d'échanger avec vous. Souhaitez-vous que je vous présente nos produits plus en détail ?",
];

/** Le message choisi par la boutique (ou le message par défaut). */
export function messageTemplate(shop, key) {
  const t = shop && shop[key];
  return !t || OLD_DEFAULTS.includes(t) ? DEFAULT_MESSAGES[key] : t;
}

/** Remplace {cliente}, {boutique}, {recu}, {montant}, {interet}, {zone} dans un message. */
export function fillMessage(shop, key, vars) {
  const all = { boutique: (shop && shop.company) || 'notre boutique', ...vars };
  return messageTemplate(shop, key).replace(/\{(\w+)\}/g, (m, k) => (all[k] != null ? String(all[k]) : m));
}

/** « awa diop » → « Awa Diop » (première lettre de chaque mot en majuscule). */
export function capName(s) {
  return String(s || '').trim().replace(/\s+/g, ' ')
    .replace(/(^|[\s\-'’])(\p{L})/gu, (m, sep, l) => sep + l.toLocaleUpperCase('fr'));
}
/** « médina, rue 11 » → « Médina, rue 11 » (première lettre en majuscule). */
export function capFirst(s) {
  const t = String(s || '').trim().replace(/\s+/g, ' ');
  return t ? t.charAt(0).toLocaleUpperCase('fr') + t.slice(1) : t;
}

/** Quantité encore vendue d'une ligne (après annulations partielles). */
export const liveQty = (l) => l.qty - (l.cancelled_qty || 0);
/** Lignes encore actives d'une vente. */
export const liveItems = (s) => (s.sale_items || []).filter((l) => s.status === 'cancelled' || liveQty(l) > 0);
