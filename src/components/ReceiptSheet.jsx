import { useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { errMsg, fillMessage, fmt, fmtDate, fmtTime, paymentLabel, prettyPhone, receiptNo, waLink } from '../lib/format.js';
import { buildReceiptPdf, downloadFile, shareReceipt } from '../lib/receipt.js';
import { Button, ErrorText, Pill, Sheet, useToast } from './ui.jsx';

export function ReceiptSheet({ sale: initial, onClose }) {
  const { shop, sales, actions } = useShop();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  // Toujours afficher la version la plus récente (ex. après annulation)
  const sale = (!initial.pending && sales.find((s) => s.id === initial.id)) || initial;
  const cancelled = sale.status === 'cancelled';
  const message = fillMessage(shop, 'msg_receipt', {
    cliente: sale.customer_name,
    recu: receiptNo(sale),
    montant: fmt(sale.total),
  });

  async function share() {
    setBusy('share');
    try {
      const r = await shareReceipt(sale, shop, message);
      if (r === 'downloaded') toast('PDF téléchargé : joignez-le dans WhatsApp');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy('');
  }
  async function download() {
    setBusy('dl');
    try {
      downloadFile(await buildReceiptPdf(sale, shop));
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy('');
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
        {cancelled && <Pill tone="danger">Vente annulée</Pill>}
        {sale.pending && (
          <div className="note warn">
            Pas de connexion : la vente est gardée sur ce téléphone et sera envoyée automatiquement dès le retour du réseau.
            Le numéro de reçu sera attribué à ce moment-là.
          </div>
        )}
      </div>
      <ErrorText>{err}</ErrorText>
      <div className="stack">
        {!sale.pending && !cancelled && (
          <Button variant="primary" block icon="share" busy={busy === 'share'} onClick={share}>
            Envoyer le reçu PDF
          </Button>
        )}
        {sale.customer_phone && (
          <a className="btn whatsapp block" href={waLink(sale.customer_phone, message)} target="_blank" rel="noopener noreferrer">
            Ouvrir la discussion WhatsApp
          </a>
        )}
        {!sale.pending && (
          <Button block icon="download" busy={busy === 'dl'} onClick={download}>Télécharger le PDF</Button>
        )}
        {!sale.pending && !cancelled && (
          <Button block variant="danger-ghost" busy={busy === 'cancel'} onClick={cancel}>Annuler cette vente</Button>
        )}
      </div>
      <p className="muted small">
        « Envoyer le reçu PDF » ouvre le partage du téléphone : choisissez WhatsApp puis la cliente.
      </p>
    </Sheet>
  );
}
