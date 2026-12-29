import { useEffect, useState } from 'react';
import { applyUpdate, checkUpdate } from '../lib/appUpdate.js';

// Appareil et navigateur
const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
export const isStandalone = () => {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  } catch { return false; }
};
const isIOS = () => /iPhone|iPad|iPod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(ua());
// navigateur intégré (Gmail, Facebook, Instagram, TikTok, Snapchat…) : l'installation n'y est pas possible
const inAppBrowser = () => /FBAN|FBAV|Instagram|GSA\/|Line\/|Snapchat|musical_ly|TikTok|Twitter|; wv\)/i.test(ua());
const SITE = 'https://yakodiay.github.io/';

const LATER = 'yak-install-later';
const laterRecently = () => { try { return Date.now() - Number(localStorage.getItem(LATER) || 0) < 3 * 24 * 3600 * 1000; } catch { return false; } };

// Proposition d'installer l'application sur le téléphone (dès l'ouverture du lien)
export function InstallBanner({ loggedIn }) {
  const [prompt, setPrompt] = useState(() => window.__yakInstallPrompt || null);
  const [hidden, setHidden] = useState(() => isStandalone() || laterRecently() || !(isIOS() || isAndroid()));
  const [steps, setSteps] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const on = () => setPrompt(window.__yakInstallPrompt || null);
    const done = () => setHidden(true);
    window.addEventListener('yak-install-ready', on);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('yak-install-ready', on); window.removeEventListener('appinstalled', done); };
  }, []);
  // laisse la place au bandeau en bas de l'écran pour ne rien cacher
  useEffect(() => {
    document.body.classList.toggle('has-install-banner', !hidden);
    return () => document.body.classList.remove('has-install-banner');
  }, [hidden]);
  if (hidden) return null;
  const later = () => { try { localStorage.setItem(LATER, String(Date.now())); } catch { /* ignoré */ } setHidden(true); };
  async function install() {
    if (prompt) {
      prompt.prompt();
      try { const r = await prompt.userChoice; if (r && r.outcome === 'accepted') setHidden(true); } catch { /* ignoré */ }
      window.__yakInstallPrompt = null;
      setPrompt(null);
      return;
    }
    setSteps(true);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(SITE); setCopied(true); } catch { setCopied(false); }
  }
  const inApp = inAppBrowser();
  return (
    <div className={'install-banner' + (loggedIn ? ' above-tabs' : '')} role="dialog" aria-label="Installer Yaltris">
      <img src="./icon-192.png" alt="" width="44" height="44" />
      <div className="grow">
        <div className="b">Installez Yaltris sur votre téléphone</div>
        {inApp ? (
          <div className="small">
            Vous êtes dans le navigateur d'une autre application. Ouvrez ce lien dans {isIOS() ? 'Safari' : 'Chrome'} pour installer Yaltris.
            <div className="install-actions">
              {isAndroid() && <a className="btn small primary" href={'intent://yakodiay.github.io/#Intent;scheme=https;package=com.android.chrome;end'}>Ouvrir dans Chrome</a>}
              <button type="button" className="btn small" onClick={copy}>{copied ? 'Lien copié ✓' : 'Copier le lien'}</button>
              <button type="button" className="link small" onClick={later}>Plus tard</button>
            </div>
          </div>
        ) : steps || (isIOS() && !prompt) ? (
          <div className="small">
            {isIOS() ? (
              <>
              <ol className="install-steps">
                <li>En bas de Safari, touchez <b>≡</b> ou <b>•••</b> à côté de l'adresse (sur les iPhone plus anciens, le bouton Partager est directement en bas).</li>
                <li>Touchez <b>Partager</b> <svg className="ios-share" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" /></svg>, puis faites défiler et choisissez <b>« Sur l'écran d'accueil »</b>.</li>
                <li>Touchez <b>Ajouter</b> : l'icône Yaltris apparaît sur votre écran.</li>
              </ol>
              <div className="muted small">C'est aussi indispensable sur iPhone pour recevoir les notifications de Yaltris : ouvrez ensuite l'appli depuis sa nouvelle icône.</div>
              </>
            ) : (
              <ol className="install-steps">
                <li>Touchez le menu <b>⋮</b> en haut à droite de Chrome.</li>
                <li>Choisissez <b>« Installer l'application »</b> ou <b>« Ajouter à l'écran d'accueil »</b>.</li>
              </ol>
            )}
            <div className="install-actions"><button type="button" className="link small" onClick={later}>Plus tard</button></div>
          </div>
        ) : (
          <div className="small">
            Une icône sur votre écran d'accueil, plus rapide, même sans bonne connexion.
            <div className="install-actions">
              <button type="button" className="btn small primary" onClick={install}>Installer</button>
              <button type="button" className="link small" onClick={later}>Plus tard</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Nouvelle version publiée : bandeau « Mettre à jour » (vérifié à l'ouverture et au retour dans l'appli)
export function UpdateBanner() {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const run = () => { if (document.visibilityState === 'visible') checkUpdate().then((v) => { if (alive && v) setReady(true); }); };
    const t0 = setTimeout(run, 1500);
    const iv = setInterval(run, 20 * 60 * 1000);
    document.addEventListener('visibilitychange', run);
    return () => { alive = false; clearTimeout(t0); clearInterval(iv); document.removeEventListener('visibilitychange', run); };
  }, []);
  if (!ready) return null;
  return (
    <div className="update-banner" role="status">
      <span className="grow">Une nouvelle version de Yaltris est disponible.</span>
      <button type="button" className="btn small primary" disabled={busy} onClick={() => { setBusy(true); applyUpdate(); }}>{busy ? 'Mise à jour…' : 'Mettre à jour'}</button>
    </div>
  );
}

// Bouton dans les Réglages : vérifie et installe la dernière version
export function UpdateButton() {
  const [state, setState] = useState(''); // '' | checking | uptodate | updating
  async function go() {
    setState('checking');
    const v = await checkUpdate();
    if (!v) { setState('uptodate'); return; }
    setState('updating');
    applyUpdate();
  }
  return (
    <div className="update-box">
      <button type="button" className="btn block" disabled={state === 'checking' || state === 'updating'} onClick={go}>
        {state === 'checking' ? 'Vérification…' : state === 'updating' ? 'Mise à jour…' : 'Mettre à jour l\'application'}
      </button>
      {state === 'uptodate' && (
        <p className="muted small center">
          Vous avez déjà la dernière version ✓{' '}
          <button type="button" className="link small" onClick={() => { setState('updating'); applyUpdate(); }}>Recharger quand même</button>
        </p>
      )}
    </div>
  );
}
