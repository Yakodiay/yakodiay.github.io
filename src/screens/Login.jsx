import { useEffect, useState } from 'react';
import { configured, sb } from '../lib/supabase.js';
import { Button, ErrorText, Field, PasswordInput } from '../components/ui.jsx';
import { LangPicker } from '../components/LangPicker.jsx';
import { Icon } from '../components/ui.jsx';
import { getProfiles, initialsOf, removeProfile, saveProfile } from '../lib/profiles.js';

function authError(e) {
  const m = ((e && e.message) || '').toLowerCase();
  if (m.includes('invalid login')) return 'Identifiant ou mot de passe incorrect.';
  if (m.includes('not confirmed')) return "Confirmez d'abord votre adresse email (lien reçu par email).";
  if (m.includes('already registered')) return 'Un compte existe déjà avec cet email. Connectez-vous.';
  if (m.includes('email rate limit')) return "Beaucoup d'inscriptions en ce moment : l'email de confirmation n'a pas pu partir. Réessayez dans une heure, ou écrivez-nous sur WhatsApp au 78 229 48 01 pour activer votre compte.";
  if (m.includes('rate limit')) return 'Trop de tentatives. Réessayez dans quelques minutes.';
  if (m.includes('fetch') || m.includes('network')) return 'Pas de connexion internet. Réessayez.';
  return 'Erreur : ' + ((e && e.message) || 'inconnue');
}
const siteUrl = () => location.origin + location.pathname;

// Adresse de connexion d'un employé, fabriquée à partir de l'identifiant de l'entreprise
export const staffEmail = (code, login) => login.trim().toLowerCase() + '@' + code.trim().toLowerCase() + '.yaltris.app';

// Espace employé : connexion avec l'identifiant de l'entreprise, ou demande d'accès
function StaffLogin() {
  const [req, setReq] = useState(false);
  const [code, setCode] = useState(() => { try { return localStorage.getItem('yak_company_code') || ''; } catch (e) { return ''; } });
  const [login, setLogin] = useState('');
  const [name, setName] = useState('');
  const [pwd, setPwd] = useState('');
  const [pwd2, setPwd2] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const [accept, setAccept] = useState(false);
  // suggestions pendant la saisie du nom de l'entreprise
  const [sugg, setSugg] = useState([]);
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    const q = code.trim();
    if (!sb || picked || q.length < 3) { setSugg([]); return undefined; }
    const t = setTimeout(async () => {
      const { data, error } = await sb.rpc('search_shops', { p_q: q });
      if (!error) setSugg((data || []).map((x) => x.company).filter((n) => n.toLowerCase() !== q.toLowerCase()));
    }, 300);
    return () => clearTimeout(t);
  }, [code, picked]);
  async function submit(e) {
    e.preventDefault();
    setErr('');
    setOk('');
    if (!sb) return;
    if (req && !accept) return setErr("Acceptez les conditions d'utilisation pour envoyer votre demande.");
    const c = code.trim().replace(/\s+/g, ' ');
    const l = login.trim().toLowerCase();
    if (!c) return setErr("Saisissez le nom de l'entreprise.");
    if (!/^[a-z0-9._-]{3,30}$/.test(l)) return setErr('Votre identifiant : 3 à 30 lettres ou chiffres, sans espace ni accent.');
    if (pwd.length < 6) return setErr('Le mot de passe doit contenir au moins 6 caractères.');
    try { localStorage.setItem('yak_company_code', c); } catch (e2) { /* ignoré */ }
    setBusy(true);
    if (req) {
      if (name.trim().length < 2) { setBusy(false); return setErr('Saisissez votre nom.'); }
      if (pwd !== pwd2) { setBusy(false); return setErr('Les deux mots de passe ne sont pas identiques.'); }
      const { error } = await sb.rpc('request_staff_access', { p_code: c, p_name: name.trim(), p_login: l, p_password: pwd });
      setBusy(false);
      if (error) return setErr(error.message && !/fetch|network/i.test(error.message) ? error.message : authError(error));
      setReq(false);
      setPwd('');
      setPwd2('');
      setOk("Demande envoyée ✓ Votre chef d'entreprise doit la valider. Ensuite, connectez-vous ici avec votre identifiant « " + l + ' ».');
      return;
    }
    const em = await sb.rpc('staff_login_email', { p_company: c, p_login: l });
    if (em.error) {
      setBusy(false);
      return setErr(em.error.message && !/fetch|network/i.test(em.error.message) ? em.error.message : authError(em.error));
    }
    const r = await sb.auth.signInWithPassword({ email: em.data, password: pwd });
    setBusy(false);
    if (r.error) return setErr(/invalid login/i.test(r.error.message || '') ? "Identifiant ou mot de passe incorrect, ou demande pas encore validée par votre chef d'entreprise." : authError(r.error));
  }
  return (
    <>
      <h2>{req ? 'Demander un accès collaborateur' : 'Connexion collaborateur'}</h2>
      <Field label="Nom de l'entreprise">
        <input value={code} onChange={(e) => { setCode(e.target.value); setPicked(false); }} placeholder="Ex. Yaltris Boutique" autoComplete="off" autoCapitalize="words" />
        {sugg.length > 0 && (
          <div className="shop-sugg" data-notr>
            {sugg.map((n) => (
              <button type="button" key={n} onClick={() => { setCode(n); setPicked(true); setSugg([]); }}>
                <Icon name="store" size={15} /> {n}
              </button>
            ))}
          </div>
        )}
      </Field>
      {req && (
        <Field label="Votre nom">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Awa Ndiaye" autoComplete="name" />
        </Field>
      )}
      <Field label={req ? 'Choisissez votre identifiant' : 'Votre identifiant'}>
        <input value={login} onChange={(e) => setLogin(e.target.value.toLowerCase().replace(/\s/g, ''))} placeholder="Ex. awa" autoCapitalize="none" autoComplete="username" />
      </Field>
      <Field label={req ? 'Choisissez votre mot de passe' : 'Mot de passe'}>
        <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="6 caractères minimum" autoComplete={req ? 'new-password' : 'current-password'} />
      </Field>
      {req && (
        <Field label="Confirmez le mot de passe">
          <PasswordInput value={pwd2} onChange={(e) => setPwd2(e.target.value)} placeholder="Le même mot de passe" autoComplete="new-password" />
        </Field>
      )}
      {req && (
        <label className="check">
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          <span>J'accepte les <a href="./conditions.html" target="_blank" rel="noopener">conditions d'utilisation</a> et la{' '}
            <a href="./confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>. Mon nom et mon identifiant seront visibles par mon chef d'entreprise.</span>
        </label>
      )}
      <ErrorText>{err}</ErrorText>
      {ok && <div className="okmsg">{ok}</div>}
      <Button variant="primary" block icon={req ? 'userplus' : 'login'} busy={busy} onClick={submit} type="submit">{req ? 'Envoyer ma demande' : 'Se connecter'}</Button>
      <button type="button" className="link" onClick={() => { setReq(!req); setErr(''); setOk(''); }}>
        {req ? 'Se connecter' : 'Demander un accès'}
      </button>
      {!req && <p className="muted small center">Mot de passe oublié ? Demandez à votre chef d'entreprise de vous en donner un nouveau.</p>}
    </>
  );
}

