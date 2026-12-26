import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { sb } from '../lib/supabase.js';
import { isPremium } from '../lib/plans.js';
import { errMsg, fmt, fmtIso, todayIso } from '../lib/format.js';
import { normName as normText } from '../lib/importProducts.js';
import { Button, Card, Empty, ErrorText, Field, Icon, useToast, DateInput } from '../components/ui.jsx';

// Onglet Achats (Premium, chef d'entreprise) : prix d'achat, achats fournisseurs, dépenses et bénéfice
const CATEGORIES = ['Loyer', 'Transport', 'Salaires', 'Électricité et eau', 'Téléphone et internet', 'Publicité', 'Emballages', 'Autre'];
const PERIODS = [
  { id: 'today', label: "Aujourd'hui" },
  { id: 'week', label: 'Cette semaine' },
  { id: 'month', label: 'Ce mois-ci' },
  { id: 'last', label: 'Le mois dernier' },
  { id: 'year', label: 'Cette année' },
  { id: 'custom', label: 'Choisir les dates…' },
];
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
function periodRange(p, cFrom, cTo) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const today = iso(now);
  if (p === 'today') return [today, today];
  if (p === 'week') return [iso(new Date(y, m, now.getDate() - ((now.getDay() + 6) % 7))), today];
  if (p === 'last') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (p === 'year') return [y + '-01-01', today];
  if (p === 'custom') {
    const a = cFrom || today;
    const b = cTo || today;
    return a <= b ? [a, b] : [b, a];
  }
  return [iso(new Date(y, m, 1)), today];
}
const toInt = (v) => {
  const n = parseInt(String(v || '').replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n : NaN;
};
const notReady = (e) => /could not find|does not exist|permission denied|profit_summary|add_purchase/i.test(String(e && e.message));

export function Purchases({ goPlan }) {
  const { shop, products } = useShop();
  const toast = useToast();
  const premium = isPremium(shop);
  const [period, setPeriod] = useState('month');
  const [cFrom, setCFrom] = useState(todayIso());
  const [cTo, setCTo] = useState(todayIso());
  const [from, to] = periodRange(period, cFrom, cTo);
  const [sum, setSum] = useState(null);
  const [buys, setBuys] = useState([]);
  const [exps, setExps] = useState([]);
  const [costs, setCosts] = useState({});
  const [err, setErr] = useState('');
  const [view, setView] = useState('summary');

  const load = useCallback(async () => {
    if (!premium) return;
    setErr('');
    const [s, b, e, c] = await Promise.all([
      sb.rpc('profit_summary', { p_from: from, p_to: to }),
      sb.from('purchases').select('*').gte('bought_on', from).lte('bought_on', to).order('bought_on', { ascending: false }).limit(300),
      sb.from('expenses').select('*').gte('spent_on', from).lte('spent_on', to).order('spent_on', { ascending: false }).limit(300),
      sb.from('product_costs').select('product_id, cost'),
    ]);
    const firstErr = s.error || b.error || e.error || c.error;
    if (firstErr) { setErr(notReady(firstErr) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(firstErr)); return; }
    setSum(s.data);
    setBuys(b.data || []);
    setExps(e.data || []);
    setCosts(Object.fromEntries((c.data || []).map((r) => [r.product_id, r.cost])));
  }, [premium, from, to]);
  useEffect(() => { load(); }, [load]);

  if (!premium) {
    return (
      <div className="stack-lg">
        <Card title="Achats et bénéfice" icon="trend" tone="violet">
          <p>Avec <b>Premium</b>, suivez ce que votre entreprise gagne vraiment :</p>
          <ul className="muted small">
            <li>le prix d'achat de chaque produit et votre marge ;</li>
            <li>vos achats chez les fournisseurs (le stock se met à jour tout seul) ;</li>
            <li>vos dépenses : loyer, transport, salaires… ;</li>
            <li>votre bénéfice du mois, du mois dernier ou de l'année.</li>
          </ul>
          <p className="muted small">Premium ajoute aussi de vraies factures avec votre logo, votre NINEA, votre RCCM et votre signature.</p>
          <Button variant="primary" block icon="star" onClick={goPlan}>Passer à Premium</Button>
        </Card>
      </div>
    );
  }

  const gross = sum ? sum.revenue - sum.cogs : 0;
  const net = sum ? gross - sum.expenses : 0;
  const missing = sum ? sum.missing || [] : [];

  return (
    <div className="stack-lg">
      <div className="period-bar">
        <label className="period-select">
          <Icon name="clock" size={18} />
          <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Période">
            {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <Icon name="chevron" size={16} />
        </label>
        {period === 'custom' && (
          <div className="period-dates">
            <label><span>Du</span><DateInput value={cFrom} max={cTo || undefined} onChange={(e) => setCFrom(e.target.value)} /></label>
            <label><span>Au</span><DateInput value={cTo} min={cFrom || undefined} onChange={(e) => setCTo(e.target.value)} /></label>
          </div>
        )}
      </div>
      <div className="pur-tabs" role="tablist" aria-label="Rubriques">
        {[['summary', 'trend', 'Synthèse'], ['buy', 'cart', 'Achats'], ['exp', 'wallet', 'Dépenses']].map(([id, icon, label]) => (
          <button type="button" role="tab" aria-selected={view === id} key={id} className={'pur-tab' + (view === id ? ' on' : '')} onClick={() => setView(id)}>
            <Icon name={icon} size={20} /><span>{label}</span>
          </button>
        ))}
      </div>
      <ErrorText>{err}</ErrorText>

      {view === 'summary' && sum && (
        <>
          <div className="profit-grid">
            <div className="profit-box big">
              <div className="muted small">Bénéfice net · {from === to ? 'le ' + fmtIso(from) : 'du ' + fmtIso(from) + ' au ' + fmtIso(to)}</div>
              <div className={'v ' + (net < 0 ? 'neg' : 'pos')}>{fmt(net)}</div>
              <div className="muted small">Ventes − coût des produits vendus − dépenses</div>
            </div>
            <div className="profit-box"><div className="muted small">Ventes ({sum.sales})</div><div className="v">{fmt(sum.revenue)}</div></div>
            <div className="profit-box"><div className="muted small">Coût des produits vendus</div><div className="v">{fmt(sum.cogs)}</div></div>
            <div className="profit-box"><div className="muted small">Marge brute</div><div className={'v ' + (gross < 0 ? 'neg' : '')}>{fmt(gross)}</div></div>
            <div className="profit-box"><div className="muted small">Dépenses</div><div className="v">{fmt(sum.expenses)}</div></div>
            <div className="profit-box"><div className="muted small">Achats de la période</div><div className="v">{fmt(sum.purchases)}</div></div>
            <div className="profit-box"><div className="muted small">Marge sur ventes</div><div className="v">{sum.revenue ? Math.round((gross / sum.revenue) * 100) + ' %' : '—'}</div></div>
          </div>
          {missing.length > 0 && (
            <div className="note warn">
              {missing.length} produit(s) vendu(s) n'ont pas de prix d'achat ({fmt(sum.revenue_without_cost)} de ventes) : leur coût compte pour 0 et le bénéfice est surestimé.{' '}
              <button type="button" className="link" onClick={() => setView('buy')}>Ajouter les prix d'achat</button>
            </div>
          )}
          {Object.keys(sum.by_category || {}).length > 0 && (
            <Card title="Dépenses par catégorie" icon="wallet">
              {Object.entries(sum.by_category).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <div className="row" key={k}><span className="grow">{k}</span><b>{fmt(v)}</b></div>
              ))}
            </Card>
          )}
          {(sum.top || []).length > 0 && (
            <Card title="Produits qui rapportent le plus" icon="trend">
              {sum.top.map((t) => (
                <div className="row" key={t.name}><span className="grow"><span data-notr>{t.name}</span> <span className="muted small">· {t.qty} vendu(s)</span></span><b>{fmt(t.profit)}</b></div>
              ))}
            </Card>
          )}
          <p className="muted small">Les achats ne sont pas retirés du bénéfice : on compte le prix d'achat des produits au moment où ils sont vendus. Visible uniquement par vous, pas par vos collaborateurs.</p>
        </>
      )}

      {view === 'buy' && (
        <>
          <BuyTab products={products} buys={buys} onChanged={load} toast={toast} />
          <CostTab products={products} costs={costs} missing={missing} onChanged={load} toast={toast} />
        </>
      )}
      {view === 'exp' && <ExpenseTab exps={exps} onChanged={load} toast={toast} />}
    </div>
  );
}

