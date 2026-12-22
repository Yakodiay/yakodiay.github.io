// Connexion par numéro de téléphone : le numéro sert d'identifiant (adresse interne 221XXXXXXXXX@tel.yaltris.app)
export const TEL_DOMAIN = '@tel.yaltris.app';

export function telNorm(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 9) d = '221' + d;
  return d;
}
export function telValid(p) {
  const d = telNorm(p);
  if (d.startsWith('221')) return /^221[0-9]{9}$/.test(d);
  return /^[1-9][0-9]{9,14}$/.test(d);
}
export const telEmail = (p) => telNorm(p) + TEL_DOMAIN;
export const isTelEmail = (e) => String(e || '').toLowerCase().endsWith(TEL_DOMAIN);
// 221771234567 → +221 77 123 45 67
export function fmtTel(p) {
  const d = telNorm(String(p || '').replace(TEL_DOMAIN, ''));
  const m = /^221(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(d);
  return m ? '+221 ' + m[1] + ' ' + m[2] + ' ' + m[3] + ' ' + m[4] : d ? '+' + d : '';
}
// adresse affichée : le numéro pour un compte téléphone, sinon l'email
export const showLogin = (e) => (isTelEmail(e) ? fmtTel(e) : e || '');

// Code SMS (fonction serveur « sms-code ») : { sent: true } | { sent: false } (SMS pas encore activé) | erreur
export async function requestSmsCode(sb, phone, purpose) {
  const { data, error } = await sb.functions.invoke('sms-code', { body: { phone: telNorm(phone), purpose } });
  if (!error) return data || { sent: false };
  let msg = '';
  try {
    const body = error.context && typeof error.context.json === 'function' ? await error.context.json() : null;
    msg = (body && body.error) || '';
  } catch { /* réponse illisible */ }
  if (msg) throw new Error(msg);
  // fonction absente ou injoignable : on continue sans code (la base refusera si le code est obligatoire)
  if (/fetch|network|failed to send/i.test(String(error.message))) throw new Error('Pas de connexion internet. Réessayez.');
  return { sent: false };
}
