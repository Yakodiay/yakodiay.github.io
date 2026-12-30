// Abonnements Yaltris : pas de forfait gratuit.
// 7 jours d'essai (fonctions Pro), puis Pro ou Premium. La vitrine publique demande Premium payé.
export const TRIAL_DAYS = 7;
export const PRO_PRICE = 6500; // FCFA par mois
export const GOLD_PRICE = 25000; // FCFA par mois : bientôt (Premium + 3 boutiques)
export const PREMIUM_PRICE = 10000; // FCFA par mois : Pro + vitrine publique + factures + achats et bénéfice
// Codes promo (forfait Pro) : prix mensuel réduit
export const PROMO_CODES = { DEBBO2027: 5000, A3J2027: 5000 };
export const promoPrice = (code) => PROMO_CODES[String(code || '').replace(/\s+/g, '').toUpperCase()] || null;
// Durées d'abonnement payables d'un coup
export const PLAN_DURATIONS = [1, 3, 6, 12];
export const durationLabel = (m) => (m === 12 ? '1 an' : m + ' mois');
export const promoName = (code) => String(code || '').replace(/\s+/g, '').toUpperCase();
// Numéro WhatsApp qui reçoit les demandes d'abonnement
export const PRO_WHATSAPP = '221782294801';
export const PRO_EMAIL = 'conseil@madeyla.com';
// Numéro Wave / Orange Money qui reçoit les paiements d'abonnement
export const PAY_NUMBER = '78 229 48 01';
// Lien de paiement marchand Wave de Madeyla (le montant est pré-rempli)
export const WAVE_LINK = 'https://pay.wave.com/m/M_sn_AAsgK8DkW1C6/c/sn/';
export const waveLink = (amount) => WAVE_LINK + '?amount=' + amount;

const today = () => new Date().toISOString().slice(0, 10);

// Où en est l'abonnement de la boutique
export function planInfo(shop) {
  const plan = (shop && shop.plan) || 'trial';
  const until = (shop && shop.plan_until) || null;
  const active = !shop || !until || until >= today();
  const daysLeft = until ? Math.max(0, Math.round((new Date(until + 'T00:00:00Z') - new Date(today() + 'T00:00:00Z')) / 86400000) + 1) : null;
  const label = plan === 'premium' ? 'Premium' : plan === 'pro' ? 'Pro' : 'Essai gratuit';
  return { plan, until, active, daysLeft, label, premium: active && plan === 'premium' };
}
export const isActive = (shop) => planInfo(shop).active;
export const isPremium = (shop) => planInfo(shop).premium;
// Gardé pour compatibilité : « Pro » = un abonnement en cours
export const isPro = isActive;
