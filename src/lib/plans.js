// Forfaits Yakodiay
export const FREE_PRODUCTS = 30;
export const FREE_STAFF = 1;
export const PRO_PRICE = 30000; // FCFA par mois
// Numéro WhatsApp qui reçoit les demandes de passage au Pro (à remplir, ex. '221770000000')
export const PRO_WHATSAPP = '';
export const PRO_EMAIL = 'conseil@madeyla.com';

export function isPro(shop) {
  if (!shop || shop.plan !== 'pro') return false;
  return !shop.plan_until || shop.plan_until >= new Date().toISOString().slice(0, 10);
}
