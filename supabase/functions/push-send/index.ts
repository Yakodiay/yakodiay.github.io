// Yaltris : envoie une notification push aux téléphones d'une boutique
// Appelée par la base (trigger sur les messages de l'équipe Yaltris), avec le secret partagé.
// Clés VAPID rangées dans public.app_config (table privée, lisible seulement par le serveur)
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: rows } = await admin.from('app_config').select('key, value').in('key', ['push_secret', 'vapid_public', 'vapid_private']);
  const cfg: Record<string, string> = {};
  (rows || []).forEach((r) => { if (typeof r.value === 'string') cfg[r.key] = r.value; });
  if (!cfg.push_secret || req.headers.get('x-yak-secret') !== cfg.push_secret) return json({ error: 'forbidden' }, 403);
  if (!cfg.vapid_public || !cfg.vapid_private) return json({ sent: 0, reason: 'no-vapid' });
  webpush.setVapidDetails('mailto:contact@madeyla.com', cfg.vapid_public, cfg.vapid_private);

  let body: { shop_id?: string; title?: string; body?: string; tab?: string };
  try { body = await req.json(); } catch { return json({ error: 'bad' }, 400); }
  if (!body.shop_id) return json({ error: 'shop' }, 400);

  const { data: subs } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('shop_id', body.shop_id);
  const payload = JSON.stringify({ title: body.title || 'Yaltris', body: body.body || '', tab: body.tab || 'messages' });
  let sent = 0;
  const gone: number[] = [];
  await Promise.all((subs || []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: 'normal' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(s.id);
      else console.error('push', code, String((e as Error).message || e).slice(0, 200));
    }
  }));
  if (gone.length) await admin.from('push_subscriptions').delete().in('id', gone);
  return json({ sent, removed: gone.length });
});
