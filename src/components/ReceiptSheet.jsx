import { useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { deliveryOf, errMsg, fillMessage, fmt, fmtDate, fmtIso, fmtTime, paymentLabel, prettyPhone, receiptNo, todayIso } from '../lib/format.js';
import { remainingOf } from '../lib/clients.js';
import { buildReceiptPdf, downloadFile, shareReceipt } from '../lib/receipt.js';
import { ErrorText, Icon, Pill, Sheet, useToast } from './ui.jsx';

export function ReceiptSheet({ sale: initial, onClose }) {
  const { shop, sales, actions } = useShop();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  // Toujours afficher la version la plus récente (ex. après annulation ou paiement)
  const sale = (!initial.pending && sales.find((s) => s.id === initial.id)) || initial;
  const cancelled = sale.status === 'cancelled';
  const rest = remainingOf(sale);
  const late = rest > 0 && sale.due_date && sale.due_date < todayIso();
  const dl = deliveryOf(sale.delivery_status);
  const message = fillMessage(shop, 'msg_receipt', {
    cliente: sale.customer_name,
    recu: receiptNo(sale),
    montant: fmt(sale.total),
  }) + (rest > 0 ? ' Reste à payer : ' + fmt(rest) + (sale.due_date ? ' avant le ' + fmtIso(sale.due_date) : '') + '.' : '');

  async function send() {
    setBusy('share');
    setErr('');
    try {
      const r = await shareReceipt(sale, shop, message);
      if (r === 'downloaded') toast('PDF téléchargé : joignez-le dans la discussion WhatsApp');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy('');
  }
  async function download() {
    try {
      downloadFile(await buildReceiptPdf(sale, shop));
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  async function cancel() {
    if (!window.confirm('Annuler la vente ' + receiptNo(sale) + ' ? Le stock sera remis.')) return;
    setBusy('cancel');
    try {
      await actions.cancelSale(sale.id);
      toast('Vente annulée, stock rétabli');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy('');
  }

  return (
    <Sheet title={'Reçu ' + receiptNo(sale)} onClose={onClose}>
      <div className="receipt">
        <div className="receipt-head">
          <strong>{(shop && shop.company) || 'Yakodiay'}</strong>
          <span className="muted">{fmtDate(sale.created_at)} à {fmtTime(sale.created_at)}</span>
        </div>
        <div className="receipt-meta">
          <span>Cliente : <b>{sale.customer_name}</b>{sale.customer_phone ? ' · ' + prettyPhone(sale.customer_phone) : ''}</span>
          {sale.staff_name && <span>Vendeuse : {sale.staff_name}</span>}
          <span>Paiement : {paymentLabel(sale.payment_method)}</span>
        </div>
        <div className="receipt-lines">
          {(sale.sale_items || []).map((l, i) => (
            <div className="row" key={l.id || i}>
              <span>{l.qty} × {l.name}</span>
              <span>{fmt(l.line_total)}</span>
            </div>
          ))}
        </div>
        <div className="receipt-total">
          <span>Total</span>
          <span>{fmt(sale.total)}</span>
        </div>
        <div className="chips tight">
          {cancelled && <Pill tone="danger">Vente annulée</Pill>}
          {!cancelled && sale.payment_method === 'credit' && (
            rest > 0
              ? <Pill tone={late ? 'danger' : 'warn'}>À crédit · reste {fmt(rest)}{sale.due_date ? ' · avant le ' + fmtIso(sale.due_date) : ''}</Pill>
              : <Pill tone="ok">Crédit soldé</Pill>
          )}
          {!cancelled && dl && <Pill tone={dl.tone}>{dl.label}{sale.delivery_zone ? ' · ' + sale.delivery_zone : ''}</Pill>}
        </div>
        {sale.pending && (
          <div className="note warn">
            Pas de connexion : la vente est gardée sur ce téléphone et sera envoyée automatiquement dès le retour du réseau.
          </div>
        )}
      </div>
      <ErrorText>{err}</ErrorText>
      {!sale.pending && !cancelled && (
        <button className="btn whatsapp block" onClick={send} disabled={busy === 'share'}>
          {busy === 'share' ? <span className="spinner" /> : <Icon name="chat" size={18} />} Envoyer le reçu PDF sur WhatsApp
        </button>
      )}
      {!sale.pending && (
        <div className="small-actions">
          <button className="link-btn" onClick={download}><Icon name="download" size={15} /> Télécharger</button>
          {!cancelled && <button className="link-btn danger" onClick={cancel} disabled={busy === 'cancel'}><Icon name="x" size={15} /> Annuler la vente</button>}
        </div>
      )}
    </Sheet>
  );
}
