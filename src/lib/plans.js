// Forfaits Yakodiay
export const FREE_PRODUCTS = 30;
export const FREE_STAFF = 1;
export const PRO_PRICE = 5000; // FCFA par mois
// Codes promo : prix mensuel réduit
export const PROMO_CODES = { DEBBO2027: 3500 };
export const promoPrice = (code) => PROMO_CODES[String(code || '').trim().toUpperCase()] || null;
// Numéro WhatsApp qui reçoit les demandes de passage au Pro (à remplir, ex. '221770000000')
export const PRO_WHATSAPP = '221773303522';
export const PRO_EMAIL = 'conseil@madeyla.com';

export function isPro(shop) {
  if (!shop || shop.plan !== 'pro') return false;
  return !shop.plan_until || shop.plan_until >= new Date().toISOString().slice(0, 10);
}
