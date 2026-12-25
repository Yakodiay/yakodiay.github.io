// Notifications push : le téléphone s'abonne une fois, le serveur peut ensuite le prévenir même appli fermée
import { getPrefs, notifPermission } from './notify.js';

export const VAPID_PUBLIC_KEY = 'BJJuWY2HkkeNGVoliF5bJnAkFHLByWuAmR3gdEeUmgxVAfXsdGZglkdqG45luF-p0VnsY4GkMLJKtJOQfxC_AwU';

const b64ToBytes = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;

// À appeler à l'ouverture et quand les réglages changent : s'abonne ou se désabonne selon les choix
export async function syncPush(sb) {
  if (!sb || !pushSupported() || notifPermission() !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const prefs = getPrefs();
    const want = prefs.on && prefs.messages !== false;
    let sub = await reg.pushManager.getSubscription();
    if (!want) {
      if (sub) { await sb.rpc('remove_push_subscription', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
      return false;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
    const { error } = await sb.rpc('save_push_subscription', {
      p_endpoint: sub.endpoint, p_p256dh: toB64(sub.getKey('p256dh')), p_auth: toB64(sub.getKey('auth')),
    });
    return !error;
  } catch {
    return false;
  }
}
