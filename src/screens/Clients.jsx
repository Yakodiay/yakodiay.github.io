import { useMemo, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { DAY, errMsg, fillMessage, fmt, fmtDate, fmtIso, fmtTime, plural, prettyPhone, receiptNo, todayIso, waLink } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Pill, Segmented, useToast } from '../components/ui.jsx';

function statsFor(c, sales) {
  const mine = sales.filter((s) => s.customer_id === c.id && s.status === 'paid');
  const last = mine.reduce((m, s) => Math.max(m, Date.parse(s.created_at)), 0);
  const total = mine.reduce((t, s) => t + s.total, 0);
  let status = { tone: 'violet', label: 'Nouvelle' };
  if (!mine.length) status = { tone: 'neutral', label: 'Sans achat' };
  else if ((Date.now() - last) / DAY > 30) status = { tone: 'warn', label: 'À relancer' };
  else if (mine.length >= 2) status = { tone: 'ok', label: 'Fidèle' };
  if (c.follow_up && c.follow_up <= todayIso()) status = { tone: 'warn', label: 'À relancer' };
  return { mine, last, total, count: mine.length, status };
}

function ClientDetail({ client, onBack, openReceipt }) {
  const { sales, shop, actions } = useShop();
  const toast = useToast();
  const st = statsFor(client, sales);
  const [notes, setNotes] = useState(client.notes || '');
  const [follow, setFollow] = useState(client.follow_up || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const history = sales.filter((s) => s.customer_id === client.id);

  async function save() {
    setBusy(true);
    setErr('');
    try {
      await actions.updateCustomer(client.id, { notes: notes.trim(), follow_up: follow || null });
      toast('Fiche enregistrée');
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }

  return (
    <Card>
      <button className="back" onClick={onBack}><Icon name="back" size={18} /> Retour à la liste</button>
      <div className="detail-head">
        <div>
          <strong>{client.name}</strong>
          <div className="muted">{client.phone ? prettyPhone(client.phone) : 'Pas de numéro WhatsApp'}</div>
        </div>
        <Pill tone={st.status.tone}>{st.status.label}</Pill>
      </div>
      <div className="kpis three">
        <div className="kpi"><div className="v">{st.count}</div><div className="l">Achats</div></div>
        <div className="kpi"><div className="v">{fmt(st.total)}</div><div className="l">Total dépensé</div></div>
        <div className="kpi"><div className="v">{st.last ? fmtDate(st.last) : '-'}</div><div className="l">Dernier achat</div></div>
      </div>
      <Field label="Notes de suivi">
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Goûts, format préféré, remarques..." />
      </Field>
      <Field label="Date de relance"><input type="date" value={follow} onChange={(e) => setFollow(e.target.value)} /></Field>
      <ErrorText>{err}</ErrorText>
      <div className="stack">
        <Button variant="primary" block busy={busy} onClick={save}>Enregistrer la fiche</Button>
        {client.phone && (
          <a className="btn whatsapp block" target="_blank" rel="noopener noreferrer"
            href={waLink(client.phone, fillMessage(shop, 'msg_client', { cliente: client.name }))}>
            Message de relance WhatsApp
          </a>
        )}
      </div>
      <h4 className="sub">Historique des achats</h4>
      {!history.length ? <Empty>Aucun achat.</Empty> : history.map((s) => (
        <button className="row clickable" key={s.id} onClick={() => openReceipt(s)}>
          <div className="grow">
            <div>{receiptNo(s)} · {fmtDate(s.created_at)} {fmtTime(s.created_at)}</div>
            <div className="muted small">{(s.sale_items || []).map((l) => l.qty + ' × ' + l.name).join(', ')}</div>
          </div>
          {s.status === 'cancelled' ? <Pill tone="danger">Annulée</Pill> : <span>{fmt(s.total)}</span>}
        </button>
      ))}
    </Card>
  );
}

function ProspectForm({ onDone }) {
  const { actions } = useShop();
  const toast = useToast();
  const [f, setF] = useState({ name: '', phone: '', interest: '', notes: '', follow_up: '' });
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
      <Field label="Nom"><input value={f.name} onChange={set('name')} placeholder="Ex. Mariama Ba" /></Field>
      <Field label="Numéro WhatsApp"><input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="Ex. 77 123 45 67" /></Field>
      <Field label="Produit ou besoin discuté"><input value={f.interest} onChange={set('interest')} placeholder="Ex. Bissap 1 L pour un événement" /></Field>
      <Field label="Notes"><textarea rows={3} value={f.notes} onChange={set('notes')} placeholder="Ce qui l'a retenue, objections, quand revenir..." /></Field>
      <Field label="Date de relance"><input type="date" value={f.follow_up} onChange={set('follow_up')} /></Field>
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block busy={busy} onClick={save}>Enregistrer le prospect</Button>
    </div>
  );
}

function ProspectDetail({ p, onBack, goSell }) {
  const { shop, actions } = useShop();
  const toast = useToast();
  const [notes, setNotes] = useState(p.notes || '');
  const [follow, setFollow] = useState(p.follow_up || '');
  const [err, setErr] = useState('');
  async function save() {
    try {
      await actions.updateProspect(p.id, { notes: notes.trim(), follow_up: follow || null });
      toast('Prospect enregistré');
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  async function del() {
    if (!window.confirm('Supprimer ' + p.name + ' des prospects ?')) return;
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
          <div className="muted">{p.phone ? prettyPhone(p.phone) : 'Pas de numéro WhatsApp'}</div>
        </div>
      </div>
      <p className="muted">Intérêt : {p.interest || 'non précisé'}</p>
      <Field label="Notes de suivi"><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <Field label="Date de relance"><input type="date" value={follow} onChange={(e) => setFollow(e.target.value)} /></Field>
      <ErrorText>{err}</ErrorText>
      <div className="stack">
        <Button variant="primary" block onClick={save}>Enregistrer</Button>
        {p.phone && (
          <a className="btn whatsapp block" target="_blank" rel="noopener noreferrer"
            href={waLink(p.phone, fillMessage(shop, 'msg_prospect', { cliente: p.name, interet: p.interest || 'nos produits' }))}>
            Message de relance WhatsApp
          </a>
        )}
        <Button block icon="sale" onClick={() => goSell({ name: p.name, phone: p.phone || '' })}>Conclure une vente</Button>
        <Button block variant="danger-ghost" icon="trash" onClick={del}>Supprimer le prospect</Button>
      </div>
    </Card>
  );
}

export function Clients({ openReceipt, goSell }) {
  const { customers, prospects, sales } = useShop();
  const [view, setView] = useState('clients');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(null);
  const [selProspect, setSelProspect] = useState(null);
  const [adding, setAdding] = useState(false);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return customers
      .filter((c) => !t || c.name.toLowerCase().includes(t) || (c.phone || '').includes(t.replace(/\D/g, '') || '§'))
      .map((c) => ({ c, st: statsFor(c, sales) }))
      .sort((a, b) => b.st.last - a.st.last);
  }, [customers, sales, q]);

  const sortedProspects = [...prospects].sort((a, b) => {
    if (!a.follow_up) return 1;
    if (!b.follow_up) return -1;
    return a.follow_up < b.follow_up ? -1 : 1;
  });

  const client = selected && customers.find((c) => c.id === selected);
  const prospect = selProspect && prospects.find((p) => p.id === selProspect);

  return (
    <div className="stack-lg">
      <Segmented
        value={view}
        options={[{ id: 'clients', label: 'Clientes' }, { id: 'prospects', label: 'Prospects' }]}
        onChange={(v) => { setView(v); setSelected(null); setSelProspect(null); }}
      />

      {view === 'clients' && client && <ClientDetail client={client} onBack={() => setSelected(null)} openReceipt={openReceipt} />}
      {view === 'clients' && !client && (
        <Card title="Clientes" right={<span className="muted">{plural(customers.length, 'cliente', 'clientes')}</span>}>
          <div className="search">
            <Icon name="search" size={18} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou numéro" aria-label="Rechercher une cliente" />
          </div>
          {!customers.length ? (
            <Empty>Aucune cliente pour l'instant. Validez une vente pour créer une fiche.</Empty>
          ) : !rows.length ? (
            <Empty>Aucune cliente ne correspond à la recherche.</Empty>
          ) : (
            rows.map(({ c, st }) => (
              <button className="row clickable" key={c.id} onClick={() => { setSelected(c.id); window.scrollTo(0, 0); }}>
                <div className="avatar">{c.name.charAt(0).toUpperCase()}</div>
                <div className="grow">
                  <div className="b">{c.name}</div>
                  <div className="muted small">{c.phone ? prettyPhone(c.phone) : 'Pas de numéro'} · {plural(st.count, 'achat', 'achats')}</div>
                </div>
                <Pill tone={st.status.tone}>{st.status.label}</Pill>
              </button>
            ))
          )}
        </Card>
      )}

      {view === 'prospects' && prospect && <ProspectDetail p={prospect} onBack={() => setSelProspect(null)} goSell={goSell} />}
      {view === 'prospects' && !prospect && (
        <Card title="Prospects" right={<span className="muted">{plural(prospects.length, 'prospect', 'prospects')}</span>}>
          <Button block icon={adding ? 'x' : 'plus'} onClick={() => setAdding(!adding)}>{adding ? 'Fermer' : 'Ajouter un prospect'}</Button>
          {adding && <ProspectForm onDone={() => setAdding(false)} />}
          {!prospects.length ? (
            <Empty>Aucun prospect pour l'instant. Ajoutez les personnes avec qui vous avez échangé sans conclure de vente.</Empty>
          ) : (
            sortedProspects.map((p) => {
              const due = p.follow_up && p.follow_up <= todayIso();
              return (
                <button className="row clickable" key={p.id} onClick={() => { setSelProspect(p.id); window.scrollTo(0, 0); }}>
                  <div className="grow">
                    <div className="b">{p.name}</div>
                    <div className="muted small">
                      {p.interest || 'Produit non précisé'} · {p.follow_up ? 'Relance le ' + fmtIso(p.follow_up) : 'Pas de relance prévue'}
                    </div>
                  </div>
                  {due && <Pill tone="warn">À relancer</Pill>}
                </button>
              );
            })
          )}
        </Card>
      )}
    </div>
  );
}
