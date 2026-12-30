import { useEffect, useMemo, useRef, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import {
  DELIVERY, PAYMENTS, capFirst, capName, normPhone, deliveryOf, errMsg, fillMessage, fmt, fmtDate, fmtIso, fmtTime, liveItems, liveQty, plural, prettyPhone, receiptNo, todayIso,
} from '../lib/format.js';
import { customerStats, prospectAlert, remainingOf, zonesOf } from '../lib/clients.js';
import { Button, Card, Empty, ErrorText, Field, Icon, PayPicker, Pill, RelanceButton, SaveButton, Segmented, WhatsAppComposer, useToast, DateInput } from '../components/ui.jsx';
import { canPickContacts, parseVcf, pickContacts, saveContacts } from '../lib/contacts.js';
import { DictateButton, DictateChain, VoiceNote } from '../components/Voice.jsx';
import { CancelItems } from '../components/CancelItems.jsx';
import { useBackLayer } from '../lib/backstack.js';
import { sb } from '../lib/supabase.js';
import { MarketOrders } from '../components/MarketOrders.jsx';
import { isPremium } from '../lib/plans.js';
import { fillGroup, groupMessage, useGroupTemplates } from '../lib/groupMessages.js';
import { ActionMenu, PressRow, confirmAll } from '../components/LongPress.jsx';

const DOT = { ok: 'dot-ok', pending: 'dot-warn', late: 'dot-bad', none: '' };

// ---------------------------------------------------------------- Ardoise
function Ledger({ client, st }) {
  const { actions } = useShop();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('especes');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const L = st.ledger;
  if (L.status === 'none') return null;

  async function pay() {
    const a = parseInt(amount, 10);
    if (!(a > 0)) return setErr('Saisissez un montant.');
    if (a > L.debt) return setErr('Le montant dépasse la dette (' + fmt(L.debt) + ').');
    setBusy(true);
    setErr('');
    try {
      await actions.recordPayment(client.id, a, method);
      setAmount('');
      toast('Paiement enregistré');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }

  return (
    <div className={'ledger ' + L.status}>
      <div className="ledger-head">
        <span><Icon name="wallet" size={18} /> Ardoise</span>
        <strong>{L.debt ? fmt(L.debt) : 'À jour'}</strong>
      </div>
      <div className="ledger-status">
        {L.status === 'late' && <>En retard : {fmt(L.late)} dépassent l'échéance</>}
        {L.status === 'pending' && <>Paiement en cours, dans les délais</>}
        {L.status === 'ok' && <>Toutes les ventes à crédit sont payées</>}
      </div>
      {L.open.map((s) => (
        <div className="row" key={s.id}>
          <div className="grow">
            <div>{receiptNo(s)} · {fmtDate(s.created_at)}</div>
            <div className="muted small">
              Total {fmt(s.total)} · payé {fmt(s.amount_paid || 0)}{s.due_date ? ' · échéance ' + fmtIso(s.due_date) : ''}
            </div>
          </div>
          <span className={'b ' + (s.due_date && s.due_date < todayIso() ? 'bad' : 'warn')}>{fmt(remainingOf(s))}</span>
        </div>
      ))}
      {L.debt > 0 && (
        <div className="pay-form">
          <div className="inline">
            <input type="number" inputMode="numeric" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Montant reçu" aria-label="Montant reçu" />
            <Button variant="primary" icon="wallet" busy={busy} onClick={pay}>Encaisser</Button>
          </div>
          <button type="button" className="link-btn" onClick={() => setAmount(String(L.debt))}>Tout payer ({fmt(L.debt)})</button>
          <PayPicker small value={method} onChange={setMethod} options={PAYMENTS.filter((p) => p.id !== 'credit')} />
          <ErrorText>{err}</ErrorText>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Annulation vente
function CancelSection({ sales }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(null);
  if (!sales.length) return null;
  const sale = sales.find((s) => s.id === sel);
  return (
    <div className="cancel-section">
      <button type="button" className="card-head as-toggle sub-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h4 className="sub"><Icon name="x" size={16} /> Annulation vente</h4>
        <span className="chev-btn" style={{ transform: open ? 'none' : 'rotate(-90deg)' }}><Icon name="chevron" size={18} /></span>
      </button>
      {open && (
        <div className="stack">
          {sales.map((s) => (
            <label className={'check sale-pick' + (sel === s.id ? ' on' : '')} key={s.id}>
              <input type="radio" name="cancel-sale" checked={sel === s.id} onChange={() => setSel(s.id)} />
              <span>
                <b>{receiptNo(s)}</b> · {fmtDate(s.created_at)} · {fmt(s.total)}
                <span className="muted small"> — {liveItems(s).map((l) => liveQty(l) + ' × ' + l.name).join(', ')}</span>
              </span>
            </label>
          ))}
          {sale && <CancelItems key={sale.id} sale={sale} onDone={() => setSel(null)} />}
        </div>
      )}
    </div>
  );
}

// Geste commercial : baisser le montant d'une vente déjà faite
function GoodwillSection({ sales }) {
  const { actions } = useShop();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!sales.length) return null;
  const sale = sales.find((s) => s.id === sel);
  async function apply() {
    const n = parseInt(amount, 10) || 0;
    setErr('');
    if (!sale) return setErr('Choisissez une vente.');
    if (n <= 0) return setErr('Saisissez un montant supérieur à 0.');
    if (n > sale.total) return setErr('Le geste dépasse le montant de la vente (' + fmt(sale.total) + ').');
    setBusy(true);
    try {
      await actions.addGoodwill(sale.id, n, note.trim());
      toast('Geste commercial de ' + fmt(n) + ' enregistré');
      setSel(null);
      setAmount('');
      setNote('');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  return (
    <div className="cancel-section goodwill-section">
      <button type="button" className="card-head as-toggle sub-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h4 className="sub"><Icon name="tag" size={16} /> Geste commercial</h4>
        <span className="chev-btn" style={{ transform: open ? 'none' : 'rotate(-90deg)' }}><Icon name="chevron" size={18} /></span>
      </button>
      {open && (
        <div className="stack">
          <p className="muted small">Choisissez la vente, puis le montant offert au client. Le total de la vente baisse d'autant{' '}(et sa dette, si c'est une vente à crédit).</p>
          {sales.map((s) => (
            <label className={'check sale-pick' + (sel === s.id ? ' on' : '')} key={s.id}>
              <input type="radio" name="goodwill-sale" checked={sel === s.id} onChange={() => setSel(s.id)} />
              <span>
                <b>{receiptNo(s)}</b> · {fmtDate(s.created_at)} · {fmt(s.total)}
                {s.goodwill > 0 && <span className="muted small"> · déjà {fmt(s.goodwill)} offerts</span>}
              </span>
            </label>
          ))}
          {sale && (
            <div className="goodwill-form">
              <div className="discount-row">
                <span><Icon name="tag" size={18} /> Montant</span>
                <input type="number" inputMode="numeric" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" aria-label="Montant du geste commercial en FCFA" />
                <em>FCFA</em>
              </div>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Raison (facultatif) : ex. retard de livraison" aria-label="Raison du geste commercial" />
              <ErrorText>{err}</ErrorText>
              <Button variant="primary" block icon="check" busy={busy} onClick={apply}>Appliquer le geste commercial</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Fiche client
function ClientDetail({ client, onBack, openReceipt }) {
  const { sales, shop, actions } = useShop();
  const toast = useToast();
  const st = customerStats(client, sales, (shop && shop.inactivity_days) || 30);
  const [notes, setNotes] = useState(client.notes || '');
  const [follow, setFollow] = useState(client.follow_up || '');
  const [zone, setZone] = useState(client.zone || '');
  const [address, setAddress] = useState(client.address || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [eName, setEName] = useState(client.name || '');
  const [ePhone, setEPhone] = useState(client.phone ? prettyPhone(client.phone) : '');
  const [editErr, setEditErr] = useState('');
  const snap = JSON.stringify([notes, follow, zone, address]);
  const [savedSnap, setSavedSnap] = useState(snap); // rien à enregistrer tant qu'on ne modifie pas

  // Modifier le nom, le numéro ou l'adresse (l'historique des achats reste lié au client)
  async function saveIdentity() {
    const name = capName(eName.trim());
    const phone = normPhone(ePhone);
    setEditErr('');
    if (!name) return setEditErr('Saisissez le nom du client.');
    if (ePhone.trim() && phone.length < 9) return setEditErr('Numéro WhatsApp incomplet.');
    setBusy(true);
    try {
      await actions.updateCustomer(client.id, { name, phone: phone || null, address: address.trim() });
      setEName(name);
      setEditing(false);
      toast('Client modifié');
    } catch (e) {
      const m = String((e && (e.message || e.code)) || '');
      setEditErr(/23505|duplicate|uniq/i.test(m) ? 'Ce numéro est déjà enregistré pour un autre client.' : errMsg(e));
    }
    setBusy(false);
  }

  async function save() {
    setBusy(true);
    setErr('');
    try {
      await actions.updateCustomer(client.id, { notes: notes.trim(), follow_up: follow || null, zone: zone.trim(), address: address.trim() });
      setSavedSnap(snap);
      toast('Fiche enregistrée');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  async function saveVoice(v) {
    setBusy(true);
    try {
      await actions.updateCustomer(client.id, { voice_note: v });
      toast(v ? 'Note vocale enregistrée' : 'Note vocale supprimée');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }

  async function delClient() {
    if (!window.confirm('Supprimer la fiche de ' + client.name + ' ?\n\nSes ventes restent dans l\'historique. La fiche va dans la corbeille : vous pourrez la restaurer pendant 30 jours (Réglages > Corbeille).')) return;
    try {
      await actions.deleteCustomer(client.id);
      toast('Fiche client supprimée');
      onBack();
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  return (
    <Card>
      <button className="back" onClick={onBack}><Icon name="back" size={18} /> Retour à la liste</button>
      <div className="detail-head">
        <button type="button" className="name-edit" onClick={() => setEditing(!editing)} aria-expanded={editing} aria-label="Modifier le nom, le numéro ou l'adresse">
          <strong>{client.name} <Icon name="edit" size={16} /></strong>
          <div className="muted">{client.phone ? prettyPhone(client.phone) : 'Pas de numéro WhatsApp'}{client.zone ? ' · ' + client.zone : ''}</div>
        </button>
        <Pill tone={st.tier.tone}>{st.tier.label}</Pill>
      </div>
      {editing && (
        <div className="edit-client">
          <Field label="Nom du client">
            <div className="with-mic">
              <input value={eName} onChange={(e) => setEName(e.target.value)} onBlur={() => setEName(capName(eName))} placeholder="Ex. Awa Diop" />
              <DictateButton label="Dicter le nom" onText={(t) => setEName(capName(t))} />
            </div>
          </Field>
          <Field label="Numéro WhatsApp">
            <input type="tel" inputMode="tel" value={ePhone} onChange={(e) => setEPhone(e.target.value)} placeholder="Ex. 77 123 45 67" />
          </Field>
          <Field label="Adresse">
            <div className="with-mic">
              <input value={address} onChange={(e) => setAddress(e.target.value)} onBlur={() => setAddress(capFirst(address))} placeholder="Ex. Médina, Rue 11 x 22" />
              <DictateButton label="Dicter l'adresse" onText={(t) => setAddress(capFirst(t))} />
            </div>
          </Field>
          <ErrorText>{editErr}</ErrorText>
          <div className="grid2">
            <Button onClick={() => { setEditing(false); setEName(client.name); setEPhone(client.phone ? prettyPhone(client.phone) : ''); setAddress(client.address || ''); setEditErr(''); }}>Annuler</Button>
            <Button variant="primary" icon="save" busy={busy} onClick={saveIdentity}>Enregistrer</Button>
          </div>
        </div>
      )}
      {client.phone && (
        <button type="button" className="link-btn" onClick={() => saveContacts([{ ...client, zone, address }], shop && shop.company)}>
          <Icon name="contact" size={16} /> Enregistrer dans mon téléphone
        </button>
      )}
      {st.inactive && (
        <div className="note warn"><Icon name="bell" size={16} /> Aucun achat depuis {st.since} jours : pensez à le relancer.</div>
      )}
      <div className="kpis three">
        <div className="kpi"><div className="v">{st.count}</div><div className="l">Achats</div></div>
        <div className="kpi"><div className="v">{fmt(st.total)}</div><div className="l">Total dépensé</div></div>
        <div className="kpi"><div className="v">{st.last ? fmtDate(st.last) : '-'}</div><div className="l">Dernier achat</div></div>
      </div>

      <Ledger client={client} st={st} />

      <h4 className="sub">Livraison</h4>
      <div className="grid2">
        <Field label="Zone / quartier"><input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Ex. Médina" /></Field>
        <Field label="Adresse précise"><input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Ex. Rue 11 x 22" /></Field>
      </div>

      <h4 className="sub">Suivi</h4>
      <Field label="Notes de suivi">
        <div className="with-mic top">
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Goûts, format préféré, remarques..." />
          <DictateButton label="Dicter une note" onText={(t) => setNotes((n) => (n ? n + ' ' : '') + t)} />
        </div>
      </Field>
      <Field label="Date de relance"><DateInput value={follow} onChange={(e) => setFollow(e.target.value)} /></Field>
      <ErrorText>{err}</ErrorText>
      <SaveButton saved={savedSnap === snap} busy={busy} onClick={save} savedLabel="Fiche enregistrée">Enregistrer la fiche</SaveButton>

      <h4 className="sub">Note vocale</h4>
      <VoiceNote value={client.voice_note} onSave={saveVoice} busy={busy} />

      {client.phone && (
        <RelanceButton phone={client.phone} followUp={client.follow_up}
          initial={fillMessage(shop, 'msg_client', { cliente: client.name, zone: client.zone || '' })} />
      )}

      <GoodwillSection sales={st.all.filter((s) => s.status === 'paid' && s.total > 0 && !s.pending)} />
      <CancelSection sales={st.all.filter((s) => s.status === 'paid')} />

      <h4 className="sub">Historique des achats</h4>
      {!st.all.length ? <Empty>Aucun achat.</Empty> : st.all.map((s) => {
        const rest = remainingOf(s);
        const d = deliveryOf(s.delivery_status);
        return (
          <button className="row clickable" key={s.id} onClick={() => openReceipt(s)}>
            <div className="grow">
              <div>{receiptNo(s)} · {fmtDate(s.created_at)} {fmtTime(s.created_at)}</div>
              <div className="muted small">{liveItems(s).map((l) => (s.status === 'cancelled' ? l.qty : liveQty(l)) + ' × ' + l.name).join(', ')}</div>
              <div className="chips tight">
                {s.payment_method === 'credit' && s.status === 'paid' && (
                  <Pill tone={rest ? (s.due_date && s.due_date < todayIso() ? 'danger' : 'warn') : 'ok'}>
                    {rest ? 'À crédit · reste ' + fmt(rest) : 'Crédit soldé'}
                  </Pill>
                )}
                {d && s.status === 'paid' && <Pill tone={d.tone}>{d.short}</Pill>}
              </div>
            </div>
            {s.status === 'cancelled' ? <Pill tone="danger">Annulée</Pill> : <span>{fmt(s.total)}</span>}
          </button>
        );
      })}
      <div className="center" style={{ marginTop: 14 }}>
        <button type="button" className="link-btn danger" onClick={delClient}><Icon name="trash" size={15} /> Supprimer la fiche client</button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Message groupé
const SENT_KEY = 'yak-group-sent';
function GroupMessage({ list }) {
  const { shop } = useShop();
  const [tpls] = useGroupTemplates();
  const [text, setText] = useState('');
  const [edited, setEdited] = useState(false);
  const [sent, setSent] = useState(() => { try { return JSON.parse(sessionStorage.getItem(SENT_KEY) || '{}'); } catch { return {}; } });
  useEffect(() => { if (!edited) setText(groupMessage(shop, tpls)); }, [shop, tpls, edited]);
  const withPhone = list.filter(({ c }) => c.phone);
  const done = withPhone.filter(({ c }) => sent[c.id]).length;
  const next = withPhone.find(({ c }) => !sent[c.id]);
  function mark(id, v = true) {
    const n = { ...sent, [id]: v };
    if (!v) delete n[id];
    setSent(n);
    try { sessionStorage.setItem(SENT_KEY, JSON.stringify(n)); } catch { /* ignoré */ }
  }
  function restart() {
    setSent({});
    try { sessionStorage.removeItem(SENT_KEY); } catch { /* ignoré */ }
  }
  const href = (c) => 'https://wa.me/' + c.phone + '?text=' + encodeURIComponent(fillGroup(text, shop, c.name));
  return (
    <Card collapsible defaultOpen={false} title="Message groupé" icon="chat" tone="green" right={<span className="muted">{plural(withPhone.length, 'client', 'clients')}</span>}>
      <p className="muted small">
        Un message à tous les clients affichés (les filtres ci-dessous s'appliquent). Appuyez sur « Envoyer au suivant » : WhatsApp s'ouvre avec le message prêt, envoyez-le puis revenez ici pour le client suivant.
      </p>
      <textarea rows={4} value={text} onChange={(e) => { setText(e.target.value); setEdited(true); }} aria-label="Message groupé" />
      {edited && <button type="button" className="link muted" onClick={() => setEdited(false)}>Reprendre mon message enregistré</button>}
      {!withPhone.length ? <Empty>Aucun client avec numéro.</Empty> : (
        <>
          <div className="progress-line"><span style={{ width: Math.round((done / withPhone.length) * 100) + '%' }} /></div>
          <p className="muted small center">{done} / {withPhone.length} envoyés</p>
          {next ? (
            <a className="btn primary block whatsapp" target="_blank" rel="noopener noreferrer" href={href(next.c)} onClick={() => mark(next.c.id)}>
              <Icon name="chat" size={18} /> Envoyer au suivant : {next.c.name}
            </a>
          ) : (
            <p className="center ok-text">Message envoyé à tous ✓</p>
          )}
          <details className="group-list">
            <summary>Voir la liste</summary>
            {withPhone.map(({ c }) => (
              <div className="row" key={c.id}>
                <div className="grow"><div className="b">{c.name}</div><div className="muted small">{prettyPhone(c.phone)}</div></div>
                {sent[c.id]
                  ? <button type="button" className="link-btn" onClick={() => mark(c.id, false)}>✓ Envoyé</button>
                  : <a className="btn small whatsapp" target="_blank" rel="noopener noreferrer" href={href(c)} onClick={() => mark(c.id)}><Icon name="chat" size={16} /> Envoyer</a>}
              </div>
            ))}
          </details>
          {done > 0 && <button type="button" className="link muted" onClick={restart}>Recommencer l'envoi</button>}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Livraison groupée
function GroupDelivery({ zone, list }) {
  const { shop } = useShop();
  const [tpl, setTpl] = useState('');
  useEffect(() => {
    setTpl(fillMessage(shop, 'msg_promo', { cliente: '{cliente}', zone }));
  }, [shop, zone]);
  const withPhone = list.filter(({ c }) => c.phone);
  return (
    <Card title={'Livraison groupée · ' + zone} icon="truck" tone="green" right={<span className="muted">{plural(withPhone.length, 'client', 'clients')}</span>}>
      <p className="muted small">Proposez une promotion de livraison à toutes les clients de la zone. Modifiez le message puis écrivez à chacune.</p>
      <textarea rows={3} value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="Message de promotion" />
      {!withPhone.length ? <Empty>Aucun client avec numéro dans cette zone.</Empty> : withPhone.map(({ c }) => (
        <div className="row" key={c.id}>
          <div className="grow"><div className="b">{c.name}</div><div className="muted small">{c.address || prettyPhone(c.phone)}</div></div>
          <a className="btn small whatsapp" target="_blank" rel="noopener noreferrer"
            href={'https://wa.me/' + c.phone + '?text=' + encodeURIComponent(tpl.replace(/\{cliente\}/g, c.name))}>
            <Icon name="chat" size={16} /> Envoyer
          </a>
        </div>
      ))}
    </Card>
  );
}

// ---------------------------------------------------------------- Commandes
function Orders({ openReceipt, goSell }) {
  const { sales, actions, shop } = useShop();
  const toast = useToast();
  const [status, setStatus] = useState('ouvertes');
  const [zone, setZone] = useState('');
  const orders = sales.filter((s) => s.delivery_status && s.status === 'paid');
  const zones = [...new Set(orders.map((s) => s.delivery_zone).filter(Boolean))].sort();
  const shown = orders
    .filter((s) => (status === 'ouvertes' ? s.delivery_status !== 'livree' : status === 'toutes' ? true : s.delivery_status === status))
    .filter((s) => !zone || s.delivery_zone === zone);
  const count = (id) => orders.filter((s) => s.delivery_status === id).length;

  async function advance(s) {
    const d = deliveryOf(s.delivery_status);
    if (!d || !d.next) return;
    try {
      await actions.setDelivery(s.id, d.next);
      toast(deliveryOf(d.next).label);
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <div className="stack-lg">
      {isPremium(shop) && <MarketOrders goSell={goSell} shop={shop} />}
      <Card title="Suivi des commandes" icon="truck" tone="cyan">
        <div className="kpis three">
          {DELIVERY.map((d) => (
            <button key={d.id} className={'kpi as-btn' + (status === d.id ? ' sel' : '')} onClick={() => setStatus(status === d.id ? 'ouvertes' : d.id)}>
              <div className="v">{count(d.id)}</div><div className="l">{d.short}</div>
            </button>
          ))}
        </div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
            <option value="ouvertes">À livrer</option>
            <option value="toutes">Tous</option>
            {DELIVERY.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
          <select value={zone} onChange={(e) => setZone(e.target.value)} aria-label="Zone">
            <option value="">Toutes les zones</option>
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </div>
      </Card>
      <Card>
        {!shown.length ? <Empty>Aucune commande. Cochez « À livrer » lors d'une vente pour la suivre ici.</Empty> : shown.map((s) => {
          const d = deliveryOf(s.delivery_status);
          return (
            <div className="row wrap" key={s.id}>
              <button className="grow row-link" onClick={() => openReceipt(s)}>
                <div className="b">{s.customer_name} <span className="muted small">· {receiptNo(s)}</span></div>
                <div className="muted small">{[s.delivery_zone, s.delivery_address].filter(Boolean).join(' · ') || 'Adresse non précisée'}</div>
                <div className="muted small">{liveItems(s).map((l) => (s.status === 'cancelled' ? l.qty : liveQty(l)) + ' × ' + l.name).join(', ')} · {fmt(s.total)}</div>
              </button>
              <Pill tone={d.tone}>{d.short}</Pill>
              {d.next && <div className="row-actions"><Button small variant="primary" icon="truck" onClick={() => advance(s)}>{d.nextLabel}</Button></div>}
            </div>
          );
        })}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Prospects
function ProspectForm({ onDone }) {
  const { actions } = useShop();
  const toast = useToast();
  const [f, setF] = useState({ name: '', phone: '', interest: '', zone: '', notes: '', follow_up: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save() {
    if (!f.name.trim()) return setErr('Saisissez le nom du prospect.');
    setBusy(true);
    try {
      await actions.addProspect({ ...f, name: f.name.trim() });
      toast('Prospect ajouté');
      onDone();
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  return (
    <div className="stack sub-form">
      <div className="frow">
        <label className="lf"><span>Nom</span><input value={f.name} onChange={set('name')} placeholder="Ex. Mariama Ba" /></label>
        <DictateChain steps={[
          { key: 'name', label: 'Dites le nom…', apply: (t) => setF((x) => ({ ...x, name: t })) },
          { key: 'phone', label: 'Dites le numéro de téléphone…', apply: (t) => setF((x) => ({ ...x, phone: /\d/.test(t) ? t.replace(/[^\d ]/g, '').trim() : t })) },
          { key: 'zone', label: "Dites le quartier ou l'adresse…", apply: (t) => setF((x) => ({ ...x, zone: t })) },
        ]} />
      </div>
      <div className="frow">
        <label className="lf"><span>Numéro WhatsApp</span><input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="Ex. 77 123 45 67" /></label>
        {canPickContacts()
          ? <button type="button" className="side-icon" aria-label="Choisir dans mes contacts" title="Mes contacts"
              onClick={async () => { try { const [c] = await pickContacts(false); if (c) setF((x) => ({ ...x, name: c.name, phone: c.phone })); } catch { /* annulé */ } }}>
              <Icon name="contact" size={18} /></button>
          : <span />}
      </div>
      <div className="grid2">
        <Field label="Zone / quartier"><input value={f.zone} onChange={set('zone')} placeholder="Ex. Médina" /></Field>
      </div>
      <Field label="Produit ou besoin discuté"><input value={f.interest} onChange={set('interest')} placeholder="Ex. Parfum pour un mariage" /></Field>
      <Field label="Notes">
        <div className="with-mic top">
          <textarea rows={3} value={f.notes} onChange={set('notes')} placeholder="Ce qui l'a retenue, objections, quand revenir..." />
          <DictateButton label="Dicter une note" onText={(t) => setF((x) => ({ ...x, notes: (x.notes ? x.notes + ' ' : '') + t }))} />
        </div>
      </Field>
      <Field label="Date de relance"><DateInput value={f.follow_up} onChange={set('follow_up')} /></Field>
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block icon="save" busy={busy} onClick={save}>Enregistrer le prospect</Button>
    </div>
  );
}

function ProspectDetail({ p, onBack, goSell }) {
  const { shop, actions } = useShop();
  const toast = useToast();
  const [notes, setNotes] = useState(p.notes || '');
  const [follow, setFollow] = useState(p.follow_up || '');
  const [zone, setZone] = useState(p.zone || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const al = prospectAlert(p, (shop && shop.inactivity_days) || 30);
  const pSnap = JSON.stringify([notes, follow, zone]);
  const [pSavedSnap, setPSavedSnap] = useState(pSnap);
  async function save() {
    try {
      await actions.updateProspect(p.id, { notes: notes.trim(), follow_up: follow || null, zone: zone.trim() });
      setPSavedSnap(pSnap);
      toast('Prospect enregistré');
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  async function saveVoice(v) {
    setBusy(true);
    try {
      await actions.updateProspect(p.id, { voice_note: v });
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  async function del() {
    if (!window.confirm('Supprimer ' + p.name + ' des prospects ?\n\nVous pourrez le restaurer pendant 30 jours depuis Réglages > Corbeille.')) return;
    try {
      await actions.deleteProspect(p.id);
      toast('Prospect supprimé');
      onBack();
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  return (
    <Card>
      <button className="back" onClick={onBack}><Icon name="back" size={18} /> Retour à la liste</button>
      <div className="detail-head">
        <div>
          <strong>{p.name}</strong>
          <div className="muted">{p.phone ? prettyPhone(p.phone) : 'Pas de numéro WhatsApp'}{p.zone ? ' · ' + p.zone : ''}</div>
        </div>
      </div>
      {al.silent && <div className="note warn"><Icon name="bell" size={16} /> Pas de nouvelles depuis {al.days} jours.</div>}
      <p className="muted">Intérêt : {p.interest || 'non précisé'}</p>
      <Field label="Zone / quartier"><input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Ex. Médina" /></Field>
      <Field label="Notes de suivi">
        <div className="with-mic top">
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <DictateButton label="Dicter une note" onText={(t) => setNotes((n) => (n ? n + ' ' : '') + t)} />
        </div>
      </Field>
      <Field label="Date de relance"><DateInput value={follow} onChange={(e) => setFollow(e.target.value)} /></Field>
      <ErrorText>{err}</ErrorText>
      <div className="stack">
        <SaveButton saved={pSavedSnap === pSnap} onClick={save} savedLabel="Fiche enregistrée">Enregistrer</SaveButton>
        <h4 className="sub">Note vocale</h4>
        <VoiceNote value={p.voice_note} onSave={saveVoice} busy={busy} />
        {p.phone && (
          <RelanceButton phone={p.phone} followUp={p.follow_up}
            initial={fillMessage(shop, 'msg_prospect', { cliente: p.name, interet: p.interest || 'nos produits', zone: p.zone || '' })} />
        )}
        <Button block icon="sale" onClick={() => goSell({ name: p.name, phone: p.phone || '' })}>Conclure une vente</Button>
        <button type="button" className="link-btn danger" onClick={del}><Icon name="trash" size={15} /> Supprimer le prospect</button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Ajout / import de clients
function ImportContacts() {
  const { actions } = useShop();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', address: '' });
  const [err, setErr] = useState('');
  const fileRef = useRef(null);

  async function save(list, manual) {
    if (!list.length) { setErr('Aucun contact trouvé.'); return; }
    setBusy(true);
    setErr('');
    try {
      const n = await actions.addCustomers(list);
      toast(n ? n + ' client(s) ajouté(s)' : 'Ces contacts sont déjà dans vos clients');
      if (manual) { setF({ name: '', phone: '', address: '' }); setForm(false); }
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  async function fromPhone() {
    setErr('');
    try {
      const list = await pickContacts(true);
      if (list.length) await save(list);
    } catch (e) {
      if (e && e.name !== 'AbortError' && e.name !== 'InvalidStateError') {
        setErr("Ce téléphone ne permet pas d'ouvrir les contacts ici. Utilisez « Fichier de contacts » ou « Nouveau client ».");
      }
    }
  }
  async function fromFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      await save(parseVcf(await file.text()));
    } catch {
      setErr('Impossible de lire ce fichier de contacts.');
    }
  }
  return (
    <div className="import-box">
      <div className="import-row">
        <Button small variant="primary" icon="userplus" onClick={() => { setForm(!form); setErr(''); }}>Nouveau client</Button>
      </div>
      {form && (
        <div className="sub-form stack">
          <div className="frow">
            <label className="lf"><span>Nom du client</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex. Awa Diop" /></label>
            <DictateChain steps={[
              { key: 'name', label: 'Dites le nom du client…', apply: (t) => setF((x) => ({ ...x, name: t })) },
              { key: 'phone', label: 'Dites le numéro de téléphone…', apply: (t) => setF((x) => ({ ...x, phone: /\d/.test(t) ? t.replace(/[^\d ]/g, '').trim() : t })) },
              { key: 'address', label: "Dites l'adresse…", apply: (t) => setF((x) => ({ ...x, address: t })) },
            ]} />
          </div>
          <div className="frow">
            <label className="lf"><span>Numéro WhatsApp</span><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" placeholder="Ex. 77 123 45 67" /></label>
            {canPickContacts()
              ? <button type="button" className="side-icon" aria-label="Choisir dans mes contacts"
                  onClick={async () => { try { const [c] = await pickContacts(false); if (c) setF((x) => ({ ...x, name: c.name, phone: c.phone })); } catch { /* annulé */ } }}>
                  <Icon name="contact" size={18} /></button>
              : <span />}
          </div>
          <div className="frow">
            <label className="lf"><span>Adresse</span><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Ex. Médina, Rue 11 x 22" /></label>
            <span />
          </div>
          <Button variant="primary" block icon="save" busy={busy}
            onClick={() => (f.name.trim() ? save([{ ...f, name: f.name.trim() }], true) : setErr('Saisissez le nom du client.'))}>Enregistrer le client</Button>
        </div>
      )}
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

// ---------------------------------------------------------------- Écran Clients
export function useClientAlerts() {
  const { customers, prospects, sales, shop } = useShop();
  return useMemo(() => {
    const days = (shop && shop.inactivity_days) || 30;
    const stats = customers.map((c) => ({ c, st: customerStats(c, sales, days) }));
    return {
      days,
      stats,
      inactive: stats.filter(({ st }) => st.inactive).length,
      late: stats.filter(({ st }) => st.ledger.status === 'late').length,
      prospects: prospects.filter((p) => prospectAlert(p, days).alert).length,
      toDeliver: sales.filter((s) => s.status === 'paid' && s.delivery_status && s.delivery_status !== 'livree').length,
    };
  }, [customers, prospects, sales, shop]);
}

export function Clients({ openReceipt, goSell, intent }) {
  const { customers, prospects, shop } = useShop();
  const alerts = useClientAlerts();
  const [view, setView] = useState((intent && intent.view) || 'clients');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState((intent && intent.filter) || 'toutes');
  const [zone, setZone] = useState('');
  const [selected, setSelected] = useState(null);
  const [selProspect, setSelProspect] = useState(null);
  const [adding, setAdding] = useState(false);
  const zones = useMemo(() => zonesOf(customers), [customers]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, '');
    return alerts.stats
      .filter(({ c }) => !t || c.name.toLowerCase().includes(t) || (digits && (c.phone || '').includes(digits)))
      .filter(({ c }) => !zone || (c.zone || '').toLowerCase() === zone.toLowerCase())
      .filter(({ st }) =>
        filter === 'toutes' ? true
          : filter === 'inactives' ? st.inactive
          : filter === 'dettes' ? st.ledger.debt > 0
          : filter === 'retard' ? st.ledger.status === 'late'
          : st.tier.id === filter)
      .sort((a, b) => b.st.last - a.st.last);
  }, [alerts.stats, q, zone, filter]);

  const days = alerts.days;
  const sortedProspects = [...prospects].sort((a, b) => {
    const A = prospectAlert(a, days).alert;
    const B = prospectAlert(b, days).alert;
    if (A !== B) return A ? -1 : 1;
    return (a.follow_up || '9999') < (b.follow_up || '9999') ? -1 : 1;
  });

  const client = selected && customers.find((c) => c.id === selected);
  const prospect = selProspect && prospects.find((p) => p.id === selProspect);
  // bouton Retour du téléphone : revient à la liste
  useBackLayer(!!client, () => setSelected(null));
  useBackLayer(!!prospect, () => setSelProspect(null));
  // le chef voit seulement le NOMBRE de clients de chaque vendeur
  const { me, actions } = useShop();
  const isOwner = !!(me && me.role !== 'staff');
  const toast = useToast();
  const [menu, setMenu] = useState(null);
  async function delClients(ids, all) {
    try {
      const n = await actions.deleteCustomers(ids, all);
      toast((n || 0) + ' client(s) mis à la corbeille (30 jours pour restaurer)');
    } catch (e) { toast(/could not find|delete_customers/i.test(String(e && e.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(e)); }
  }
  const [team, setTeam] = useState([]);
  useEffect(() => {
    if (!isOwner || !sb) return;
    sb.rpc('team_client_counts').then(({ data, error }) => { if (!error) setTeam((data || []).filter((t) => t.active !== false)); });
  }, [isOwner, customers.length]);
  const open = (id) => { setSelected(id); window.scrollTo(0, 0); };

  return (
    <div className="stack-lg">
      {menu && (
        <ActionMenu title={menu.name} onClose={() => setMenu(null)} items={[
          { label: 'Supprimer ce client', danger: true, onClick: () => { if (window.confirm('Supprimer « ' + menu.name + ' » ?\n\nIl ira dans la corbeille (30 jours pour le restaurer).')) delClients([menu.id], false); } },
          { label: 'Supprimer tous les clients (' + customers.length + ')', danger: true, onClick: () => { if (confirmAll('tous les clients', customers.length)) delClients([], true); } },
        ]} />
      )}
      <Segmented
        value={view}
        options={[
          { id: 'clients', label: 'Clients' },
          { id: 'orders', label: 'Commandes' + (alerts.toDeliver ? ' (' + alerts.toDeliver + ')' : '') },
          { id: 'prospects', label: 'Prospects' },
        ]}
        onChange={(v) => { setView(v); setSelected(null); setSelProspect(null); }}
      />

      {view === 'clients' && client && <ClientDetail client={client} onBack={() => setSelected(null)} openReceipt={openReceipt} />}
      {view === 'clients' && !client && (
        <>
          {isOwner && team.length > 0 && (
            <Card collapsible defaultOpen={false} title="Clients des vendeurs" icon="users" right={<span className="muted">{plural(team.reduce((x, t) => x + Number(t.clients || 0), 0), 'client', 'clients')}</span>}>
              <p className="muted small">Chaque vendeur gère ses propres clients. Vous voyez ici leur nombre ; leurs fiches restent privées.</p>
              {team.map((t) => (
                <div className="row" key={t.staff_id}>
                  <span className="grow">{t.name}</span>
                  <b>{plural(Number(t.clients || 0), 'client', 'clients')}</b>
                </div>
              ))}
            </Card>
          )}
          {(alerts.inactive > 0 || alerts.late > 0 || alerts.prospects > 0) && (
            <Card className="alerts">
              <div className="alerts-title"><Icon name="bell" size={18} /> À faire aujourd'hui</div>
              {alerts.late > 0 && (
                <button className="alert-line bad" onClick={() => setFilter('retard')}>
                  {plural(alerts.late, 'client a', 'clients ont')} une dette en retard
                </button>
              )}
              {alerts.inactive > 0 && (
                <button className="alert-line warn" onClick={() => setFilter('inactives')}>
                  {plural(alerts.inactive, 'client', 'clients')} sans achat depuis {days} jours ou plus
                </button>
              )}
              {alerts.prospects > 0 && (
                <button className="alert-line warn" onClick={() => setView('prospects')}>
                  {plural(alerts.prospects, 'prospect', 'prospects')} à relancer ou sans nouvelles
                </button>
              )}
            </Card>
          )}

          <GroupMessage list={rows} />

          <Card title="Clients" icon="users" tone="violet" right={<span className="muted">{plural(customers.length, 'client', 'clients')}</span>}>
            <ImportContacts />
            <div className="search">
              <Icon name="search" size={18} />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou numéro" aria-label="Rechercher un client" />
            </div>
            <div className="grid2 filters">
              <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrer">
                <option value="toutes">Tous</option>
                <option value="fidele">Fidèles</option>
                <option value="reguliere">Réguliers</option>
                <option value="nouvelle">Nouveaux</option>
                <option value="dettes">Avec une dette</option>
                <option value="retard">Dette en retard</option>
                <option value="inactives">Inactifs ({days} j)</option>
              </select>
              <select value={zone} onChange={(e) => setZone(e.target.value)} aria-label="Zone">
                <option value="">Toutes les zones</option>
                {zones.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </div>
            <div className="legend">
              <span><i className="dot-ok" /> À jour</span><span><i className="dot-warn" /> En cours</span><span><i className="dot-bad" /> En retard</span>
            </div>
            {isOwner && customers.length > 0 && <p className="muted small longpress-hint">Astuce : appui long sur un client pour le supprimer.</p>}
            {!customers.length ? (
              <Empty>Aucun client pour l'instant. Validez une vente pour créer une fiche.</Empty>
            ) : !rows.length ? (
              <Empty>Aucun client ne correspond.</Empty>
            ) : (
              rows.map(({ c, st }) => (
                <PressRow className="row clickable" key={c.id} onClick={() => open(c.id)} onLong={isOwner ? () => setMenu(c) : null}>
                  <div className={'avatar ' + (DOT[st.ledger.status] || '')}>{c.name.charAt(0).toUpperCase()}</div>
                  <div className="grow">
                    <div className="b">{c.name}</div>
                    <div className="muted small">
                      {[c.phone ? prettyPhone(c.phone) : 'Pas de numéro', c.zone].filter(Boolean).join(' · ')} · {plural(st.count, 'achat', 'achats')}
                    </div>
                    {(st.ledger.debt > 0 || st.inactive) && (
                      <div className="small">
                        {st.ledger.debt > 0 && <span className={st.ledger.status === 'late' ? 'bad b' : 'warn b'}>Doit {fmt(st.ledger.debt)} </span>}
                        {st.inactive && <span className="muted">· inactif depuis {st.since} j</span>}
                      </div>
                    )}
                  </div>
                  <Pill tone={st.tier.tone}>{st.tier.label}</Pill>
                </PressRow>
              ))
            )}
          </Card>
          {zone && <GroupDelivery zone={zone} list={rows} />}
        </>
      )}

      {view === 'orders' && <Orders openReceipt={openReceipt} goSell={goSell} />}

      {view === 'prospects' && prospect && <ProspectDetail p={prospect} onBack={() => setSelProspect(null)} goSell={goSell} />}
      {view === 'prospects' && !prospect && (
        <Card title="Prospects" icon="star" tone="gold" right={<span className="muted">{plural(prospects.length, 'prospect', 'prospects')}</span>}>
          <Button block icon={adding ? 'x' : 'userplus'} onClick={() => setAdding(!adding)}>{adding ? 'Fermer' : 'Ajouter un prospect'}</Button>
          {adding && <ProspectForm onDone={() => setAdding(false)} />}
          {!prospects.length ? (
            <Empty>Aucun prospect pour l'instant. Ajoutez les personnes avec qui vous avez échangé sans conclure de vente.</Empty>
          ) : (
            sortedProspects.map((p) => {
              const al = prospectAlert(p, days);
              return (
                <button className="row clickable" key={p.id} onClick={() => { setSelProspect(p.id); window.scrollTo(0, 0); }}>
                  <div className="grow">
                    <div className="b">{p.name}</div>
                    <div className="muted small">
                      {[p.interest || 'Produit non précisé', p.zone].filter(Boolean).join(' · ')} · {p.follow_up ? 'Relance le ' + fmtIso(p.follow_up) : 'Pas de relance prévue'}
                    </div>
                  </div>
                  {al.due ? <Pill tone="warn">À relancer</Pill> : al.silent ? <Pill tone="danger">Sans nouvelles</Pill> : null}
                </button>
              );
            })
          )}
        </Card>
      )}
    </div>
  );
}
