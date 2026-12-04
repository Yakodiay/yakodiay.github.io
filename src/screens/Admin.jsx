import { useCallback, useEffect, useMemo, useState } from 'react';
import { sb } from '../lib/supabase.js';
import { DAY, errMsg, fmt, fmtDate, fmtIso, normPhone, plural, prettyPhone, todayIso, waLink } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Pill, Segmented, useToast } from '../components/ui.jsx';

const LEAD_STATUS = [
  { id: 'a_contacter', label: 'À contacter', tone: 'neutral' },
  { id: 'contacte', label: 'Contactée', tone: 'violet' },
  { id: 'demo', label: 'Démo faite', tone: 'warn' },
  { id: 'client', label: 'Cliente', tone: 'ok' },
  { id: 'perdu', label: 'Perdue', tone: 'danger' },
];
const leadStatus = (id) => LEAD_STATUS.find((s) => s.id === id) || LEAD_STATUS[0];

function activity(s) {
  const last = Math.max(Date.parse(s.last_sale_at || 0) || 0, Date.parse(s.last_login_at || 0) || 0);
  if (!s.nb_sales && !s.nb_products) return { tone: 'neutral', label: 'Jamais utilisée' };
  if (Date.now() - last < 7 * DAY) return { tone: 'ok', label: 'Active' };
  if (Date.now() - last < 30 * DAY) return { tone: 'warn', label: 'Peu active' };
  return { tone: 'danger', label: 'Inactive' };
}

function Shops() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const load = useCallback(async () => {
    setErr('');
    const { data, error } = await sb.rpc('admin_shops');
    if (error) setErr(errMsg(error));
    else setRows(data || []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows || []).filter((s) => !t || (s.shop_name + ' ' + s.shop_email + ' ' + s.shop_phone).toLowerCase().includes(t));
  }, [rows, q]);

  if (!rows) return <Card>{err ? <ErrorText>{err}</ErrorText> : <div className="loading"><span className="spinner dark" /> Chargement…</div>}</Card>;

  const week = rows.filter((s) => activity(s).label === 'Active').length;
  const newMonth = rows.filter((s) => Date.now() - Date.parse(s.signed_up_at) < 30 * DAY).length;
  const sales30 = rows.reduce((t, s) => t + Number(s.nb_sales_30d), 0);
  const rev30 = rows.reduce((t, s) => t + Number(s.revenue_30d), 0);

  return (
    <div className="stack-lg">
      <Card title="Vue d'ensemble" right={<Button small icon="refresh" onClick={load}>Actualiser</Button>}>
        <div className="kpis">
          <div className="kpi"><div className="v">{rows.length}</div><div className="l">Boutiques inscrites</div></div>
          <div className="kpi"><div className="v">{week}</div><div className="l">Actives cette semaine</div></div>
          <div className="kpi"><div className="v">{newMonth}</div><div className="l">Nouvelles (30 jours)</div></div>
          <div className="kpi"><div className="v">{sales30}</div><div className="l">Ventes (30 jours)</div></div>
        </div>
        <p className="muted small">Chiffre d'affaires de toutes les boutiques sur 30 jours : <b>{fmt(rev30)}</b></p>
      </Card>

      <Card title="Boutiques" right={<span className="muted">{plural(rows.length, 'boutique', 'boutiques')}</span>}>
        <div className="search">
          <Icon name="search" size={18} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, email ou téléphone" aria-label="Rechercher une boutique" />
        </div>
        {!list.length ? <Empty>Aucune boutique.</Empty> : list.map((s) => {
          const a = activity(s);
          return (
            <div className="row wrap" key={s.shop_id}>
              <div className="grow">
                <div className="b">{s.shop_name || 'Sans nom'}</div>
                <div className="muted small">{s.shop_email}{s.shop_phone ? ' · ' + s.shop_phone : ''}</div>
                <div className="muted small">
                  Inscrite le {fmtDate(s.signed_up_at)} · {plural(Number(s.nb_products), 'produit', 'produits')} ·{' '}
                  {plural(Number(s.nb_sales), 'vente', 'ventes')} ({fmt(s.revenue)})
                  {s.last_sale_at ? ' · dernière vente le ' + fmtDate(s.last_sale_at) : ''}
                </div>
              </div>
              <Pill tone={a.tone}>{a.label}</Pill>
              {s.shop_phone && (
                <div className="row-actions">
                  <a className="btn small whatsapp" target="_blank" rel="noopener noreferrer"
                    href={waLink(s.shop_phone, 'Bonjour ' + (s.shop_name || '') + ', c\'est l\'équipe Yakodiay. Comment se passe l\'utilisation de l\'application ?')}>
                    <Icon name="chat" size={16} /> WhatsApp
                  </a>
                </div>
              )}
            </div>
          );
        })}
      </Card>
      <p className="muted small">
        Par respect pour vos clientes, l'espace Admin montre uniquement des chiffres : vous ne voyez ni le détail des ventes ni les fiches clientes des boutiques.
      </p>
    </div>
  );
}

const blankLead = { name: '', contact: '', phone: '', city: '', status: 'a_contacter', notes: '', follow_up: '' };

