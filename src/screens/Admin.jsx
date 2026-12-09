import { useCallback, useEffect, useMemo, useState } from 'react';
import { planInfo } from '../lib/plans.js';
import { sb } from '../lib/supabase.js';
import { DAY, PAYMENTS, errMsg, fmtTime, fmt, fmtDate, fmtIso, normPhone, plural, prettyPhone, todayIso, waLink } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Pill, Segmented, useToast } from '../components/ui.jsx';
import { Bubbles } from '../components/FeedbackChat.jsx';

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
  const [plan, setPlan] = useState({ plan: shop.plan || 'trial', plan_until: shop.plan_until || null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const info = planInfo(plan);
  async function set(kind, months) {
    if (months === 0 && !window.confirm("Arrêter l'abonnement de " + (shop.shop_name || 'cette boutique') + ' ? Elle ne pourra plus vendre.')) return;
    setBusy(true);
    setErr('');
    const { data, error } = await sb.rpc('admin_set_plan', { p_shop: shop.shop_id, p_plan: kind, p_months: months });
    if (error) setErr(errMsg(error));
    else setPlan(data);
    setBusy(false);
  }
  return (
    <div className={'plan-card' + (info.active ? '' : ' expired')} style={{ margin: '10px 0' }}>
      <div className="plan-head">
        <span className={'plan-badge ' + info.plan}>{info.plan === 'trial' ? 'ESSAI' : info.label.toUpperCase()}</span>
        <span>{info.active ? info.label + (info.until ? " jusqu'au " + fmtIso(info.until) : '') : info.label + ' terminé'}</span>
      </div>
      <div className="plan-admin">
        <Button small variant="primary" icon="star" busy={busy} onClick={() => set('pro', 1)}>Pro 1 mois</Button>
        <Button small icon="star" busy={busy} onClick={() => set('pro', 12)}>Pro 12 mois</Button>
        <Button small variant="primary" icon="store" busy={busy} onClick={() => set('premium', 1)}>Premium 1 mois</Button>
        <Button small icon="store" busy={busy} onClick={() => set('premium', 12)}>Premium 12 mois</Button>
        {info.active && <Button small variant="danger-ghost" busy={busy} onClick={() => set(plan.plan, 0)}>Arrêter</Button>}
      </div>
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

function ShopDetail({ shop, onBack, onDeleted }) {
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
  const maxDay = d ? d.days.reduce((m, x) => Math.max(m, Number(x.n)), 1) : 1;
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
              href={waLink(shop.shop_phone, 'Bonjour ' + (shop.shop_name || '') + ", c'est Yaltris by Madeyla. Comment se passe l'utilisation de l'application ? Je peux vous aider à la prendre en main.")}>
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
              {kpi(Number(c.products), 'Produits')}
              {kpi(Number(c.out_of_stock), 'En rupture', c.out_of_stock ? 'bad' : '')}
              {kpi(Number(c.staff), 'Vendeurs')}
              {kpi(Number(c.customers), 'Clients')}
              {kpi(Number(c.prospects), 'Prospects')}
            </div>
            <p className="muted small">
              {c.first_sale ? 'Première vente le ' + fmtDate(c.first_sale) + ' · dernière le ' + fmtDate(c.last_sale) : 'Aucune vente pour le moment'}
            </p>
          </Card>

          <Card title="Activité des 30 derniers jours">
            {!d.days.length ? <Empty>Aucune vente sur 30 jours.</Empty> : d.days.slice().reverse().map((x) => (
              <div className="day" key={x.day}>
                <div className="day-head static">
                  <span className="cap">{fmtIso(x.day)}</span>
                  <span className="b">{plural(Number(x.n), 'vente', 'ventes')}</span>
                </div>
                <div className="bar"><span style={{ width: Math.round((Number(x.n) / maxDay) * 100) + '%' }} /></div>
              </div>
            ))}
          </Card>
          <p className="muted small">Par respect pour les boutiques, vous ne voyez ni leurs montants de vente, ni leurs clients, ni le détail de leurs ventes : seulement leur niveau d'activité.</p>
        </>
      )}
      <ShopProducts shop={shop} />
      <DeleteShop shop={shop} onDeleted={onDeleted} />
    </div>
  );
}

