import { t } from '../lib/i18n.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { DAY, PAYMENTS, dayKey, dayLabel, errMsg, fmt, fmtDate, fmtIso, fmtTime, plural, receiptNo, todayIso } from '../lib/format.js';
import { remainingOf } from '../lib/clients.js';
import { Button, Card, CountUp, Empty, ErrorText, Icon, PasswordInput, PayDot, Pill, Segmented, useToast } from '../components/ui.jsx';
import { sb } from '../lib/supabase.js';
import { fmtTel, telNorm, telValid } from '../lib/phone.js';
import { ActionMenu, PressRow, confirmAll } from '../components/LongPress.jsx';

const PERIODS = [
  { id: 'today', label: "Aujourd'hui" },
  { id: 'week', label: 'Cette semaine' },
  { id: '15', label: '15 derniers jours' },
  { id: 'month', label: 'Ce mois-ci' },
  { id: 'all', label: 'Depuis le début' },
  { id: 'custom', label: 'Choisir les dates…' },
];

function periodRange(period, from, to) {
  const d0 = new Date();
  d0.setHours(0, 0, 0, 0);
  if (period === 'today') return [d0.getTime(), Infinity];
  if (period === 'week') {
    const day = (d0.getDay() + 6) % 7; // lundi = 0
    return [d0.getTime() - day * DAY, Infinity];
  }
  if (period === '15') return [d0.getTime() - 14 * DAY, Infinity];
  if (period === 'month') return [new Date(d0.getFullYear(), d0.getMonth(), 1).getTime(), Infinity];
  if (period === 'custom') {
    const a = from ? new Date(from + 'T00:00:00').getTime() : 0;
    const b = to ? new Date(to + 'T23:59:59').getTime() : Infinity;
    return [a, b];
  }
  return [0, Infinity];
}

