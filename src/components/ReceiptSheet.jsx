import { useEffect, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { deliveryOf, errMsg, fillMessage, fmt, fmtDate, fmtIso, fmtTime, paymentLabel, prettyPhone, receiptNo, todayIso, waLink } from '../lib/format.js';
import { remainingOf } from '../lib/clients.js';
import { buildReceiptPdf, downloadFile, shareReceipt, uploadReceipt } from '../lib/receipt.js';
import { buildInvoicePdf, uploadInvoice } from '../lib/invoice.js';
import { isPremium } from '../lib/plans.js';
import { sb } from '../lib/supabase.js';
import { ErrorText, Icon, Pill, Sheet, useToast } from './ui.jsx';
import { CancelItems } from './CancelItems.jsx';

export function ReceiptSheet({ sale: initial, onClose }) {
  const { shop, sales, actions } = useShop();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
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

  // Reçu écrit, envoyé directement dans la discussion WhatsApp du client
  function receiptText() {
    const lines = (sale.sale_items || [])
      .map((l) => ({ ...l, q: l.qty - (l.cancelled_qty || 0) }))
      .filter((l) => l.q > 0)
      .map((l) => '• ' + l.q + ' × ' + l.name + ' : ' + fmt(l.q * l.unit_price));
    const parts = [
      message,
      '',
      '🧾 *' + ((shop && shop.company) || 'Reçu') + '* · ' + receiptNo(sale) + ' · ' + fmtDate(sale.created_at),
      ...lines,
    ];
    if (sale.delivery_fee > 0) parts.push('Livraison : ' + fmt(sale.delivery_fee));
    if (sale.discount > 0) parts.push('Remise : − ' + fmt(sale.discount));
    if (sale.goodwill > 0) parts.push('Geste commercial : − ' + fmt(sale.goodwill));
    parts.push('*Total : ' + fmt(sale.total) + '* (' + paymentLabel(sale.payment_method) + ')');
    if (rest > 0) parts.push('Reste à payer : ' + fmt(rest) + (sale.due_date ? ' avant le ' + fmtIso(sale.due_date) : ''));
    return parts.join('\n');
  }
  // Le reçu PDF est préparé et mis en ligne dès l'ouverture : un seul bouton l'envoie au client.
  const canSend = !sale.pending && !cancelled && !!sale.customer_phone;
  const version = [sale.id, sale.total, sale.discount, sale.delivery_fee, sale.goodwill, sale.status, rest].join('|');
  const [pdfUrl, setPdfUrl] = useState('');
  const [pdfState, setPdfState] = useState('idle');
  useEffect(() => {
    if (!canSend) return undefined;
    let alive = true;
    setPdfState('busy'); setPdfUrl('');
    uploadReceipt(sale, shop)
      .then((u) => { if (alive) { setPdfUrl(u); setPdfState('ready'); } })
      .catch(() => { if (alive) setPdfState('failed'); });
    return () => { alive = false; };
  }, [version, canSend]); // eslint-disable-line react-hooks/exhaustive-deps
  function sendToClient() {
    const seller = '\nVendeur : ' + (sale.staff_name || (shop && shop.owner_name) || "Chef d'entreprise");
    const text = pdfUrl
      ? message + seller + '\n\n🧾 Votre reçu ' + receiptNo(sale) + ' (PDF) : ' + pdfUrl
      : receiptText() + seller;
    window.open(waLink(sale.customer_phone, text), '_blank', 'noopener');
  }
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
  // Premium : envoyer une vraie facture (logo, NINEA, RCCM, signature) au lieu du reçu
  const premium = isPremium(shop);
  const canInvoice = premium && !sale.pending && !cancelled;
  const [docType, setDocType] = useState('recu');
  const [inv, setInv] = useState({ no: sale.invoice_no || '', url: '', state: 'idle' });
  async function prepareInvoice() {
    setErr('');
    setInv((v) => ({ ...v, state: 'busy' }));
    try {
      let no = inv.no || sale.invoice_no;
      if (!no) {
        const r = await sb.rpc('make_invoice', { p_sale: sale.id });
        if (r.error) throw r.error;
        no = r.data;
      }
      const up = await uploadInvoice({ ...sale, invoice_no: no }, shop, no).catch(() => null);
      setInv({ no, url: up ? up.url : '', state: 'ready' });
      return no;
    } catch (e) {
      setInv((v) => ({ ...v, state: 'idle' }));
      setErr(/could not find|make_invoice/i.test(String(e && e.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(e));
      return null;
    }
  }
  function chooseDoc(t) {
    setDocType(t);
    if (t === 'facture' && inv.state === 'idle') prepareInvoice();
  }
  function sendInvoice() {
    const seller = '\nVendeur : ' + (sale.staff_name || (shop && shop.owner_name) || "Chef d'entreprise");
    const text = message + seller + '\n\n🧾 Votre facture ' + inv.no + ' (PDF) : ' + inv.url;
    window.open(waLink(sale.customer_phone, text), '_blank', 'noopener');
  }
  async function shareInvoice() {
    setBusy('share');
    try {
      const no = inv.no || (await prepareInvoice());
      if (!no) { setBusy(''); return; }
      const file = await buildInvoicePdf({ ...sale, invoice_no: no }, shop, no);
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], text: message, title: file.name }); setBusy(''); return; } catch (e) { if (e && e.name === 'AbortError') { setBusy(''); return; } }
      }
      downloadFile(file);
      toast('Facture téléchargée : joignez-la dans la discussion WhatsApp');
    } catch (e) { setErr(errMsg(e)); }
    setBusy('');
  }
  async function downloadInvoice() {
    try {
      const no = inv.no || (await prepareInvoice());
      if (no) downloadFile(await buildInvoicePdf({ ...sale, invoice_no: no }, shop, no));
    } catch (e) { setErr(errMsg(e)); }
  }
  const isInv = canInvoice && docType === 'facture';

  return (
    <Sheet title={(isInv && inv.no ? 'Facture ' + inv.no : 'Reçu ' + receiptNo(sale))} onClose={onClose}>
      <div className="receipt">
        <div className="receipt-head">
          <strong>{(shop && shop.company) || 'Yaltris'}</strong>
          <span className="receipt-when">
            <span className="muted">{fmtDate(sale.created_at)} à {fmtTime(sale.created_at)}</span>
            {sale.date_changed && sale.entered_at && <span className="muted small">Saisie le {fmtDate(sale.entered_at)} à {fmtTime(sale.entered_at)}</span>}
          </span>
        </div>
        <div className="receipt-meta">
          <span>Client : <b>{sale.customer_name}</b>{sale.customer_phone ? ' · ' + prettyPhone(sale.customer_phone) : ''}</span>
          <span>Vendeur : {sale.staff_name || (shop && shop.owner_name) || "Chef d'entreprise"}</span>
          <span>Paiement : {paymentLabel(sale.payment_method)}</span>
        </div>
        <div className="receipt-lines">
          {(sale.sale_items || []).map((l, i) => {
            const q = cancelled ? l.qty : l.qty - (l.cancelled_qty || 0);
            if (!cancelled && q <= 0) {
              return <div className="row line-cancelled" key={l.id || i}><s>{l.qty} × {l.name}</s><span>annulé</span></div>;
            }
            return (
              <div className="row" key={l.id || i}>
                <span>{q} × {l.name}{!cancelled && l.cancelled_qty ? <em className="line-cancelled"> ({l.cancelled_qty} annulé)</em> : null}</span>
                <span>{fmt(q * l.unit_price)}</span>
              </div>
            );
          })}
        </div>
        {!cancelled && (sale.discount > 0 || sale.goodwill > 0 || sale.delivery_fee > 0) && (
          <div className="subtotals">
            <div><span>Sous-total</span><span>{fmt(sale.total + (sale.discount || 0) + (sale.goodwill || 0) - (sale.delivery_fee || 0))}</span></div>
            {sale.delivery_fee > 0 && <div><span>Livraison</span><span>+ {fmt(sale.delivery_fee)}</span></div>}
            {sale.discount > 0 && <div className="disc"><span>Remise</span><span>− {fmt(sale.discount)}</span></div>}
            {sale.goodwill > 0 && <div className="disc"><span>Geste commercial{sale.goodwill_note ? ' (' + sale.goodwill_note + ')' : ''}</span><span>− {fmt(sale.goodwill)}</span></div>}
          </div>
        )}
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
      {canInvoice && (
        <div className="seg-mini doc-choice" role="radiogroup" aria-label="Document à envoyer">
          <button type="button" className={docType === 'recu' ? 'on' : ''} onClick={() => chooseDoc('recu')}>Reçu</button>
          <button type="button" className={docType === 'facture' ? 'on' : ''} onClick={() => chooseDoc('facture')}>Facture{inv.no ? ' ' + inv.no : ''}</button>
        </div>
      )}
      {isInv && (
        <>
          {!(shop && (shop.logo || shop.ninea)) && <p className="muted small center">Astuce : ajoutez votre logo, NINEA, RCCM et signature dans Réglages → Mon compte (en haut).</p>}
          {sale.customer_phone ? (
            <button className="btn whatsapp block" onClick={sendInvoice} disabled={inv.state !== 'ready' || !inv.url}>
              {inv.state === 'busy' ? <><span className="spinner" /> Préparation de la facture…</> : <><Icon name="chat" size={18} /> Envoyer la facture à {prettyPhone(sale.customer_phone)}</>}
            </button>
          ) : (
            <button className="btn block whatsapp" onClick={shareInvoice} disabled={busy === 'share' || inv.state === 'busy'}>
              {busy === 'share' || inv.state === 'busy' ? <span className="spinner" /> : <Icon name="chat" size={18} />} Envoyer la facture PDF sur WhatsApp
            </button>
          )}
          {sale.customer_phone && inv.state === 'ready' && !inv.url && <button className="btn block" onClick={shareInvoice}><Icon name="share" size={18} /> Partager la facture PDF</button>}
          <div className="small-actions">
            <button className="link-btn" onClick={downloadInvoice}><Icon name="download" size={15} /> Télécharger la facture</button>
          </div>
        </>
      )}
      {!isInv && canSend && (
        <button className="btn whatsapp block" onClick={sendToClient} disabled={pdfState === 'busy'}>
          {pdfState === 'busy' ? <><span className="spinner" /> Préparation du reçu PDF…</> : <><Icon name="chat" size={18} /> Envoyer le reçu PDF à {prettyPhone(sale.customer_phone)}</>}
        </button>
      )}
      {!isInv && canSend && pdfState === 'failed' && <p className="muted small center">Le PDF n'a pas pu être mis en ligne : le reçu sera envoyé en texte.</p>}
      {!isInv && !sale.pending && !cancelled && !sale.customer_phone && (
        <button className="btn block whatsapp" onClick={send} disabled={busy === 'share'}>
          {busy === 'share' ? <span className="spinner" /> : <Icon name="chat" size={18} />} Envoyer le reçu PDF sur WhatsApp
        </button>
      )}
      {!isInv && !sale.pending && (
        <div className="small-actions">
          <button className="link-btn" onClick={download}><Icon name="download" size={15} /> Télécharger</button>
          {!cancelled && <button className="link-btn danger" onClick={() => setCancelOpen(!cancelOpen)}><Icon name="x" size={15} /> Annuler des produits</button>}
        </div>
      )}
      {cancelOpen && !cancelled && !sale.pending && <CancelItems sale={sale} onDone={() => setCancelOpen(false)} />}
    </Sheet>
  );
}