function Leads() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState(null); // formulaire ouvert (nouveau ou modification)
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('ouverts');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const load = useCallback(async () => {
    const { data, error } = await sb.from('admin_leads').select('*').order('created_at', { ascending: false });
    if (error) setErr(errMsg(error));
    else setRows(data || []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function save() {
    if (!f.name.trim()) return setErr('Saisissez le nom de la boutique.');
    setBusy(true);
    setErr('');
    const payload = {
      name: f.name.trim(),
      contact: f.contact.trim(),
      phone: normPhone(f.phone) || null,
      city: f.city.trim(),
      status: f.status,
      notes: f.notes.trim(),
      follow_up: f.follow_up || null,
      updated_at: new Date().toISOString(),
    };
    const { error } = f.id
      ? await sb.from('admin_leads').update(payload).eq('id', f.id)
      : await sb.from('admin_leads').insert(payload);
    setBusy(false);
    if (error) return setErr(errMsg(error));
    toast(f.id ? 'Prospect modifié' : 'Prospect ajouté');
    setF(null);
    load();
  }
  async function del() {
    if (!window.confirm('Supprimer ' + f.name + ' ?')) return;
    const { error } = await sb.from('admin_leads').delete().eq('id', f.id);
    if (error) return setErr(errMsg(error));
    setF(null);
    load();
  }

  if (!rows) return <Card>{err ? <ErrorText>{err}</ErrorText> : <div className="loading"><span className="spinner dark" /> Chargement…</div>}</Card>;

  const today = todayIso();
  const shown = rows
    .filter((r) => (filter === 'ouverts' ? !['client', 'perdu'].includes(r.status) : filter === 'tous' ? true : r.status === filter))
    .sort((a, b) => (a.follow_up || '9999') < (b.follow_up || '9999') ? -1 : 1);
  const due = rows.filter((r) => r.follow_up && r.follow_up <= today && !['client', 'perdu'].includes(r.status)).length;
  const count = (id) => rows.filter((r) => r.status === id).length;

  return (
    <div className="stack-lg">
      <Card title="Prospection Yakodiay">
        <div className="kpis">
          <div className="kpi"><div className="v">{rows.length - count('client') - count('perdu')}</div><div className="l">En cours</div></div>
          <div className={'kpi' + (due ? ' warn' : '')}><div className="v">{due}</div><div className="l">À relancer aujourd'hui</div></div>
          <div className="kpi"><div className="v">{count('demo')}</div><div className="l">Démos faites</div></div>
          <div className="kpi"><div className="v">{count('client')}</div><div className="l">Devenues clientes</div></div>
        </div>
      </Card>

      {f ? (
        <Card title={f.id ? 'Modifier le prospect' : 'Nouvelle boutique à démarcher'}>
          <Field label="Nom de la boutique"><input value={f.name} onChange={set('name')} placeholder="Ex. Parfumerie Médina" /></Field>
          <div className="grid2">
            <Field label="Personne à contacter"><input value={f.contact} onChange={set('contact')} placeholder="Ex. Fatou" /></Field>
            <Field label="Téléphone / WhatsApp"><input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="Ex. 77 123 45 67" /></Field>
          </div>
          <div className="grid2">
            <Field label="Ville / quartier"><input value={f.city} onChange={set('city')} placeholder="Ex. Dakar, Médina" /></Field>
            <Field label="Date de relance"><input type="date" value={f.follow_up || ''} onChange={set('follow_up')} /></Field>
          </div>
          <Field label="Étape">
            <select value={f.status} onChange={set('status')}>
              {LEAD_STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Notes"><textarea rows={3} value={f.notes} onChange={set('notes')} placeholder="Besoins, objections, prix proposé..." /></Field>
          <ErrorText>{err}</ErrorText>
          <div className="stack">
            <Button variant="primary" block icon="save" busy={busy} onClick={save}>Enregistrer</Button>
            {f.phone && (
              <a className="btn whatsapp block" target="_blank" rel="noopener noreferrer"
                href={waLink(f.phone, 'Bonjour ' + (f.contact || '') + ', je suis Mouhamed de Yakodiay, l\'application de caisse et de suivi des clientes pour les boutiques. Puis-je vous montrer comment elle fonctionne ?')}>
                <Icon name="chat" size={18} /> Écrire sur WhatsApp
              </a>
            )}
            <button type="button" className="link-btn" onClick={() => { setF(null); setErr(''); }}><Icon name="x" size={15} /> Fermer</button>
            {f.id && <Button block variant="danger-ghost" icon="trash" onClick={del}>Supprimer</Button>}
          </div>
        </Card>
      ) : (
        <Button variant="primary" block icon="plus" onClick={() => setF({ ...blankLead })}>Ajouter une boutique à démarcher</Button>
      )}

      <Card title="Liste" right={
        <select className="mini-select" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrer">
          <option value="ouverts">En cours</option>
          <option value="tous">Toutes</option>
          {LEAD_STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      }>
        {!shown.length ? <Empty>Aucune boutique dans cette liste.</Empty> : shown.map((r) => {
          const st = leadStatus(r.status);
          const late = r.follow_up && r.follow_up <= today && !['client', 'perdu'].includes(r.status);
          return (
            <button className="row clickable" key={r.id} onClick={() => { setF({ ...blankLead, ...r, phone: r.phone ? prettyPhone(r.phone) : '', follow_up: r.follow_up || '' }); window.scrollTo(0, 0); }}>
              <div className="grow">
                <div className="b">{r.name}</div>
                <div className="muted small">
                  {[r.contact, r.city].filter(Boolean).join(' · ') || 'Pas de détails'}
                  {r.follow_up ? ' · relance le ' + fmtIso(r.follow_up) : ''}
                </div>
              </div>
              {late ? <Pill tone="warn">À relancer</Pill> : <Pill tone={st.tone}>{st.label}</Pill>}
            </button>
          );
        })}
      </Card>
    </div>
  );
}

export function Admin() {
  const [view, setView] = useState('shops');
  return (
    <div className="stack-lg">
      <div className="admin-banner"><Icon name="shield" size={18} /> Espace Admin : visible uniquement par vous</div>
      <Segmented value={view} options={[{ id: 'shops', label: 'Boutiques' }, { id: 'leads', label: 'Prospection' }]} onChange={setView} />
      {view === 'shops' ? <Shops /> : <Leads />}
    </div>
  );
}
