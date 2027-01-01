import { useEffect, useRef, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { sb } from '../lib/supabase.js';
import { DEFAULT_MESSAGES, errMsg, fmt, fmtIso, fmtTime, messageTemplate, plural, waLink } from '../lib/format.js';
import { exportProducts, exportSales } from '../lib/exports.js';
import { saveContacts } from '../lib/contacts.js';
import { GROUP_FALLBACK, useGroupTemplates } from '../lib/groupMessages.js';
import { TrashList } from '../components/Trash.jsx';
import { fmtTel, isTelEmail } from '../lib/phone.js';
import { PhoneForm } from './Login.jsx';
import { Purchases } from './Purchases.jsx';
import { Agenda } from './Agenda.jsx';
import { UpdateButton } from '../components/AppBanners.jsx';
import { GOLD_PRICE, PAY_NUMBER, PREMIUM_PRICE, PRO_EMAIL, PRO_PRICE, PRO_WHATSAPP, isPremium, planInfo, promoName, promoPrice, waveLink, PLAN_DURATIONS, durationLabel } from '../lib/plans.js';
import { Button, ErrorText, Field, Icon, PasswordInput, Segmented, Sheet, useToast, SaveButton } from '../components/ui.jsx';
import { GuidesFlow, GuidesList, TabGuide, WelcomeGuides } from '../components/Guides.jsx';
import { ReceiptSheet } from '../components/ReceiptSheet.jsx';
import { LangPicker } from '../components/LangPicker.jsx';
import { langInfo } from '../lib/i18n.js';
import { Sell } from './Sell.jsx';
import { Summary } from './Summary.jsx';
import { Clients, useClientAlerts } from './Clients.jsx';
import { Products } from './Products.jsx';
import { Admin, AdminWatcher } from './Admin.jsx';
import { Team } from './Summary.jsx';
import { FeedbackChat } from '../components/FeedbackChat.jsx';
import { renameProfileByEmail } from '../lib/profiles.js';
import { pushLayer, startBackStack, useBackLayer } from '../lib/backstack.js';
import {
  NOTIF_CATS, askPermission, dailyReminders, futureReminders, getPrefs, notifPermission, notifSupported, notify, registerPeriodic, saveSnapshot, setPrefs,
} from '../lib/notify.js';
import { syncPush } from '../lib/push.js';

// Premium : logo, NINEA, RCCM et signature pour les factures (modifiables par le chef)
function imageForPdf(file, max) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Image illisible : choisissez une photo JPG ou PNG.'));
      img.onload = () => {
        const r = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * r));
        c.height = Math.max(1, Math.round(img.height * r));
        const ctx = c.getContext('2d');
        const png = /png/i.test(file.type);
        if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
function BrandSettings({ onPlan }) {
  const { shop, actions } = useShop();
  const toast = useToast();
  const premium = isPremium(shop);
  const [f, setF] = useState({ logo: (shop && shop.logo) || '', signature: (shop && shop.signature) || '', ninea: (shop && shop.ninea) || '', rccm: (shop && shop.rccm) || '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = (key, max) => async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setErr('');
    try {
      let d = await imageForPdf(file, max);
      if (d.length > 380000) d = await imageForPdf(new File([await (await fetch(d)).blob()], 'x.jpg', { type: 'image/jpeg' }), Math.round(max * 0.7));
      setF((v) => ({ ...v, [key]: d }));
    } catch (x) { setErr((x && x.message) || 'Image illisible.'); }
  };
  async function save() {
    setBusy(true); setErr('');
    try {
      await actions.updateShop({ logo: f.logo || null, signature: f.signature || null, ninea: f.ninea.trim() || null, rccm: f.rccm.trim() || null });
      toast('Informations de facture enregistrées ✓');
    } catch (x) {
      setErr(/column|logo|ninea/i.test(String(x && x.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(x));
    }
    setBusy(false);
  }
  if (!premium) {
    return (
      <div className="stack">
        <p>Avec <b>Premium</b>, transformez vos reçus en <b>vraies factures</b> : votre logo, votre NINEA, votre RCCM et votre signature, avec un numéro de facture (FAC-2027-0001).</p>
        <p className="muted small">Premium inclut aussi l'onglet Achats : prix d'achat, dépenses et bénéfice de l'entreprise.</p>
        <Button variant="primary" block icon="star" onClick={onPlan}>Passer à Premium</Button>
      </div>
    );
  }
  const imgBox = (key, label, hint, max) => (
    <div className="brand-img">
      <div className="b">{label}</div>
      <div className="muted small">{hint}</div>
      {f[key] ? <img src={f[key]} alt={label} /> : <div className="brand-empty muted small">Aucune image</div>}
      <div className="row wrap">
        <label className="btn small"><Icon name="upload" size={16} /> {f[key] ? 'Changer' : 'Importer'}<input type="file" accept="image/*" hidden onChange={pick(key, max)} /></label>
        {f[key] && <button type="button" className="btn small danger-ghost" onClick={() => setF((v) => ({ ...v, [key]: '' }))}>Retirer</button>}
      </div>
    </div>
  );
  return (
    <div className="stack">
      <p className="muted small">Ces informations apparaissent sur vos factures. Vos collaborateurs les utilisent pour leurs factures, sans pouvoir les modifier.</p>
      {imgBox('logo', 'Logo de l\'entreprise', 'Une image carrée ou en largeur, de préférence sur fond blanc.', 500)}
      <Field label="NINEA"><input value={f.ninea} onChange={(e) => setF({ ...f, ninea: e.target.value })} maxLength={40} placeholder="Ex. 012345678 2G3" /></Field>
      <Field label="RCCM"><input value={f.rccm} onChange={(e) => setF({ ...f, rccm: e.target.value })} maxLength={60} placeholder="Ex. SN-DKR-2026-B-12345" /></Field>
      {imgBox('signature', 'Signature (et cachet)', 'Photographiez votre signature sur une feuille blanche.', 450)}
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block icon="save" busy={busy} onClick={save}>Enregistrer</Button>
    </div>
  );
}

// Invitation à activer les notifications : revient 7 jours après « Plus tard »
const NOTIF_AGAIN_MS = 7 * 864e5;
const askedRecently = (key) => { try { const t = Number(localStorage.getItem(key) || 0); return t > 0 && Date.now() - t < NOTIF_AGAIN_MS; } catch { return true; } };
function NotifAsk() {
  const [mode, setMode] = useState(() => {
    try {
      if (notifSupported()) return notifPermission() === 'default' && !askedRecently('yak-notif-ask') ? 'ask' : null;
      // iPhone sans l'appli installée : la bannière d'installation explique qu'il faut l'installer pour les notifications

    } catch { /* ignoré */ }
    return null;
  });
  if (!mode) return null;
  const close = () => { try { localStorage.setItem('yak-notif-ask', String(Date.now())); } catch { /* ignoré */ } setMode(null); };
  async function yes() {
    const r = await askPermission();
    if (r === 'granted') { setPrefs({ ...getPrefs(), on: true }); window.dispatchEvent(new Event('yak-notif')); await syncPush(sb); notify('messages', 'welcome-push', 'Notifications activées ✓', 'Vous serez prévenu des messages de Yaltris, même appli fermée.', true); }
    close();
  }
  return (
    <div className="notif-ask">
      <Icon name="bell" size={20} />
      <span className="grow small">Recevez les messages de Yaltris et vos alertes, même quand l'appli est fermée.</span>
      <button type="button" className="btn small primary" onClick={yes}>Activer</button>
      <button type="button" className="link small" onClick={close} aria-label="Plus tard">Plus tard</button>
    </div>
  );
}

// Réglages des notifications : une case par onglet
function NotificationSettings() {
  const { isAdmin, me, shop, actions } = useShop();
  const isStaff = me && me.role === 'staff';
  const toast = useToast();
  const [prefs, setP] = useState(getPrefs());
  const [perm, setPerm] = useState(notifPermission());
  const upd = (p) => { setP(p); setPrefs(p); window.dispatchEvent(new Event('yak-notif')); syncPush(sb); };
  async function enable() {
    const r = await askPermission();
    setPerm(r);
    if (r === 'granted') {
      upd({ ...getPrefs(), on: true });
      notify('sale', 'test', 'Notifications activées ✓', 'Yaltris vous préviendra selon vos choix.', true);
    } else if (r === 'denied') toast('Notifications bloquées : autorisez-les dans les réglages du téléphone');
  }
  const ready = perm === 'granted' && prefs.on;
  return (
    <>
      <h4 className="sub">Notifications</h4>
      {!isStaff && shop && shop.sells_services && (
        <div className="notif-list">
          <label className="notif-row">
            <span className="notif-ico"><Icon name="calendar" size={18} /></span>
            <span className="notif-txt"><b>Rappels des rendez-vous la veille</b><small>Chaque soir à 18h, la liste des clientes de demain : un appui par cliente envoie le rappel WhatsApp.</small></span>
            <input type="checkbox" className="switch" checked={!!shop.auto_reminders} onChange={async (e) => {
              const on = e.target.checked;
              try { await actions.updateShop({ auto_reminders: on }); toast(on ? 'Rappels de la veille activés' : 'Rappels de la veille désactivés'); } catch (x) { toast(errMsg(x)); }
            }} aria-label="Rappels des rendez-vous la veille" />
          </label>
        </div>
      )}
      {perm === 'unsupported' ? (
        <p className="muted small">Ce navigateur ne gère pas les notifications. Sur iPhone, ajoutez d'abord Yaltris à l'écran d'accueil (Partager → Sur l'écran d'accueil), puis ouvrez-le depuis l'icône.</p>
      ) : perm === 'denied' ? (
        <p className="premium-note"><Icon name="bell" size={16} /><span>Les notifications sont bloquées pour Yaltris. Ouvrez les <b>réglages du téléphone</b> → Applications → Chrome (ou Yaltris) → Notifications, autorisez-les, puis revenez ici.</span></p>
      ) : !ready ? (
        <Button variant="primary" block icon="bell" onClick={enable}>Activer les notifications</Button>
      ) : (
        <>
          <p className="muted small">Choisissez les notifications à recevoir sur ce téléphone :</p>
          <div className="notif-list">
            {NOTIF_CATS.filter((c) => (!c.admin || isAdmin) && !(c.owner && isStaff)).map((c) => (
              <label className="notif-row" key={c.id}>
                <span className="notif-ico"><Icon name={c.icon} size={18} /></span>
                <span className="notif-txt"><b>{c.label}</b><small>{c.desc}</small></span>
                <input type="checkbox" className="switch" checked={prefs[c.id] !== false} onChange={(e) => upd({ ...prefs, [c.id]: e.target.checked })} />
              </label>
            ))}
          </div>
          <div className="grid2">
            <Button icon="bell" onClick={() => notify('sale', 'test', 'Test Yaltris', 'Les notifications fonctionnent ✓', true)}>Tester</Button>
            <Button variant="danger-ghost" onClick={() => upd({ ...prefs, on: false })}>Tout couper</Button>
          </div>
          <p className="muted small">Vous pouvez aussi les couper toutes dans les réglages du téléphone (Notifications → Yaltris ou Chrome).</p>
        </>
      )}
    </>
  );
}

// Surveille les données et envoie les notifications choisies
function NotifWatcher() {
  const { products, sales, customers, prospects, staff, loaded } = useShop();
  const alerts = useClientAlerts();
  const known = useRef(null);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    const on = () => setBump((n) => n + 1);
    window.addEventListener('yak-notif', on);
    return () => window.removeEventListener('yak-notif', on);
  }, []);
  // Nouvelle vente faite sur un autre téléphone de l'équipe
  useEffect(() => {
    if (!loaded) return;
    const ids = new Set(sales.map((s) => s.id));
    if (known.current) {
      sales.filter((s) => !known.current.has(s.id) && !s.pending && s.status === 'paid').forEach((s) => {
        if (document.visibilityState === 'visible') return;
        const who = s.staff_id ? (staff.find((x) => x.id === s.staff_id) || {}).name : '';
        notify('sale', 'sale-' + s.id, 'Nouvelle vente : ' + fmt(s.total), (s.customer_name || 'Client') + (who ? ' · par ' + who : ''));
      });
    }
    known.current = ids;
  }, [sales, loaded, staff]);
  // Rappels du jour + rappels datés pour quand l'appli est fermée
  useEffect(() => {
    if (!loaded || notifPermission() !== 'granted' || !getPrefs().on) return undefined;
    const run = () => {
      dailyReminders({ products, sales, customers, prospects, stats: alerts.stats }).forEach((r) => notify(r.cat, r.key, r.title, r.body));
      saveSnapshot(futureReminders({ customers, prospects, sales })).then(() => {
        if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'yak-check-reminders' });
      });
    };
    const t0 = setTimeout(run, 3000);
    const t = setInterval(run, 10 * 60 * 1000);
    registerPeriodic();
    return () => { clearTimeout(t0); clearInterval(t); };
  }, [loaded, products, sales, customers, prospects, alerts, bump]);
  return null;
}

