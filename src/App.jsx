import { useEffect, useState } from 'react';
import { sb } from './lib/supabase.js';
import { ShopProvider } from './lib/store.jsx';
import { ToastProvider, useToast } from './components/ui.jsx';
import { Login, NewPasswordSheet } from './screens/Login.jsx';
import { Shell } from './screens/Shell.jsx';
import { Vitrine } from './screens/Vitrine.jsx';

const VITRINE = new URLSearchParams(window.location.search).get('b');

function Recovery({ onDone }) {
  const toast = useToast();
  return <NewPasswordSheet onDone={() => { toast('Mot de passe modifié'); onDone(); }} />;
}

export default function App() {
  if (VITRINE) return <ToastProvider><Vitrine slug={VITRINE} /></ToastProvider>;
  return <ShopApp />;
}

function ShopApp() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    if (!sb) {
      setSession(null);
      return;
    }
    sb.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data } = sb.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s || null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="splash"><img src="./icon.svg" alt="" width="64" height="64" /></div>;

  return (
    <ToastProvider>
      {session ? (
        <ShopProvider key={session.user.id} user={session.user}>
          <Shell />
        </ShopProvider>
      ) : (
        <Login />
      )}
      {recovery && <Recovery onDone={() => setRecovery(false)} />}
    </ToastProvider>
  );
}
