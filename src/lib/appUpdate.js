// Mise à jour de l'application sans la désinstaller
// - on compare le fichier de l'appli chargé avec celui publié sur le site
// - « Mettre à jour » : nouvelle version du service worker, on vide les copies locales, on recharge

const bundleOf = (html) => {
  const m = /assets\/index-[\w-]+\.js/.exec(html || '');
  return m ? m[0] : '';
};
export function currentBundle() {
  const s = document.querySelector('script[type="module"][src*="assets/index-"]');
  return s ? bundleOf(s.getAttribute('src')) : '';
}
// true si une version plus récente est publiée
export async function checkUpdate() {
  const cur = currentBundle();
  if (!cur) return false;
  try {
    const r = await fetch('./index.html?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return false;
    const next = bundleOf(await r.text());
    return !!next && next !== cur;
  } catch {
    return false;
  }
}
export async function applyUpdate() {
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update().catch(() => {});
    }
  } catch { /* ignoré */ }
  try {
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('yakodiay')).map((k) => caches.delete(k)));
    }
  } catch { /* ignoré */ }
  const u = new URL(window.location.href);
  u.searchParams.set('maj', String(Date.now()));
  window.location.replace(u.toString());
}