function BuyTab({ products, buys, onChanged, toast }) {
  const [q, setQ] = useState('');
  const [productId, setProductId] = useState('');
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = useMemo(() => products.filter((p) => !p.archived && (!q.trim() || normText(p.name).includes(normText(q)))).slice(0, 30), [products, q]);
  const picked = products.find((p) => p.id === productId);
  async function add() {
    setErr('');
    const n = toInt(qty);
    const c = toInt(cost);
    if (!productId && name.trim().length < 2) return setErr('Choisissez un produit ou écrivez ce que vous avez acheté.');
    if (!(n > 0)) return setErr('Indiquez la quantité.');
    if (!(c >= 0)) return setErr('Indiquez le prix d\'achat unitaire.');
    setBusy(true);
    const { error } = await sb.rpc('add_purchase', { p_product: productId || null, p_name: productId ? null : name.trim(), p_qty: n, p_unit_cost: c, p_supplier: supplier.trim(), p_note: '', p_date: date || null, p_update_cost: true });
    setBusy(false);
    if (error) return setErr(notReady(error) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(error));
    toast('Achat enregistré' + (picked && picked.stock != null ? ' · stock +' + n : ''));
    setProductId(''); setName(''); setQty(''); setCost(''); setQ('');
    onChanged();
  }
  async function del(b) {
    if (!window.confirm('Supprimer l\'achat « ' + b.name + ' » (' + b.qty + ') ?' + (b.product_id ? '\n\nLe stock ajouté sera retiré.' : ''))) return;
    const { error } = await sb.rpc('delete_purchase', { p_id: b.id });
    if (error) return toast(errMsg(error));
    toast('Achat supprimé');
    onChanged();
  }
  return (
    <>
      <Card title="Nouvel achat" icon="cart" tone="violet">
        <div className="pform">
          {picked ? (
            <div className="row"><span className="grow">Produit : <b data-notr>{picked.name}</b></span><button type="button" className="link small" onClick={() => setProductId('')}>Changer</button></div>
          ) : (
            <>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un produit de votre stock" aria-label="Rechercher un produit" />
              {q.trim() && (
                <div className="share-list">
                  {list.map((p) => (
                    <button type="button" key={p.id} className="share-item" onClick={() => { setProductId(p.id); if (!cost && p.cost) setCost(String(p.cost)); }}>
                      <span className="grow" data-notr>{p.name}</span><span className="muted small">{p.stock == null ? 'illimité' : 'stock ' + (p.own_stock ?? p.stock)}</span>
                    </button>
                  ))}
                  {!list.length && <Empty>Aucun produit trouvé.</Empty>}
                </div>
              )}
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="… ou autre achat (ex. sacs, matières premières)" aria-label="Autre achat" />
            </>
          )}
          <div className="grid2">
            <Field label="Quantité"><input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Ex. 10" /></Field>
            <Field label="Prix d'achat unitaire"><input inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Ex. 2500" /></Field>
          </div>
          <div className="grid2">
            <Field label="Fournisseur (facultatif)"><input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Ex. Grossiste Sandaga" /></Field>
            <Field label="Date"><DateInput value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          {toInt(qty) > 0 && toInt(cost) >= 0 && <p className="muted small">Total : <b>{fmt(toInt(qty) * toInt(cost))}</b>{picked && picked.stock != null ? ' · le stock augmentera de ' + toInt(qty) : ''}</p>}
          <ErrorText>{err}</ErrorText>
          <Button variant="primary" block icon="plus" busy={busy} onClick={add}>Enregistrer l'achat</Button>
        </div>
      </Card>
      <Card title={'Achats de la période (' + buys.length + ')'} icon="box">
        {!buys.length && <Empty>Aucun achat sur cette période.</Empty>}
        {buys.map((b) => (
          <div className="row" key={b.id}>
            <div className="grow">
              <div className="b" data-notr>{b.name}</div>
              <div className="muted small">{fmtIso(b.bought_on)} · {b.qty} × {fmt(b.unit_cost)}{b.supplier ? ' · ' + b.supplier : ''}</div>
            </div>
            <b>{fmt(b.total)}</b>
            <button type="button" className="icon-btn" aria-label="Supprimer l'achat" onClick={() => del(b)}><Icon name="trash" size={16} /></button>
          </div>
        ))}
      </Card>
    </>
  );
}

