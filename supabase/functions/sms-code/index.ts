// Yaltris : envoi d'un code de confirmation par SMS (Twilio)
// Secrets à ajouter dans Supabase > Edge Functions > Secrets :
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, et TWILIO_FROM (numéro ou nom d'expéditeur)
//   ou TWILIO_MESSAGING_SERVICE_SID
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
  if (!sid || !token || (!from && !service)) return json({ sent: false, reason: 'disabled' });

  let body: { phone?: string; purpose?: string };
  try { body = await req.json(); } catch { return json({ error: 'Requête invalide.' }, 400); }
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

  const form = new URLSearchParams({
    To: '+' + made.phone,
    Body: 'Yaltris : votre code de confirmation est ' + made.code + '. Il expire dans 10 minutes. Ne le donnez à personne.',
  });
  if (service) form.set('MessagingServiceSid', service); else form.set('From', from!);
  const r = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + sid + '/Messages.json', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(sid + ':' + token), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  if (!r.ok) {
    const t = await r.text();
    console.error('Twilio', r.status, t.slice(0, 300));
    return json({ error: 'Le SMS n\'a pas pu partir. Vérifiez le numéro ou réessayez plus tard.' }, 502);
  }
  return json({ sent: true });
});
