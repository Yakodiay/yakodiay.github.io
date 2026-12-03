import { useEffect, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { sb } from '../lib/supabase.js';
import { DEFAULT_MESSAGES, errMsg, fmtTime } from '../lib/format.js';
import { exportCustomers, exportProducts, exportSales } from '../lib/exports.js';
import { Button, ErrorText, Field, Icon, Sheet, useToast } from '../components/ui.jsx';
import { ReceiptSheet } from '../components/ReceiptSheet.jsx';
import { Sell } from './Sell.jsx';
import { Summary } from './Summary.jsx';
import { Clients } from './Clients.jsx';
import { Products } from './Products.jsx';

const TABS = [
  { id: 'sale', label: 'Vente', icon: 'sale' },
  { id: 'sales', label: 'Synthèse', icon: 'chart' },
  { id: 'clients', label: 'Clients', icon: 'users' },
  { id: 'products', label: 'Produits', icon: 'box' },
];
const SYNC = {
  ok: { label: 'Enregistré en ligne', cls: 'ok' },
  syncing: { label: 'Synchronisation…', cls: 'busy' },
  offline: { label: 'Hors ligne', cls: 'warn' },
  error: { label: 'Erreur de synchronisation', cls: 'bad' },
};

function Settings({ onClose }) {
  const { shop, sales, products, customers, actions } = useShop();
  const toast = useToast();
  const [f, setF] = useState({
    company: (shop && shop.company) || '',
    phone: (shop && shop.phone) || '',
    address: (shop && shop.address) || '',
    receipt_note: (shop && shop.receipt_note) || '',
    msg_receipt: (shop && shop.msg_receipt) || DEFAULT_MESSAGES.msg_receipt,
    msg_client: (shop && shop.msg_client) || DEFAULT_MESSAGES.msg_client,
    msg_prospect: (shop && shop.msg_prospect) || DEFAULT_MESSAGES.msg_prospect,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save() {
    setBusy(true);
    setErr('');
    try {
      await actions.updateShop(f);
      toast('Informations enregistrées');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  async function wipe() {
    if (!window.confirm('Effacer TOUTES les ventes, clientes, prospects, produits et l\'équipe de ce compte ?')) return;
    if (!window.confirm('Dernière confirmation : cette action est définitive. Continuer ?')) return;
    try {
      await actions.resetShop();
      toast('Données effacées');
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    }
  }

  return (
    <Sheet title="Réglages" onClose={onClose}>
      <h4 className="sub">Votre boutique (affiché sur les reçus)</h4>
      <Field label="Nom de l'entreprise"><input value={f.company} onChange={set('company')} /></Field>
      <Field label="Téléphone"><input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="Ex. 77 123 45 67" /></Field>
      <Field label="Adresse"><input value={f.address} onChange={set('address')} placeholder="Ex. Marché Sandaga, Dakar" /></Field>
      <Field label="Message en bas du reçu"><input value={f.receipt_note} onChange={set('receipt_note')} /></Field>

      <h4 className="sub">Messages WhatsApp automatiques</h4>
      <p className="muted small">
        Ces mots sont remplacés automatiquement : <code>{'{cliente}'}</code> <code>{'{boutique}'}</code>{' '}
        <code>{'{recu}'}</code> <code>{'{montant}'}</code> <code>{'{interet}'}</code>
      </p>
      <Field label="Envoi du reçu"><textarea rows={3} value={f.msg_receipt} onChange={set('msg_receipt')} /></Field>
      <Field label="Relance d'une cliente"><textarea rows={3} value={f.msg_client} onChange={set('msg_client')} /></Field>
      <Field label="Relance d'un prospect"><textarea rows={3} value={f.msg_prospect} onChange={set('msg_prospect')} /></Field>
      <button type="button" className="link muted" onClick={() => setF({ ...f, ...DEFAULT_MESSAGES })}>Revenir aux messages d'origine</button>

      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block busy={busy} onClick={save}>Enregistrer</Button>

      <h4 className="sub">Exporter vers Excel</h4>
      <div className="grid2">
        <Button icon="download" onClick={() => exportSales(sales)}>Ventes</Button>
        <Button icon="download" onClick={() => exportProducts(products)}>Produits</Button>
        <Button icon="download" onClick={() => exportCustomers(customers, sales)}>Clientes</Button>
      </div>

      <h4 className="sub">Compte</h4>
      <Button block icon="logout" onClick={() => sb.auth.signOut()}>Se déconnecter</Button>
      <Button block variant="danger-ghost" onClick={wipe}>Effacer toutes les données du compte</Button>
    </Sheet>
  );
}

export function Shell() {
  const { shop, sync, loaded, pending } = useShop();
  const [tab, setTab] = useState('sale');
  const [clock, setClock] = useState(fmtTime(Date.now()));
  const [settings, setSettings] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [prefill, setPrefill] = useState(null);
  const [unlocked, setUnlocked] = useState(null); // vendeuse déverrouillée sur ce téléphone

  useEffect(() => {
    const t = setInterval(() => setClock(fmtTime(Date.now())), 20000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);

  const s = SYNC[sync] || SYNC.ok;
  const shared = {
    openReceipt: setReceipt,
    goSell: (p) => { setPrefill(p); setTab('sale'); },
    unlocked,
    setUnlocked,
  };

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <strong>Yakodiay</strong>
          <span>{(shop && shop.company) || '…'}</span>
        </div>
        <div className="top-right">
          <span className={'sync ' + s.cls} title={s.label}>
            <i /><em>{pending.length ? pending.length + ' en attente' : s.label}</em>
          </span>
          <span className="clock">{clock}</span>
          <button className="icon-btn light" onClick={() => setSettings(true)} aria-label="Réglages">
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <main className="screen">
        {!loaded ? (
          <div className="loading"><span className="spinner dark" /> Chargement de votre boutique…</div>
        ) : (
          <>
            {tab === 'sale' && <Sell {...shared} prefill={prefill} clearPrefill={() => setPrefill(null)} />}
            {tab === 'sales' && <Summary {...shared} />}
            {tab === 'clients' && <Clients {...shared} />}
            {tab === 'products' && <Products {...shared} />}
          </>
        )}
      </main>

      <nav className="tabs" aria-label="Navigation principale">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
            <Icon name={t.icon} size={22} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {settings && <Settings onClose={() => setSettings(false)} />}
      {receipt && <ReceiptSheet sale={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}
