import { useCallback, useEffect, useState } from 'react';
import { sb } from '../lib/supabase.js';
import { fmt, fmtTime, normPhone, waLink } from '../lib/format.js';
import { Card, Icon, Pill, useToast } from './ui.jsx';

const STATUS = {
  nouvelle: { label: 'Nouvelle', tone: 'warn' },
  acceptee: { label: 'Livraison en cours', tone: 'violet' },
  livree: { label: 'Livrée', tone: 'ok' },
  annulee: { label: 'Annulée', tone: '' },
};

/** Commandes reçues sur Yaltris Marché (rechargées toutes les minutes). */
export function useMarketOrders() {
  const [orders, setOrders] = useState([]);
  const load = useCallback(async () => {
    if (!sb) return;
    const since = new Date(Date.now() - 60 * 86400000).toISOString();
    const { data, error } = await sb.from('market_orders').select('id, code, customer_name, customer_phone, address, note, items, total, status, created_at')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(100);
    if (!error) setOrders(data || []);
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, 60000);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [load]);
  return { orders, setOrders, reload: load, open: orders.filter((o) => o.status === 'nouvelle' || o.status === 'acceptee') };
}

/** Bandeau sur l'écran Vente quand de nouvelles commandes attendent. */
export function MarketOrdersBanner({ go }) {
  const { orders } = useMarketOrders();
  const n = orders.filter((o) => o.status === 'nouvelle').length;
  if (!n) return null;
  return (
    <button type="button" className="m-alert" onClick={() => go('clients', { view: 'orders' })}>
      <Icon name="cart" size={20} />
      <span><b>{n === 1 ? '1 nouvelle commande' : n + ' nouvelles commandes'}</b> sur Yaltris Marché</span>
      <span className="m-alert-go">Voir</span>
    </button>
  );
}

export function MarketOrders({ goSell, shop }) {
  const { orders, setOrders } = useMarketOrders();
  const toast = useToast();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? orders : orders.filter((o) => o.status === 'nouvelle' || o.status === 'acceptee');
  if (!orders.length) return null;

  async function setStatus(o, status) {
    setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, status } : x)));
    const { error } = await sb.from('market_orders').update({ status, updated_at: new Date().toISOString() }).eq('id', o.id);
    if (error) toast("Impossible d'enregistrer : réessayez.");
  }
  const lines = (o) => (o.items || []).map((i) => '• ' + i.qty + ' × ' + i.name + ' (' + fmt(i.price * i.qty) + ')').join('\n');
  const acceptText = (o) => 'Bonjour ' + o.customer_name + ', ici ' + ((shop && shop.company) || 'la boutique') + ' 😊 Nous avons bien reçu votre commande n° ' + o.code
    + ' sur Yaltris Marché :\n' + lines(o) + '\nTotal : ' + fmt(o.total) + '\nLivraison à : ' + o.address + '\nÀ quel moment êtes-vous disponible pour la livraison ? Paiement à la réception.';
  const cancelText = (o) => 'Bonjour ' + o.customer_name + ', ici ' + ((shop && shop.company) || 'la boutique') + '. Désolée, nous ne pouvons pas honorer votre commande n° ' + o.code + ' pour le moment. Merci de votre compréhension.';

  function cash(o) {
    goSell({
      name: o.customer_name, phone: normPhone(o.customer_phone),
      items: (o.items || []).map((i) => ({ id: i.id, qty: i.qty })),
      note: 'Commande Yaltris Marché n° ' + o.code + ', livrée à : ' + o.address + (o.note ? ' (note : ' + o.note + ')' : '') + '.',
    });
    setStatus(o, 'livree');
  }

  return (
    <Card title="Commandes Yaltris Marché" icon="cart" tone="violet" right={<button type="button" className="linkish" onClick={() => setShowAll(!showAll)}>{showAll ? 'En cours' : 'Toutes'}</button>}>
      {!shown.length && <p className="muted small">Aucune commande en cours.</p>}
      {shown.map((o) => {
        const st = STATUS[o.status] || STATUS.nouvelle;
        return (
          <div className="m-order" key={o.id}>
            <div className="row">
              <div className="grow"><b data-notr>{o.customer_name}</b> <Pill tone={st.tone}>{st.label}</Pill>
                <div className="muted small">N° {o.code} · {new Date(o.created_at).toLocaleDateString('fr-FR')} {fmtTime(o.created_at)}</div></div>
              <b>{fmt(o.total)}</b>
            </div>
            <div className="small m-items">{(o.items || []).map((i) => <div key={i.id}>{i.qty} × <span data-notr>{i.name}</span></div>)}</div>
            <div className="small"><Icon name="pin" size={13} /> <span data-notr>{o.address}</span>{o.note ? <span className="muted"> · {o.note}</span> : null}</div>
            {(o.status === 'nouvelle' || o.status === 'acceptee') && (
              <div className="m-actions">
                {o.status === 'nouvelle' && (
                  <a className="btn whatsapp small" href={waLink(o.customer_phone, acceptText(o))} target="_blank" rel="noopener noreferrer" onClick={() => setStatus(o, 'acceptee')}>
                    <Icon name="chat" size={15} /> Accepter et organiser la livraison
                  </a>
                )}
                {o.status === 'acceptee' && <button type="button" className="btn primary small" onClick={() => cash(o)}><Icon name="check" size={15} /> Livrée : encaisser</button>}
                <a className="btn small" href={'tel:+' + normPhone(o.customer_phone)}><Icon name="phone" size={15} /> Appeler</a>
                <a className="btn small ghost" href={waLink(o.customer_phone, cancelText(o))} target="_blank" rel="noopener noreferrer"
                  onClick={(e) => { if (!window.confirm('Annuler cette commande ?')) { e.preventDefault(); return; } setStatus(o, 'annulee'); }}>Annuler</a>
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}
