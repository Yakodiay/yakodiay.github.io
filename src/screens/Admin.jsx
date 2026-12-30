import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PREMIUM_PRICE, PRO_PRICE, planInfo } from '../lib/plans.js';
import { useGroupTemplates } from '../lib/groupMessages.js';
import { TrashList } from '../components/Trash.jsx';
import { normName as normText, parseNum, parseProducts, planImport, readTable } from '../lib/importProducts.js';
import { sb } from '../lib/supabase.js';
import { DAY, PAYMENTS, errMsg, fmtTime, fmt, fmtDate, fmtIso, normPhone, plural, prettyPhone, todayIso, waLink } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Pill, Segmented, useToast, DateInput } from '../components/ui.jsx';
import { Bubbles } from '../components/FeedbackChat.jsx';
import { notify } from '../lib/notify.js';
import { useBackLayer } from '../lib/backstack.js';
import { isTelEmail, showLogin, telOf } from '../lib/phone.js';
import { DURATIONS, fmtDuration } from './Agenda.jsx';
import { ActionMenu, PressRow, confirmAll } from '../components/LongPress.jsx';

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

const PLAN_NAMES = { pro: 'Pro', premium: 'Premium' };
function PlanAdmin({ shop }) {
  const toast = useToast();
  const [plan, setPlan] = useState({ plan: shop.plan || 'trial', plan_until: shop.plan_until || null });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const info = planInfo(plan);
  const name = shop.shop_name || 'cette boutique';
  // comme la base : un abonnement en cours est prolongé, sinon il démarre aujourd'hui
  function endDate(kind, months) {
    const today = new Date(); today.setHours(12, 0, 0, 0);
    const until = plan.plan_until ? new Date(plan.plan_until + 'T12:00:00') : null;
    const extend = plan.plan !== 'trial' && until && until >= today;
    const d = extend ? until : today;
    d.setMonth(d.getMonth() + months);
    return { d, extend };
  }
  async function set(kind, months) {
    if (months === 0) {
      if (!window.confirm("Arrêter l'abonnement de " + name + ' ? Elle ne pourra plus vendre.')) return;
    } else {
      const { d, extend } = endDate(kind, months);
      const msg = (extend ? 'Prolonger ' : 'Passer ') + name + ' en ' + PLAN_NAMES[kind] + " jusqu'au " + d.toLocaleDateString('fr-FR') + ' ?'
        + (extend ? '\n\n(' + months + " mois s'ajoutent à l'abonnement en cours, qui finissait le " + fmtIso(plan.plan_until) + ')' : "\n\n(à partir d'aujourd'hui)");
      if (!window.confirm(msg)) return;
    }
    setBusy(kind + months);
    setErr('');
    const { data, error } = await sb.rpc('admin_set_plan', { p_shop: shop.shop_id, p_plan: kind, p_months: months });
    if (error) setErr(errMsg(error));
    else {
      setPlan(data);
      toast(months === 0 ? 'Abonnement arrêté' : 'Abonnement ' + PLAN_NAMES[kind] + " activé jusqu'au " + fmtIso(data.plan_until));
    }
    setBusy('');
  }
  const btn = (kind, months, icon) => (
    <Button small variant={info.active && plan.plan === kind ? 'primary' : undefined} icon={icon} busy={busy === kind + months} disabled={!!busy} onClick={() => set(kind, months)}>
      {PLAN_NAMES[kind]} {months} mois
    </Button>
  );
  return (
    <div className={'plan-card' + (info.active ? '' : ' expired')} style={{ margin: '10px 0' }}>
      <div className="plan-head">
        <span className={'plan-badge ' + info.plan}>{info.plan === 'trial' ? 'ESSAI' : info.label.toUpperCase()}</span>
        <span>{info.active ? info.label + (info.until ? " jusqu'au " + fmtIso(info.until) : '') : info.label + ' terminé'}</span>
      </div>
      <div className="plan-admin">
        {btn('pro', 1, 'star')}
        {btn('pro', 12, 'star')}
        {btn('premium', 1, 'store')}
        {btn('premium', 12, 'store')}
        {info.active && <Button small variant="danger-ghost" busy={busy === plan.plan + 0} disabled={!!busy} onClick={() => set(plan.plan, 0)}>Arrêter</Button>}
      </div>
      <p className="muted small">Chaque appui ajoute des mois à l'abonnement en cours. Une confirmation s'affiche avant.</p>
      <DaysAdmin shop={shop} plan={plan} setPlan={setPlan} />
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

// Ajouter ou retirer des jours (période d'essai ou abonnement), ou choisir la date de fin
const isoDay = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function DaysAdmin({ shop, plan, setPlan }) {
  const toast = useToast();
  const [date, setDate] = useState(plan.plan_until || '');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const name = shop.shop_name || 'cette boutique';
  const what = plan.plan === 'trial' ? "la période d'essai" : "l'abonnement " + (PLAN_NAMES[plan.plan] || '');
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  function shifted(days) {
    const until = plan.plan_until ? new Date(plan.plan_until + 'T12:00:00') : null;
    const base = until && until >= yesterday ? until : yesterday; // terminé : on repart d'aujourd'hui
    const d = new Date(base); d.setDate(d.getDate() + days);
    return d < yesterday ? yesterday : d;
  }
  async function apply(until, key) {
    const d = new Date(until + 'T12:00:00');
    const left = Math.round((d - today) / 86400000) + 1;
    const msg = left > 0
      ? 'Mettre fin à ' + what + ' de ' + name + ' le ' + d.toLocaleDateString('fr-FR') + ' ?\n\n(' + left + (left > 1 ? ' jours restants' : ' jour restant') + ')'
      : 'Terminer ' + what + ' de ' + name + " dès aujourd'hui ?";
    if (!window.confirm(msg)) return;
    setBusy(key); setErr('');
    const { data, error } = await sb.rpc('admin_set_until', { p_shop: shop.shop_id, p_until: until });
    setBusy('');
    if (error) return setErr(/could not find|admin_set_until/i.test(error.message || '') ? 'Lancez la mise à jour SQL « ajuster les jours » dans Supabase.' : errMsg(error));
    setPlan(data); setDate(data.plan_until || '');
    toast(left > 0 ? 'Fin le ' + fmtIso(data.plan_until) : 'Terminé');
  }
  if (plan.plan !== 'trial' && !plan.plan_until) return null; // compte sans date de fin
  const step = (days) => (
    <Button small key={days} busy={busy === 'd' + days} disabled={!!busy} onClick={() => apply(isoDay(shifted(days)), 'd' + days)}>
      {days > 0 ? '+' : '−'}{Math.abs(days)} j
    </Button>
  );
  return (
    <div className="days-admin">
      <h4 className="sub">{plan.plan === 'trial' ? "Durée de l'essai" : "Durée de l'abonnement"}</h4>
      <div className="days-row">{[-7, -1, 1, 7].map(step)}</div>
      <div className="days-row">
        <DateInput value={date} min={isoDay(yesterday)} onChange={(e) => setDate(e.target.value)} aria-label="Date de fin" />
        <Button small variant="primary" busy={busy === 'date'} disabled={!!busy || !date || date === plan.plan_until} onClick={() => apply(date, 'date')}>Fixer la fin</Button>
      </div>
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

function ShopDetail({ shop, onBack, onDeleted }) {
  useBackLayer(true, onBack);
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
            <div className="muted small">{showLogin(shop.shop_email)}</div>
            <div className="muted small">{[shop.shop_phone && prettyPhone(shop.shop_phone), shop.shop_address].filter(Boolean).join(' · ')}</div>
          </div>
          <Pill tone={a.tone}>{a.label}</Pill>
        </div>
        <PlanAdmin shop={shop} />
        <p className="muted small">
          Inscrite le {fmtDate(shop.signed_up_at)}
          {shop.last_login_at ? ' · dernière connexion le ' + fmtDate(shop.last_login_at) + ' à ' + fmtTime(shop.last_login_at) : ' · jamais connectée'}
          {d && d.shop && !d.shop.confirmed && !isTelEmail(shop.shop_email) ? ' · email non confirmé' : ''}
        </p>
        <div className="icon-actions">
          {shop.shop_phone && (
            <a className="btn small whatsapp" target="_blank" rel="noopener noreferrer"
              href={waLink(shop.shop_phone, 'Bonjour ' + (shop.shop_name || '') + ", c'est Yaltris by Madeyla. Comment se passe l'utilisation de l'application ? Je peux vous aider à la prendre en main.")}>
              <Icon name="chat" size={16} /> WhatsApp
            </a>
          )}
          {shop.shop_phone && <a className="btn small" href={'tel:+' + normPhone(shop.shop_phone)}><Icon name="phone" size={16} /> Appeler</a>}
          {isTelEmail(shop.shop_email)
            ? <a className="btn small" href={'tel:+' + telOf(shop.shop_email)}><Icon name="phone" size={16} /> Appeler (compte)</a>
            : <a className="btn small" href={'mailto:' + shop.shop_email}><Icon name="mail" size={16} /> Email</a>}
          <AdminPassword shop={shop} />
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
          <p className="muted small">Par respect pour les boutiques, vous ne voyez pas leurs montants de vente : seulement leur niveau d'activité.</p>
        </>
      )}
      <ShopStaff shop={shop} />
      <ShopProducts shop={shop} />
      <ShopCleanup shop={shop} />
      <DeleteShop shop={shop} onDeleted={onDeleted} />
    </div>
  );
}

// Équipe de l'entreprise : collaborateurs et demandes en attente
function ShopStaff({ shop }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    sb.rpc('admin_shop_staff', { p_shop: shop.shop_id }).then(({ data, error }) => {
      if (error) setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour SQL complète pour voir l\'équipe.' : errMsg(error));
      else setList(data || []);
    });
  }, [shop.shop_id]);
  return (
    <Card collapsible defaultOpen={false} title={'Équipe' + (list ? ' (' + list.filter((m) => !m.pending).length + ')' : '')} icon="users" tone="violet">
      <ErrorText>{err}</ErrorText>
      {list && !list.length && <Empty>Aucun collaborateur.</Empty>}
      <div className="list">
        {(list || []).map((m, i) => (
          <div className="row" key={i}>
            <div className="grow">
              <div className="b" data-notr>{m.name}</div>
              <div className="muted small">{m.login ? 'Identifiant : ' + m.login : 'Vendeur avec code'}{m.last_login ? ' · dernière connexion ' + fmtDate(m.last_login) : ''}</div>
            </div>
            <Pill tone={m.pending ? 'warn' : m.active ? 'ok' : 'neutral'}>{m.pending ? 'Demande en attente' : m.active ? 'Actif' : 'Désactivé'}</Pill>
          </div>
        ))}
      </div>
    </Card>
  );
}

