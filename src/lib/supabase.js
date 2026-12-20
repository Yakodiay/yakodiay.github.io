import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';

export const configured =
  /^https:\/\//.test(SUPABASE_URL) && !!SUPABASE_KEY && !SUPABASE_KEY.startsWith('COLLEZ');

// Session perdue (ex. navigateur intégré de Gmail ou de Google qui efface la connexion) :
// au lieu de rester sur un écran qui refuse tout (« permission denied »), on prévient l'application
// qui affiche l'écran de connexion avec un message.
export const SESSION_LOST = 'yak-session-lost';
let checking = false;
async function guardedFetch(input, init) {
  const res = await fetch(input, init);
  if (res.status === 401 && !checking && sb) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/\/(rest|storage)\/v1\//.test(url)) {
      checking = true;
      try {
        const { data } = await sb.auth.getSession();
        if (data && data.session) {
          const r = await sb.auth.refreshSession();
          if (r.error || !r.data || !r.data.session) window.dispatchEvent(new Event(SESSION_LOST));
        } else if (localStorage.getItem('yak-logged-in') === '1') {
          window.dispatchEvent(new Event(SESSION_LOST));
        }
      } catch {
        window.dispatchEvent(new Event(SESSION_LOST));
      } finally {
        setTimeout(() => { checking = false; }, 5000);
      }
    }
  }
  return res;
}

export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_KEY, { global: { fetch: guardedFetch } }) : null;
