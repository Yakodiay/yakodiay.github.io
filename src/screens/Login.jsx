import { useEffect, useRef, useState } from 'react';
import { configured, sb } from '../lib/supabase.js';
import { Button, ErrorText, Field, PasswordInput } from '../components/ui.jsx';
import { LangPicker } from '../components/LangPicker.jsx';
import { Icon } from '../components/ui.jsx';
import { getProfiles, initialsOf, removeProfile, saveProfile } from '../lib/profiles.js';
import { fmtTel, getChannels, newTelEmail, requestSmsCode, telNorm, telValid } from '../lib/phone.js';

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
  const req = false;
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

// Ancien compte (email ou identifiant collaborateur) : connexion, puis ajout du numéro
function OldLogin({ onBack }) {
  const [who, setWho] = useState('owner');
  const [email, setEmail] = useState(() => { try { return localStorage.getItem('yak_last_email') || ''; } catch (e) { return ''; } });
  const [pwd, setPwd] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setErr(''); setOk('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr('Saisissez votre adresse email.');
    if (!pwd) return setErr('Saisissez votre mot de passe.');
    setBusy(true);
    const r = await sb.auth.signInWithPassword({ email: email.trim(), password: pwd });
    setBusy(false);
    if (r.error) return setErr(authError(r.error));
  }
  async function forgot() {
    setErr(''); setOk('');
    if (!email.trim()) return setErr('Saisissez votre email, puis touchez « Mot de passe oublié ».');
    const r = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: siteUrl() });
    if (r.error) return setErr(authError(r.error));
    setOk('Un lien pour changer votre mot de passe a été envoyé à ' + email.trim() + '.');
  }
  return (
    <>
      <h2>Ancien compte</h2>
      <p className="muted small">Vous vous connectiez avant avec un email ou un identifiant ? Connectez-vous une dernière fois : l'appli vous demandera ensuite votre numéro de téléphone.</p>
      <div className="seg-mini" role="tablist">
        <button type="button" className={who === 'owner' ? 'on' : ''} onClick={() => setWho('owner')}>Chef d'entreprise</button>
        <button type="button" className={who === 'staff' ? 'on' : ''} onClick={() => setWho('staff')}>Collaborateur</button>
      </div>
      {who === 'staff' ? <StaffLogin /> : (
        <form onSubmit={submit} noValidate>
          <Field label="Adresse email">
            <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="contact@maboutique.sn" autoComplete="email" />
          </Field>
          <Field label="Mot de passe">
            <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Votre mot de passe" autoComplete="current-password" />
          </Field>
          <ErrorText>{err}</ErrorText>
          {ok && <div className="okmsg">{ok}</div>}
          <Button variant="primary" block icon="login" busy={busy} type="submit">Se connecter</Button>
          <button type="button" className="link muted" onClick={forgot}>Mot de passe oublié</button>
        </form>
      )}
      <button type="button" className="link" onClick={onBack}>← Connexion par numéro de téléphone</button>
    </>
  );
}

const strong = (p) => p.length >= 8 && /[0-9]/.test(p) && /[a-zA-Z]/.test(p);
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignoré */ } };

// Choix SMS / WhatsApp pour recevoir le code (affiché seulement si les deux sont disponibles)
export function useChannels() {
  const [ch, setCh] = useState({ sms: false, whatsapp: false, loaded: false });
  useEffect(() => { if (sb) getChannels(sb).then((c) => setCh({ ...c, loaded: true })); }, []);
  return ch;
}
export function ChannelPick({ channels, value, onChange }) {
  if (!(channels.sms && channels.whatsapp)) return null;
  return (
    <div className="seg-mini" role="radiogroup" aria-label="Recevoir le code par">
      <button type="button" className={value === 'sms' ? 'on' : ''} onClick={() => onChange('sms')}>Code par SMS</button>
      <button type="button" className={value === 'whatsapp' ? 'on' : ''} onClick={() => onChange('whatsapp')}>Code par WhatsApp</button>
    </div>
  );
}
const defaultChannel = (c) => (c.sms ? 'sms' : c.whatsapp ? 'whatsapp' : 'sms');
const sentMsg = (ch, phone) => 'Code envoyé par ' + (ch === 'whatsapp' ? 'WhatsApp' : 'SMS') + ' au ' + fmtTel(phone) + '.';