// Produits de la boutique (l'admin ne voit jamais ses ventes ni ses clients)
// Pro Max : supprimer des clients ou des ventes d'une boutique (à sa demande). Aucun montant affiché.
function ShopCleanup({ shop }) {
  const toast = useToast();
  const [open, setOpen] = useState('');
  const [clients, setClients] = useState(null);
  const [sales, setSales] = useState(null);
  const [menu, setMenu] = useState(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [trashKey, setTrashKey] = useState(0);
  const load = useCallback(() => {
    setErr('');
    sb.rpc('admin_shop_customers', { p_shop: shop.shop_id }).then(({ data, error }) => { if (error) setErr(errMsg(error)); else setClients(data || []); });
    sb.rpc('admin_shop_sales', { p_shop: shop.shop_id }).then(({ data, error }) => { if (error) setErr(errMsg(error)); else setSales(data || []); });
  }, [shop.shop_id]);
  useEffect(() => { if (open) load(); }, [open, load]);
  async function run(rpc, args, what) {
    const { data, error } = await sb.rpc(rpc, { p_shop: shop.shop_id, ...args });
    if (error) return setErr(/could not find/i.test(error.message || '') ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(error));
    toast((data || 0) + ' ' + what + ' mis à la corbeille');
    load();
    setTrashKey((k) => k + 1);
  }
  const delClients = (ids, all) => run('admin_delete_customers', { p_ids: ids, p_all: all }, 'client(s)');
  const delSales = (ids, all) => run('admin_delete_sales', { p_ids: ids, p_all: all }, 'vente(s)');
  const t = normText(q);
  const shownC = (clients || []).filter((c) => !t || normText(c.name + ' ' + c.phone).includes(t));
  const shownS = (sales || []).filter((x) => !t || normText(x.customer_name + ' ' + x.number).includes(t));
  return (
    <Card collapsible defaultOpen={false} title="Clients et ventes" icon="trash" tone="orange">
      <p className="muted small">À la demande de la boutique : supprimez un client ou une vente (appui long), ou tout supprimer. Tout part dans la corbeille de la boutique pendant 30 jours ; une vente supprimée rend son stock. Aucun montant n'est affiché.</p>
      <Segmented value={open} onChange={(v) => setOpen(v)} options={[{ id: 'clients', label: 'Clients' + (clients ? ' (' + clients.length + ')' : '') }, { id: 'sales', label: 'Ventes' + (sales ? ' (' + sales.length + ')' : '') }, { id: 'trash', label: 'Corbeille' }]} />
      <ErrorText>{err}</ErrorText>
      {menu && (
        <ActionMenu title={menu.title} onClose={() => setMenu(null)} items={menu.items} />
      )}
      {(open === 'clients' || open === 'sales') && (
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher" aria-label="Rechercher" />
      )}
      {open === 'clients' && clients && (
        <div className="list">
          {clients.length > 0 && <Button small variant="danger-ghost" icon="trash" onClick={() => { if (confirmAll('tous les clients de ' + (shop.shop_name || 'cette boutique'), clients.length)) delClients([], true); }}>Supprimer tous les clients</Button>}
          {!clients.length && <Empty>Aucun client.</Empty>}
          {shownC.slice(0, 300).map((c) => (
            <PressRow className="row clickable" key={c.id} onLong={() => setMenu({ title: c.name, items: [
              { label: 'Supprimer ce client', danger: true, onClick: () => { if (window.confirm('Supprimer « ' + c.name + ' » ?')) delClients([c.id], false); } },
              { label: 'Supprimer tous les clients (' + clients.length + ')', danger: true, onClick: () => { if (confirmAll('tous les clients', clients.length)) delClients([], true); } },
            ] })} onClick={() => {}}>
              <div className="grow"><div className="b" data-notr>{c.name}</div><div className="muted small">{c.phone ? prettyPhone(c.phone) : 'Pas de numéro'}</div></div>
            </PressRow>
          ))}
        </div>
      )}
      {open === 'sales' && sales && (
        <div className="list">
          {sales.length > 0 && <Button small variant="danger-ghost" icon="trash" onClick={() => { if (confirmAll('toutes les ventes de ' + (shop.shop_name || 'cette boutique'), sales.length)) delSales([], true); }}>Supprimer toutes les ventes</Button>}
          {!sales.length && <Empty>Aucune vente.</Empty>}
          {shownS.slice(0, 300).map((x) => (
            <PressRow className="row clickable" key={x.id} onLong={() => setMenu({ title: 'Vente n°' + x.number, items: [
              { label: 'Supprimer cette vente', danger: true, onClick: () => { if (window.confirm('Supprimer la vente n°' + x.number + ' ?')) delSales([x.id], false); } },
              { label: 'Supprimer toutes les ventes (' + sales.length + ')', danger: true, onClick: () => { if (confirmAll('toutes les ventes', sales.length)) delSales([], true); } },
            ] })} onClick={() => {}}>
              <div className="grow"><div className="b">N°{x.number} · <span data-notr>{x.customer_name}</span></div><div className="muted small">{fmtDate(x.created_at)} à {fmtTime(x.created_at)} · {plural(Number(x.items), 'article', 'articles')}</div></div>
              {x.status === 'cancelled' && <Pill tone="danger">Annulée</Pill>}
            </PressRow>
          ))}
        </div>
      )}
      {open === 'trash' && <TrashList key={trashKey} rpc="admin_shop_trash" args={{ p_shop: shop.shop_id }} onRestored={load} />}
    </Card>
  );
}

function ShopProducts({ shop }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null); // produit en cours de modification, ou {} pour un nouveau
  const [showArch, setShowArch] = useState(false);
  const [kind, setKind] = useState('product'); // produits ou prestations
  const load = useCallback(() => {
    sb.rpc('admin_shop_products', { p_shop: shop.shop_id }).then(({ data, error }) => {
      if (error) setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour « équipe » dans Supabase pour voir les produits.' : errMsg(error));
      else setList(data || []);
    });
  }, [shop.shop_id]);
  useEffect(() => { load(); }, [load]);
  const isSvc = (p) => p.kind === 'service';
  const all = list || [];
  const nServices = all.filter((p) => isSvc(p) && !p.archived).length;
  const ofKind = all.filter((p) => (kind === 'service' ? isSvc(p) : !isSvc(p)));
  const active = ofKind.filter((p) => !p.archived);
  const archived = ofKind.filter((p) => p.archived);
  const shown = (showArch ? archived : active).filter((p) => !q.trim() || normText(p.name).includes(normText(q)));
  async function toggleArchive(p) {
    if (!p.archived && !window.confirm('Archiver « ' + p.name + ' » ? Il ne sera plus proposé à la vente (ses ventes passées restent).')) return;
    const { error } = await sb.rpc('admin_archive_product', { p_shop: shop.shop_id, p_id: p.id, p_archived: !p.archived });
    if (error) return setErr(errMsg(error));
    toast(isSvc(p) ? (p.archived ? 'Prestation remise en service' : 'Prestation archivée') : (p.archived ? 'Produit remis en vente' : 'Produit archivé'));
    load();
  }
  return (
    <Card collapsible defaultOpen={false} title={'Produits et prestations' + (list ? ' (' + all.filter((p) => !p.archived).length + ')' : '')} icon="box" tone="violet">
      <p className="muted small">À la demande de la boutique, vous pouvez corriger ses produits et ses prestations, en ajouter ou importer sa liste. Le stock modifié ici est celui du chef d'entreprise.</p>
      <ErrorText>{err}</ErrorText>
      {!list && !err && <div className="loading"><span className="spinner dark" /> Chargement…</div>}
      {list && (
        <Segmented value={kind} onChange={(k) => { setKind(k); setEdit(null); setShowArch(false); }}
          options={[{ id: 'product', label: 'Produits (' + all.filter((p) => !isSvc(p) && !p.archived).length + ')' }, { id: 'service', label: 'Prestations (' + nServices + ')' }]} />
      )}
      {list && kind === 'product' && (
        <div className="grid2">
          <Button block icon="plus" onClick={() => setEdit({})}>Ajouter un produit</Button>
          <AdminImport shop={shop} list={list.filter((p) => !isSvc(p))} onDone={load} />
        </div>
      )}
      {list && kind === 'service' && (
        <Button block icon="plus" onClick={() => setEdit({ kind: 'service' })}>Ajouter une prestation</Button>
      )}
      {edit && !edit.id && <AdminProductForm shop={shop} p={edit} onDone={(saved) => { setEdit(null); if (saved) load(); }} />}
      {ofKind.length > 8 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === 'service' ? 'Chercher une prestation' : 'Chercher un produit'} aria-label="Chercher" />}
      {list && !ofKind.length && <Empty>{kind === 'service' ? 'Aucune prestation pour l\'instant. En ajouter une active l\'Agenda de la boutique.' : 'Aucun produit pour l\'instant.'}</Empty>}
      <div className="list">
        {shown.map((p) => (
          <div key={p.id}>
            <div className={'row' + (p.archived ? ' muted' : '')}>
              {p.photo ? <img className="thumb" src={p.photo} alt="" width="40" height="40" /> : <span className="thumb ph"><Icon name="box" size={18} /></span>}
              <div className="grow">
                <div className="b">{p.name}</div>
                <div className="muted small">{fmt(p.price)} · {p.archived ? 'Archivé' : isSvc(p) ? 'Prestation' + (p.duration_min ? ' · ' + fmtDuration(p.duration_min) : '') : p.stock == null ? 'Stock illimité' : p.stock <= 0 ? 'Rupture' : 'Stock du chef : ' + p.stock}</div>
              </div>
              {!p.archived && <button className="icon-btn" onClick={() => setEdit(edit && edit.id === p.id ? null : p)} aria-label={'Modifier ' + p.name} title="Modifier"><Icon name="edit" size={18} /></button>}
              <button className={'icon-btn' + (p.archived ? '' : ' danger')} onClick={() => toggleArchive(p)} aria-label={(p.archived ? 'Remettre en vente ' : 'Archiver ') + p.name} title={p.archived ? 'Remettre en vente' : 'Archiver'}>
                <Icon name={p.archived ? 'plus' : 'trash'} size={18} />
              </button>
            </div>
            {edit && edit.id === p.id && <AdminProductForm shop={shop} p={p} onDone={(saved) => { setEdit(null); if (saved) load(); }} />}
          </div>
        ))}
      </div>
      {archived.length > 0 && (
        <button type="button" className="link muted" onClick={() => setShowArch(!showArch)}>
          {kind === 'service' ? (showArch ? 'Voir les prestations' : 'Prestations archivées (' + archived.length + ')') : showArch ? 'Voir les produits en vente' : 'Produits archivés (' + archived.length + ')'}
        </button>
      )}
    </Card>
  );
}