// « Ce que je vends » : produits seulement, prestations seulement, ou les deux
export const activityOf = (shop) => (!shop || !shop.sells_services ? 'products' : shop.services_only ? 'services' : 'both');
const ACTIVITY_HELP = {
  products: 'Produits seulement : caisse, stock et catalogue de produits',
  services: 'Prestations seulement (coiffure, beauté, soins…) : agenda de rendez-vous, sans onglet Ventes',
  both: 'Produits et prestations, avec un agenda de rendez-vous',
};
const TABS = [
  { id: 'sale', label: 'Ventes', icon: 'sale' },
  { id: 'products', label: 'Produits', icon: 'box' },
  { id: 'clients', label: 'Clients', icon: 'users' },
  { id: 'sales', label: 'Synthèse', icon: 'chart' },
];
const SYNC = {
  ok: { label: 'Enregistré en ligne', cls: 'ok' },
  syncing: { label: 'Synchronisation…', cls: 'busy' },
  offline: { label: 'Hors ligne', cls: 'warn' },
  error: { label: 'Erreur de synchronisation', cls: 'bad' },
};

function slugify(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

function VitrineSettings() {
  const { shop, actions } = useShop();
  const premium = isPremium(shop);
  const toast = useToast();
  const [on, setOn] = useState(!!(shop && shop.vitrine));
  const [slug, setSlug] = useState((shop && shop.slug) || slugify(shop && shop.company));
  const [message, setMessage] = useState((shop && shop.vitrine_message) || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const link = window.location.origin + window.location.pathname + '?b=' + slug;
  const saved = shop && shop.vitrine && shop.slug === slug;

  async function save() {
    const s = slugify(slug);
    setSlug(s);
    if (on && s.length < 3) return setErr('Le lien doit contenir au moins 3 lettres ou chiffres.');
    setBusy(true);
    setErr('');
    try {
      await actions.updateShop({ vitrine: on, slug: s || null, vitrine_message: message.trim().slice(0, 300) });
      toast(on ? 'Vitrine en ligne' : 'Vitrine fermée');
    } catch (e) {
      const m = errMsg(e);
      setErr(/duplicate|unique|slug_uniq/i.test(m) ? 'Ce lien est déjà pris par une autre boutique. Choisissez-en un autre.'
        : /column|schema cache/i.test(m) ? "La vitrine n'est pas encore activée sur le serveur (mise à jour SQL à faire)." : m);
    }
    setBusy(false);
  }
  async function share() {
    const text = 'Découvrez ' + ((shop && shop.company) || 'ma boutique') + ' : ' + link;
    if (navigator.share) {
      try { await navigator.share({ title: (shop && shop.company) || 'Yaltris', text, url: link }); return; } catch { /* annulé */ }
    }
    try {
      await navigator.clipboard.writeText(link);
      toast('Lien copié');
    } catch {
      window.prompt('Copiez ce lien :', link);
    }
  }
  return (
    <>
      <h4 className="sub">Ma vitrine en ligne</h4>
      {!premium ? (
        <>
          <p className="premium-note"><Icon name="lock" size={16} /><span>La vitrine publique s'ouvre avec l'abonnement <b>Premium</b> ({fmt(PREMIUM_PRICE)} par mois), une fois le paiement reçu. Choisissez Premium dans « Mon abonnement » ci-dessus.</span></p>
          <p className="muted small">Une page publique à partager (WhatsApp, Instagram, TikTok) : vos clients voient vos produits et vous envoient leur commande sur WhatsApp.</p>
        </>
      ) : (<>
      <div className="m-note">
        <b>Vos produits sont aussi sur Yaltris Market</b>
        <span>Yaltris Market réunit toutes les boutiques Premium. Les clientes y commandent en ligne et paient à la réception ; vous recevez une notification et la commande arrive dans Clients › Commandes.</span>
        <span>Pour bien apparaître : ajoutez votre <b>logo</b> (carte Factures, plus haut), une <b>photo</b> et une <b>catégorie</b> à chaque produit.</span>
        <a className="btn small" href={window.location.origin + window.location.pathname + '?market'} target="_blank" rel="noopener noreferrer"><Icon name="store" size={16} /> Voir Yaltris Market</a>
      </div>
      <p className="muted small">Votre vitrine à vous : une page publique à partager (WhatsApp, Instagram, TikTok) : vos clients voient vos produits et vous envoient leur commande sur WhatsApp. Elles ne voient ni vos ventes, ni vos clients, ni vos stocks exacts.</p>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
        <span><b>Ouvrir ma vitrine</b> au public</span>
      </label>
      <Field label="Adresse de la vitrine">
        <div className="slug-input"><span>?b=</span><input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="ma-boutique" /></div>
      </Field>
      <Field label="Message d'accueil (affiché en haut de la vitrine)">
        <textarea rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Ex. Nouvelle collection disponible ! Livraison partout à Dakar." />
      </Field>
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block icon="store" busy={busy} onClick={save}>Enregistrer la vitrine</Button>
      {saved && (
        <div className="vitrine-link">
          <span data-notr>{link}</span>
          <div className="grid2">
            <Button icon="link" onClick={share}>Partager</Button>
            <a className="btn" href={link} target="_blank" rel="noopener noreferrer"><Icon name="store" size={18} /> Voir</a>
          </div>
        </div>
      )}
      </>)}
    </>
  );
}

function AccountSettings({ onEditShop }) {
  const { me } = useShop();
  const isStaff = me && me.role === 'staff';
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [cur, setCur] = useState('');
  const [pwd, setPwd] = useState('');
  const [open, setOpen] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [phoneInfo, setPhoneInfo] = useState(null);
  useEffect(() => {
    sb.auth.getUser().then(({ data }) => setEmail((data && data.user && data.user.email) || '')).catch(() => {});
    sb.rpc('my_phone').then(({ data }) => { if (data) setPhoneInfo(data); }).catch(() => {});
  }, []);

  async function changeEmail() {
    const e = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return setErr('Saisissez une adresse email valide.');
    setBusy(true);
    setErr('');
    const { error } = await sb.auth.updateUser({ email: e }, { emailRedirectTo: window.location.origin + window.location.pathname });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    setNewEmail('');
    setOpen('');
    toast('Email de confirmation envoyé : ouvrez-le pour valider la nouvelle adresse');
  }
  async function changePassword() {
    if (!cur) return setErr('Saisissez votre mot de passe actuel.');
    if (pwd.length < 8 || !/[a-zA-Z]/.test(pwd) || !/\d/.test(pwd)) return setErr('Au moins 8 caractères, avec des lettres et des chiffres.');
    setBusy(true);
    setErr('');
    const check = await sb.auth.signInWithPassword({ email, password: cur });
    if (check.error) {
      setBusy(false);
      return setErr('Mot de passe actuel incorrect.');
    }
    const { error } = await sb.auth.updateUser({ password: pwd });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    setCur('');
    setPwd('');
    setOpen('');
    toast('Mot de passe modifié');
  }
  return (
    <div className="account">
      <div className="account-email"><Icon name={isTelEmail(email) ? 'phone' : isStaff ? 'user' : 'mail'} size={16} /> <span data-notr>{(isStaff ? me.staffName + ' · ' : '') + (isTelEmail(email) ? fmtTel(email) : isStaff ? email.split('@')[0] : email)}</span></div>
      {isTelEmail(email) && phoneInfo && (
        <div className="muted small">
          {phoneInfo.company ? <span data-notr>{phoneInfo.company}</span> : null}
          {phoneInfo.company && !isStaff && onEditShop ? <> <button type="button" className="link small" onClick={onEditShop}>Modifier</button></> : null}
          {phoneInfo.company ? ' · ' : ''}{phoneInfo.verified ? 'Numéro vérifié ✓' : 'Numéro pas encore vérifié'}
        </div>
      )}
      <div className="grid2">
        <Button small icon="phone" onClick={() => { setOpen(open === 'phone' ? '' : 'phone'); setErr(''); }}>{phoneInfo && phoneInfo.phone && !phoneInfo.verified ? 'Vérifier / changer' : 'Numéro'}</Button>
        <Button small icon="key" onClick={() => { setOpen(open === 'pwd' ? '' : 'pwd'); setErr(''); }}>Mot de passe</Button>
      </div>
      <UpdateButton />
      {open === 'phone' && (
        <PhoneForm inSettings info={phoneInfo} onDone={(sess, r) => {
          if (sess && sess.user) setEmail(sess.user.email);
          if (r) setPhoneInfo((p) => ({ ...(p || {}), phone: r.phone, verified: r.verified }));
          setOpen('');
          toast(r && r.verified ? 'Numéro vérifié et enregistré ✓' : 'Numéro enregistré ✓');
        }} />
      )}
      {open === 'email' && (
        <div className="sub-form stack">
          <Field label="Nouvelle adresse email"><input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="nouvelle@adresse.com" autoComplete="email" /></Field>
          <p className="muted small">Un lien de confirmation sera envoyé. Le changement ne s'applique qu'après avoir cliqué sur ce lien.</p>
          <Button variant="primary" block icon="save" busy={busy} onClick={changeEmail}>Enregistrer le nouvel email</Button>
        </div>
      )}
      {open === 'pwd' && (
        <div className="sub-form stack">
          <Field label="Mot de passe actuel"><PasswordInput value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
          <Field label="Nouveau mot de passe"><PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" placeholder="8 caractères, lettres et chiffres" /></Field>
          <Button variant="primary" block icon="save" busy={busy} onClick={changePassword}>Enregistrer le mot de passe</Button>
        </div>
      )}
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

function PlanCard() {
  const { me } = useShop();
  return me && me.role === 'staff' ? null : <PlanCardOwner />;
}

function PlanCardOwner() {
  const { shop } = useShop();
  const info = planInfo(shop);
  const [code, setCode] = useState('');
  const promo = promoPrice(code);
  const proPrice = promo || PRO_PRICE;
  const [proMonths, setProMonths] = useState(1);
  const [premMonths, setPremMonths] = useState(1);
  const proTotal = proPrice * proMonths;
  const premTotal = PREMIUM_PRICE * premMonths;
  const ask = (name, price, months) => 'Bonjour, je souhaite l\'abonnement ' + name + ' Yaltris by Madeyla pour ' + durationLabel(months) + ' (' + fmt(price * months)
    + (months > 1 ? ', soit ' + fmt(price) + ' par mois' : '')
    + (name === 'Pro' && promo ? ', code promo ' + promoName(code) : '') + '). Boutique : ' + ((shop && shop.company) || '')
    + '. Voici la capture de mon paiement.';
  const link = (name, price, months) => (PRO_WHATSAPP
    ? waLink(PRO_WHATSAPP, ask(name, price, months))
    : 'mailto:' + PRO_EMAIL + '?subject=' + encodeURIComponent('Abonnement ' + name) + '&body=' + encodeURIComponent(ask(name, price, months)));
  const durSelect = (value, set, price, label) => (
    <label className="plan-dur">
      <span>Durée</span>
      <select value={value} onChange={(e) => set(Number(e.target.value))} aria-label={'Durée ' + label}>
        {PLAN_DURATIONS.map((m) => <option key={m} value={m}>{durationLabel(m)} : {fmt(price * m)}</option>)}
      </select>
    </label>
  );
  const status = !info.active
    ? (info.plan === 'trial' ? 'Votre essai gratuit est terminé' : 'Votre abonnement est terminé')
    : info.plan === 'trial'
      ? 'Essai gratuit : ' + plural(info.daysLeft, 'jour restant', 'jours restants')
      : 'Abonnement ' + info.label + (info.until ? " jusqu'au " + fmtIso(info.until) : '');
  return (
    <div className={'plan-card' + (info.active ? '' : ' expired')}>
      <div className="plan-head">
        <span className={'plan-badge ' + info.plan}>{info.plan === 'trial' ? 'ESSAI' : info.label.toUpperCase()}</span>
        <span>{status}</span>
      </div>
      <div className={'plan-box' + (info.plan === 'pro' && info.active ? ' current' : '')}>
        <div className="plan-name"><Icon name="star" size={18} /> Pro</div>
        <ul className="plan-list">
          <li><Icon name="check" size={16} /> Ventes, produits et clients illimités</li>
          <li><Icon name="check" size={16} /> Toute l'équipe</li>
          <li><Icon name="check" size={16} /> Exports Excel des ventes et du stock</li>
        </ul>
        <div className="plan-price">
          {promo && <s>{fmt(PRO_PRICE)}</s>}
          <strong>{fmt(proPrice)}</strong><span>par mois</span>
        </div>
        <div className="promo-row">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code promo" aria-label="Code promo" autoCapitalize="characters" />
          {code.trim() && (promo ? <span className="ok b">Code appliqué ✓</span> : <span className="muted small">Code inconnu</span>)}
        </div>
        {durSelect(proMonths, setProMonths, proPrice, 'Pro')}
        <a className="btn primary block wave-btn" href={waveLink(proTotal)} target="_blank" rel="noopener noreferrer" onClick={() => markWave('pro', proTotal, promo ? promoName(code) : '', proMonths)}><Icon name="phone" size={18} /> Payer {fmt(proTotal)} avec Wave</a>
        <a className="btn block" href={link('Pro', proPrice, proMonths)} target="_blank" rel="noopener noreferrer"><Icon name="star" size={18} /> Envoyer la capture : Pro</a>
      </div>
      <div className={'plan-box premium' + (info.plan === 'premium' && info.active ? ' current' : '')}>
        <div className="plan-name"><Icon name="store" size={18} /> Premium</div>
        <ul className="plan-list">
          <li><Icon name="check" size={16} /> Tout le forfait Pro</li>
          <li><Icon name="check" size={16} /> Votre boutique visible en public : vitrine en ligne avec commandes WhatsApp</li>
          <li><Icon name="check" size={16} /> Vraies factures avec votre logo, NINEA, RCCM et signature</li>
          <li><Icon name="check" size={16} /> Onglet Achats : prix d'achat, dépenses et bénéfice de l'entreprise</li>
        </ul>
        <div className="plan-price"><strong>{fmt(PREMIUM_PRICE)}</strong><span>par mois</span></div>
        {durSelect(premMonths, setPremMonths, PREMIUM_PRICE, 'Premium')}
        <a className="btn primary block wave-btn" href={waveLink(premTotal)} target="_blank" rel="noopener noreferrer" onClick={() => markWave('premium', premTotal, '', premMonths)}><Icon name="phone" size={18} /> Payer {fmt(premTotal)} avec Wave</a>
        <a className="btn block" href={link('Premium', PREMIUM_PRICE, premMonths)} target="_blank" rel="noopener noreferrer"><Icon name="store" size={18} /> Envoyer la capture : Premium</a>
      </div>
      <div className="plan-box gold">
        <div className="plan-name"><Icon name="star" size={18} /> Gold <span className="soon-pill">Bientôt disponible</span></div>
        <ul className="plan-list">
          <li><Icon name="check" size={16} /> Tout le forfait Premium</li>
          <li><Icon name="check" size={16} /> Jusqu'à 3 boutiques sur le même compte, chacune avec son stock et ses clients</li>
          <li><Icon name="check" size={16} /> Un même panier avec des produits de plusieurs boutiques</li>
          <li><Icon name="check" size={16} /> Collaborateurs partagés : vous choisissez leurs boutiques</li>
          <li><Icon name="check" size={16} /> Vue d'ensemble des ventes et du bénéfice de toutes vos boutiques</li>
        </ul>
        <div className="plan-price"><strong>{fmt(GOLD_PRICE)}</strong><span>par mois</span></div>
        <a className="btn block" href={waLink(PRO_WHATSAPP, 'Bonjour, je suis intéressé(e) par l\'abonnement Gold Yaltris (plusieurs boutiques, ' + fmt(GOLD_PRICE) + ' par mois). Boutique : ' + ((shop && shop.company) || '') + '. Prévenez-moi dès qu\'il sera disponible.')} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} /> Je suis intéressé(e)</a>
        <p className="muted small">Pas encore payable : nous vous prévenons dès son lancement.</p>
      </div>
      <div className="pay-how">
        <b><Icon name="phone" size={16} /> Comment payer</b>
        <ol>
          <li>Appuyez sur « Payer avec Wave » : le paiement à Madeyla s'ouvre avec le bon montant. (Orange Money : envoyez au <b data-notr>{PAY_NUMBER}</b>.)</li>
          <li>Revenez dans Yaltris : l'appli vous demande « Avez-vous payé ? ». Répondez Oui.</li>
          <li>Votre abonnement est activé dès vérification du paiement. (Vous pouvez aussi envoyer la capture sur WhatsApp.)</li>
        </ol>
        <p className="muted small">Vos données restent toujours enregistrées.</p>
      </div>
    </div>
  );
}

// Au retour de Wave : « Avez-vous payé ? »
const WAVE_KEY = 'yak-wave-pending';
function markWave(plan, amount, promo, months) {
  try { localStorage.setItem(WAVE_KEY, JSON.stringify({ plan, amount, promo, months: months || 1, at: Date.now() })); } catch { /* ignoré */ }
}
function WavePrompt() {
  const { actions } = useShop();
  const toast = useToast();
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const p = JSON.parse(localStorage.getItem(WAVE_KEY) || 'null');
        if (!p) return;
        const age = Date.now() - p.at;
        if (age > 3 * 3600 * 1000) { localStorage.removeItem(WAVE_KEY); return; }
        if (age > 4000) setAsk(p);
      } catch { /* ignoré */ }
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, []);
  if (!ask) return null;
  const close = () => { try { localStorage.removeItem(WAVE_KEY); } catch { /* ignoré */ } setAsk(null); setErr(''); };
  async function yes() {
    setBusy(true); setErr('');
    try {
      await actions.claimPayment(ask.plan, ask.amount, ask.promo, ask.months || 1);
      toast('Merci ! Nous vérifions votre paiement et activons votre abonnement.');
      close();
    } catch (x) {
      setErr(/could not find|claim_payment/i.test(String(x && x.message)) ? 'Mise à jour en cours : envoyez la capture sur WhatsApp au 78 229 48 01.' : errMsg(x));
    }
    setBusy(false);
  }
  return (
    <div className="sheet-back">
      <div className="sheet wave-ask">
        <div className="sheet-head"><h3>Avez-vous payé ?</h3></div>
        <div className="sheet-body">
          <p>Abonnement <b>{ask.plan === 'premium' ? 'Premium' : 'Pro'}</b> {durationLabel(ask.months || 1)} : <b>{fmt(ask.amount)}</b> avec Wave{ask.promo ? ' (code ' + ask.promo + ')' : ''}.</p>
          <p className="muted small">Si vous avez payé, touchez Oui : nous vérifions le paiement puis activons votre abonnement.</p>
          <ErrorText>{err}</ErrorText>
          <div className="grid2">
            <Button onClick={close}>Pas encore</Button>
            <Button variant="primary" icon="check" busy={busy} onClick={yes}>Oui, j'ai payé</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Essai ou abonnement terminé : on garde les données, mais on ne peut plus vendre
function Paywall({ onSettings }) {
  const { shop, me } = useShop();
  const info = planInfo(shop);
  if (me && me.role === 'staff') {
    return (
      <div className="paywall">
        <div className="paywall-icon"><Icon name="lock" size={30} /></div>
        <h2>L'abonnement de la boutique est terminé</h2>
        <p className="muted">Seul le chef d'entreprise peut renouveler l'abonnement. Prévenez-le : dès qu'il aura payé, vous pourrez de nouveau vendre. Toutes les ventes sont gardées.</p>
        <Button block icon="logout" onClick={() => sb.auth.signOut()}>Se déconnecter</Button>
      </div>
    );
  }
  return (
    <div className="paywall">
      <div className="paywall-icon"><Icon name="lock" size={30} /></div>
      <h2>{info.plan === 'trial' ? 'Votre essai gratuit de 7 jours est terminé' : 'Votre abonnement est terminé'}</h2>
      <p className="muted">Choisissez un abonnement pour continuer à vendre. Toutes vos ventes, vos produits et vos clients sont gardés.</p>
      <PlanCard />
      <Button block icon="settings" onClick={onSettings}>Réglages</Button>
    </div>
  );
}

// Message groupé : un message proposé par Yaltris (mis à jour automatiquement) ou le sien
function GroupMessageSettings({ f, setF }) {
  const [tpls] = useGroupTemplates();
  const custom = !!(f.msg_group && f.msg_group.trim());
  const cur = f.msg_group_tpl || (tpls[0] && tpls[0].id);
  const curBody = (tpls.find((t) => t.id === cur) || tpls[0] || { body: GROUP_FALLBACK }).body;
  return (
    <div className="group-msg">
      <h4 className="sub">Message groupé (à tous vos clients)</h4>
      <p className="muted small">
        À envoyer depuis Clients → « Message groupé ». Choisissez un message proposé par Yaltris : il se met à jour tout seul quand nous l'améliorons. Ou écrivez le vôtre, rien que pour votre boutique.
      </p>
      {tpls.map((t) => (
        <label key={t.id} className={'tpl-opt' + (!custom && cur === t.id ? ' on' : '')}>
          <input type="radio" name="grp" checked={!custom && cur === t.id} onChange={() => setF({ ...f, msg_group: '', msg_group_tpl: t.id })} />
          <span><b>{t.title || 'Message proposé'}</b><span className="muted small" data-notr>{t.body}</span></span>
        </label>
      ))}
      <label className={'tpl-opt' + (custom ? ' on' : '')}>
        <input type="radio" name="grp" checked={custom} onChange={() => setF({ ...f, msg_group: f.msg_group || curBody })} />
        <span><b>Mon propre message</b><span className="muted small">Modifiable pour votre boutique uniquement.</span></span>
      </label>
      {custom && <textarea rows={4} value={f.msg_group} onChange={(e) => setF({ ...f, msg_group: e.target.value })} aria-label="Mon message groupé" />}
    </div>
  );
}

function GuidesPage() {
  const { shop } = useShop();
  const [play, setPlay] = useState(null);
  return (
    <>
      <p className="muted">Courtes vidéos lues à voix haute par votre téléphone (montez le son). Elles suivent ce que vous vendez : {activityOf(shop) === 'services' ? 'prestations' : activityOf(shop) === 'both' ? 'produits et prestations' : 'produits'}.</p>
      <GuidesList activity={activityOf(shop)} onPlay={setPlay} />
      {play && <GuidesFlow activity={activityOf(shop)} first={play} onClose={() => setPlay(null)} />}
    </>
  );
}

function Settings({ onClose, unread, startPage, reqCount }) {
  const { shop, sales, products, customers, actions, me } = useShop();
  const isStaff = me && me.role === 'staff';
  const toast = useToast();
  const [f, setF] = useState({
    company: (shop && shop.company) || '',
    phone: (shop && shop.phone) || '',
    address: (shop && shop.address) || '',
    receipt_note: (shop && shop.receipt_note) || '',
    owner_name: (shop && shop.owner_name) || '',
    msg_receipt: messageTemplate(shop, 'msg_receipt'),
    msg_client: messageTemplate(shop, 'msg_client'),
    msg_prospect: messageTemplate(shop, 'msg_prospect'),
    msg_promo: messageTemplate(shop, 'msg_promo'),
    msg_group: (shop && shop.msg_group) || '',
    msg_group_tpl: (shop && shop.msg_group_tpl) || null,
    inactivity_days: String((shop && shop.inactivity_days) || 30),
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const [savedF, setSavedF] = useState(() => JSON.stringify(f));
  // la boutique peut finir de charger après l'ouverture des réglages
  useEffect(() => {
    if (shop && !f.company && shop.company) {
      const nf = { ...f, company: shop.company, phone: f.phone || shop.phone || '', address: f.address || shop.address || '', owner_name: f.owner_name || shop.owner_name || '' };
      setF(nf);
      setSavedF(JSON.stringify(nf));
    }
  }, [shop]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setErr('');
    if (!isStaff && String(f.company || '').trim().length < 2) { setErr("Saisissez le nom de l'entreprise."); return; }
    setBusy(true);
    try {
      await actions.updateShop({ ...f, company: String(f.company || '').trim(), inactivity_days: Number(f.inactivity_days) });
      setSavedF(JSON.stringify(f));
      toast('Informations enregistrées');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  const [page, setPageRaw] = useState(startPage || null);
  const swipe = useRef(null);
  const setPage = setPageRaw;
  const closePage = () => { setPage(null); setErr(''); };
  // Le bouton « retour » du téléphone ramène au menu des Réglages au lieu de tout fermer
  useBackLayer(!!page, closePage);
  const [showMail, setShowMail] = useState(false);
  const [email, setEmail] = useState('');
  const [phoneInfo, setPhoneInfo] = useState(null);
  useEffect(() => {
    sb.auth.getUser().then(({ data }) => setEmail((data && data.user && data.user.email) || '')).catch(() => {});
    sb.rpc('my_phone').then(({ data }) => { if (data) setPhoneInfo(data); }).catch(() => {});
  }, []);
  const info = planInfo(shop);
  const prefs = getPrefs();
  const notifOn = notifPermission() === 'granted' && prefs.on;
  const vitrineState = !isPremium(shop) ? 'Avec Premium' : shop && shop.vitrine ? 'Ouverte' : 'Fermée';
  const planValue = !info.active ? 'Terminé' : info.plan === 'trial' ? 'Essai · ' + plural(info.daysLeft, 'jour', 'jours') : info.label;
  const initials = ((shop && shop.company) || 'Y').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const maskMail = (m) => (m ? m.replace(/^(.)(.*)(@.*)$/, (x, a, b2, c) => a + '•'.repeat(Math.min(6, b2.length)) + c) : '');

  const PAGES = {
    plan: { title: 'Mon abonnement', icon: 'star', color: 'orange' },
    vitrine: { title: 'Ma vitrine en ligne', icon: 'store', color: 'pink' },
    messages: { title: 'Messages WhatsApp', icon: 'chat', color: 'green' },
    notif: { title: 'Notifications', icon: 'bell', color: 'red' },
    alerts: { title: 'Alertes clients', icon: 'clock', color: 'violet' },
    lang: { title: 'Langue', icon: 'globe', color: 'cyan' },
    data: { title: 'Contacts et exports', icon: 'download', color: 'teal' },
    account: { title: 'Mon compte', icon: 'user', color: 'gray' },
    help: { title: 'Aide et confidentialité', icon: 'shield', color: 'indigo' },
    team: { title: 'Équipe et collaborateurs', icon: 'users', color: 'violet' },
    avis: { title: 'Votre avis sur Yaltris', icon: 'star', color: 'pink' },
    trash: { title: 'Corbeille', icon: 'trash', color: 'gray' },
    guides: { title: "Vidéos d'aide", icon: 'video', color: 'pink' },
  };
  const Row = ({ id, value, children }) => (
    <button type="button" className="set-row" onClick={() => setPage(id)}>
      <span className={'set-ico ' + PAGES[id].color}><Icon name={PAGES[id].icon} size={18} /></span>
      <span className="set-label">{children || PAGES[id].title}</span>
      {value != null && <span className="set-value">{value}</span>}
      <span className="set-chev"><Icon name="chevron" size={18} /></span>
    </button>
  );
  const saveBtn = (
    <>
      <ErrorText>{err}</ErrorText>
      <SaveButton saved={savedF === JSON.stringify(f)} busy={busy} onClick={save} />
    </>
  );

  if (page) {
    return (
      <Sheet title={PAGES[page].title} onClose={closePage} noBack>
        <button type="button" className="set-back" onClick={() => { setPage(null); setErr(''); }}><Icon name="back" size={18} /> Réglages</button>
        <div className={'set-page page-' + page} onTouchStart={(e) => { const t = e.touches[0]; swipe.current = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) ? null : { x: t.clientX, y: t.clientY }; }}
          onTouchEnd={(e) => {
            const s0 = swipe.current;
            swipe.current = null;
            if (!s0) return;
            const t = e.changedTouches[0];
            if (t.clientX - s0.x > 70 && Math.abs(t.clientX - s0.x) > Math.abs(t.clientY - s0.y) * 2) { setPage(null); setErr(''); }
          }}>
          {page === 'plan' && <PlanCard />}
          {page === 'vitrine' && <VitrineSettings />}
          {page === 'messages' && (
            <>
              <p className="muted small">
                Ces messages sont proposés quand vous écrivez à un client ; vous pouvez encore les modifier juste avant l'envoi.
                Ces mots sont remplacés automatiquement : <code>{'{cliente}'}</code> <code>{'{boutique}'}</code>{' '}
                <code>{'{recu}'}</code> <code>{'{montant}'}</code> <code>{'{interet}'}</code> <code>{'{zone}'}</code>
              </p>
              <Field label="Envoi du reçu"><textarea rows={3} value={f.msg_receipt} onChange={set('msg_receipt')} /></Field>
              <Field label="Relance d'un client"><textarea rows={3} value={f.msg_client} onChange={set('msg_client')} /></Field>
              <Field label="Relance d'un prospect"><textarea rows={3} value={f.msg_prospect} onChange={set('msg_prospect')} /></Field>
              <Field label="Promotion livraison groupée (par zone)"><textarea rows={3} value={f.msg_promo} onChange={set('msg_promo')} /></Field>
              <GroupMessageSettings f={f} setF={setF} />
              <button type="button" className="link muted" onClick={() => setF({ ...f, ...DEFAULT_MESSAGES, msg_group: '' })}>Revenir aux messages proposés</button>
              {saveBtn}
            </>
          )}
          {page === 'notif' && <NotificationSettings />}
          {page === 'guides' && <GuidesPage />}
          {page === 'team' && <><TabGuide tab="team" activity={activityOf(shop)} /><Team /></>}
          {page === 'avis' && <FeedbackChat kind="avis" />}
          {page === 'alerts' && (
            <>
              <Field label="Alerter quand un client ou un prospect n'a pas donné de nouvelles depuis">
                <select value={f.inactivity_days} onChange={set('inactivity_days')}>
                  <option value="30">30 jours</option>
                  <option value="60">60 jours</option>
                  <option value="90">90 jours</option>
                </select>
              </Field>
              {saveBtn}
            </>
          )}
          {page === 'lang' && <LangPicker />}
          {page === 'trash' && <TrashList onRestored={() => actions.reload && actions.reload()} />}
          {page === 'data' && (
            <>
              <h4 className="sub">Contacts des clients</h4>
              <Button block icon="contact" onClick={async () => {
                const n = await saveContacts(customers, shop && shop.company);
                if (n) toast(n + ' contact(s) prêts : ouvrez le fichier pour les ajouter au téléphone');
                else toast('Aucun client avec un numéro');
              }}>Enregistrer tous les clients dans mon téléphone</Button>
              <h4 className="sub">Exporter vers Excel</h4>
              <div className="grid2">
                <Button icon="download" onClick={() => exportSales(sales, 6)}>Ventes (6 mois)</Button>
                <Button icon="download" onClick={() => exportProducts(products)}>Stock</Button>
              </div>
            </>
          )}
          {page === 'account' && (
            <>
              {!isStaff && (
                <>
                  <h4 className="sub acc-sub">Mes coordonnées</h4>
              <p className="muted small">Ces informations sont affichées sur vos reçus.</p>
              <Field label="Nom de l'entreprise" hint="C'est aussi le nom à saisir pour vous connecter, vous et vos collaborateurs."><input value={f.company} onChange={set('company')} maxLength={80} /></Field>
              <Field label="Votre nom (chef d'entreprise)" hint="Il apparaît comme vendeur sur les reçus de vos ventes."><input value={f.owner_name} onChange={set('owner_name')} placeholder="Ex. Aminata Diallo" autoComplete="name" /></Field>
              <Field label="Téléphone"><input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="Ex. 77 123 45 67" /></Field>
              <Field label="Adresse"><input value={f.address} onChange={set('address')} placeholder="Ex. Marché Sandaga, Dakar" /></Field>
              <Field label="Message en bas du reçu"><input value={f.receipt_note} onChange={set('receipt_note')} /></Field>
              {saveBtn}
                  <h4 className="sub acc-sub">Facture et logo</h4>
                  <BrandSettings onPlan={() => setPage('plan')} />
                  <h4 className="sub acc-sub">Connexion</h4>
                </>
              )}
              <AccountSettings />
              <Button block icon="logout" onClick={() => sb.auth.signOut()}>Se déconnecter</Button>
            </>
          )}
          {page === 'help' && (
            <div className="set-group">
              <a className="set-row" href={waLink(PRO_WHATSAPP, 'Bonjour Madeyla, j\'ai une question sur Yaltris.')} target="_blank" rel="noopener noreferrer">
                <span className="set-ico green"><Icon name="chat" size={18} /></span><span className="set-label">Écrire à Madeyla sur WhatsApp</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href={'mailto:' + PRO_EMAIL}>
                <span className="set-ico blue"><Icon name="mail" size={18} /></span><span className="set-label">{PRO_EMAIL}</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./confidentialite.html" target="_blank" rel="noopener">
                <span className="set-ico indigo"><Icon name="shield" size={18} /></span><span className="set-label">Confidentialité</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./conditions.html" target="_blank" rel="noopener">
                <span className="set-ico gray"><Icon name="check" size={18} /></span><span className="set-label">Conditions d'utilisation</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./remboursement.html" target="_blank" rel="noopener">
                <span className="set-ico gray"><Icon name="check" size={18} /></span><span className="set-label">Abonnement et remboursement</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./cookies.html" target="_blank" rel="noopener">
                <span className="set-ico gray"><Icon name="shield" size={18} /></span><span className="set-label">Cookies et stockage</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./accessibilite.html" target="_blank" rel="noopener">
                <span className="set-ico gray"><Icon name="check" size={18} /></span><span className="set-label">Accessibilité</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./mentions-legales.html" target="_blank" rel="noopener">
                <span className="set-ico gray"><Icon name="check" size={18} /></span><span className="set-label">Mentions légales</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
              <a className="set-row" href="./supprimer-compte.html" target="_blank" rel="noopener">
                <span className="set-ico red"><Icon name="trash" size={18} /></span><span className="set-label">Supprimer mon compte</span><span className="set-chev"><Icon name="chevron" size={18} /></span>
              </a>
            </div>
          )}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Réglages" onClose={onClose} noBack>
      <div className="set-group">
        <button type="button" className="set-profile" onClick={() => setPage('account')}>
          <span className="set-avatar" data-notr>{initials}</span>
          <span className="set-pinfo">
            <b data-notr>{isStaff ? me.staffName : (shop && shop.company) || 'Ma boutique'}</b>
            <small data-notr>{isStaff ? 'Employé · ' + ((shop && shop.company) || '') : isTelEmail(email) ? fmtTel(email) : showMail ? email : maskMail(email)}</small>
            <small className="set-acc-link">Mon compte</small>
          </span>
          <span className="set-chev"><Icon name="chevron" size={18} /></span>
        </button>
        {!isStaff && <button type="button" className="set-row slim" onClick={() => setShowMail(!showMail)}>
          <span className="set-label muted">{showMail ? 'Cacher mes coordonnées' : 'Afficher mes coordonnées'}</span>
          <Icon name={showMail ? 'eyeoff' : 'eye'} size={18} />
        </button>}
      </div>

      {!isStaff && (!info.active || (info.plan === 'trial' && info.daysLeft <= 3)) && (
        <div className="set-group">
          <button type="button" className="set-row" onClick={() => setPage('plan')}>
            <span className="set-label">{!info.active ? 'Abonnement terminé : choisir Pro ou Premium' : 'Fin de l\'essai bientôt'}</span>
            <span className="set-badge">1</span>
            <span className="set-chev"><Icon name="chevron" size={18} /></span>
          </button>
        </div>
      )}

      {!isStaff && (
        <div className="set-group">
          <Row id="plan" value={planValue}>Abonnement</Row>
          <Row id="vitrine" value={vitrineState}>Vitrine</Row>
          <div className="set-row set-activity">
            <span className="set-ico violet"><Icon name="tag" size={18} /></span>
            <span className="set-label">Ce que je vends<small className="muted set-sub">{ACTIVITY_HELP[activityOf(shop)]}</small></span>
          </div>
          <div className="set-activity-seg">
            <Segmented value={activityOf(shop)} onChange={async (v) => {
              const cur = activityOf(shop);
              if (v === cur) return;
              if (v === 'products' && !window.confirm('Passer en « Produits » : vos prestations et l\'Agenda seront masqués (rien n\'est supprimé, vous pourrez revenir). Continuer ?')) return;
              if (v === 'services' && !window.confirm('Passer en « Prestations » : l\'onglet Ventes et vos produits seront masqués (rien n\'est supprimé, vous pourrez revenir). Continuer ?')) return;
              try {
                await actions.updateShop({ sells_services: v !== 'products', services_only: v === 'services' });
                toast(v === 'services' ? 'Mode Prestations : Agenda et catalogue de prestations' : v === 'products' ? 'Mode Produits' : 'Produits et prestations activés');
              } catch (x) { toast(/services_only|schema cache/i.test(String(x && x.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(x)); }
            }} options={[{ id: 'products', label: 'Produits' }, { id: 'services', label: 'Prestations' }, { id: 'both', label: 'Les deux' }]} />
          </div>
        </div>
      )}
      <div className="set-group">
        {!isStaff && <Row id="team" value={reqCount ? <span className="set-badge">{reqCount}</span> : null}>Équipe et collaborateurs</Row>}
        {!isStaff && <Row id="messages" />}
        <Row id="notif" value={notifOn ? 'Oui' : 'Non'} />
        {!isStaff && <Row id="alerts" value={f.inactivity_days + ' j'} />}
      </div>
      <div className="set-group">
        <Row id="guides" />
        <Row id="lang" value={langInfo().label} />
        {!isStaff && <Row id="data" />}
        <Row id="trash" />
      </div>
      <div className="set-group">
        <Row id="avis" value={unread ? unread + ' nouveau' + (unread > 1 ? 'x' : '') : null}>Votre avis sur Yaltris</Row>
      </div>
      <div className="set-group">
        <Row id="help" />
      </div>
      <div className="set-group">
        <button type="button" className="set-row danger" onClick={() => sb.auth.signOut()}>
          <span className="set-label">Se déconnecter</span>
        </button>
      </div>
      <p className="set-foot" data-notr>Yaltris<span className="by-small">by Madeyla</span> · Chaque client compte</p>
    </Sheet>
  );
}

export function Shell() {
  const { shop, sync, loaded, pending, isAdmin, me, actions } = useShop();
  const plan = planInfo(shop);
  // le vendeur a sa propre synthèse ; le chef voit celle de toute l'équipe ; « Pro Max » aux créateurs de Yaltris
  // « Je vends aussi des prestations » : l'onglet Produits devient Catalogue et l'onglet Agenda (rendez-vous) apparaît
  const withServices = !!(shop && shop.sells_services);
  const servicesOnly = activityOf(shop) === 'services';
  // prestations seulement : pas d'onglet Ventes, l'Agenda passe en premier (l'encaissement se fait depuis un rendez-vous)
  const tabsList = servicesOnly
    ? [{ id: 'agenda', label: 'Agenda', icon: 'calendar' }, ...TABS.filter((t) => t.id !== 'sale').map((t) => (t.id === 'products' ? { ...t, label: 'Prestations', icon: 'tag' } : t))]
    : withServices
      ? TABS.flatMap((t) => (t.id === 'products' ? [{ ...t, label: 'Catalogue' }] : t.id === 'clients' ? [t, { id: 'agenda', label: 'Agenda', icon: 'calendar' }] : [t]))
      : TABS;
  const baseTabs = me && me.role === 'staff' ? tabsList.map((t) => (t.id === 'sales' ? { ...t, label: 'Ma synthèse' } : t)) : [...tabsList, { id: 'purchases', label: 'Achats', icon: 'cart' }];
  const tabs = isAdmin ? [...baseTabs, { id: 'admin', label: 'Pro Max', icon: 'shield' }] : baseTabs;
  const alerts = useClientAlerts();
  const badge = alerts.late + alerts.inactive + alerts.prospects + alerts.toDeliver;
  const [tab, setTab] = useState(() => {
    try {
      const t = new URLSearchParams(window.location.search).get('tab');
      if (t && ['sale', 'products', 'clients', 'sales'].includes(t)) {
        window.history.replaceState(null, '', window.location.pathname);
        return t;
      }
    } catch (e) { /* adresse illisible */ }
    return 'sale';
  });
  // Bouton Retour du téléphone : revient à l'onglet précédent, ferme les fenêtres, et ne quitte
  // l'appli qu'après confirmation
  const backToast = useToast();
  useEffect(() => { startBackStack(backToast); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const prevTab = useRef(tab);
  const tabFromBack = useRef(false);
  useEffect(() => {
    const from = prevTab.current;
    prevTab.current = tab;
    if (from === tab) return;
    if (tabFromBack.current) { tabFromBack.current = false; return; }
    pushLayer(() => { tabFromBack.current = true; setTab(from); });
  }, [tab]);
  // le profil « Entreprise » de ce téléphone prend le nom de la boutique
  const { user } = useShop();
  useEffect(() => {
    if (loaded && shop && shop.company && (!me || me.role === 'owner') && user && user.email) renameProfileByEmail(user.email, shop.company);
  }, [loaded, shop, me, user]);
  // réponses de Madeyla pas encore lues (point sur la roue des réglages)
  const [unread, setUnread] = useState(0);
  const [chatUnread, setChatUnread] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  useEffect(() => {
    if (!loaded) return undefined;
    let stop = false;
    const check = () => sb.from('feedback_messages').select('id, sender, read_at, kind, body').eq('sender', 'admin')
      .then(({ data }) => {
        if (stop) return;
        const un = (data || []).filter((m) => !m.read_at);
        setUnread(un.filter((m) => m.kind !== 'chat').length);
        setChatUnread(un.filter((m) => m.kind === 'chat').length);
        const last = un.filter((m) => m.kind === 'chat').slice(-1)[0];
        if (last) notify('messages', 'chat-' + last.id, 'Yaltris vous a répondu', last.body.slice(0, 120));
      }, () => {});
    check();
    const t = setInterval(() => { if (document.visibilityState === 'visible') check(); }, 20000);
    const onRead = () => { setTimeout(check, 500); };
    window.addEventListener('yak-feedback-read', onRead);
    document.addEventListener('visibilitychange', check);
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('yak-feedback-read', onRead); };
  }, [loaded, tab]);
  // Glisser le doigt à gauche / à droite pour passer d'un onglet à l'autre
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const [slide, setSlide] = useState(null);
  // trop d'onglets pour l'écran : la barre défile, et l'onglet ouvert reste visible
  const navRef = useRef(null);
  useEffect(() => {
    const nav = navRef.current;
    const on = nav && nav.querySelector('button.on');
    if (on && nav.scrollWidth > nav.clientWidth) {
      try { on.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } catch { /* ancien navigateur */ }
    }
  }, [tab]);
  const touch = useRef(null);
  function onTouchStart(e) {
    const t = e.touches[0];
    // pas de glissement d'onglet quand une fiche est ouverte
    if (document.body.classList.contains('noscroll') || (e.target && e.target.closest && e.target.closest('.sheet-back'))) { touch.current = null; return; }
    // pas de glissement d'onglet depuis un champ ou une bande qui défile de côté
    let el = e.target;
    while (el && el !== e.currentTarget) {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) { touch.current = null; return; }
      const ox = getComputedStyle(el).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 4) { touch.current = null; return; }
      el = el.parentElement;
    }
    touch.current = { x: t.clientX, y: t.clientY, at: Date.now(), dir: null, el: e.currentTarget };
  }
  // l'écran suit le doigt dès que le geste est clairement horizontal
  function onTouchMove(e) {
    const s0 = touch.current;
    if (!s0) return;
    const t = e.touches[0];
    const dx = t.clientX - s0.x;
    const dy = t.clientY - s0.y;
    if (!s0.dir) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      s0.dir = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
    }
    if (s0.dir !== 'h') return;
    s0.el.style.transition = 'none';
    s0.el.style.transform = 'translateX(' + Math.round(dx * 0.6) + 'px)';
    s0.el.style.opacity = String(Math.max(0.5, 1 - Math.abs(dx) / 600));
  }
  function resetDrag(el, animate) {
    if (!el) return;
    el.style.transition = animate ? 'transform .18s ease-out, opacity .18s' : '';
    el.style.transform = '';
    el.style.opacity = '';
  }
  function onTouchEnd(e) {
    const s0 = touch.current;
    touch.current = null;
    if (!s0) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s0.x;
    const dt = Math.max(1, Date.now() - s0.at);
    if (!s0.dir) s0.dir = Math.abs(dx) > Math.abs(t.clientY - s0.y) * 1.2 ? 'h' : 'v';
    // assez loin (45 px) ou un petit coup rapide suffit
    const ok = s0.dir === 'h' && (Math.abs(dx) > 45 || (Math.abs(dx) > 25 && Math.abs(dx) / dt > 0.4));
    if (!ok) { resetDrag(s0.el, s0.dir === 'h'); return; }
    // glisser vers la droite sur une fiche (client, boutique...) = bouton Retour
    if (dx > 0) {
      const back = s0.el.querySelector('button.back');
      if (back) { resetDrag(s0.el, false); back.click(); return; }
    }
    const ids = tabsRef.current.map((x) => x.id);
    const i = ids.indexOf(tabRef.current);
    const next = dx < 0 ? ids[i + 1] : ids[i - 1];
    if (!next) { resetDrag(s0.el, true); return; }
    setSlide(dx < 0 ? 'left' : 'right');
    setIntent(null);
    setTab(next);
  }
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMsg = (e) => {
      if (!e.data || e.data.type !== 'yak-open-tab') return;
      if (e.data.tab === 'equipe') { setSettingsPage('team'); setSettings(true); } else if (e.data.tab === 'messages') setChatOpen(true); else setTab(e.data.tab);
    };
    // ouverture par une notification push (appli fermée) : ?tab=messages
    try {
      const t = new URLSearchParams(window.location.search).get('tab');
      if (t === 'messages') setChatOpen(true); else if (t === 'agenda') setTab('agenda');
      else if (t === 'commandes') { setIntent({ view: 'orders' }); setTab('clients'); }
    } catch { /* ignoré */ }
    // abonnement push (si les notifications sont autorisées)
    syncPush(sb);
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);
  const [clock, setClock] = useState(fmtTime(Date.now()));
  const [settings, setSettings] = useState(false);
  useBackLayer(settings, () => { setSettings(false); setSettingsPage(null); });
  const [settingsPage, setSettingsPage] = useState(null);
  const [reqs, setReqs] = useState([]);
  const isOwner = !!(loaded && me && me.role !== 'staff' && me.role !== 'disabled');
  // Demandes d'accès des vendeurs : le chef d'entreprise est prévenu (notification + pastille)
  useEffect(() => {
    if (!isOwner) { setReqs([]); return undefined; }
    let alive = true;
    const check = () => actions.staffRequests().then((list) => {
      if (!alive) return;
      const l = list || [];
      setReqs(l);
      l.forEach((r) => notify('equipe', 'req-' + r.id, "Nouvelle demande d'accès", (r.name || 'Un vendeur') + ' veut rejoindre votre équipe. Touchez pour valider.'));
    }).catch(() => {});
    check();
    const t = setInterval(check, 30000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [isOwner, actions, settings]);
  const openTeam = () => { setSettingsPage('team'); setSettings(true); };
  const [receipt, setReceipt] = useState(null);
  const [prefill, setPrefill] = useState(null);
  const [unlocked, setUnlocked] = useState(null); // vendeur déverrouillé sur ce téléphone
  const [intent, setIntent] = useState(null); // ouverture directe d'une vue (ex. Commandes)

  useEffect(() => {
    const t = setInterval(() => setClock(fmtTime(Date.now())), 20000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);
  // « Ce que je vends » change : on quitte un onglet qui n'existe plus (Ventes en mode Prestations, Agenda en mode Produits)
  useEffect(() => {
    if (!loaded) return;
    if (servicesOnly && tab === 'sale' && !prefill) setTab('agenda');
    else if (!withServices && tab === 'agenda') setTab('sale');
  }, [loaded, servicesOnly, withServices]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = SYNC[sync] || SYNC.ok;
  const shared = {
    openReceipt: setReceipt,
    goSell: (p) => { setPrefill(p); setTab('sale'); },
    go: (t, i) => { setIntent(i || null); setTab(t); },
    openSettings: () => setSettings(true),
    unlocked,
    setUnlocked,
  };

  return (
    <div className="shell">
      {isOwner && !isAdmin && <WavePrompt />}
      {loaded && <NotifAsk />}
      <header className="top">
        <div className="brand" data-notr>
          <img className="brand-logo" src="./icon.svg" alt="" width="34" height="34" />
          <strong>Yaltris</strong>
          <span>{(shop && shop.company) || '…'}</span>
        </div>
        <div className="top-right">
          <span className={'sync ' + s.cls} title={s.label}>
            <i /><em>{pending.length ? pending.length + ' en attente' : s.label}</em>
          </span>
          <span className="clock">{clock}</span>
          <button className="icon-btn light gear chat-top" onClick={() => setChatOpen(true)} aria-label="Chat avec Yaltris" title="Chat avec Yaltris">
            <Icon name="chat" />
            {chatUnread > 0 && <span className="gear-dot" />}
          </button>
          <button className="icon-btn light gear" onClick={() => setSettings(true)} aria-label="Réglages">
            {(unread > 0 || reqs.length > 0) && <span className="gear-dot" aria-label={reqs.length ? reqs.length + " demande(s) d'accès" : unread + ' message(s) de Madeyla'} />}
            <Icon name="settings" />
          </button>
        </div>
      </header>

      {isOwner && reqs.length > 0 && (
        <button className="trial-banner req-banner" onClick={openTeam}>
          <Icon name="users" size={16} /> {reqs.length === 1 ? (reqs[0].name || 'Un vendeur') + " demande l'accès à votre équipe" : reqs.length + " demandes d'accès à valider"} · Voir
        </button>
      )}
      {loaded && !isAdmin && !(me && me.role === 'staff') && plan.active && plan.plan === 'trial' && plan.daysLeft <= 3 && (
        <button className="trial-banner" onClick={() => setSettings(true)}>
          <Icon name="clock" size={16} /> Essai gratuit : {plural(plan.daysLeft, 'jour restant', 'jours restants')} · Choisir un abonnement
        </button>
      )}
      <main className={"screen" + (slide ? " slide-" + slide : "")} key={tab} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={() => { if (touch.current) resetDrag(touch.current.el, true); touch.current = null; }}>
        {!loaded ? (
          <div className="loading"><span className="spinner dark" /> Chargement de votre boutique…</div>
        ) : me && me.role === 'disabled' ? (
          <div className="paywall">
            <div className="paywall-icon"><Icon name="lock" size={30} /></div>
            <h2>Votre accès a été retiré</h2>
            <p className="muted">Demandez à votre chef d'entreprise de vous redonner un accès.</p>
            <Button block icon="logout" onClick={() => sb.auth.signOut()}>Se déconnecter</Button>
          </div>
        ) : !plan.active && !isAdmin ? (
          <Paywall onSettings={() => setSettings(true)} />
        ) : (
          <>
            <TabGuide tab={tab} activity={activityOf(shop)} />
            {tab === 'sale' && <Sell {...shared} prefill={prefill} clearPrefill={() => setPrefill(null)} />}
            {tab === 'sales' && <Summary {...shared} />}
            {tab === 'clients' && <Clients {...shared} intent={intent} />}
            {tab === 'products' && <Products {...shared} />}
            {tab === 'agenda' && withServices && <Agenda {...shared} />}
            {tab === 'purchases' && !(me && me.role === 'staff') && <Purchases goPlan={() => { setSettingsPage('plan'); setSettings(true); }} />}
            {tab === 'admin' && isAdmin && <Admin />}
          </>
        )}
      </main>
      {loaded && plan.active && <NotifWatcher />}

      {(plan.active || isAdmin || !loaded) && <nav className={'tabs' + (tabs.length > 5 ? ' scroll' : '')} aria-label="Navigation principale" ref={navRef}
        style={tabs.length > 5 ? undefined : { gridTemplateColumns: 'repeat(' + tabs.length + ', 1fr)' }}>
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => { setIntent(null); setSlide(null); setTab(t.id); }} aria-current={tab === t.id ? 'page' : undefined}>
            <Icon name={t.icon} size={22} />
            <span>{t.label}</span>
            {t.id === 'clients' && badge > 0 && <b className="badge" aria-label={badge + ' alertes'}>{badge > 99 ? '99+' : badge}</b>}
          </button>
        ))}
      </nav>}

      {settings && <Settings onClose={() => { setSettings(false); setSettingsPage(null); }} unread={unread} startPage={settingsPage} reqCount={reqs.length} />}
      {chatOpen && (
        <Sheet title="Chat avec Yaltris" onClose={() => setChatOpen(false)}>
          <FeedbackChat kind="chat" />
        </Sheet>
      )}
      {isAdmin && loaded && <AdminWatcher />}
      {receipt && <ReceiptSheet sale={receipt} onClose={() => setReceipt(null)} />}
      {loaded && shop && <WelcomeGuides key={shop.user_id} shop={shop} activity={activityOf(shop)} isOwner={isOwner} />}
    </div>
  );
}