function ExpenseTab({ exps, onChanged, toast }) {
  const [cat, setCat] = useState(CATEGORIES[0]);
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function add() {
    setErr('');
    const a = toInt(amount);
    if (!(a > 0)) return setErr('Indiquez le montant.');
    setBusy(true);
    const { error } = await sb.rpc('add_expense', { p_category: cat, p_label: label.trim(), p_amount: a, p_date: date || null });
    setBusy(false);
    if (error) return setErr(notReady(error) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(error));
    toast('Dépense enregistrée');
    setLabel(''); setAmount('');
    onChanged();
  }
  async function del(x) {
    if (!window.confirm('Supprimer la dépense « ' + (x.label || x.category) + ' » (' + fmt(x.amount) + ') ?')) return;
    const { error } = await sb.rpc('delete_expense', { p_id: x.id });
    if (error) return toast(errMsg(error));
    toast('Dépense supprimée');
    onChanged();
  }
  return (
    <>
      <Card title="Nouvelle dépense" icon="wallet" tone="violet">
        <div className="pform">
          <Field label="Catégorie">
            <select value={cat} onChange={(e) => setCat(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          <Field label="Détail (facultatif)"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. Loyer de décembre" /></Field>
          <div className="grid2">
            <Field label="Montant"><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Ex. 50000" /></Field>
            <Field label="Date"><DateInput value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <ErrorText>{err}</ErrorText>
          <Button variant="primary" block icon="plus" busy={busy} onClick={add}>Enregistrer la dépense</Button>
        </div>
      </Card>
      <Card title={'Dépenses de la période (' + exps.length + ')'} icon="wallet">
        {!exps.length && <Empty>Aucune dépense sur cette période.</Empty>}
        {exps.map((x) => (
          <div className="row" key={x.id}>
            <div className="grow"><div className="b">{x.category}</div><div className="muted small">{fmtIso(x.spent_on)}{x.label ? ' · ' + x.label : ''}</div></div>
            <b>{fmt(x.amount)}</b>
            <button type="button" className="icon-btn" aria-label="Supprimer la dépense" onClick={() => del(x)}><Icon name="trash" size={16} /></button>
          </div>
        ))}
      </Card>
    </>
  );
}

function CostTab({ products, costs, missing, onChanged, toast }) {
  const [q, setQ] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(missing.length > 0);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState('');
  const missIds = new Set(missing.map((m) => m.id));
  const list = products
    .filter((p) => !p.archived)
    .filter((p) => !onlyMissing || costs[p.id] == null)
    .filter((p) => !q.trim() || normText(p.name).includes(normText(q)))
    .sort((a, b) => (missIds.has(b.id) ? 1 : 0) - (missIds.has(a.id) ? 1 : 0))
    .slice(0, 200);
  async function save(p) {
    const raw = draft[p.id];
    const c = raw === '' ? null : toInt(raw);
    if (c !== null && !(c >= 0)) return toast('Prix invalide');
    setBusy(p.id);
    const { error } = await sb.rpc('set_product_cost', { p_product: p.id, p_cost: c });
    setBusy('');
    if (error) return toast(notReady(error) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(error));
    setDraft((d) => { const n = { ...d }; delete n[p.id]; return n; });
    toast('Prix d\'achat enregistré');
    onChanged();
  }
  return (
    <Card title="Prix d'achat des produits" icon="tag" tone="violet">
      <p className="muted small">Le prix auquel vous achetez chaque produit. Il se met aussi à jour à chaque achat enregistré. Vos collaborateurs ne le voient pas.</p>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit" />
      <label className="check"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /><span>Seulement les produits sans prix d'achat</span></label>
      {!list.length && <Empty>{onlyMissing ? 'Tous vos produits ont un prix d\'achat ✓' : 'Aucun produit.'}</Empty>}
      {list.map((p) => {
        const cur = costs[p.id];
        const val = draft[p.id] != null ? draft[p.id] : cur != null ? String(cur) : '';
        const c = toInt(val);
        const margin = c >= 0 && p.price ? Math.round(((p.price - c) / p.price) * 100) : null;
        const changed = draft[p.id] != null && draft[p.id] !== (cur != null ? String(cur) : '');
        return (
          <div className="row cost-row" key={p.id}>
            <div className="grow">
              <div className="b" data-notr>{p.name}</div>
              <div className="muted small">Vente {fmt(p.price)}{margin != null && val !== '' ? ' · marge ' + margin + ' %' : missIds.has(p.id) ? ' · vendu sans prix d\'achat' : ''}</div>
            </div>
            <input inputMode="numeric" value={val} placeholder="Prix d'achat" aria-label={'Prix d\'achat de ' + p.name}
              onChange={(e) => setDraft((d) => ({ ...d, [p.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') save(p); }} />
            {changed && <Button small variant="primary" busy={busy === p.id} onClick={() => save(p)}>OK</Button>}
          </div>
        );
      })}
    </Card>
  );
}