export function Login() {
  const [mode, setMode] = useState('login'); // login | signup | forgot | old
  const [step, setStep] = useState('form'); // form | code
  const [company, setCompany] = useState(() => lsGet('yak_last_company'));
  const [phone, setPhone] = useState(() => lsGet('yak_last_phone'));
  const [pwd, setPwd] = useState('');
  const [code, setCode] = useState('');
  const channels = useChannels();
  const [channel, setChannel] = useState('');
  const ch = channel || defaultChannel(channels);
  const [err, setErr] = useState(configured ? '' : 'Application non configurée : renseignez la clé Supabase dans src/config.js.');
  const [ok, setOk] = useState('');
  const [lostMsg] = useState(() => { try { const v = sessionStorage.getItem('yak-session-lost'); sessionStorage.removeItem('yak-session-lost'); return !!v; } catch { return false; } });
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState('products'); // « Ce que je vends », choisi à la création du compte
  const [accept, setAccept] = useState(false);
  const [dupOk, setDupOk] = useState('');
  const msgRef = useRef(null);
  // Un message (erreur ou info) : fermer le clavier et l'amener à l'écran, pour qu'il ne reste pas caché dessous
  useEffect(() => {
    if (!err && !ok) return;
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch { /* rien */ }
    const t = setTimeout(() => { try { msgRef.current && msgRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* rien */ } }, 250);
    return () => clearTimeout(t);
  }, [err, ok]);
  const go = (m) => { setMode(m); setStep('form'); setErr(''); setOk(''); setCode(''); };
  const remember = () => { lsSet('yak_last_phone', phone.trim()); lsSet('yak_last_company', company.trim()); };

  async function doSignup() {
    const r = await sb.auth.signUp({ email: newTelEmail(phone), password: pwd, options: { data: { company: company.trim(), phone: telNorm(phone), activity } } });
    if (r.error) {
      const m = (r.error.message || '').toLowerCase();
      if (m.includes('sms') || m.includes('code')) throw new Error('Validez d\'abord le code reçu.');
      throw new Error(authError(r.error));
    }
    remember();
    if (!r.data.session) { go('login'); setOk('Compte créé. Connectez-vous.'); }
  }

  async function submit(e) {
    e.preventDefault();
    setErr(''); setOk('');
    if (!sb) return setErr('Application non configurée.');
    if (step === 'form' && company.trim().length < 2) return setErr('Saisissez le nom de votre entreprise.');
    if (!telValid(phone)) return setErr('Saisissez un numéro de téléphone valide (ex. 77 123 45 67, ou +224 621 23 45 67 en Guinée).');
    setBusy(true);
    try {
      if (mode === 'login') {
        if (!pwd) throw new Error('Saisissez votre mot de passe.');
        const l = await sb.rpc('login_lookup', { p_company: company.trim(), p_phone: telNorm(phone) });
        if (l.error) throw new Error(/could not find|login_lookup/i.test(l.error.message) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : l.error.message);
        const emails = (l.data || []).map((x) => x.email);
        let done = false;
        for (const em of emails) {
          const r = await sb.auth.signInWithPassword({ email: em, password: pwd });
          if (!r.error) { done = true; break; }
          if (!/invalid login/i.test(r.error.message || '')) throw new Error(authError(r.error));
        }
        if (!done) {
          throw new Error(emails.length
            ? 'Mot de passe incorrect.'
            : 'Aucun compte avec ce numéro dans cette entreprise. Vérifiez le nom de l\'entreprise et le numéro. Si vous vous connectiez avant avec un email ou un identifiant, touchez « Ancien compte ».');
        }
        remember();
      } else if (mode === 'signup') {
        if (step === 'form') {
          if (!strong(pwd)) throw new Error('Pour votre sécurité : au moins 8 caractères, avec des lettres et des chiffres.');
          if (!accept) throw new Error("Acceptez les conditions d'utilisation pour créer votre compte.");
          // l'entreprise existe déjà ? c'est sûrement un ancien compte : ne pas en créer un 2e
          if (dupOk !== company.trim()) {
            const t = await sb.rpc('company_taken', { p_company: company.trim() });
            if (!t.error && t.data) {
              setDupOk(company.trim());
              throw new Error('« ' + company.trim() + ' » a déjà un compte Yaltris. Si c\'est votre entreprise, ne créez pas de nouveau compte : touchez « Se connecter » puis « Ancien compte (email ou identifiant) », ou écrivez-nous sur WhatsApp au 78 229 48 01. Si c\'est une autre entreprise du même nom, touchez à nouveau « Créer mon compte ».');
            }
          }
          const s = await requestSmsCode(sb, phone, 'signup', ch);
          if (s.sent) { setStep('code'); setOk(sentMsg(ch, phone)); }
          else await doSignup();
        } else {
          if (!/^\d{6}$/.test(code.trim())) throw new Error('Saisissez le code à 6 chiffres reçu.');
          const v = await sb.rpc('check_signup_code', { p_phone: telNorm(phone), p_code: code.trim() });
          if (v.error) throw new Error(v.error.message);
          if (!v.data) throw new Error('Code incorrect.');
          await doSignup();
        }
      } else if (mode === 'forgot') {
        if (step === 'form') {
          const s = await requestSmsCode(sb, phone, 'reset', ch);
          if (s.sent) { setStep('code'); setOk(sentMsg(ch, phone)); }
          else setOk("Chef d'entreprise : écrivez-nous sur WhatsApp au 78 229 48 01, nous vous donnerons un mot de passe provisoire. Collaborateur : demandez un nouveau mot de passe à votre chef d'entreprise.");
        } else {
          if (!/^\d{6}$/.test(code.trim())) throw new Error('Saisissez le code à 6 chiffres reçu.');
          if (!strong(pwd)) throw new Error('Nouveau mot de passe : au moins 8 caractères, avec des lettres et des chiffres.');
          const v = await sb.rpc('reset_password_sms', { p_company: company.trim(), p_phone: telNorm(phone), p_code: code.trim(), p_password: pwd });
          if (v.error) throw new Error(v.error.message);
          if (v.data && v.data.error) throw new Error(v.data.error);
          go('login');
          setPwd('');
          setOk('Mot de passe changé ✓ Connectez-vous.');
        }
      }
    } catch (x) {
      setErr((x && x.message) || 'Erreur');
    }
    setBusy(false);
  }

  const title = mode === 'signup' ? 'Créer le compte de votre entreprise' : mode === 'forgot' ? 'Mot de passe oublié' : 'Connexion';
  const btn = step === 'code' ? (mode === 'forgot' ? 'Changer mon mot de passe' : 'Valider le code')
    : mode === 'signup' ? 'Créer mon compte' : mode === 'forgot' ? 'Recevoir un code' : 'Se connecter';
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
      {mode === 'old' ? (
        <div className="login-card"><OldLogin onBack={() => go('login')} /></div>
      ) : (
      <form className="login-card" onSubmit={submit} noValidate>
        <h2>{title}</h2>
        {mode === 'signup' && step === 'form' && (
          <div className="field activity-pick">
            <span className="label">Ce que je vends</span>
            <div className="act-opts" role="radiogroup" aria-label="Ce que je vends">
              {[
                ['products', 'box', 'Des produits', 'Caisse, stock, catalogue'],
                ['services', 'calendar', 'Des prestations', 'Coiffure, beauté, soins… avec agenda'],
                ['both', 'tag', 'Les deux', 'Produits et prestations'],
              ].map(([id, ico, label, sub]) => (
                <button key={id} type="button" role="radio" aria-checked={activity === id} className={'act-opt' + (activity === id ? ' on' : '')} onClick={() => setActivity(id)}>
                  <Icon name={ico} size={20} />
                  <b>{label}</b>
                  <small>{sub}</small>
                </button>
              ))}
            </div>
            <small className="muted">Vous pourrez le changer plus tard dans les Réglages.</small>
          </div>
        )}
        <Field label="Nom de l'entreprise">
          <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Ex. Madeyla Boutique" autoComplete="organization" disabled={step === 'code'} />
        </Field>
        <Field label="Numéro de téléphone">
          <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="77 123 45 67" autoComplete="tel" disabled={step === 'code'} />
        </Field>
        {step === 'form' && mode !== 'login' && <ChannelPick channels={channels} value={ch} onChange={setChannel} />}
        {step === 'code' && (
          <Field label="Code reçu">
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6 chiffres" autoFocus />
          </Field>
        )}
        {(mode === 'login' || (mode === 'signup' && step === 'form') || (mode === 'forgot' && step === 'code')) && (
          <Field label={mode === 'forgot' ? 'Nouveau mot de passe' : 'Mot de passe'}>
            <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder={mode === 'login' ? 'Votre mot de passe' : '8 caractères, lettres et chiffres'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            {mode !== 'login' && (
              <div className="pwd-rules" aria-live="polite" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', marginTop: 8, fontSize: 13, color: '#6b6880' }}>
                {[[pwd.length >= 8, '8 caractères'], [/[a-zA-Z]/.test(pwd), 'des lettres'], [/[0-9]/.test(pwd), 'des chiffres']].map(([good, label]) => (
                  <span key={label} className={good ? 'ok' : ''} style={good ? { color: '#15803d', fontWeight: 600 } : undefined}>{good ? '✓' : '•'} {label}</span>
                ))}
              </div>
            )}
          </Field>
        )}
        {mode === 'signup' && step === 'form' && (
          <div className="okmsg">Vous utilisiez déjà Yaltris ? Ne créez pas de nouveau compte : touchez « Se connecter » puis « Ancien compte ».</div>
        )}
        {mode === 'signup' && step === 'form' && (
          <label className="check">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>J'accepte les <a href="./conditions.html" target="_blank" rel="noopener">conditions d'utilisation</a> et la{' '}
              <a href="./confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>.</span>
          </label>
        )}
        <div ref={msgRef}>
          <ErrorText>{err}</ErrorText>
        </div>
        {lostMsg && !ok && mode === 'login' && <div className="okmsg">Votre connexion a été interrompue. Reconnectez-vous. Astuce : ouvrez Yaltris depuis Safari ou Chrome (ou l'icône sur votre écran d'accueil), pas depuis un lien dans Gmail.</div>}
        {ok && <div className="okmsg">{ok}</div>}
        <Button variant="primary" block icon={mode === 'signup' ? 'userplus' : 'login'} busy={busy} type="submit">{btn}</Button>
        {step === 'code' && <button type="button" className="link muted" onClick={() => { setStep('form'); setCode(''); setOk(''); }}>Changer de numéro ou renvoyer le code</button>}
        {mode === 'login' ? (
          <>
            <button type="button" className="link" onClick={() => go('signup')}>Créer le compte de mon entreprise</button>
            <button type="button" className="link muted" onClick={() => go('forgot')}>Mot de passe oublié</button>
            <button type="button" className="link muted" onClick={() => go('old')}>Ancien compte (email ou identifiant)</button>
            <p className="muted small center">Collaborateur : saisissez le nom de votre entreprise, votre numéro et le mot de passe donné par votre chef d'entreprise.</p>
          </>
        ) : (
          <button type="button" className="link" onClick={() => go('login')}>Se connecter</button>
        )}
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

// Ajout (anciens comptes), validation ou changement du numéro, avec le nom de l'entreprise
export function PhoneForm({ info, onDone, inSettings }) {
  const owner = !info || info.owner !== false;
  const [company, setCompany] = useState((info && info.company) || '');
  const [phone, setPhone] = useState((info && info.phone) || lsGet('yak_last_phone'));
  const [step, setStep] = useState('form');
  const [code, setCode] = useState('');
  const channels = useChannels();
  const [channel, setChannel] = useState('');
  const ch = channel || defaultChannel(channels);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (info && info.company && !company) setCompany(info.company); }, [info]); // eslint-disable-line react-hooks/exhaustive-deps
  async function link(c) {
    const v = await sb.rpc('link_my_phone', { p_phone: telNorm(phone), p_code: c || null, p_company: owner ? company.trim() : null });
    if (v.error) throw new Error(/could not find|link_my_phone/i.test(v.error.message) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : v.error.message);
    if (v.data && v.data.error) throw new Error(v.data.error);
    lsSet('yak_last_phone', phone.trim());
    if (company.trim()) lsSet('yak_last_company', company.trim());
    const r = await sb.auth.refreshSession();
    onDone(r.data && r.data.session, v.data);
  }
  async function submit(e) {
    if (e) e.preventDefault();
    setErr('');
    if (owner && company.trim().length < 2) return setErr('Saisissez le nom de votre entreprise.');
    if (!telValid(phone)) return setErr('Saisissez un numéro de téléphone valide (ex. 77 123 45 67, ou +224 621 23 45 67 en Guinée).');
    setBusy(true);
    try {
      if (step === 'form') {
        const s = await requestSmsCode(sb, phone, 'link', ch);
        if (s.sent) { setStep('code'); setOk(sentMsg(ch, phone)); }
        else await link(null);
      } else {
        if (!/^\d{6}$/.test(code.trim())) throw new Error('Saisissez le code à 6 chiffres reçu.');
        await link(code.trim());
      }
    } catch (x) {
      setErr((x && x.message) || 'Erreur');
    }
    setBusy(false);
  }
  const Wrap = inSettings ? 'div' : 'form';
  return (
    <Wrap className={inSettings ? 'sub-form stack' : 'login-card'} onSubmit={inSettings ? undefined : submit} noValidate>
      {!inSettings && <h2>{info && info.phone ? 'Validez votre numéro de téléphone' : 'Ajoutez votre numéro de téléphone'}</h2>}
      {!inSettings && !(info && info.phone) && <p className="muted small">Nouveau : on se connecte maintenant à Yaltris avec le <b>nom de son entreprise</b>, son <b>numéro de téléphone</b> et son mot de passe habituel.</p>}
      <Field label="Nom de l'entreprise">
        <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Ex. Madeyla Boutique" autoComplete="organization" disabled={!owner || step === 'code'} />
      </Field>
      <Field label={inSettings ? 'Nouveau numéro de téléphone' : 'Votre numéro de téléphone'}>
        <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="77 123 45 67" autoComplete="tel" disabled={step === 'code'} />
      </Field>
      {step === 'form' && <ChannelPick channels={channels} value={ch} onChange={setChannel} />}
      {step === 'code' && (
        <Field label="Code reçu">
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6 chiffres" autoFocus />
        </Field>
      )}
      <ErrorText>{err}</ErrorText>
      {ok && <div className="okmsg">{ok}</div>}
      <Button variant="primary" block icon="check" busy={busy} type={inSettings ? 'button' : 'submit'} onClick={inSettings ? submit : undefined}>
        {step === 'code' ? 'Valider le code' : (channels.sms || channels.whatsapp) ? 'Recevoir le code' : 'Enregistrer mon numéro'}
      </Button>
      {step === 'code' && <button type="button" className="link muted" onClick={() => { setStep('form'); setCode(''); setOk(''); }}>Changer de numéro ou renvoyer le code</button>}
      {!inSettings && <button type="button" className="link muted" onClick={() => sb.auth.signOut()}>Se déconnecter</button>}
    </Wrap>
  );
}

export function AddPhoneScreen({ info, onDone }) {
  return (
    <div className="login">
      <div className="login-brand">
        <img src="./icon.svg" alt="" width="56" height="56" />
        <h1 data-notr>Yaltris</h1>
        <div className="by-madeyla" data-notr>by Madeyla</div>
      </div>
      <PhoneForm info={info} onDone={onDone} />
    </div>
  );
}

export function NewPasswordSheet({ onDone, forced }) {
  const [pwd, setPwd] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    if (pwd.length < 8 || !/[0-9]/.test(pwd) || !/[a-zA-Z]/.test(pwd)) return setErr('Au moins 8 caractères, avec des lettres et des chiffres.');
    setBusy(true);
    const r = await sb.auth.updateUser(forced ? { password: pwd, data: { must_change: false } } : { password: pwd });
    setBusy(false);
    if (r.error) return setErr(authError(r.error));
    onDone(true);
  }
  return (
    <div className="sheet-back">
      <form className="sheet" onSubmit={save}>
        <div className="sheet-head"><h3>{forced ? 'Choisissez votre mot de passe' : 'Nouveau mot de passe'}</h3></div>
        <div className="sheet-body">
          {forced && <p className="muted small">Votre mot de passe est provisoire. Choisissez-en un nouveau, que vous seul connaissez.</p>}
          <Field label="Choisissez un nouveau mot de passe">
            <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" autoFocus />
          </Field>
          <ErrorText>{err}</ErrorText>
          <Button variant="primary" block icon="save" busy={busy} type="submit">Enregistrer</Button>
          {forced && <button type="button" className="link muted" onClick={() => sb.auth.signOut()}>Se déconnecter</button>}
        </div>
      </form>
    </div>
  );
}