function AdminProductForm({ shop, p, onDone }) {
  const toast = useToast();
  const [name, setName] = useState(p.name || '');
  const [price, setPrice] = useState(p.price != null ? String(p.price) : '');
  const [stock, setStock] = useState(p.stock != null ? String(p.stock) : '');
  const svc = p.kind === 'service';
  const [duration, setDuration] = useState(String(p.duration_min || 60));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setErr('');
    const pr = parseNum(price);
    if (svc) {
      if (!name.trim()) return setErr('Saisissez le nom de la prestation.');
      if (pr == null || Number.isNaN(pr) || pr < 0) return setErr('Saisissez un prix valide.');
      setBusy(true);
      const { error } = await sb.rpc('admin_save_service', { p_shop: shop.shop_id, p_id: p.id || null, p_name: name.trim(), p_price: pr, p_duration: parseInt(duration, 10) || 60 });
      setBusy(false);
      if (error) return setErr(/could not find|admin_save_service/i.test(error.message || '') ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(error));
      toast(p.id ? 'Prestation modifiée pour ' + (shop.shop_name || 'la boutique') : 'Prestation ajoutée à ' + (shop.shop_name || 'la boutique'));
      return onDone(true);
    }
    const st = parseNum(stock);
    if (!name.trim()) return setErr('Saisissez le nom du produit.');
    if (pr == null || Number.isNaN(pr) || pr < 0) return setErr('Saisissez un prix valide.');
    if (Number.isNaN(st) || (st != null && st < 0)) return setErr('Stock invalide (laissez vide pour un stock illimité).');
    setBusy(true);
    const { error } = await sb.rpc('admin_save_product', { p_shop: shop.shop_id, p_id: p.id || null, p_name: name.trim(), p_price: pr, p_stock: st, p_set_stock: true });
    setBusy(false);
    if (error) return setErr(/could not find|admin_save_product/i.test(error.message || '') ? 'Lancez la mise à jour SQL « produits Pro Max » dans Supabase.' : errMsg(error));
    toast(p.id ? 'Produit modifié pour ' + (shop.shop_name || 'la boutique') : 'Produit ajouté à ' + (shop.shop_name || 'la boutique'));
    onDone(true);
  }
  return (
    <div className="tpl-edit">
      <Field label="Nom"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Field>
      <div className="grid2">
        <Field label="Prix (FCFA)"><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex. 1500" /></Field>
        {svc ? (
          <Field label="Durée">
            <select value={duration} onChange={(e) => setDuration(e.target.value)}>
              {(DURATIONS.includes(parseInt(duration, 10)) ? DURATIONS : [...DURATIONS, parseInt(duration, 10)].sort((a, b) => a - b)).map((m) => <option key={m} value={m}>{fmtDuration(m)}</option>)}
            </select>
          </Field>
        ) : (
          <Field label="Stock du chef"><input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} placeholder="Illimité" /></Field>
        )}
      </div>
      <ErrorText>{err}</ErrorText>
      <div className="grid2">
        <Button small variant="primary" busy={busy} onClick={save}>{p.id ? 'Enregistrer' : 'Ajouter'}</Button>
        <Button small onClick={() => onDone(false)}>Annuler</Button>
      </div>
    </div>
  );
}

