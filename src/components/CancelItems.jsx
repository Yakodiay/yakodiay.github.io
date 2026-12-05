import { useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { errMsg, fmt, receiptNo } from '../lib/format.js';
import { Button, ErrorText, Icon, useToast } from './ui.jsx';

/** Annuler une vente en entier ou seulement certains produits (le stock est remis). */
export function CancelItems({ sale, onDone }) {
  const { actions } = useShop();
  const toast = useToast();
  const lines = (sale.sale_items || []).filter((l) => l.qty - (l.cancelled_qty || 0) > 0);
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const chosen = lines.filter((l) => pick[l.id] > 0);
  const refund = chosen.reduce((t, l) => t + pick[l.id] * l.unit_price, 0);

  function toggle(l) {
    setPick((p) => ({ ...p, [l.id]: p[l.id] ? 0 : l.qty - (l.cancelled_qty || 0) }));
  }
  function setQty(l, q) {
    setPick((p) => ({ ...p, [l.id]: q }));
  }
  async function run(all) {
    const items = all ? lines.map((l) => ({ id: l.id, qty: l.qty - (l.cancelled_qty || 0) })) : chosen.map((l) => ({ id: l.id, qty: pick[l.id] }));
    if (!items.length) return setErr('Cochez au moins un produit à annuler.');
    const label = all ? 'toute la vente ' + receiptNo(sale) : items.length + ' produit(s) de la vente ' + receiptNo(sale);
    if (!window.confirm('Annuler ' + label + ' ? Le stock sera remis.')) return;
    setBusy(true);
    setErr('');
    try {
      if (all) await actions.cancelSale(sale.id);
      else await actions.cancelSaleItems(sale.id, items);
      toast(all ? 'Vente annulée, stock rétabli' : 'Produits annulés, stock rétabli');
      setPick({});
      if (onDone) onDone();
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }

  if (!lines.length) return <p className="muted small">Cette vente est déjà entièrement annulée.</p>;
  return (
    <div className="cancel-items">
      <p className="muted small">Cochez le ou les produits à annuler :</p>
      {lines.map((l) => {
        const left = l.qty - (l.cancelled_qty || 0);
        const on = pick[l.id] > 0;
        return (
          <div className={'cancel-line' + (on ? ' on' : '')} key={l.id}>
            <label className="check">
              <input type="checkbox" checked={on} onChange={() => toggle(l)} />
              <span><b data-notr>{l.name}</b> <span className="muted small">· {left} × {fmt(l.unit_price)}</span></span>
            </label>
            {on && left > 1 && (
              <select value={pick[l.id]} onChange={(e) => setQty(l, Number(e.target.value))} aria-label="Quantité à annuler">
                {Array.from({ length: left }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            )}
          </div>
        );
      })}
      {chosen.length > 0 && <div className="cancel-sum">À retirer de la vente : <b>{fmt(refund)}</b></div>}
      <ErrorText>{err}</ErrorText>
      <Button block variant="primary" icon="x" busy={busy} onClick={() => run(false)}>Annuler les produits cochés</Button>
      <button type="button" className="link-btn danger" onClick={() => run(true)} disabled={busy}><Icon name="trash" size={15} /> Annuler toute la vente</button>
    </div>
  );
}
