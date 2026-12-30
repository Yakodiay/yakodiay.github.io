import { Component, useEffect, useState } from 'react';
import { sb, SESSION_LOST } from './lib/supabase.js';
import { ShopProvider } from './lib/store.jsx';
import { ToastProvider, useToast } from './components/ui.jsx';
import { AddPhoneScreen, Login, NewPasswordSheet } from './screens/Login.jsx';
import { isTelEmail } from './lib/phone.js';
import { InstallBanner, UpdateBanner } from './components/AppBanners.jsx';
import { Shell } from './screens/Shell.jsx';
import { Vitrine } from './screens/Vitrine.jsx';
import { Marche } from './screens/Marche.jsx';

const VITRINE = new URLSearchParams(window.location.search).get('b');
const MARCHE = ['market', 'marche'].some((k) => new URLSearchParams(window.location.search).has(k));

function Recovery({ onDone }) {
  const toast = useToast();
  return <NewPasswordSheet onDone={() => { toast('Mot de passe modifié'); onDone(); }} />;
}

// Si un écran plante, on affiche un message avec « Recharger » au lieu d'une page blanche
class Guard extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    try {
      const log = JSON.parse(localStorage.getItem('yak_errors') || '[]').slice(-9);
      log.push({ at: new Date().toISOString(), msg: String((error && error.message) || error).slice(0, 300), ua: navigator.userAgent.slice(0, 120) });
      localStorage.setItem('yak_errors', JSON.stringify(log));
    } catch (e) { /* stockage indisponible */ }
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <img src="./icon.svg" alt="" width="56" height="56" />
        <h2>Oups, un petit souci</h2>
        <p>Vos données sont en sécurité. Rechargez la page pour continuer.</p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>Recharger</button>
        <small>{String((this.state.error && this.state.error.message) || '').slice(0, 140)}</small>
      </div>
    );
  }
}

export default function App() {
  if (MARCHE) return <Guard><ToastProvider><Marche /></ToastProvider></Guard>;
  if (VITRINE) return <Guard><ToastProvider><Vitrine slug={VITRINE} /></ToastProvider></Guard>;
  return <Guard><ShopApp /></Guard>;
}

function ShopApp() {
  const [session, setSession] = useState(undefined);
  // numéro du compte : { phone, verified, sms_required, company, owner }
  const [phoneInfo, setPhoneInfo] = useState(null);
  const uid = session && session.user ? session.user.id + '|' + session.user.email : '';
  useEffect(() => {
    setPhoneInfo(null);
    if (!uid || !sb) return;
    let alive = true;
    sb.rpc('my_phone').then(({ data }) => { if (alive && data) setPhoneInfo(data); }).catch(() => {});
    return () => { alive = false; };
  }, [uid]);
  const needPhone = session && (!isTelEmail(session.user.email) || (phoneInfo && phoneInfo.sms_required && !phoneInfo.verified));
  const phoneDone = (s, r) => { if (r) setPhoneInfo((p) => ({ ...(p || {}), phone: r.phone, verified: r.verified })); if (s) setSession(s); };
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    if (!sb) {
      setSession(null);
      return;
    }
    // si la connexion échoue (réseau, session abîmée), on montre l'écran de connexion au lieu de rester bloqué
    sb.auth.getSession()
      .then(({ data }) => setSession((data && data.session) || null))
      .catch(() => setSession(null));
    const stuck = setTimeout(() => setSession((s0) => (s0 === undefined ? null : s0)), 12000);
    const { data } = sb.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      try { localStorage.setItem('yak-logged-in', s ? '1' : '0'); } catch { /* ignoré */ }
      setSession(s || null);
    });
    // connexion perdue en cours de route : retour à l'écran de connexion avec un message
    const lost = () => {
      try { sessionStorage.setItem('yak-session-lost', '1'); localStorage.setItem('yak-logged-in', '0'); } catch { /* ignoré */ }
      sb.auth.signOut({ scope: 'local' }).catch(() => {});
      setSession(null);
    };
    window.addEventListener(SESSION_LOST, lost);
    return () => { clearTimeout(stuck); data.subscription.unsubscribe(); window.removeEventListener(SESSION_LOST, lost); };
  }, []);

  if (session === undefined) return <div className="splash"><img src="./icon.svg" alt="" width="64" height="64" /></div>;

  return (
    <ToastProvider>
      {needPhone ? (
        <AddPhoneScreen info={phoneInfo} onDone={phoneDone} />
      ) : session && session.user.user_metadata && session.user.user_metadata.must_change === true ? (
        <NewPasswordSheet forced onDone={async () => { const r = await sb.auth.getSession(); setSession((r.data && r.data.session) || null); }} />
      ) : session ? (
        <ShopProvider key={session.user.id} user={session.user}>
          <Shell />
        </ShopProvider>
      ) : (
        <Login />
      )}
      {recovery && <Recovery onDone={() => setRecovery(false)} />}
      <UpdateBanner />
      <InstallBanner loggedIn={!!session && !needPhone} />
    </ToastProvider>
  );
}
