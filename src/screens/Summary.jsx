import { useMemo, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { DAY, PAYMENTS, dayKey, dayLabel, errMsg, fmt, fmtDate, fmtTime, plural, receiptNo, todayIso } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Pill, Segmented, useToast } from '../components/ui.jsx';

const PERIODS = [
  { id: 'today', label: "Aujourd'hui" },
  { id: '7', label: '7 jours' },
  { id: '30', label: '30 jours' },
  { id: 'all', label: 'Tout' },
];

function Team() {
  const { staff, actions } = useShop();
  const toast = useToast();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    setErr('');
    if (!name.trim()) return setErr('Saisissez un nom.');
    if (!/^\d{4}$/.test(pin)) return setErr('Le code doit comporter 4 chiffres.');
    setBusy(true);
    try {
      await actions.addStaff(name.trim(), pin);
      setName('');
      setPin('');
      toast('Membre ajouté');
    } catch (e2) {
      setErr(errMsg(e2));
    }
    setBusy(false);
  }
  async function reset(m) {
    try {
      const code = await actions.resetStaffPin(m.id);
      window.alert('Nouveau code pour ' + m.name + ' : ' + code + '\n\nNotez-le et donnez-le à ' + m.name + '.');
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  async function remove(m) {
    if (!window.confirm('Retirer ' + m.name + ' de l\'équipe ?')) return;
    try {
      await actions.removeStaff(m.id);
    } catch (e) {
      setErr(errMsg(e));
    }
  }

  return (
    <Card title="Équipe">
      <form className="stack" onSubmit={add}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Prénom et nom" autoComplete="off" />
        <input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="Code à 4 chiffres" autoComplete="off" />
        <ErrorText>{err}</ErrorText>
        <Button type="submit" busy={busy} icon="plus">Ajouter ce membre</Button>
      </form>
      <div className="list">
        {!staff.length ? (
          <Empty>Ajoutez les membres de l'équipe, chacun avec son code. Ils apparaîtront dans la liste « Vendeuse » de l'écran de vente.</Empty>
        ) : (
          staff.map((m) => (
            <div className="row wrap" key={m.id}>
              <div className="grow">
                <div className="b">{m.name}</div>
                <div className="muted small">Accès protégé par code</div>
              </div>
              {m.failed_attempts >= 5 ? <Pill tone="warn">Bloquée</Pill> : <Pill tone="violet">Code défini</Pill>}
              <div className="row-actions">
                <Button small onClick={() => reset(m)}>Réinitialiser le code</Button>
                <Button small variant="danger-ghost" onClick={() => remove(m)}>Retirer</Button>
              </div>
            </div>
          ))
        )}
      </div>
    </Card>
  );
}

export function Summary({ openReceipt }) {
  const { sales, customers, prospects, products, pending, actions } = useShop();
  const [period, setPeriod] = useState('7');

  const inPeriod = useMemo(() => {
    const from =
      period === 'today' ? new Date().setHours(0, 0, 0, 0) : period === 'all' ? 0 : Date.now() - Number(period) * DAY;
    return sales.filter((s) => Date.parse(s.created_at) >= from);
  }, [sales, period]);
  const paid = useMemo(() => inPeriod.filter((s) => s.status === 'paid'), [inPeriod]);

  const total = paid.reduce((t, s) => t + s.total, 0);
  const count = paid.length;
  const due = prospects.filter((p) => p.follow_up && p.follow_up <= todayIso()).length;
  const outCount = products.filter((p) => p.stock != null && p.stock <= 0).length;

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
  const bySeller = group((s) => s.staff_name || 'Non précisé');
  const byPay = group((s) => s.payment_method);

  const top = useMemo(() => {
    const m = {};
    paid.forEach((s) => (s.sale_items || []).forEach((l) => {
      m[l.name] = m[l.name] || { q: 0, t: 0 };
      m[l.name].q += l.qty;
      m[l.name].t += l.line_total;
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
      <Segmented value={period} options={PERIODS} onChange={setPeriod} />

      <Card title="Synthèse de l'équipe">
        <div className="hero">
          <span className="muted">Total des ventes</span>
          <strong>{fmt(total)}</strong>
          <span className="muted">{plural(count, 'vente', 'ventes')} · panier moyen {fmt(count ? Math.round(total / count) : 0)}</span>
        </div>
        <div className="kpis">
          {kpi(customers.length, 'Clientes')}
          {kpi(prospects.length, 'Prospects')}
          {kpi(due, 'Prospects à relancer', due ? 'warn' : '')}
          {kpi(outCount, 'Produits en rupture', outCount ? 'bad' : '')}
        </div>
      </Card>

      {pending.length > 0 && (
        <Card title="Ventes en attente d'envoi" right={<Button small icon="refresh" onClick={() => actions.retryPending()}>Réessayer</Button>}>
          {pending.map((p) => (
            <div className="row" key={p.client_ref}>
              <div className="grow">
                <div className="b">{p.customer_name}</div>
                <div className="muted small">{fmtDate(p.created_at)} {fmtTime(p.created_at)} · {fmt(p.total)}</div>
                {p.error && <div className="err small">Refusée : {p.error}</div>}
              </div>
              {p.error && <Button small variant="danger-ghost" onClick={() => actions.dropPending(p.client_ref)}>Supprimer</Button>}
            </div>
          ))}
        </Card>
      )}

      <Card title="Par moyen de paiement">
        {!byPay.length ? <Empty>Aucune vente sur la période.</Empty> : byPay.map(([k, v]) => (
          <div className="row" key={k}>
            <span className="grow">{(PAYMENTS.find((p) => p.id === k) || { label: k }).label} <span className="muted">· {plural(v.n, 'vente', 'ventes')}</span></span>
            <span className="b">{fmt(v.t)}</span>
          </div>
        ))}
      </Card>

      <Team />

      <Card title="Par vendeuse">
        {!bySeller.length ? <Empty>Aucune vente à répartir pour l'instant.</Empty> : bySeller.map(([k, v]) => (
          <div className="row" key={k}>
            <span className="grow">{k} <span className="muted">· {plural(v.n, 'vente', 'ventes')}</span></span>
            <span className="b">{fmt(v.t)}</span>
          </div>
        ))}
      </Card>

      <Card title="Produits les plus vendus">
        {!top.length ? <Empty>Les produits les plus vendus apparaîtront ici.</Empty> : top.map(([k, v]) => (
          <div className="row" key={k}>
            <span className="grow">{k} <span className="muted">· {v.q} vendu(s)</span></span>
            <span className="b">{fmt(v.t)}</span>
          </div>
        ))}
      </Card>

      <Card title="Ventes par jour" right={<span className="muted">{plural(count, 'vente', 'ventes')}</span>}>
        {!days.length ? (
          <Empty>Aucune vente pour l'instant.</Empty>
        ) : (
          days.map((d) => (
            <div className="day" key={d.ts}>
              <div className="day-head">
                <span className="b cap">{dayLabel(d.ts)}</span>
                <span className="b">{fmt(d.total)}</span>
              </div>
              <div className="bar"><span style={{ width: Math.round((d.total / maxDay) * 100) + '%' }} /></div>
              {d.items.map((s) => (
                <button className="row clickable" key={s.id} onClick={() => openReceipt(s)}>
                  <div className="grow">
                    <div className="b">{s.customer_name}</div>
                    <div className="muted small">
                      {receiptNo(s)} · {fmtTime(s.created_at)} · {(s.sale_items || []).reduce((a, l) => a + l.qty, 0)} art.
                    </div>
                  </div>
                  {s.status === 'cancelled' ? <Pill tone="danger">Annulée</Pill> : <span className="b">{fmt(s.total)}</span>}
                </button>
              ))}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
