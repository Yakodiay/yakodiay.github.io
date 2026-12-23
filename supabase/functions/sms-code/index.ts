// Yaltris : envoi d'un code de confirmation par SMS (Twilio)
// Secrets à ajouter dans Supabase > Edge Functions > Secrets :
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, et TWILIO_FROM (numéro ou nom d'expéditeur)
//   ou TWILIO_MESSAGING_SERVICE_SID
// WhatsApp (facultatif) : TWILIO_WHATSAPP_FROM (ex. +14155238886) et, pour envoyer un code
//   à quelqu'un qui n'a jamais écrit, un modèle approuvé TWILIO_WHATSAPP_CONTENT_SID (variable {{1}} = le code)
// Sans ces secrets, la fonction répond { sent: false } et l'appli continue sans code.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée.' }, 405);

  const sid = Deno.env.get('TWILIO_ACCOUNT_SID');
  const token = Deno.env.get('TWILIO_AUTH_TOKEN');
  const from = Deno.env.get('TWILIO_FROM');
  const service = Deno.env.get('TWILIO_MESSAGING_SERVICE_SID');
  const waFrom = Deno.env.get('TWILIO_WHATSAPP_FROM');
  const waContent = Deno.env.get('TWILIO_WHATSAPP_CONTENT_SID');
  const smsOn = !!(sid && token && (from || service));
  const waOn = !!(sid && token && waFrom);

  let body: { phone?: string; purpose?: string; channel?: string };
  try { body = await req.json(); } catch { return json({ error: 'Requête invalide.' }, 400); }
  if (body.purpose === 'channels') return json({ sms: smsOn, whatsapp: waOn });
  const channel = body.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  if (!smsOn && !waOn) return json({ sent: false, reason: 'disabled' });
  if (channel === 'whatsapp' && !waOn) return json({ error: 'WhatsApp n\'est pas encore disponible : choisissez SMS.' }, 400);
  if (channel === 'sms' && !smsOn) return json({ error: 'Le SMS n\'est pas encore disponible : choisissez WhatsApp.' }, 400);
  const purpose = body.purpose || '';
  if (!['signup', 'link', 'reset'].includes(purpose)) return json({ error: 'Demande inconnue.' }, 400);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // « link » : il faut être connecté (ajout du numéro à un ancien compte)
  let userId: string | null = null;
  if (purpose === 'link') {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data } = await admin.auth.getUser(jwt);
    if (!data || !data.user) return json({ error: 'Connectez-vous d\'abord.' }, 401);
    userId = data.user.id;
  }

  const { data: made, error } = await admin.rpc('store_sms_code', { p_phone: body.phone || '', p_purpose: purpose, p_user: userId });
  if (error) return json({ error: error.message }, 400);

  const text = 'Yaltris : votre code de confirmation est ' + made.code + '. Il expire dans 10 minutes. Ne le donnez à personne.';
  const form = new URLSearchParams();
  if (channel === 'whatsapp') {
    form.set('To', 'whatsapp:+' + made.phone);
    form.set('From', 'whatsapp:' + waFrom!.replace(/^whatsapp:/, ''));
    if (waContent) { form.set('ContentSid', waContent); form.set('ContentVariables', JSON.stringify({ 1: made.code })); }
    else form.set('Body', text);
  } else {
    form.set('To', '+' + made.phone);
    form.set('Body', text);
    if (service) form.set('MessagingServiceSid', service); else form.set('From', from!);
  }
  const r = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + sid + '/Messages.json', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(sid + ':' + token), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  if (!r.ok) {
    const t = await r.text();
    console.error('Twilio', r.status, t.slice(0, 300));
    return json({ error: (channel === 'whatsapp' ? 'Le message WhatsApp' : 'Le SMS') + ' n\'a pas pu partir. Vérifiez le numéro ou réessayez plus tard.' }, 502);
  }
  return json({ sent: true, channel });
});
