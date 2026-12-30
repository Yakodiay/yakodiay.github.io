// Connexion par numéro de téléphone : le numéro sert d'identifiant (adresse interne 221XXXXXXXXX@tel.yaltris.app)
export const TEL_DOMAIN = '@tel.yaltris.app';

export function telNorm(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  // 9 chiffres sans indicatif : Guinée si le numéro commence par 6 (62x, 66x…), sinon Sénégal
  if (d.length === 9) d = (d[0] === '6' ? '224' : '221') + d;
  return d;
}
export function telValid(p) {
  const d = telNorm(p);
  if (d.startsWith('221')) return /^221[0-9]{9}$/.test(d);
  return /^[1-9][0-9]{9,14}$/.test(d);
}
// Adresse interne d'un nouveau compte : 221771234567.ab12cd@tel.yaltris.app (un numéro peut avoir plusieurs comptes)
export function newTelEmail(p) {
  const r = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('');
  return telNorm(p) + '.' + r + TEL_DOMAIN;
}
export const isTelEmail = (e) => String(e || '').toLowerCase().endsWith(TEL_DOMAIN);
// numéro contenu dans l'adresse interne
export const telOf = (e) => (isTelEmail(e) ? String(e).toLowerCase().split('@')[0].split('.')[0] : '');
// 221771234567 → +221 77 123 45 67
export function fmtTel(p) {
  const d = telNorm(isTelEmail(p) ? telOf(p) : String(p || ''));
  const m = /^221(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(d);
  return m ? '+221 ' + m[1] + ' ' + m[2] + ' ' + m[3] + ' ' + m[4] : d ? '+' + d : '';
}
// adresse affichée : le numéro pour un compte téléphone, sinon l'email
export const showLogin = (e) => (isTelEmail(e) ? fmtTel(e) : e || '');

// Moyens d'envoi du code disponibles : { sms, whatsapp } (tous deux faux tant que Twilio n'est pas branché)
let channelsCache = null;
export async function getChannels(sb) {
  if (channelsCache) return channelsCache;
  try {
    const { data, error } = await sb.functions.invoke('sms-code', { body: { purpose: 'channels' } });
    channelsCache = !error && data ? { sms: !!data.sms, whatsapp: !!data.whatsapp } : { sms: false, whatsapp: false };
  } catch { channelsCache = { sms: false, whatsapp: false }; }
  return channelsCache;
}

// Code de confirmation (fonction serveur « sms-code ») : { sent: true } | { sent: false } (pas encore activé) | erreur
export async function requestSmsCode(sb, phone, purpose, channel) {
  const { data, error } = await sb.functions.invoke('sms-code', { body: { phone: telNorm(phone), purpose, channel: channel || 'sms' } });
  if (!error) return data || { sent: false };
  let msg = '';
  try {
    const body = error.context && typeof error.context.json === 'function' ? await error.context.json() : null;
    msg = (body && body.error) || '';
  } catch { /* réponse illisible */ }
  if (msg) throw new Error(msg);
  if (/fetch|network|failed to send/i.test(String(error.message))) throw new Error('Pas de connexion internet. Réessayez.');
  return { sent: false };
}
