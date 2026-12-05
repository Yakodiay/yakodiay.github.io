import { useCallback, useEffect, useMemo, useState } from 'react';
import { sb } from '../lib/supabase.js';
import { DAY, PAYMENTS, errMsg, fmtTime, fmt, fmtDate, fmtIso, normPhone, plural, prettyPhone, todayIso, waLink } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Pill, Segmented, useToast } from '../components/ui.jsx';

const LEAD_STATUS = [
  { id: 'a_contacter', label: 'À contacter', tone: 'neutral' },
  { id: 'contacte', label: 'Contactée', tone: 'violet' },
  { id: 'demo', label: 'Démo faite', tone: 'warn' },
  { id: 'client', label: 'Client', tone: 'ok' },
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

function PlanAdmin({ shop }) {
  const [plan, setPlan] = useState({ plan: shop.plan || 'free', plan_until: shop.plan_until || null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pro = plan.plan === 'pro' && (!plan.plan_until || plan.plan_until >= new Date().toISOString().slice(0, 10));
  async function set(months) {
    if (months === 0 && !window.confirm('Repasser ' + (shop.shop_name || 'cette boutique') + ' au forfait Gratuit ?')) return;
    setBusy(true);
    setErr('');
    const { data, error } = await sb.rpc('admin_set_plan', { p_shop: shop.shop_id, p_months: months });
    if (error) setErr(errMsg(error));
    else setPlan(data);
    setBusy(false);
  }
  return (
    <div className={'plan-card' + (pro ? ' pro' : '')} style={{ margin: '10px 0' }}>
      <div className="plan-head">
        <span className="plan-badge">{pro ? 'PRO' : 'GRATUIT'}</span>
        <span>{pro ? 'Pro' + (plan.plan_until ? " jusqu'au " + fmtIso(plan.plan_until) : '') : 'Forfait Gratuit'}</span>
      </div>
      <div className="plan-admin">
        <Button small variant="primary" icon="star" busy={busy} onClick={() => set(1)}>{pro ? '+ 1 mois' : 'Activer Pro 1 mois'}</Button>
        <Button small icon="star" busy={busy} onClick={() => set(12)}>+ 12 mois</Button>
        {pro && <Button small variant="danger-ghost" busy={busy} onClick={() => set(0)}>Repasser en Gratuit</Button>}
      </div>
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

function ShopDetail({ shop, onBack }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    sb.rpc('admin_shop_detail', { p_shop: shop.shop_id }).then(({ data, error }) => {
      if (error) setErr(errMsg(error));
      else setD(data);
    });
  }, [shop.shop_id]);
  const a = activity(shop);
  const c = (d && d.counts) || {};
  const maxDay = d ? d.days.reduce((m, x) => Math.max(m, Number(x.t)), 1) : 1;
  const payLabel = (m) => (PAYMENTS.find((p) => p.id === m) || { label: m }).label;
  const kpi = (v, l, tone) => <div className={'kpi' + (tone ? ' ' + tone : '')}><div className="v">{v}</div><div className="l">{l}</div></div>;

  return (
    <div className="stack-lg">
      <Card>
        <button className="back" onClick={onBack}><Icon name="back" size={18} /> Retour aux boutiques</button>
        <div className="detail-head">
          <div>
            <strong>{shop.shop_name || 'Sans nom'}</strong>
            <div className="muted small">{shop.shop_email}</div>
            <div className="muted small">{[shop.shop_phone && prettyPhone(shop.shop_phone), shop.shop_address].filter(Boolean).join(' · ')}</div>
          </div>
          <Pill tone={a.tone}>{a.label}</Pill>
        </div>
        <PlanAdmin shop={shop} />
        <p className="muted small">
          Inscrite le {fmtDate(shop.signed_up_at)}
          {shop.last_login_at ? ' · dernière connexion le ' + fmtDate(shop.last_login_at) + ' à ' + fmtTime(shop.last_login_at) : ' · jamais connectée'}
          {d && d.shop && !d.shop.confirmed ? ' · email non confirmé' : ''}
        </p>
        <div className="icon-actions">
          {shop.shop_phone && (
            <a className="btn small whatsapp" target="_blank" rel="noopener noreferrer"
              href={waLink(shop.shop_phone, 'Bonjour ' + (shop.shop_name || '') + ", c'est Mouhamed de Yakodiay. Comment se passe l'utilisation de l'application ? Je peux vous aider à la prendre en main.")}>
              <Icon name="chat" size={16} /> WhatsApp
            </a>
          )}
          {shop.shop_phone && <a className="btn small" href={'tel:+' + normPhone(shop.shop_phone)}><Icon name="phone" size={16} /> Appeler</a>}
          <a className="btn small" href={'mailto:' + shop.shop_email}><Icon name="mail" size={16} /> Email</a>
        </div>
      </Card>

      {!d ? (
        <Card>{err ? <ErrorText>{err}</ErrorText> : <div className="loading"><span className="spinner dark" /> Chargement…</div>}</Card>
      ) : (
        <>
          {!c.products && !c.sales && (
            <div className="note warn">
              <Icon name="alert" size={16} /> Cette boutique n'a encore rien fait : ni produit, ni vente. Un message pour l'aider à démarrer peut la convaincre.
            </div>
          )}
          <Card title="Activité">
            <div className="kpis three">
              {kpi(Number(c.sales), 'Ventes')}
              {kpi(fmt(c.revenue), "Chiffre d'affaires")}
              {kpi(Number(c.cancelled), 'Annulées', c.cancelled ? 'warn' : '')}
              {kpi(Number(c.products), 'Produits')}
              {kpi(Number(c.out_of_stock), 'En rupture', c.out_of_stock ? 'bad' : '')}
              {kpi(Number(c.staff), 'Vendeuses')}
              {kpi(Number(c.customers), 'Clients')}
              {kpi(Number(c.prospects), 'Prospects')}
              {kpi(fmt(c.debt), 'Crédits en cours', c.debt ? 'warn' : '')}
            </div>
            <p className="muted small">
              {c.first_sale ? 'Première vente le ' + fmtDate(c.first_sale) + ' · dernière le ' + fmtDate(c.last_sale) : 'Aucune vente pour le moment'}
              {Number(c.to_deliver) || Number(c.delivered) ? ' · livraisons : ' + c.to_deliver + ' en cours, ' + c.delivered + ' livrées' : ''}
            </p>
          </Card>

          <Card title="Ventes des 30 derniers jours">
            {!d.days.length ? <Empty>Aucune vente sur 30 jours.</Empty> : d.days.slice().reverse().map((x) => (
              <div className="day" key={x.day}>
                <div className="day-head static">
                  <span className="cap">{fmtIso(x.day)} <span className="muted small">· {plural(Number(x.n), 'vente', 'ventes')}</span></span>
                  <span className="b">{fmt(x.t)}</span>
                </div>
                <div className="bar"><span style={{ width: Math.round((Number(x.t) / maxDay) * 100) + '%' }} /></div>
              </div>
            ))}
          </Card>

          <Card title="Dernières ventes">
            {!d.recent.length ? <Empty>Aucune vente.</Empty> : d.recent.map((x, i) => (
              <div className="row" key={i}>
                <div className="grow">
                  <div>{fmtDate(x.at)} à {fmtTime(x.at)}</div>
                  <div className="muted small">{plural(Number(x.items), 'article', 'articles')} · {payLabel(x.payment)}{x.seller ? ' · ' + x.seller : ''}</div>
                </div>
                {x.status === 'cancelled' ? <Pill tone="danger">Annulée</Pill> : <span className="b">{fmt(x.total)}</span>}
              </div>
            ))}
          </Card>

          {d.payments.length > 0 && (
            <Card title="Moyens de paiement">
              {d.payments.map((x) => (
                <div className="row" key={x.method}>
                  <span className="grow">{payLabel(x.method)} <span className="muted">· {plural(Number(x.n), 'vente', 'ventes')}</span></span>
                  <span className="b">{fmt(x.t)}</span>
                </div>
              ))}
            </Card>
          )}

          {d.top.length > 0 && (
            <Card title="Produits les plus vendus">
              {d.top.map((x) => (
                <div className="row" key={x.name}>
                  <span className="grow">{x.name} <span className="muted">· {x.q} vendu(s)</span></span>
                  <span className="b">{fmt(x.t)}</span>
                </div>
              ))}
            </Card>
          )}

          <Card title="Catalogue" right={<span className="muted">{plural(Number(c.products), 'produit', 'produits')}</span>}>
            {!d.products.length ? <Empty>Aucun produit ajouté.</Empty> : d.products.map((x, i) => (
              <div className="row" key={i}>
                <span className="grow">{x.name}</span>
                <span className="muted small">{x.stock == null ? '' : 'stock ' + x.stock + ' · '}</span>
                <span className="b">{fmt(x.price)}</span>
              </div>
            ))}
          </Card>
          <p className="muted small">Les noms et numéros des clients de cette boutique restent privés et ne sont pas affichés.</p>
        </>
      )}
    </div>
  );
}

function Shops() {
  const [open, setOpen] = useState(null);
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const load = useCallback(async () => {
    setErr('');
    const { data, error } = await sb.rpc('admin_shops');
    if (error) return setErr(errMsg(error));
    const plans = await sb.rpc('admin_plans');
    const byId = {};
    (plans.data || []).forEach((p) => { byId[p.shop_id] = p; });
    setRows((data || []).map((r) => ({ ...r, plan: (byId[r.shop_id] || {}).plan || 'free', plan_until: (byId[r.shop_id] || {}).plan_until || null })));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows || []).filter((s) => !t || (s.shop_name + ' ' + s.shop_email + ' ' + s.shop_phone).toLowerCase().includes(t));
  }, [rows, q]);

  if (open) return <ShopDetail shop={open} onBack={() => { setOpen(null); load(); }} />;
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
              <button className="grow row-link" onClick={() => { setOpen(s); window.scrollTo(0, 0); }}>
                <div className="b">{s.shop_name || 'Sans nom'}</div>
                <div className="muted small">{s.shop_email}{s.shop_phone ? ' · ' + s.shop_phone : ''}</div>
                <div className="muted small">
                  Inscrite le {fmtDate(s.signed_up_at)} · {plural(Number(s.nb_products), 'produit', 'produits')} ·{' '}
                  {plural(Number(s.nb_sales), 'vente', 'ventes')} ({fmt(s.revenue)})
                  {s.last_sale_at ? ' · dernière vente le ' + fmtDate(s.last_sale_at) : ''}
                </div>
              </button>
              {s.plan === 'pro' && <Pill tone="violet">PRO</Pill>}
              <Pill tone={a.tone}>{a.label}</Pill>
              <Icon name="chevron" size={18} className="go" />
            </div>
          );
        })}
      </Card>
      <p className="muted small">
        Touchez une boutique pour voir son activité en détail. Les fiches clients des boutiques (noms, numéros) restent privées.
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
          <div className="kpi"><div className="v">{count('client')}</div><div className="l">Devenues clients</div></div>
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
                href={waLink(f.phone, 'Bonjour ' + (f.contact || '') + ', je suis Mouhamed de Yakodiay, l\'application de caisse et de suivi des clients pour les boutiques. Puis-je vous montrer comment elle fonctionne ?')}>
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