function Avatar({ p, size = 84 }) {
  return (
    <span className={'avatar ' + (p.type === 'staff' ? 'team' : p.color)} style={{ width: size, height: size }}>
      {p.type === 'staff'
        ? <Icon name="users" size={Math.round(size * 0.42)} />
        : <span className="avatar-letters" data-notr>{initialsOf(p.name)}</span>}
      <span className="avatar-badge"><Icon name={p.type === 'staff' ? 'user' : 'store'} size={14} /></span>
    </span>
  );
}

function ProfilePicker({ onOther }) {
  const [list, setList] = useState(getProfiles());
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState(null);
  const [pwd, setPwd] = useState('');
  const [login, setLogin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(e) {
    e.preventDefault();
    setErr('');
    if (sel.type === 'staff' && !/^[a-z0-9._-]{3,30}$/.test(login.trim().toLowerCase())) return setErr('Saisissez votre identifiant.');
    if (!pwd) return setErr('Saisissez votre mot de passe.');
    setBusy(true);
    let email = sel.email;
    if (sel.type === 'staff') {
      const em = await sb.rpc('staff_login_email', { p_company: sel.company, p_login: login.trim().toLowerCase() });
      if (em.error) { setBusy(false); return setErr(em.error.message || 'Erreur'); }
      email = em.data;
    }
    const r = await sb.auth.signInWithPassword({ email, password: pwd });
    setBusy(false);
    if (r.error) return setErr(/invalid login/i.test(r.error.message || '') ? (sel.type === 'staff' ? 'Identifiant ou mot de passe incorrect.' : 'Mot de passe incorrect.') : authError(r.error));
    saveProfile(sel);
  }
  if (sel) {
    return (
      <form className="profile-login" onSubmit={go}>
        <Avatar p={sel} size={96} />
        <b className="profile-name" data-notr>{sel.type === 'staff' ? 'Collaborateurs' : sel.name}</b>
        <small className="muted" data-notr>{sel.type === 'staff' ? sel.company : 'Espace Entreprise'}</small>
        {sel.type === 'staff' && (
          <input value={login} onChange={(e) => setLogin(e.target.value.toLowerCase().replace(/\s/g, ''))} placeholder="Votre identifiant" autoCapitalize="none" autoComplete="username" autoFocus />
        )}
        <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Votre mot de passe" autoComplete="current-password" autoFocus />
        <ErrorText>{err}</ErrorText>
        <Button variant="primary" block icon="login" busy={busy} type="submit">Se connecter</Button>
        <button type="button" className="link" onClick={() => { setSel(null); setPwd(''); setErr(''); }}>Changer de profil</button>
      </form>
    );
  }
  return (
    <div className="profile-picker">
      <h2>Choisissez votre profil</h2>
      <div className="profile-grid">
        {list.map((p) => (
          <div className="profile-tile" key={p.id}>
            <button type="button" className="profile-btn" onClick={() => (edit ? null : setSel(p))} aria-label={'Se connecter : ' + p.name}>
              <Avatar p={p} />
              <span className="profile-label" data-notr>{p.type === 'staff' ? 'Collaborateurs' : p.name}</span>
              {p.type === 'staff' && <span className="profile-sub" data-notr>{p.company}</span>}
            </button>
            {edit && (
              <button type="button" className="profile-del" aria-label={'Retirer le profil ' + p.name}
                onClick={() => { removeProfile(p.id); const l = getProfiles(); setList(l); if (!l.length) onOther(); }}>
                <Icon name="x" size={16} />
              </button>
            )}
          </div>
        ))}
        {!edit && (
          <div className="profile-tile">
            <button type="button" className="profile-btn" onClick={onOther}>
              <span className="avatar add"><Icon name="plus" size={34} /></span>
              <span className="profile-label">Ajouter</span>
            </button>
          </div>
        )}
        <div className="profile-tile">
          <button type="button" className="profile-btn" onClick={() => setEdit(!edit)}>
            <span className="avatar edit"><Icon name={edit ? 'check' : 'edit'} size={30} /></span>
            <span className="profile-label">{edit ? 'Terminé' : 'Modifier'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function Login() {
  const [picker] = useState(false);
  const [who, setWho] = useState('owner');
  const [mode, setMode] = useState('login');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState(() => { try { return localStorage.getItem('yak_last_email') || ''; } catch (e) { return ''; } });
  const [pwd, setPwd] = useState('');
  const [err, setErr] = useState(configured ? '' : 'Application non configurée : renseignez la clé Supabase dans src/config.js.');
  const [ok, setOk] = useState('');
  const [lostMsg] = useState(() => { try { const v = sessionStorage.getItem('yak-session-lost'); sessionStorage.removeItem('yak-session-lost'); return !!v; } catch { return false; } });
  const [busy, setBusy] = useState(false);
  const [accept, setAccept] = useState(false);
  const signup = mode === 'signup';

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setOk('');
    if (!sb) return setErr('Application non configurée : renseignez la clé Supabase dans src/config.js.');
    if (signup && !company.trim()) return setErr('Saisissez le nom de votre entreprise.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr('Saisissez une adresse email valide.');
    if (pwd.length < 6) return setErr('Le mot de passe doit contenir au moins 6 caractères.');
    if (signup && (pwd.length < 8 || !/[0-9]/.test(pwd) || !/[a-zA-Z]/.test(pwd)))
      return setErr('Pour votre sécurité : au moins 8 caractères, avec des lettres et des chiffres.');
    if (signup && !accept) return setErr("Acceptez les conditions d'utilisation pour créer votre compte.");
    setBusy(true);
    const r = signup
      ? await sb.auth.signUp({ email: email.trim(), password: pwd, options: { data: { company: company.trim() }, emailRedirectTo: siteUrl() } })
      : await sb.auth.signInWithPassword({ email: email.trim(), password: pwd });
    setBusy(false);
    if (r.error) return setErr(authError(r.error));
    if (!signup) { try { localStorage.setItem('yak_last_email', email.trim()); } catch (e2) { /* ignoré */ } }
    if (signup && !r.data.session) {
      setMode('login');
      setPwd('');
      setOk("Compte créé. Ouvrez l'email de confirmation envoyé à " + email.trim() + ', puis connectez-vous.');
    }
  }
  async function forgot() {
    setErr('');
    setOk('');
    if (!sb) return;
    if (!email.trim()) return setErr('Saisissez votre email, puis touchez « Mot de passe oublié ».');
    const r = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: siteUrl() });
    if (r.error) return setErr(authError(r.error));
    setOk('Un lien pour changer votre mot de passe a été envoyé à ' + email.trim() + '.');
  }

  return (
    <div className="login">
      <div className="login-lang"><LangPicker light /></div>
      <div className="login-brand">
        <img src="./icon.svg" alt="" width="56" height="56" />
        <h1 data-notr>Yaltris</h1>
        <div className="by-madeyla" data-notr>by Madeyla</div>
        <p className="tagline">Chaque client compte</p>
        <p>Caisse, stock et suivi des clients, dans votre poche.</p>
      </div>
      {picker ? (
        <div className="login-card profiles-card"><ProfilePicker onOther={() => setPicker(false)} /></div>
      ) : (
      <form className="login-card" onSubmit={who === 'owner' ? submit : (e) => e.preventDefault()} noValidate>
        <div className="who-avatars" role="tablist">
          <button type="button" role="tab" aria-selected={who === 'owner'} className={'who-av' + (who === 'owner' ? ' on' : '')} onClick={() => setWho('owner')}>
            <span className="avatar rose"><Icon name="store" size={36} /></span>
            <b>Espace Entreprise</b>
            <small>Chef d'entreprise</small>
          </button>
          <button type="button" role="tab" aria-selected={who === 'staff'} className={'who-av' + (who === 'staff' ? ' on' : '')} onClick={() => setWho('staff')}>
            <span className="avatar team"><Icon name="users" size={36} /></span>
            <b>Espace collaborateur</b>
            <small>Vendeurs, employés</small>
          </button>
        </div>
        {who === 'staff' ? <StaffLogin /> : (<>
        <h2>{signup ? 'Créer le compte de votre entreprise' : 'Connexion à votre espace entreprise'}</h2>
        {signup && (
          <Field label="Nom de l'entreprise">
            <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Ex. Madeyla Boutique" autoComplete="organization" />
          </Field>
        )}
        <Field label="Adresse email">
          <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="contact@maboutique.sn" autoComplete="email" />
        </Field>
        <Field label="Mot de passe">
          <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder={signup ? '8 caractères, lettres et chiffres' : 'Votre mot de passe'} autoComplete={signup ? 'new-password' : 'current-password'} />
        </Field>
        {signup && (
          <label className="check">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>J'accepte les <a href="./conditions.html" target="_blank" rel="noopener">conditions d'utilisation</a> et la{' '}
              <a href="./confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>.</span>
          </label>
        )}
        <ErrorText>{err}</ErrorText>
        {lostMsg && !ok && <div className="okmsg">Votre connexion a été interrompue. Reconnectez-vous avec votre email et votre mot de passe. Astuce : ouvrez Yaltris depuis Safari ou Chrome (ou l'icône sur votre écran d'accueil), pas depuis un lien dans Gmail.</div>}
        {ok && <div className="okmsg">{ok}</div>}
        <Button variant="primary" block icon={signup ? 'userplus' : 'login'} busy={busy} type="submit">{signup ? 'Créer mon compte' : 'Se connecter'}</Button>
        <button type="button" className="link" onClick={() => { setMode(signup ? 'login' : 'signup'); setErr(''); setOk(''); }}>
          {signup ? 'Se connecter' : 'Créer un compte'}
        </button>
        {!signup && <button type="button" className="link muted" onClick={forgot}>Mot de passe oublié</button>}
        </>)}
      </form>
      )}
      <div className="legal-links">
        <a href="./confidentialite.html">Confidentialité</a>
        <a href="./conditions.html">Conditions</a>
        <a href="./cookies.html">Cookies</a>
        <a href="./remboursement.html">Remboursement</a>
        <a href="./accessibilite.html">Accessibilité</a>
        <a href="./mentions-legales.html">Mentions légales</a>
        <a href="./supprimer-compte.html">Supprimer un compte</a>
      </div>
      <p className="provided-by" data-notr>Service fourni par <b>Madeyla</b></p>
    </div>
  );
}

export function NewPasswordSheet({ onDone }) {
  const [pwd, setPwd] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    if (pwd.length < 8 || !/[0-9]/.test(pwd) || !/[a-zA-Z]/.test(pwd)) return setErr('Au moins 8 caractères, avec des lettres et des chiffres.');
    setBusy(true);
    const r = await sb.auth.updateUser({ password: pwd });
    setBusy(false);
    if (r.error) return setErr(authError(r.error));
    onDone(true);
  }
  return (
    <div className="sheet-back">
      <form className="sheet" onSubmit={save}>
        <div className="sheet-head"><h3>Nouveau mot de passe</h3></div>
        <div className="sheet-body">
          <Field label="Choisissez un nouveau mot de passe">
            <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" autoFocus />
          </Field>
          <ErrorText>{err}</ErrorText>
          <Button variant="primary" block icon="save" busy={busy} type="submit">Enregistrer</Button>
        </div>
      </form>
    </div>
  );
}