// Produits de la boutique (l'admin ne voit jamais ses ventes ni ses clients)
function ShopProducts({ shop }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    sb.rpc('admin_shop_products', { p_shop: shop.shop_id }).then(({ data, error }) => {
      if (error) setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour « équipe » dans Supabase pour voir les produits.' : errMsg(error));
      else setList(data || []);
    });
  }, [shop.shop_id]);
  const shown = (list || []).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Card collapsible defaultOpen={false} title={'Produits' + (list ? ' (' + list.filter((p) => !p.archived).length + ')' : '')} icon="box" tone="violet">
      <ErrorText>{err}</ErrorText>
      {!list && !err && <div className="loading"><span className="spinner dark" /> Chargement…</div>}
      {list && list.length > 8 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un produit" />}
      {list && !list.length && <Empty>Aucun produit pour l'instant.</Empty>}
      <div className="list">
        {shown.map((p) => (
          <div className={'row' + (p.archived ? ' muted' : '')} key={p.id}>
            {p.photo ? <img className="thumb" src={p.photo} alt="" width="40" height="40" /> : <span className="thumb ph"><Icon name="box" size={18} /></span>}
            <div className="grow">
              <div className="b">{p.name}</div>
              <div className="muted small">{p.archived ? 'Archivé' : p.stock == null ? 'Stock illimité' : p.stock <= 0 ? 'Rupture' : 'En stock'}</div>
            </div>
            <span className="b">{fmt(p.price)}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

// Supprimer une boutique dont on n'a plus besoin (compte et toutes ses données)
function DeleteShop({ shop, onDeleted }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const name = shop.shop_name || shop.shop_email || 'cette boutique';
  async function del() {
    setBusy(true);
    setErr('');
    const { error } = await sb.rpc('admin_delete_shop', { p_shop: shop.shop_id });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    onDeleted(name);
  }
  return (
    <Card>
      {!open ? (
        <Button block variant="danger-ghost" icon="trash" onClick={() => setOpen(true)}>Supprimer cette boutique</Button>
      ) : (
        <div className="delete-shop">
          <p><b>Supprimer « {name} » ?</b></p>
          <p className="muted small">Son compte et toutes ses données (produits, ventes, clients, prospects, équipe) seront effacés définitivement. Cette action ne peut pas être annulée.</p>
          <Field label="Pour confirmer, écrivez SUPPRIMER">
            <input value={word} onChange={(e) => setWord(e.target.value)} placeholder="SUPPRIMER" autoCapitalize="characters" />
          </Field>
          <ErrorText>{err}</ErrorText>
          <div className="grid2">
            <Button onClick={() => { setOpen(false); setWord(''); setErr(''); }}>Annuler</Button>
            <Button variant="danger" icon="trash" busy={busy} disabled={word.trim().toUpperCase() !== 'SUPPRIMER'} onClick={del}>Supprimer</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Shops() {
  const toast = useToast();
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
    setRows((data || []).map((r) => ({ ...r, plan: (byId[r.shop_id] || {}).plan || 'trial', plan_until: (byId[r.shop_id] || {}).plan_until || null })));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows || []).filter((s) => !t || (s.shop_name + ' ' + s.shop_email + ' ' + s.shop_phone).toLowerCase().includes(t));
  }, [rows, q]);

  if (open) return <ShopDetail shop={open} onBack={() => { setOpen(null); load(); }} onDeleted={(n) => { toast('Boutique « ' + n + ' » supprimée'); setOpen(null); load(); }} />;
  if (!rows) return <Card>{err ? <ErrorText>{err}</ErrorText> : <div className="loading"><span className="spinner dark" /> Chargement…</div>}</Card>;

  const week = rows.filter((s) => activity(s).label === 'Active').length;
  const newMonth = rows.filter((s) => Date.now() - Date.parse(s.signed_up_at) < 30 * DAY).length;
  const sales30 = rows.reduce((t, s) => t + Number(s.nb_sales_30d), 0);

  return (
    <div className="stack-lg">
      <Card title="Vue d'ensemble" right={<Button small icon="refresh" onClick={load}>Actualiser</Button>}>
        <div className="kpis">
          <div className="kpi"><div className="v">{rows.length}</div><div className="l">Boutiques inscrites</div></div>
          <div className="kpi"><div className="v">{week}</div><div className="l">Actives cette semaine</div></div>
          <div className="kpi"><div className="v">{newMonth}</div><div className="l">Nouvelles (30 jours)</div></div>
          <div className="kpi"><div className="v">{sales30}</div><div className="l">Ventes (30 jours)</div></div>
        </div>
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
                  {plural(Number(s.nb_sales), 'vente', 'ventes')}
                  {s.last_sale_at ? ' · dernière vente le ' + fmtDate(s.last_sale_at) : ''}
                </div>
              </button>
              {(() => { const i = planInfo(s); return <Pill tone={!i.active ? 'danger' : s.plan === 'trial' ? 'neutral' : 'violet'}>{!i.active ? 'EXPIRÉ' : s.plan === 'trial' ? 'ESSAI' : i.label.toUpperCase()}</Pill>; })()}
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
      <Card title="Prospection Yaltris">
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
                href={waLink(f.phone, 'Bonjour ' + (f.contact || '') + ', je vous écris de la part de Yaltris by Madeyla, l\'application de caisse et de suivi des clients pour les boutiques. Puis-je vous montrer comment elle fonctionne ?')}>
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

// Vérifie que toutes les mises à jour SQL sont bien installées dans Supabase
const CHECKS = [
  { label: 'Ventes avec remise', rpc: 'create_sale', args: { p_items: [], p_customer_name: 'test', p_discount: 0 } },
  { label: 'Geste commercial', rpc: 'add_goodwill', args: { p_sale_id: '00000000-0000-0000-0000-000000000000', p_amount: 1 } },
  { label: 'Annulation de produits', rpc: 'cancel_sale_items', args: { p_sale_id: '00000000-0000-0000-0000-000000000000', p_items: [] } },
  { label: 'Abonnements Pro / Premium', rpc: 'admin_set_plan', args: { p_shop: '00000000-0000-0000-0000-000000000000', p_plan: 'pro', p_months: 0 } },
  { label: 'Supprimer une boutique', rpc: 'admin_delete_shop', args: { p_shop: '00000000-0000-0000-0000-000000000000' } },
  { label: 'Premium illimité des admins', rpc: 'is_admin_shop', args: { p_shop: '00000000-0000-0000-0000-000000000000' } },
  { label: 'Vitrine publique', rpc: 'vitrine', args: { p_slug: 'verification-yaltris' } },
  { label: 'Fiche boutique (admin)', rpc: 'admin_shop_detail', args: { p_shop: '00000000-0000-0000-0000-000000000000' } },
  { label: 'Comptes employés', rpc: 'approve_staff_request', args: { p_id: '00000000-0000-0000-0000-000000000000' } },
  { label: 'Avis des adhérents', rpc: 'admin_feedback_threads', args: {} },
  { label: 'Produits des boutiques (admin)', rpc: 'admin_shop_products', args: { p_shop: '00000000-0000-0000-0000-000000000000' } },
];
function Diagnostic() {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    const out = [];
    for (const c of CHECKS) {
      const { error } = await sb.rpc(c.rpc, c.args);
      const missing = !!error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''));
      out.push({ ...c, ok: !missing });
    }
    setRes(out);
    setBusy(false);
  }
  const bad = res && res.filter((r) => !r.ok).length;
  return (
    <Card>
      <div className="card-head"><h3><Icon name="check" size={18} /> Vérifier l'installation</h3></div>
      <p className="muted small">Vérifie que toutes les fonctions de Yaltris sont bien installées dans Supabase.</p>
      {res && (
        <div className="diag">
          {res.map((r) => (
            <div key={r.rpc} className={'diag-row ' + (r.ok ? 'ok' : 'ko')}><Icon name={r.ok ? 'check' : 'x'} size={16} /> {r.label}</div>
          ))}
          <p className={bad ? 'premium-note' : 'ok b'}>{bad ? 'Il manque ' + bad + ' élément(s) : lancez le fichier « mise-a-jour-complete.sql » dans Supabase > SQL Editor.' : 'Tout est installé ✓'}</p>
        </div>
      )}
      <Button block icon="check" busy={busy} onClick={run}>{res ? 'Vérifier à nouveau' : 'Vérifier'}</Button>
    </Card>
  );
}

// Discussions avec les adhérents (avis sur l'application)
function AdminFeedback() {
  const [threads, setThreads] = useState(null);
  const [open, setOpen] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const loadThreads = useCallback(async () => {
    const { data, error } = await sb.rpc('admin_feedback_threads');
    if (error) { setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour SQL « avis » dans Supabase.' : errMsg(error)); setThreads([]); return; }
    setThreads(data || []);
  }, []);
  const loadThread = useCallback(async (shopId) => {
    const { data, error } = await sb.rpc('admin_feedback_thread', { p_shop: shopId });
    if (error) return setErr(errMsg(error));
    setMsgs(data || []);
  }, []);
  useEffect(() => {
    loadThreads();
    const t = setInterval(() => { if (document.visibilityState === 'visible') { if (open) loadThread(open.shop_id); else loadThreads(); } }, 20000);
    return () => clearInterval(t);
  }, [loadThreads, loadThread, open]);
  async function reply() {
    if (!text.trim()) return;
    setBusy(true);
    setErr('');
    const { error } = await sb.rpc('admin_feedback_reply', { p_shop: open.shop_id, p_body: text.trim() });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    setText('');
    loadThread(open.shop_id);
  }
  if (open) {
    return (
      <div className="stack">
        <button className="set-back" onClick={() => { setOpen(null); loadThreads(); }}><Icon name="back" size={18} /> Toutes les discussions</button>
        <Card>
          <div className="card-head"><h3 data-notr>{open.shop_name || open.shop_email}</h3>{open.avg_rating ? <Pill tone="gold">★ {open.avg_rating}/5</Pill> : null}</div>
          <Bubbles list={msgs} mine="admin" />
          <div className="chat-compose">
            <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Votre réponse…" />
            <ErrorText>{err}</ErrorText>
            <Button variant="primary" block icon="chat" busy={busy} onClick={reply}>Répondre</Button>
          </div>
        </Card>
      </div>
    );
  }
  const all = threads || [];
  const rated = all.filter((x) => x.avg_rating);
  return (
    <Card title="Avis des adhérents" icon="chat" tone="violet">
      <ErrorText>{err}</ErrorText>
      {rated.length > 0 && (
        <p className="muted small">Note moyenne : <b>★ {(rated.reduce((t, x) => t + Number(x.avg_rating), 0) / rated.length).toFixed(1)}/5</b> · {plural(rated.length, 'boutique a noté', 'boutiques ont noté')}</p>
      )}
      {threads === null ? <div className="loading"><span className="spinner dark" /> Chargement…</div> : !all.length ? <Empty>Aucun message pour l'instant. Les boutiques écrivent depuis Réglages → Votre avis.</Empty> : (
        <div className="list">
          {all.map((x) => (
            <button className="row clickable" key={x.shop_id} onClick={() => { setOpen(x); loadThread(x.shop_id); }}>
              <div className="grow">
                <div className="b" data-notr>{x.shop_name || x.shop_email}</div>
                <div className="muted small ellipsis" data-notr>{x.last_sender === 'admin' ? 'Vous : ' : ''}{x.last_body}</div>
              </div>
              {x.avg_rating ? <span className="muted small">★ {x.avg_rating}</span> : null}
              {Number(x.unread) > 0 && <span className="set-badge">{x.unread}</span>}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

export function Admin() {
  const [view, setView] = useState('shops');
  return (
    <div className="stack-lg">
      <div className="admin-banner"><Icon name="shield" size={18} /> Espace Admin : visible uniquement par vous</div>
      <Segmented value={view} options={[{ id: 'shops', label: 'Boutiques' }, { id: 'avis', label: 'Avis' }, { id: 'leads', label: 'Prospection' }]} onChange={setView} />
      {view === 'shops' ? <><Diagnostic /><Shops /></> : view === 'avis' ? <AdminFeedback /> : <Leads />}
    </div>
  );
}