// Le chef d'entreprise crée le compte de ses collaborateurs (numéro + mot de passe provisoire)
const tempPassword = () => {
  const a = 'abcdefghjkmnpqrstuvwxyz';
  let p = '';
  for (let i = 0; i < 4; i++) p += a[Math.floor(Math.random() * a.length)];
  return p + String(Math.floor(1000 + Math.random() * 9000));
};
function StaffAccess() {
  const { shop, actions } = useShop();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pwd, setPwd] = useState(tempPassword);
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reqs, setReqs] = useState(null);
  const load = useCallback(() => {
    actions.staffRequests().then(setReqs).catch(() => setReqs([]));
  }, [actions]);
  useEffect(() => { load(); }, [load]);
  async function create(e) {
    e.preventDefault();
    setErr('');
    if (name.trim().length < 2) return setErr('Saisissez le nom du collaborateur.');
    if (!telValid(phone)) return setErr('Saisissez un numéro de téléphone valide (ex. 77 123 45 67).');
    if (pwd.trim().length < 6) return setErr('Mot de passe provisoire : 6 caractères minimum.');
    setBusy(true);
    try {
      await actions.createStaffAccount(name.trim(), telNorm(phone), pwd.trim());
      setMade({ name: name.trim(), phone: telNorm(phone), pwd: pwd.trim() });
      toast('Compte de ' + name.trim() + ' créé ✓');
      setName(''); setPhone(''); setPwd(tempPassword()); setOpen(false);
    } catch (x) {
      setErr(/could not find|create_staff_account/i.test(String(x && x.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(x));
    }
    setBusy(false);
  }
  async function decide(r, ok) {
    setErr('');
    try {
      if (ok) { await actions.approveStaff(r.id); toast(r.name + ' peut maintenant se connecter ✓'); }
      else { await actions.rejectStaff(r.id); toast('Demande refusée'); }
      load();
    } catch (e) { setErr(errMsg(e)); }
  }
  const msg = made && ('Bonjour ' + made.name + ', ton compte Yaltris (' + ((shop && shop.company) || 'notre boutique') + ') est prêt.\n'
    + 'Ouvre https://yakodiay.github.io et connecte-toi avec :\n• Entreprise : ' + ((shop && shop.company) || '') + '\n• Numéro : ' + fmtTel(made.phone) + '\n• Mot de passe provisoire : ' + made.pwd
    + '\nTu choisiras ton propre mot de passe à la première connexion.');
  return (
    <div className="staff-access">
      <p className="muted small">Vous créez vous-même le compte de chaque collaborateur avec son numéro de téléphone et un mot de passe provisoire. Il choisira son propre mot de passe à sa première connexion. Chacun ne voit que ses propres ventes.</p>
      {made && (
        <div className="staff-made">
          <div className="b">Compte de {made.name} prêt ✓</div>
          <div className="small">Numéro : <b data-notr>{fmtTel(made.phone)}</b> · Mot de passe provisoire : <b data-notr>{made.pwd}</b></div>
          <a className="btn small primary" href={'https://wa.me/' + made.phone + '?text=' + encodeURIComponent(msg)} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={16} /> Lui envoyer par WhatsApp</a>
        </div>
      )}
      {open ? (
        <form className="add-staff" onSubmit={create} noValidate>
          <h4 className="sub">Nouveau collaborateur</h4>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom (ex. Awa Ndiaye)" aria-label="Nom du collaborateur" autoComplete="off" />
          <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Son numéro (ex. 77 123 45 67)" aria-label="Numéro du collaborateur" autoComplete="off" />
          <input value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Mot de passe provisoire" aria-label="Mot de passe provisoire" autoComplete="off" />
          <ErrorText>{err}</ErrorText>
          <div className="grid2">
            <Button type="button" onClick={() => { setOpen(false); setErr(''); }}>Annuler</Button>
            <Button type="submit" variant="primary" icon="userplus" busy={busy}>Créer le compte</Button>
          </div>
        </form>
      ) : (
        <Button block variant="primary" icon="userplus" onClick={() => { setOpen(true); setMade(null); }}>Ajouter un collaborateur</Button>
      )}
      {reqs && reqs.length > 0 && (
        <div className="list">
          <h4 className="sub">Anciennes demandes en attente</h4>
          {reqs.map((r) => (
            <div className="row wrap req" key={r.id}>
              <div className="grow"><div className="b">{r.name}</div><div className="muted small">Identifiant : {r.login}</div></div>
              <Button small variant="primary" icon="check" onClick={() => decide(r, true)}>Valider</Button>
              <Button small variant="danger-ghost" onClick={() => decide(r, false)}>Refuser</Button>
            </div>
          ))}
        </div>
      )}
      {!open && <ErrorText>{err}</ErrorText>}
    </div>
  );
}

// Confirmation par le mot de passe du chef d'entreprise avant une action sensible
function PasswordConfirm({ title, label, danger, onConfirm, onCancel }) {
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function go(e) {
    e.preventDefault();
    setErr('');
    if (!pwd) return setErr('Saisissez votre mot de passe.');
    setBusy(true);
    try {
      const { data } = await sb.auth.getUser();
      const email = data && data.user && data.user.email;
      const r = await sb.auth.signInWithPassword({ email, password: pwd });
      if (r.error) {
        setBusy(false);
        return setErr('Mot de passe incorrect.');
      }
      await onConfirm();
    } catch (e2) {
      setErr(errMsg(e2));
    }
    setBusy(false);
  }
  return (
    <form className="pw-confirm" onSubmit={go}>
      <p className="b">{title}</p>
      <PasswordInput value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Votre mot de passe (chef d'entreprise)" autoComplete="current-password" />
      <ErrorText>{err}</ErrorText>
      <div className="grid2">
        <Button type="button" onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>{label}</Button>
      </div>
    </form>
  );
}

export function Team({ open = true }) {
  const { staff, actions } = useShop();
  const toast = useToast();
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(null); // { m, kind }
  // les comptes désactivés sont rangés à part (on peut encore les réactiver)
  const members = staff.filter((m) => m.active && !m.removed_at);
  const disabled = staff.filter((m) => !m.active && m.user_id && !m.removed_at);
  const [showOff, setShowOff] = useState(false);

  async function newPassword(m) {
    const pw = window.prompt('Mot de passe provisoire pour ' + m.name + ' (6 caractères minimum). Il devra le changer à sa prochaine connexion :');
    if (!pw) return;
    try {
      await actions.setEmployeePassword(m.id, pw);
      window.alert('Mot de passe changé. Donnez-le à ' + m.name + '.');
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  async function run(m, kind) {
    if (kind === 'off') {
      await actions.setStaffActive(m.id, false);
      toast('Compte de ' + m.name + ' désactivé');
    } else if (kind === 'on') {
      await actions.setStaffActive(m.id, true);
      toast('Compte de ' + m.name + ' réactivé');
    } else {
      await actions.removeStaff(m.id);
      toast(m.name + ' retiré de l\'équipe (restaurable 30 jours dans Réglages > Corbeille)');
    }
    setAsk(null);
  }

  return (
    <Card collapsible defaultOpen={open} title="Équipe" icon="users" tone="violet">
      <StaffAccess />
      <h4 className="sub">Collaborateurs</h4>
      <ErrorText>{err}</ErrorText>
      <div className="list">
        {!members.length ? (
          <Empty>Aucun collaborateur pour l'instant. Touchez « Ajouter un collaborateur » pour créer son compte.</Empty>
        ) : (
          [...members, ...(showOff ? disabled : [])].map((m) => (
            <div key={m.id}>
              <div className={'row wrap member' + (m.active ? '' : ' off')}>
                <div className="grow">
                  <div className="b">{m.name}</div>
                  <div className="muted small">{m.login ? (/^\d{10,15}$/.test(m.login) ? 'Tél : ' + fmtTel(m.login) : 'Identifiant : ' + m.login) : 'Ancien vendeur (code)'}</div>
                </div>
                <Pill tone={m.active ? 'ok' : 'warn'}>{m.active ? 'Actif' : 'Désactivé'}</Pill>
                {m.user_id && (
                  <button className="icon-btn" onClick={() => newPassword(m)} aria-label={'Nouveau mot de passe pour ' + m.name} title="Nouveau mot de passe"><Icon name="key" size={18} /></button>
                )}
                {m.user_id ? (
                  m.active
                    ? <Button small variant="danger-ghost" onClick={() => setAsk({ m, kind: 'off' })}>Désactiver</Button>
                    : <Button small onClick={() => setAsk({ m, kind: 'on' })}>Réactiver</Button>
                ) : (
                  <button className="icon-btn danger" onClick={() => setAsk({ m, kind: 'remove' })} aria-label={'Retirer ' + m.name} title="Retirer"><Icon name="trash" size={18} /></button>
                )}
              </div>
              {ask && ask.m.id === m.id && (
                <PasswordConfirm
                  title={ask.kind === 'off' ? 'Désactiver le compte de ' + m.name + ' ? Il ne pourra plus se connecter (ses ventes restent).'
                    : ask.kind === 'on' ? 'Réactiver le compte de ' + m.name + ' ?' : 'Retirer ' + m.name + " de l'équipe ? (restaurable 30 jours dans Réglages > Corbeille)"}
                  label={ask.kind === 'off' ? 'Désactiver' : ask.kind === 'on' ? 'Réactiver' : 'Retirer'}
                  danger={ask.kind !== 'on'}
                  onConfirm={() => run(m, ask.kind)}
                  onCancel={() => setAsk(null)}
                />
              )}
            </div>
          ))
        )}
      </div>
      {disabled.length > 0 && (
        <button type="button" className="link muted" onClick={() => setShowOff(!showOff)}>
          {showOff ? 'Masquer les comptes désactivés' : 'Comptes désactivés (' + disabled.length + ')'}
        </button>
      )}
    </Card>
  );
}

const OWNER_KEY = 'chef';
const sellerKey = (s) => s.staff_id || OWNER_KEY;
const sellerLabel = (s, owner) => (s.staff_id ? s.staff_name || 'Vendeur' : owner || "Chef d'entreprise");

export function Summary({ openReceipt }) {
  const { sales: allSales, customers, pending, actions, me, staff, shop } = useShop();
  const ownerName = (shop && shop.owner_name) || "Chef d'entreprise";
  const isStaff = me && me.role === 'staff';
  const toast = useToast();
  const [saleMenu, setSaleMenu] = useState(null);
  async function delSales(ids, all) {
    try {
      const n = await actions.deleteSales(ids, all);
      toast((n || 0) + ' vente(s) mise(s) à la corbeille · stock rendu (30 jours pour restaurer)');
    } catch (e) { toast(/could not find|delete_sales/i.test(String(e && e.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(e)); }
  }
  const [seller, setSeller] = useState('all');
  // le vendeur ne reçoit que ses propres ventes ; le chef peut filtrer par vendeur
  const sales = useMemo(() => (isStaff || seller === 'all' ? allSales : allSales.filter((s) => sellerKey(s) === seller)), [allSales, seller, isStaff]);
  const sellers = useMemo(() => {
    const m = new Map([[OWNER_KEY, ownerName]]);
    (staff || []).forEach((x) => m.set(x.id, x.name));
    allSales.forEach((s) => { if (!m.has(sellerKey(s))) m.set(sellerKey(s), sellerLabel(s, ownerName)); });
    return [...m.entries()];
  }, [staff, allSales]);
  const sellerName = seller === 'all' ? '' : (sellers.find(([k]) => k === seller) || [, ''])[1];
  const [openDays, setOpenDays] = useState({});
  const [period, setPeriod] = useState('today');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());

  const inPeriod = useMemo(() => {
    const [a, b] = periodRange(period, from, to);
    return sales.filter((s) => {
      const x = Date.parse(s.created_at);
      return x >= a && x <= b;
    });
  }, [sales, period, from, to]);
  const paid = useMemo(() => inPeriod.filter((s) => s.status === 'paid'), [inPeriod]);

  const total = paid.reduce((t, s) => t + s.total, 0);
  const count = paid.length;
  const nbClients = new Set(paid.filter((s) => s.customer_id).map((s) => s.customer_id)).size;
  const openOrders = sales.filter((s) => s.status === 'paid' && (s.delivery_status === 'validee' || s.delivery_status === 'en_livraison')).length;
  const debts = sales.filter((s) => remainingOf(s) > 0);
  const debtTotal = debts.reduce((t, s) => t + remainingOf(s), 0);
  const debtLate = debts.filter((s) => s.due_date && s.due_date < todayIso()).reduce((t, s) => t + remainingOf(s), 0);
  const debtors = new Set(debts.map((s) => s.customer_id)).size;
  const creditPeriod = paid.filter((s) => s.payment_method === 'credit');
  const creditTotal = creditPeriod.reduce((t, s) => t + s.total, 0);

  const group = (keyFn) => {
    const m = {};
    paid.forEach((s) => {
      const k = keyFn(s);
      m[k] = m[k] || { n: 0, t: 0 };
      m[k].n += 1;
      m[k].t += s.total;
    });
    return Object.entries(m).sort((a, b) => b[1].t - a[1].t);
  };
  const bySeller = (() => {
    const m = {};
    paid.forEach((s) => {
      const k = sellerKey(s);
      m[k] = m[k] || { n: 0, t: 0, label: sellerLabel(s, ownerName) };
      m[k].n += 1; m[k].t += s.total;
    });
    return Object.entries(m).sort((a, b) => b[1].t - a[1].t);
  })();
  const byPay = group((s) => s.payment_method);

  const top = useMemo(() => {
    const m = {};
    paid.forEach((s) => (s.sale_items || []).forEach((l) => {
      const lq = l.qty - (l.cancelled_qty || 0);
      if (lq <= 0) return;
      m[l.name] = m[l.name] || { q: 0, t: 0 };
      m[l.name].q += lq;
      m[l.name].t += lq * l.unit_price;
    }));
    return Object.entries(m).sort((a, b) => b[1].t - a[1].t).slice(0, 5);
  }, [paid]);

  const days = useMemo(() => {
    const g = {};
    const order = [];
    inPeriod.forEach((s) => {
      const k = dayKey(s.created_at);
      if (!g[k]) { g[k] = { ts: Date.parse(s.created_at), items: [], total: 0 }; order.push(k); }
      g[k].items.push(s);
      if (s.status === 'paid') g[k].total += s.total;
    });
    return order.map((k) => g[k]);
  }, [inPeriod]);
  const maxDay = days.reduce((m, d) => Math.max(m, d.total), 1);

  const kpi = (v, l, tone) => (
    <div className={'kpi' + (tone ? ' ' + tone : '')}><div className="v">{v}</div><div className="l">{l}</div></div>
  );

  return (
    <div className="stack-lg">
      {saleMenu && (
        <ActionMenu title={'Vente ' + receiptNo(saleMenu) + ' · ' + saleMenu.customer_name} onClose={() => setSaleMenu(null)} items={[
          { label: 'Supprimer cette vente', danger: true, onClick: () => { if (window.confirm('Supprimer la vente ' + receiptNo(saleMenu) + ' ?\n\nLe stock revient et la vente va dans la corbeille (30 jours pour la restaurer).')) delSales([saleMenu.id], false); } },
          { label: 'Supprimer toutes les ventes (' + allSales.length + ')', danger: true, onClick: () => { if (confirmAll('toutes les ventes', allSales.length)) delSales([], true); } },
        ]} />
      )}
      <div className="period-bar">
        <label className="period-select">
          <Icon name="clock" size={18} />
          <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Période">
            {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <Icon name="chevron" size={16} />
        </label>
        {!isStaff && sellers.length > 1 && (
          <label className="period-select">
            <Icon name="user" size={18} />
            <select value={seller} onChange={(e) => setSeller(e.target.value)} aria-label="Vendeur">
              <option value="all">Toute l'équipe</option>
              {sellers.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
            <Icon name="chevron" size={16} />
          </label>
        )}
        {period === 'custom' && (
          <div className="period-dates">
            <label><span>Du</span><input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
            <label><span>Au</span><input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        )}
      </div>

      <Card title={isStaff ? 'Ma synthèse · ' + me.staffName : seller === 'all' ? "Synthèse de l'équipe" : 'Synthèse · ' + sellerName} icon="trend" tone="blue">
        <div className="kpis two">
          <div className="kpi big"><div className="v"><CountUp value={total} format={fmt} /></div><div className="l">Total des ventes</div></div>
          {kpi(count, 'Nombre de ventes')}
          {kpi(nbClients, 'Clients')}
          {kpi(openOrders, 'Commandes en cours', openOrders ? 'warn' : '')}
        </div>
        <p className="muted small center">Panier moyen : {fmt(count ? Math.round(total / count) : 0)}</p>
        {creditPeriod.length > 0 && (
          <div className="note warn">
            Dont {plural(creditPeriod.length, 'vente', 'ventes')} à crédit sur la période : {fmt(creditTotal)}
          </div>
        )}
      </Card>

      {pending.length > 0 && (
        <Card title="Ventes en attente d'envoi" icon="clock" tone="gold" right={<Button small icon="refresh" onClick={() => actions.retryPending()}>Réessayer</Button>}>
          {pending.map((p) => (
            <div className="row" key={p.client_ref}>
              <div className="grow">
                <div className="b">{p.customer_name}</div>
                <div className="muted small">{fmtDate(p.created_at)} {fmtTime(p.created_at)} · {fmt(p.total)}</div>
                {p.error && <div className="err small">Refusée : {p.error}</div>}
              </div>
              {p.error && <button className="icon-btn danger" onClick={() => actions.dropPending(p.client_ref)} aria-label="Supprimer"><Icon name="trash" size={18} /></button>}
            </div>
          ))}
        </Card>
      )}

      <Card collapsible title="Ventes du jour" icon="chart" tone="blue" right={<span className="muted">{plural(count, 'vente', 'ventes')}</span>}>
        {!days.length ? (
          <Empty>Aucune vente pour l'instant.</Empty>
        ) : (
          days.map((d, i) => {
            const isOpen = openDays[d.ts] ?? i === 0;
            return (
            <div className={'day' + (isOpen ? ' open' : '')} key={d.ts}>
              <button className="day-head" onClick={() => setOpenDays({ ...openDays, [d.ts]: !isOpen })} aria-expanded={isOpen}>
                <span className="b cap">{dayLabel(d.ts)} <span className="muted small">· {plural(d.items.length, 'vente', 'ventes')}</span></span>
                <span className="b">{fmt(d.total)} <Icon name="chevron" size={16} className="chev" /></span>
              </button>
              <div className="bar"><span style={{ width: Math.round((d.total / maxDay) * 100) + '%' }} /></div>
              {isOpen && d.items.map((s) => (
                <PressRow className="row clickable" key={s.id} onClick={() => openReceipt(s)} onLong={!isStaff ? () => setSaleMenu(s) : null}>
                  <div className="grow">
                    <div className="b">{s.customer_name}</div>
                    <div className="muted small">
                      <b>{fmtTime(s.created_at)}</b> · {receiptNo(s)} · {(s.sale_items || []).reduce((a, l) => a + l.qty - (s.status === 'cancelled' ? 0 : l.cancelled_qty || 0), 0)} art.
                    </div>
                  </div>
                  <div className="end">
                    {s.status === 'cancelled' ? <Pill tone="danger">Annulée</Pill> : <span className="b">{fmt(s.total)}</span>}
                    {s.status === 'paid' && s.payment_method === 'credit' && (
                      <Pill tone={remainingOf(s) ? (s.due_date && s.due_date < todayIso() ? 'danger' : 'warn') : 'ok'}>
                        {remainingOf(s) ? 'Crédit · reste ' + fmt(remainingOf(s)) : 'Crédit soldé'}
                      </Pill>
                    )}
                  </div>
                </PressRow>
              ))}
            </div>
            );
          })
        )}
      </Card>

      <Card collapsible title="Produits les plus vendus" icon="star" tone="gold">
        {!top.length ? <Empty>Les produits les plus vendus apparaîtront ici.</Empty> : top.map(([k, v]) => (
          <div className="row" key={k}>
            <span className="grow">{k} <span className="muted">· {v.q} vendu(s)</span></span>
            <span className="b">{fmt(v.t)}</span>
          </div>
        ))}
      </Card>

      <Card collapsible title="Moyens de paiement" icon="card" tone="cyan">
        {!byPay.length ? <Empty>Aucune vente sur la période.</Empty> : byPay.map(([k, v]) => (
          <div className="row" key={k}>
            <span className="grow"><PayDot p={PAYMENTS.find((p) => p.id === k)} />{(PAYMENTS.find((p) => p.id === k) || { label: k }).label} <span className="muted">· {plural(v.n, 'vente', 'ventes')}</span></span>
            <span className="b">{fmt(v.t)}</span>
          </div>
        ))}
      </Card>

      {(
        <Card collapsible title="Dettes clients" icon="wallet" tone="gold" right={<span className="muted">{plural(debtors, 'client', 'clients')}</span>}>
          {!debtTotal && <Empty>Aucune dette en cours.</Empty>}
          {debtLate > 0 && <div className="note bad">En retard : {fmt(debtLate)}</div>}
          {debts.sort((a, b) => (a.due_date || '') < (b.due_date || '') ? -1 : 1).slice(0, 8).map((s) => {
            const late = s.due_date && s.due_date < todayIso();
            return (
              <button className="row clickable" key={s.id} onClick={() => openReceipt(s)}>
                <div className="grow">
                  <div className="b">{s.customer_name}</div>
                  <div className="muted small">{receiptNo(s)}{s.due_date ? ' · échéance ' + fmtIso(s.due_date) : ''}</div>
                </div>
                <span className={'b ' + (late ? 'bad' : 'warn')}>{fmt(remainingOf(s))}</span>
              </button>
            );
          })}
          <p className="muted small">Pour encaisser un paiement, ouvrez la fiche du client dans l'onglet Clients.</p>
        </Card>
      )}


      {!isStaff && <Team open={false} />}

      {!isStaff && <Card collapsible title="Par vendeur" icon="user" tone="violet">
        {!bySeller.length ? <Empty>Aucune vente à répartir pour l'instant.</Empty> : bySeller.map(([k, v]) => (
          <button type="button" className="row clickable" key={k} onClick={() => { setSeller(seller === k ? 'all' : k); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
            <span className="grow">{v.label} <span className="muted">· {plural(v.n, 'vente', 'ventes')}</span></span>
            <span className="b">{fmt(v.t)}</span>
          </button>
        ))}
        {bySeller.length > 0 && <p className="muted small center">Touchez un vendeur pour voir sa synthèse.</p>}
      </Card>}
    </div>
  );
}