// Importer une liste (Excel, Word, PDF, CSV) dans la boutique d'un adhérent
function AdminImport({ shop, list, onDone }) {
  const toast = useToast();
  const ref = useRef(null);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState(null);
  const [err, setErr] = useState('');
  async function pick(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setErr(''); setPlan(null); setBusy(true);
    try {
      const { rows } = parseProducts(await readTable(file));
      if (!rows.length) setErr('Aucun produit trouvé dans ce fichier.');
      else setPlan(planImport(rows, list));
    } catch (x) {
      setErr(x.message || 'Fichier illisible.');
    }
    setBusy(false);
  }
  async function run() {
    const jobs = [...plan.add.map((r) => ({ id: null, name: r.name, price: r.price || 0, stock: r.stock, set: true })),
      ...plan.update.map((u) => {
        const cur = list.find((x) => x.id === u.id) || {};
        return { id: u.id, name: cur.name || u.name, price: u.price != null ? u.price : cur.price, stock: u.stock != null ? u.stock : cur.stock, set: u.stock != null };
      })];
    setBusy(true); setErr('');
    let done = 0;
    for (const j of jobs) {
      const { error } = await sb.rpc('admin_save_product', { p_shop: shop.shop_id, p_id: j.id, p_name: j.name, p_price: j.price, p_stock: j.stock, p_set_stock: j.set });
      if (error) { setErr(j.name + ' : ' + errMsg(error)); break; }
      done++; setProg([done, jobs.length]);
    }
    setBusy(false); setProg(null);
    if (done) toast(plural(done, 'produit importé', 'produits importés') + ' pour ' + (shop.shop_name || 'la boutique'));
    if (done === jobs.length) setPlan(null);
    onDone();
  }
  return (
    <>
      <Button block icon="upload" busy={busy && !plan} onClick={() => ref.current && ref.current.click()}>Importer une liste</Button>
      <input ref={ref} type="file" hidden accept=".xlsx,.csv,.txt,.docx,.pdf" onChange={pick} />
      {(plan || err) && (
        <div className="import-plan" style={{ gridColumn: '1 / -1' }}>
          <ErrorText>{err}</ErrorText>
          {plan && (
            <>
              <p className="small"><b>{plan.add.length}</b> nouveaux · <b>{plan.update.length}</b> mis à jour · {plan.same} inchangés</p>
              {prog && <div className="progress-line"><span style={{ width: Math.round((prog[0] / prog[1]) * 100) + '%' }} /></div>}
              {plan.add.length + plan.update.length > 0
                ? <Button variant="primary" block busy={busy} onClick={run}>Importer dans {shop.shop_name || 'la boutique'}</Button>
                : <p className="center ok-text">Tout est déjà à jour ✓</p>}
              {!busy && <button type="button" className="link muted" onClick={() => setPlan(null)}>Annuler</button>}
            </>
          )}
        </div>
      )}
    </>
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
          <p className="muted small">La boutique et ses collaborateurs ne pourront plus se connecter. Elle va dans la <b>corbeille Pro Max</b> pendant 30 jours : vous pouvez la restaurer avec toutes ses données. Après 30 jours, elle est effacée définitivement.</p>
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

  if (open) return <ShopDetail shop={open} onBack={() => { setOpen(null); load(); }} onDeleted={(n) => { toast('Boutique « ' + n + ' » mise à la corbeille (30 jours pour la restaurer)'); setOpen(null); load(); }} />;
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

      <PaymentClaims onDone={load} />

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
                <div className="muted small">{showLogin(s.shop_email)}{s.shop_phone ? ' · ' + s.shop_phone : ''}</div>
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
      <Card collapsible defaultOpen={false} title="Corbeille" icon="trash" tone="gray">
        <TrashList rpc="admin_trash" onRestored={load} />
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
    if (!window.confirm('Supprimer ' + f.name + ' ?\n\nIl reste 30 jours dans la corbeille (Boutiques > Corbeille).')) return;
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
            <Field label="Date de relance"><DateInput value={f.follow_up || ''} onChange={set('follow_up')} /></Field>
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
  { label: 'Tableau de bord des créateurs', rpc: 'admin_overview', args: {} },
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

// Message à tous les chefs d'entreprise : il arrive dans le chat Yaltris de chaque boutique
const BROADCAST_DEFAULT = "Bonjour {nom}, toute l'équipe Yaltris by Madeyla vous remercie pour votre confiance ! Nous sommes heureux d'accompagner {boutique} au quotidien. N'hésitez pas à nous écrire ici pour toute question.";
const BROADCAST_KEY = 'yak-broadcast-tpl';
function BroadcastCard() {
  const toast = useToast();
  const [text, setText] = useState(() => { try { return localStorage.getItem(BROADCAST_KEY) || BROADCAST_DEFAULT; } catch { return BROADCAST_DEFAULT; } });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  function edit(v) {
    setText(v);
    try { localStorage.setItem(BROADCAST_KEY, v); } catch { /* ignoré */ }
  }
  const insert = (tag) => edit(text + (text && !/\s$/.test(text) ? ' ' : '') + tag);
  const preview = text.replace(/\{nom\}/g, 'Awa Diop').replace(/\{boutique\}/g, 'Awa Couture');
  async function send() {
    setErr('');
    if (!text.trim()) return setErr('Écrivez votre message.');
    if (!window.confirm("Envoyer ce message à tous les chefs d'entreprise ?\n\nIl arrivera dans le chat Yaltris de chaque boutique.")) return;
    setBusy(true);
    const { data, error } = await sb.rpc('admin_broadcast', { p_body: text.trim() });
    setBusy(false);
    if (error) return setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour SQL « message à tous » dans Supabase.' : errMsg(error));
    toast('Message envoyé à ' + plural(data || 0, 'boutique', 'boutiques'));
  }
  return (
    <Card title="Message à tous les chefs d'entreprise" icon="chat" tone="violet">
      <p className="muted small">Remerciement, nouveauté, vœux… Modifiez le message : chaque chef d'entreprise le reçoit dans son chat Yaltris, avec son nom.</p>
      <textarea rows={5} value={text} onChange={(e) => edit(e.target.value)} maxLength={2000} aria-label="Message à envoyer" />
      <div className="tag-row">
        <button type="button" className="chip" onClick={() => insert('{nom}')}>+ Nom du chef</button>
        <button type="button" className="chip" onClick={() => insert('{boutique}')}>+ Nom de la boutique</button>
        <button type="button" className="chip" onClick={() => edit(BROADCAST_DEFAULT)}>Message de remerciement</button>
      </div>
      <div className="broadcast-preview"><span className="muted small">Aperçu :</span><p data-notr>{preview}</p></div>
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block icon="chat" busy={busy} onClick={send}>Envoyer à tout le monde</Button>
    </Card>
  );
}

// Messages groupés proposés à toutes les boutiques : chaque modification enregistrée
// se met à jour chez les adhérents qui ont choisi ce message
function GroupTemplateRow({ t, onDone }) {
  const toast = useToast();
  const [title, setTitle] = useState(t.title || '');
  const [body, setBody] = useState(t.body || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dirty = title !== (t.title || '') || body !== (t.body || '');
  async function save() {
    if (!body.trim()) return setErr('Écrivez le message.');
    setBusy(true); setErr('');
    const row = { title: title.trim(), body: body.trim(), updated_at: new Date().toISOString() };
    const { error } = t.id ? await sb.from('group_templates').update(row).eq('id', t.id) : await sb.from('group_templates').insert({ ...row, sort: t.sort || 0 });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    toast(t.id ? 'Message mis à jour chez tous les adhérents' : 'Message ajouté');
    onDone();
  }
  async function del() {
    if (!window.confirm('Supprimer ce message proposé ? Les boutiques qui l\'avaient choisi passeront au premier message proposé.\n\nIl reste 30 jours dans la corbeille.')) return;
    const { error } = await sb.from('group_templates').delete().eq('id', t.id);
    if (error) return setErr(errMsg(error));
    toast('Message supprimé');
    onDone();
  }
  return (
    <div className="tpl-edit">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre (ex. Remerciement)" aria-label="Titre du message" />
      <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Message proposé" />
      <ErrorText>{err}</ErrorText>
      <div className="grid2">
        <Button small variant="primary" busy={busy} disabled={!dirty && !!t.id} onClick={save}>{t.id ? 'Enregistrer' : 'Ajouter'}</Button>
        {t.id ? <Button small variant="danger-ghost" onClick={del}>Supprimer</Button> : <Button small onClick={onDone}>Annuler</Button>}
      </div>
    </div>
  );
}

function GroupTemplatesAdmin() {
  const [tpls, reload] = useGroupTemplates();
  const [adding, setAdding] = useState(false);
  return (
    <Card collapsible defaultOpen={false} title="Messages groupés proposés aux adhérents" icon="users" tone="green" right={<span className="muted">{tpls.length}</span>}>
      <p className="muted small">
        Les boutiques les retrouvent dans Réglages → Messages WhatsApp → Message groupé. Quand vous enregistrez une modification, elle s'applique automatiquement chez toutes celles qui utilisent ce message (pas chez celles qui ont écrit le leur). Mots remplacés : <code>{'{cliente}'}</code> <code>{'{boutique}'}</code>
      </p>
      {tpls.map((t) => <GroupTemplateRow key={t.id + (t.updated_at || '')} t={t} onDone={reload} />)}
      {adding
        ? <GroupTemplateRow t={{ title: '', body: '', sort: tpls.length + 1 }} onDone={() => { setAdding(false); reload(); }} />
        : <Button block icon="plus" onClick={() => setAdding(true)}>Ajouter un message proposé</Button>}
    </Card>
  );
}

const durLbl = (m) => (Number(m) === 12 ? '1 an' : (Number(m) || 1) + ' mois');
// Paiements Wave signalés par les boutiques (« Avez-vous payé ? » → Oui)
function PaymentClaims({ onDone }) {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    sb.rpc('admin_payment_claims_v2').then(({ data, error }) => {
      if (!error) return setRows(data || []);
      sb.rpc('admin_payment_claims').then((r) => { if (!r.error) setRows(r.data || []); });
    });
  }, []);
  useEffect(() => { load(); }, [load]);
  async function resolve(c, ok) {
    if (ok && !window.confirm('Activer ' + (c.plan === 'premium' ? 'Premium' : 'Pro') + ' pour ' + durLbl(c.months) + ' chez ' + (c.shop_name || 'cette boutique') + ' ?\n\nVérifiez d\'abord que le paiement de ' + fmt(c.amount) + ' est bien arrivé sur Wave.')) return;
    setBusy(c.id); setErr('');
    const { data, error } = await sb.rpc('admin_resolve_claim', { p_id: c.id, p_activate: ok });
    setBusy(null);
    if (error) return setErr(errMsg(error));
    toast(ok ? 'Abonnement activé jusqu\'au ' + fmtIso(data && data.plan_until) : 'Paiement ignoré');
    load();
    if (onDone) onDone();
  }
  if (!rows.length) return null;
  return (
    <Card title="Paiements Wave à vérifier" icon="phone" tone="orange" right={<Pill tone="warn">{rows.length}</Pill>}>
      <p className="muted small">Ces boutiques ont répondu « Oui, j'ai payé » au retour de Wave. Vérifiez le paiement dans Wave Business puis activez.</p>
      {rows.map((c) => (
        <div className="row wrap claim-row" key={c.id}>
          <div className="grow">
            <div className="b" data-notr>{c.shop_name || 'Boutique'}</div>
            <div className="muted small">{c.plan === 'premium' ? 'Premium' : 'Pro'} · {durLbl(c.months)} · {fmt(c.amount)}{c.promo ? ' · code ' + c.promo : ''} · {fmtDate(c.created_at)} à {fmtTime(c.created_at)}</div>
          </div>
          <Button small variant="primary" icon="check" busy={busy === c.id} onClick={() => resolve(c, true)}>Activer {durLbl(c.months)}</Button>
          <Button small variant="danger-ghost" onClick={() => resolve(c, false)}>Ignorer</Button>
        </div>
      ))}
      <ErrorText>{err}</ErrorText>
    </Card>
  );
}

// Mot de passe provisoire pour un chef d'entreprise qui a oublié le sien
function AdminPassword({ shop }) {
  const toast = useToast();
  async function go() {
    const pw = window.prompt('Mot de passe provisoire pour ' + (shop.shop_name || 'cette boutique') + ' (6 caractères minimum). La personne devra le changer à sa prochaine connexion :');
    if (!pw) return;
    const { error } = await sb.rpc('admin_set_password', { p_shop: shop.shop_id, p_password: pw.trim() });
    if (error) return window.alert(errMsg(error));
    toast('Mot de passe provisoire enregistré. Donnez-le à la boutique.');
  }
  return <button type="button" className="btn small" onClick={go}><Icon name="key" size={16} /> Mot de passe</button>;
}

// Discussions avec les adhérents (avis sur l'application)
function AdminMessages({ initial = 'chat' }) {
  const [k, setK] = useState(initial);
  return (
    <div className="stack">
      <BroadcastCard />
      <GroupTemplatesAdmin />
      <Segmented value={k} options={[{ id: 'chat', label: 'Chat en direct' }, { id: 'avis', label: 'Avis' }]} onChange={setK} />
      <AdminFeedback key={k} kind={k} />
    </div>
  );
}

// Notifications pour les créateurs : chat, avis, nouvelles adhésions
export function AdminWatcher() {
  const last = useRef(null);
  useEffect(() => {
    let stop = false;
    const check = async () => {
      const { data } = await sb.rpc('admin_overview');
      if (stop || !data) return;
      const prev = last.current;
      if (prev) {
        if (data.chat_unread > prev.chat_unread) notify('promax', 'pm-chat-' + Date.now(), 'Nouveau message dans le chat', (data.chat_unread) + ' message(s) non lu(s) · Pro Max > Messages');
        if (data.feedback_unread > prev.feedback_unread) notify('promax', 'pm-avis-' + Date.now(), 'Nouvel avis', 'Note moyenne : ' + (data.rating || '—') + '/5 · Pro Max > Messages');
        if (data.shops > prev.shops) notify('promax', 'pm-shop-' + data.shops, 'Nouvelle adhésion 🎉', (data.shops - prev.shops) + ' nouvelle(s) boutique(s) inscrite(s) · ' + data.shops + ' au total');
      }
      last.current = data;
    };
    check();
    const t = setInterval(check, 30000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  return null;
}

function AdminFeedback({ kind = 'avis' }) {
  const isChat = kind === 'chat';
  const [threads, setThreads] = useState(null);
  const [open, setOpen] = useState(null);
  useBackLayer(!!open, () => setOpen(null));
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const loadThreads = useCallback(async () => {
    if (!kind) return;
    const { data, error } = await sb.rpc('admin_feedback_threads', { p_kind: kind });
    if (error) { setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour SQL « avis » dans Supabase.' : errMsg(error)); setThreads([]); return; }
    setThreads(data || []);
  }, []);
  const loadThread = useCallback(async (shopId) => {
    const { data, error } = await sb.rpc('admin_feedback_thread', { p_shop: shopId, p_kind: kind });
    if (error) return setErr(errMsg(error));
    setMsgs(data || []);
  }, [kind]);
  useEffect(() => {
    loadThreads();
    const t = setInterval(() => { if (document.visibilityState === 'visible') { if (open) loadThread(open.shop_id); else loadThreads(); } }, isChat ? 4000 : 20000);
    return () => clearInterval(t);
  }, [loadThreads, loadThread, open]);
  async function reply() {
    if (!text.trim()) return;
    setBusy(true);
    setErr('');
    const { error } = await sb.rpc('admin_feedback_reply', { p_shop: open.shop_id, p_body: text.trim(), p_kind: kind });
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
    <Card title={isChat ? 'Chat avec les adhérents' : 'Avis des adhérents'} icon={isChat ? 'chat' : 'star'} tone="violet">
      <ErrorText>{err}</ErrorText>
      {rated.length > 0 && (
        <p className="muted small">Note moyenne : <b>★ {(rated.reduce((t, x) => t + Number(x.avg_rating), 0) / rated.length).toFixed(1)}/5</b> · {plural(rated.length, 'boutique a noté', 'boutiques ont noté')}</p>
      )}
      {threads === null ? <div className="loading"><span className="spinner dark" /> Chargement…</div> : !all.length ? <Empty>{isChat ? "Aucune discussion pour l'instant. Les adhérents écrivent avec l'icône de chat en haut de l'écran." : "Aucun avis pour l'instant. Les adhérents donnent leur avis dans Réglages."}</Empty> : (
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

// Tableau de bord des créateurs : comment ça se passe, en un coup d'œil
function MiniBars({ data, label }) {
  const max = Math.max(1, ...data.map((d) => Number(d.n)));
  return (
    <div className="mini-bars" aria-label={label}>
      {data.map((d) => (
        <div key={d.day} className="mb" title={fmtIso(d.day) + ' : ' + d.n}>
          <span style={{ height: Math.max(6, (Number(d.n) / max) * 100) + '%' }} />
        </div>
      ))}
    </div>
  );
}
function AdminDashboard({ go }) {
  const [o, setO] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await sb.rpc('admin_overview');
    if (error) return setErr(/could not find/i.test(error.message || '') ? 'Lancez la mise à jour SQL complète dans Supabase pour voir le tableau de bord.' : errMsg(error));
    setO(data);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => clearInterval(t);
  }, [load]);
  if (err) return <Card><ErrorText>{err}</ErrorText></Card>;
  if (!o) return <div className="loading"><span className="spinner dark" /> Chargement…</div>;
  const mrr = Number(o.paying_pro || 0) * PRO_PRICE + Number(o.paying_premium || 0) * PREMIUM_PRICE;
  const tile = (v, l, tone, onClick) => (
    <button type="button" className={'dash-tile ' + (tone || '')} onClick={onClick} disabled={!onClick}>
      <b>{v}</b><span>{l}</span>
    </button>
  );
  return (
    <div className="stack">
      <Card title="Tableau de bord des créateurs" icon="trend" tone="violet">
        <p className="muted small">Visible seulement par les administrateurs. Aucun montant de vente des boutiques n'est affiché, seulement leur activité.</p>
        <div className="dash-grid">
          {tile(o.shops, 'Boutiques inscrites', 'blue')}
          {tile('+' + o.new_7d, 'Nouvelles (7 jours)', 'cyan')}
          {tile(o.active_7d, 'Actives (7 jours)', 'green')}
          {tile(o.logged_today, "Connectés aujourd'hui", 'violet')}
        </div>
      </Card>
      <Card title="Abonnements" icon="star" tone="gold">
        <div className="dash-grid">
          {tile(o.trial, 'En essai', '')}
          {tile(o.pro, 'Pro', 'blue')}
          {tile(o.premium, 'Premium', 'pink')}
          {tile(o.expired, 'Terminés', o.expired ? 'bad' : '')}
        </div>
        <div className="dash-line"><span>Revenu des abonnements payants (estimation)</span><b>{fmt(mrr)} / mois</b></div>
        {Number(o.ending_7d) > 0 && <div className="dash-line warn"><span>Abonnements qui se terminent dans 7 jours</span><b>{o.ending_7d}</b></div>}
        <div className="dash-line"><span>Vitrines publiques ouvertes</span><b>{o.vitrines}</b></div>
      </Card>
      <Card title="Activité" icon="sale" tone="blue">
        <div className="dash-grid three">
          {tile(o.sales_today, "Ventes aujourd'hui", 'green')}
          {tile(o.sales_7d, 'Ventes (7 jours)', 'blue')}
          {tile(o.products, 'Produits', 'violet')}
        </div>
        {o.activity && o.activity.length > 0 && (<><p className="muted small">Nombre de ventes par jour (14 jours)</p><MiniBars data={o.activity} label="Ventes par jour" /></>)}
        {o.signups && o.signups.length > 0 && (<><p className="muted small">Inscriptions par jour (30 jours)</p><MiniBars data={o.signups} label="Inscriptions par jour" /></>)}
        <div className="dash-line"><span>Collaborateurs actifs</span><b>{o.collaborators}</b></div>
        {Number(o.pending_requests) > 0 && <div className="dash-line"><span>Demandes d'accès en attente (toutes boutiques)</span><b>{o.pending_requests}</b></div>}
      </Card>
      <Card title="À surveiller" icon="bell" tone="violet">
        <div className="dash-grid three">
          {tile(o.rating ? '★ ' + o.rating : '—', 'Note (' + o.ratings + ' avis)', 'gold', () => go('avis'))}
          {tile(o.chat_unread || 0, 'Chat non lu', o.chat_unread ? 'bad' : '', () => go('chat'))}
          {tile(o.feedback_unread, 'Avis non lus', o.feedback_unread ? 'bad' : '', () => go('avis'))}
          {tile(o.issues, 'Ne marche pas (suivi)', o.issues ? 'bad' : 'green', () => go('suivi'))}
        </div>
      </Card>
    </div>
  );
}

// Tableau de suivi partagé entre les administrateurs : ce qui marche, ce qui ne marche pas
const STATUS = [
  { id: 'todo', label: 'À tester', icon: 'clock', tone: 'neutral' },
  { id: 'ok', label: 'Marche', icon: 'check', tone: 'ok' },
  { id: 'ko', label: 'Ne marche pas', icon: 'x', tone: 'bad' },
];
function AdminFollowUp() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [filter, setFilter] = useState('all');
  const [title, setTitle] = useState('');
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await sb.from('admin_notes').select('*').order('created_at');
    if (error) {
      setErr(/does not exist|could not find|schema cache/i.test(error.message || '') ? 'Lancez la mise à jour SQL « suivi » dans Supabase.' : errMsg(error));
      setList([]);
      return;
    }
    setList(data || []);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 20000);
    return () => clearInterval(t);
  }, [load]);
  async function setStatus(n, status) {
    setList((l) => l.map((x) => (x.id === n.id ? { ...x, status } : x)));
    const { error } = await sb.from('admin_notes').update({ status }).eq('id', n.id);
    if (error) setErr(errMsg(error));
    load();
  }
  async function add(e) {
    e.preventDefault();
    if (!title.trim()) return;
    const { error } = await sb.from('admin_notes').insert({ title: title.trim() });
    if (error) return setErr(errMsg(error));
    setTitle('');
    toast('Ajouté au suivi');
    load();
  }
  async function saveNote(n) {
    const { error } = await sb.from('admin_notes').update({ note: note.trim() }).eq('id', n.id);
    if (error) return setErr(errMsg(error));
    setOpen(null);
    load();
  }
  async function remove(n) {
    if (!window.confirm('Supprimer « ' + n.title + ' » du suivi ?\n\nElle reste 30 jours dans la corbeille.')) return;
    await sb.from('admin_notes').delete().eq('id', n.id);
    load();
  }
  const all = list || [];
  const count = (st) => all.filter((x) => x.status === st).length;
  const shown = filter === 'all' ? all : all.filter((x) => x.status === filter);
  const who = (m) => String(m || '').split('@')[0];
  return (
    <div className="stack">
      <Card title="Suivi de l'application" icon="check" tone="violet">
        <p className="muted small">Partagé entre les administrateurs : notez ce qui marche, ce qui ne marche pas, et ce qu'il reste à tester. Chacun voit les mises à jour de l'autre.</p>
        <div className="follow-kpis">
          <button className={filter === 'ok' ? 'on' : ''} onClick={() => setFilter(filter === 'ok' ? 'all' : 'ok')}><b className="ok">{count('ok')}</b><span>Marche</span></button>
          <button className={filter === 'ko' ? 'on' : ''} onClick={() => setFilter(filter === 'ko' ? 'all' : 'ko')}><b className="bad">{count('ko')}</b><span>Ne marche pas</span></button>
          <button className={filter === 'todo' ? 'on' : ''} onClick={() => setFilter(filter === 'todo' ? 'all' : 'todo')}><b>{count('todo')}</b><span>À tester</span></button>
        </div>
        <form className="follow-add" onSubmit={add}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Nouveau point (ex. le bouton Partager ne marche pas)" />
          <Button type="submit" variant="primary" icon="plus">Ajouter</Button>
        </form>
        <ErrorText>{err}</ErrorText>
      </Card>
      {list === null ? <div className="loading"><span className="spinner dark" /> Chargement…</div> : !shown.length ? <Empty>Rien ici pour l'instant.</Empty> : shown.map((n) => (
        <div className={'follow-item ' + n.status} key={n.id}>
          <div className="follow-top">
            <b className="grow" data-notr>{n.title}</b>
            <button className="icon-btn" onClick={() => remove(n)} aria-label="Supprimer"><Icon name="trash" size={16} /></button>
          </div>
          <div className="follow-status">
            {STATUS.map((st) => (
              <button key={st.id} className={'st ' + st.id + (n.status === st.id ? ' on' : '')} onClick={() => setStatus(n, st.id)}>
                <Icon name={st.icon} size={14} /> {st.label}
              </button>
            ))}
          </div>
          {open === n.id ? (
            <div className="follow-note">
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Ce qui se passe, sur quel téléphone…" autoFocus />
              <div className="grid2">
                <Button small onClick={() => setOpen(null)}>Annuler</Button>
                <Button small variant="primary" icon="save" onClick={() => saveNote(n)}>Enregistrer</Button>
              </div>
            </div>
          ) : (
            <button className="follow-notebtn" onClick={() => { setOpen(n.id); setNote(n.note || ''); }}>
              {n.note ? <span data-notr>{n.note}</span> : <span className="muted">+ Ajouter une note</span>}
            </button>
          )}
          <small className="muted">{n.updated_by ? 'Modifié par ' + who(n.updated_by) + ' · ' : ''}{fmtDate(n.updated_at)} {fmtTime(n.updated_at)}</small>
        </div>
      ))}
    </div>
  );
}

export function Admin() {
  const [view, setView] = useState('dash');
  return (
    <div className="stack-lg">
      <div className="admin-banner"><Icon name="shield" size={18} /> Pro Max · espace des créateurs de Yaltris</div>
      <div className="promax-seg"><Segmented value={view} options={[{ id: 'dash', label: 'Accueil' }, { id: 'shops', label: 'Boutiques' }, { id: 'msg', label: 'Messages' }, { id: 'suivi', label: 'Suivi' }, { id: 'leads', label: 'Prospects' }]} onChange={setView} /></div>
      {view === 'dash' ? <AdminDashboard go={setView} /> : view === 'shops' ? <><Diagnostic /><Shops /></> : view === 'suivi' ? <AdminFollowUp /> : view === 'msg' || view === 'avis' || view === 'chat' ? <AdminMessages initial={view === 'avis' ? 'avis' : 'chat'} /> : <Leads />}
    </div>
  );
}
