import { useCallback, useEffect, useRef, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { sb } from '../lib/supabase.js';
import { isPremium } from '../lib/plans.js';
import { errMsg, fmt, fmtDate, fmtTime, imageToDataUrl, plural } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Segmented, Thumb, useToast } from '../components/ui.jsx';
import { Scanner } from '../components/Scanner.jsx';
import { parseProducts, planImport, readTable } from '../lib/importProducts.js';
import { exportProducts } from '../lib/exports.js';
import { normName as normText } from '../lib/importProducts.js';
import { DURATIONS, fmtDuration } from './Agenda.jsx';
import { CATEGORIES } from '../lib/categories.js';

const MOVE_LABEL = { initial: 'Stock initial', vente: 'Vente', reassort: 'Réapprovisionnement', annulation: 'Annulation', correction: 'Correction', transfert: 'Transfert' };
const blank = { name: '', price: '', barcode: '', stock: '', photo: '', cost: '', kind: 'product', duration: '60', category: '' };

export function Products() {
  const { products, moves, actions, shop, me, staff } = useShop();
  const isStaff = !!(me && me.role === 'staff');
  // Prix d'achat : chef d'entreprise avec Premium (les collaborateurs ne le voient pas)
  const canCost = !isStaff && isPremium(shop);
  const [costs, setCosts] = useState({});
  const loadCosts = useCallback(async () => {
    if (!canCost) return;
    const { data, error } = await sb.from('product_costs').select('product_id, cost');
    if (!error && data) setCosts(Object.fromEntries(data.map((r) => [r.product_id, r.cost])));
  }, [canCost]);
  useEffect(() => { loadCosts(); }, [loadCosts]);
  const withServices = !!(shop && shop.sells_services);
  // « Ce que je vends » : prestations seulement, produits seulement, ou les deux
  const servicesOnly = withServices && !!shop.services_only;
  const shown = products.filter((p) => (servicesOnly ? p.kind === 'service' : withServices || p.kind !== 'service'));
  const stockItems = servicesOnly ? [] : products.filter((p) => p.kind !== 'service');
  const sellers = (staff || []).filter((x) => x.active !== false && x.user_id);
  const [tr, setTr] = useState({ product: '', seller: '', qty: '' });
  const [trErr, setTrErr] = useState('');
  const [trBusy, setTrBusy] = useState('');
  async function transfer(sign) {
    const prod = products.find((p) => p.id === (tr.product || (finite[0] && finite[0].id)));
    const sel = tr.seller || (sellers[0] && sellers[0].id);
    const qty = parseInt(tr.qty, 10);
    if (!prod) return setTrErr('Choisissez un produit.');
    if (!sel) return setTrErr('Choisissez un vendeur.');
    if (!(qty > 0)) return setTrErr('Saisissez une quantité supérieure à 0.');
    setTrBusy(sign > 0 ? 'give' : 'take'); setTrErr('');
    try {
      await actions.transferStock(prod.id, sel, sign * qty);
      const who = (sellers.find((x) => x.id === sel) || {}).name || 'le vendeur';
      toast(sign > 0 ? qty + ' ' + prod.name + ' donné(s) à ' + who : qty + ' ' + prod.name + ' repris à ' + who);
      setTr({ ...tr, qty: '' });
    } catch (e) { setTrErr(errMsg(e)); }
    setTrBusy('');
  }
  const finite = products.filter((p) => p.stock != null);
  // collaborateur : ce qu'il partage (pour afficher « partagé avec … » sur ses produits)
  const [myShare, setMyShare] = useState(null);
  useEffect(() => { if (isStaff) actions.myStockShare().then(setMyShare).catch(() => {}); }, [isStaff, actions, products]);
  const sharedOut = (p) => myShare && (myShare.chef || (myShare.to || []).length)
    && (myShare.all || (myShare.products || []).includes(p.id));
  const shareWith = () => [myShare.chef ? 'le chef' : null, (myShare.to || []).length ? (myShare.to.length > 1 ? myShare.to.length + ' collègues' : '1 collègue') : null].filter(Boolean).join(' et ');
  const stockLine = (p) => {
    if (p.stock == null) return 'Stock illimité';
    const team = (p.holders || []).filter((h) => (isStaff ? !h.staff_id : h.staff_id));
    if (isStaff && (p.chef_stock > 0 || p.team_stock > 0)) {
      return 'Disponible : ' + p.stock + ' (moi ' + p.own_stock + (p.chef_stock > 0 ? ' + chef ' + p.chef_stock : '')
        + (p.team_stock > 0 ? ' + ' + (p.team_from || []).join(', ') + ' ' + p.team_stock : '') + ')';
    }
    // chef : le stock qu'un collaborateur lui partage compte comme le sien (même nombre des deux côtés)
    if (!isStaff && p.team_stock > 0) {
      return 'Disponible : ' + p.stock + ' (moi ' + (p.own_stock ?? 0) + ' + ' + (p.team_from || []).join(', ') + ' ' + p.team_stock + ')'
        + (p.stock <= p.low_stock ? ' (faible)' : '');
    }
    const ownQ = p.own_stock ?? p.stock;
    if (isStaff && sharedOut(p)) return 'Mon stock : ' + ownQ + ' · partagé avec ' + shareWith() + (p.stock <= p.low_stock ? ' (faible)' : '');
    let t = (isStaff ? 'Mon stock : ' + ownQ : (team.length ? 'Mon stock : ' : 'Stock : ') + ownQ) + (p.stock <= p.low_stock ? ' (faible)' : '');
    if (!isStaff && p.shared) t += ' · partagé';
    if (!isStaff && team.length) t += ' · Équipe : ' + team.reduce((a, h) => a + h.qty, 0);
    return t;
  };
  const toast = useToast();
  const [f, setF] = useState(() => ({ ...blank, kind: servicesOnly ? 'service' : 'product' }));
  useEffect(() => { setF((x) => (servicesOnly && x.kind !== 'service' ? { ...x, kind: 'service' } : !withServices && x.kind === 'service' ? { ...x, kind: 'product' } : x)); }, [servicesOnly, withServices]);
  const [editing, setEditing] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const [restockId, setRestockId] = useState('');
  const [restockQty, setRestockQty] = useState('');
  const [restockErr, setRestockErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  function reset() {
    setF((x) => ({ ...blank, kind: servicesOnly || (x.kind === 'service' && withServices) ? 'service' : 'product' }));
    setEditing(null);
    setErr('');
    setScan(false);
  }
  function edit(p) {
    setEditing(p);
    setF({ name: p.name, price: String(p.price), barcode: p.barcode || '', stock: p.stock == null ? '' : String(p.own_stock ?? p.stock), photo: p.photo || '', cost: costs[p.id] == null ? '' : String(costs[p.id]), kind: p.kind === 'service' ? 'service' : 'product', duration: String(p.duration_min || 60), category: p.category || '' });
    setErr('');
    window.scrollTo(0, 0);
  }
  const [photoMenu, setPhotoMenu] = useState(false);
  async function onPhoto(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const src = await imageToDataUrl(file);
      setF((x) => ({ ...x, photo: src }));
    } catch {
      setErr('Impossible de lire cette photo.');
    }
  }
  const onCode = useCallback((c) => {
    setScan(false);
    setF((x) => ({ ...x, barcode: c }));
    toast('Code lu : ' + c);
  }, [toast]);

  async function save() {
    const isService = f.kind === 'service';
    const name = f.name.trim();
    const price = parseInt(f.price, 10);
    const stock = isService || f.stock.trim() === '' ? null : parseInt(f.stock, 10);
    const barcode = isService ? '' : f.barcode.trim();
    if (!name) return setErr(isService ? 'Saisissez le nom de la prestation.' : 'Saisissez le nom du produit.');
    if (!(price > 0)) return setErr('Saisissez un prix supérieur à 0.');
    if (stock !== null && (isNaN(stock) || stock < 0)) return setErr('Le stock doit être un nombre positif, ou vide pour un stock illimité.');
    const costTxt = String(f.cost || '').trim();
    const cost = costTxt === '' ? null : parseInt(costTxt, 10);
    if (canCost && cost !== null && (isNaN(cost) || cost < 0)) return setErr('Le prix d\'achat doit être un nombre positif, ou vide.');
    if (barcode) {
      const dup = products.find((p) => p.barcode === barcode && (!editing || p.id !== editing.id));
      if (dup) return setErr('Ce code-barres est déjà utilisé par « ' + dup.name + ' ».');
    }
    setBusy(true);
    setErr('');
    try {
      const data = { name, price, barcode, stock, photo: f.photo, kind: isService ? 'service' : 'product', duration_min: isService ? parseInt(f.duration, 10) || 60 : null, category: isService ? null : f.category || null };
      let id = editing && editing.id;
      if (editing) {
        await actions.updateProduct(editing.id, data, !isService && stock !== (editing.stock == null ? null : (editing.own_stock ?? editing.stock)));
      } else {
        const row = await actions.addProduct(data);
        id = row && row.id;
      }
      if (canCost && id && cost !== (costs[id] == null ? null : costs[id])) {
        const { error } = await sb.rpc('set_product_cost', { p_product: id, p_cost: cost });
        if (error) throw error;
        await loadCosts();
      }
      toast(isService ? (editing ? 'Prestation modifiée' : 'Prestation ajoutée') : (editing ? 'Produit modifié' : 'Produit ajouté'));
      reset();
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  async function del(p) {
    if (!window.confirm('Supprimer « ' + p.name + ' » du catalogue ? L\'historique des ventes est conservé.\n\nVous pourrez le restaurer pendant 30 jours depuis Réglages > Corbeille.')) return;
    try {
      await actions.deleteProduct(p.id);
      if (editing && editing.id === p.id) reset();
      toast('Produit supprimé');
    } catch (e) {
      toast(errMsg(e));
    }
  }
  async function restock() {
    const q = parseInt(restockQty, 10);
    const p = stockItems.find((x) => x.id === (restockId || (stockItems[0] && stockItems[0].id)));
    if (!p) return setRestockErr('Choisissez un produit.');
    if (!(q > 0)) return setRestockErr('Saisissez une quantité supérieure à 0.');
    setRestockErr('');
    try {
      await actions.restock(p.id, q);
      setRestockQty('');
      toast('Stock mis à jour');
    } catch (e) {
      setRestockErr(errMsg(e));
    }
  }

  return (
    <div className="stack-lg">
      <Card title={f.kind === 'service' ? (editing ? 'Modifier la prestation' : 'Ajouter une prestation') : (editing ? 'Modifier le produit' : 'Ajouter un produit')} icon="tag" tone="cyan">
        {withServices && !servicesOnly && !editing && (
          <div className="seg kind-seg" role="tablist" aria-label="Type d'article">
            <button type="button" role="tab" aria-selected={f.kind !== 'service'} className={f.kind !== 'service' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'product' })}>Produit</button>
            <button type="button" role="tab" aria-selected={f.kind === 'service'} className={f.kind === 'service' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'service' })}>Prestation</button>
          </div>
        )}
        <div className="split">
          <div className="split-fields">
            <label className="lf">
              <span>{f.kind === 'service' ? 'Nom de la prestation' : 'Nom du produit'}</span>
              <input value={f.name} onChange={set('name')} placeholder={f.kind === 'service' ? 'Ex. Tresses, manucure, massage' : 'Ex. Thiakry 500 g'} autoComplete="off" />
            </label>
            <div className="lf-row">
              <label className="lf">
                <span>Prix (FCFA)</span>
                <input type="number" inputMode="numeric" min="1" step="50" value={f.price} onChange={set('price')} placeholder="Ex. 1500" />
              </label>
              {f.kind === 'service' ? (
                <label className="lf">
                  <span>Durée</span>
                  <select value={f.duration} onChange={set('duration')}>
                    {DURATIONS.map((m) => <option key={m} value={m}>{fmtDuration(m)}</option>)}
                  </select>
                </label>
              ) : (
                <label className="lf">
                  <span>{isStaff ? 'Mon stock' : 'Stock'}</span>
                  <input type="number" inputMode="numeric" min="0" step="1" value={f.stock} onChange={set('stock')} placeholder="Illimité" />
                </label>
              )}
            </div>
            {f.kind !== 'service' && (
              <label className="lf">
                <span>Catégorie (Yaltris Market)</span>
                <select value={f.category} onChange={set('category')} aria-label="Catégorie du produit">
                  <option value="">Choisir…</option>
                  {CATEGORIES.filter((c) => c.id !== 'prestations').map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.label}</option>)}
                </select>
              </label>
            )}
            {canCost && (
              <label className="lf">
                <span>Prix d'achat (FCFA)</span>
                <input type="number" inputMode="numeric" min="0" step="50" value={f.cost} onChange={set('cost')} placeholder="Ex. 1000" aria-label="Prix d'achat en FCFA" />
                {parseInt(f.cost, 10) >= 0 && parseInt(f.price, 10) > 0 && <small className="muted">Marge : {fmt(parseInt(f.price, 10) - parseInt(f.cost, 10))} ({Math.round(((parseInt(f.price, 10) - parseInt(f.cost, 10)) / parseInt(f.price, 10)) * 100)} %) · visible par vous seul</small>}
              </label>
            )}
            {f.kind !== 'service' && (
              <label className="lf">
                <span>Code-barres (facultatif)</span>
                <input value={f.barcode} onChange={set('barcode')} inputMode="numeric" placeholder="Ex. 6111000000011" autoComplete="off" />
              </label>
            )}
          </div>
          <div className="split-actions">
            <div className="photo-wrap">
              <button type="button" className="photo-pick" onClick={() => setPhotoMenu(!photoMenu)} aria-expanded={photoMenu} aria-label="Photo du produit : prendre ou choisir">
                {f.photo ? <img src={f.photo} alt="" /> : <><Icon name="camera" size={22} /><span>Photo</span></>}
              </button>
              {photoMenu && (
                <div className="photo-menu" role="menu">
                  <label className="photo-opt" role="menuitem">
                    <Icon name="camera" size={18} /> Prendre une photo
                    <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { setPhotoMenu(false); onPhoto(e); }} />
                  </label>
                  <label className="photo-opt" role="menuitem">
                    <Icon name="image" size={18} /> Choisir dans la galerie
                    <input type="file" accept="image/*" hidden onChange={(e) => { setPhotoMenu(false); onPhoto(e); }} />
                  </label>
                </div>
              )}
            </div>
            {f.photo && (
              <button type="button" className="icon-btn danger tiny" onClick={() => setF({ ...f, photo: '' })} aria-label="Retirer la photo"><Icon name="trash" size={16} /></button>
            )}
            {f.kind !== 'service' && <button type="button" className="side-btn" onClick={() => setScan(true)} aria-label="Scanner le code-barres"><Icon name="scan" size={20} /><span>Scanner</span></button>}
          </div>
        </div>
        {scan && <Scanner onCode={onCode} onClose={() => setScan(false)} />}
        <ErrorText>{err}</ErrorText>
        <div className="stack">
          <Button variant="primary" block icon={editing ? 'save' : 'plus'} busy={busy} onClick={save}>{editing ? 'Enregistrer' : f.kind === 'service' ? 'Ajouter la prestation' : 'Ajouter le produit'}</Button>
          {editing && <button type="button" className="link-btn" onClick={reset}><Icon name="x" size={15} /> Annuler la modification</button>}
        </div>
      </Card>

      <ImportProducts />

      <Card collapsible title="Catalogue" icon="box" tone="blue" right={<span className="muted">{servicesOnly ? plural(shown.length, 'prestation', 'prestations') : withServices ? plural(shown.length, 'article', 'articles') : plural(shown.length, 'produit', 'produits')}</span>}>
        {!shown.length ? (
          <Empty>{servicesOnly ? "Aucune prestation pour l'instant. Ajoutez la première ci-dessus." : "Aucun produit pour l'instant. Ajoutez le premier ci-dessus."}</Empty>
        ) : (
          shown.map((p) => (
            <div className="row" key={p.id}>
              <Thumb name={p.name} photo={p.photo} size={44} />
              <div className="grow">
                <div className="b">{p.name}</div>
                {p.kind === 'service' ? (
                  <div className="muted small"><span className="pill violet">Prestation</span>{p.duration_min ? ' · ' + fmtDuration(p.duration_min) : ''}</div>
                ) : (
                <div className="muted small">
                  {p.barcode || 'Sans code-barres'} ·{' '}
                  <span className={p.stock != null && p.stock <= 0 ? 'bad' : p.stock != null && p.stock <= p.low_stock ? 'warn' : ''}>
                    {stockLine(p)}
                  </span>
                </div>
                )}
                {!isStaff && p.stock != null && (p.holders || []).some((h) => h.staff_id) && (
                  <div className="holders" data-notr>
                    {(p.holders || []).filter((h) => h.staff_id).map((h) => (
                      <span key={h.staff_id} className={'holder' + (h.qty <= 0 ? ' out' : '')}>{h.name} : {h.qty}</span>
                    ))}
                  </div>
                )}
              </div>
              <div className="pm">
                <div className="b">{fmt(p.price)}</div>
                <div>
                  <button className="icon-btn" onClick={() => edit(p)} aria-label={'Modifier ' + p.name}><Icon name="edit" size={18} /></button>
                  <button className="icon-btn danger" onClick={() => del(p)} aria-label={'Supprimer ' + p.name}><Icon name="trash" size={18} /></button>
                </div>
              </div>
            </div>
          ))
        )}
      </Card>

      {stockItems.length > 0 && (
        <Card collapsible title="Réapprovisionner" icon="plus" tone="green">
          <Field label="Produit">
            <select value={restockId} onChange={(e) => setRestockId(e.target.value)}>
              {stockItems.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.stock == null ? ' (illimité)' : (isStaff ? ' (mon stock ' : ' (stock ') + p.stock + ')'}</option>
              ))}
            </select>
          </Field>
          <Field label={isStaff ? 'Quantité à ajouter à mon stock' : 'Quantité reçue'}>
            <input type="number" inputMode="numeric" min="1" step="1" value={restockQty} onChange={(e) => setRestockQty(e.target.value)} placeholder="Ex. 20" />
          </Field>
          <ErrorText>{restockErr}</ErrorText>
          <Button block icon="plus" onClick={restock}>Ajouter au stock</Button>
        </Card>
      )}

      {isStaff && !servicesOnly && (
        <Card collapsible defaultOpen={false} title="Partager mon stock" icon="share" tone="violet">
          <ShareMyStock />
        </Card>
      )}

      {!isStaff && !servicesOnly && (
        <Card collapsible title="Stock de l'équipe" icon="users" tone="violet">
          <ShareStock />
          {!sellers.length ? (
            <Empty>Ajoutez des vendeurs (Réglages → Équipe) pour leur donner du stock.</Empty>
          ) : !finite.length ? (
            <Empty>Aucun produit avec un stock suivi.</Empty>
          ) : (
            <>
              <p className="muted small">Donnez du stock à un vendeur (il est retiré du vôtre), ou reprenez-en.</p>
              <Field label="Produit">
                <select value={tr.product || finite[0].id} onChange={(e) => setTr({ ...tr, product: e.target.value })}>
                  {finite.map((p) => <option key={p.id} value={p.id}>{p.name} (mon stock {p.stock})</option>)}
                </select>
              </Field>
              <Field label="Vendeur">
                <select value={tr.seller || sellers[0].id} onChange={(e) => setTr({ ...tr, seller: e.target.value })}>
                  {sellers.map((x) => {
                    const pid = tr.product || finite[0].id;
                    const h = ((products.find((p) => p.id === pid) || {}).holders || []).find((y) => y.staff_id === x.id);
                    return <option key={x.id} value={x.id}>{x.name} (stock {h ? h.qty : 0})</option>;
                  })}
                </select>
              </Field>
              <Field label="Quantité">
                <input type="number" inputMode="numeric" min="1" step="1" value={tr.qty} onChange={(e) => setTr({ ...tr, qty: e.target.value })} placeholder="Ex. 10" />
              </Field>
              <ErrorText>{trErr}</ErrorText>
              <div className="row-btns">
                <Button variant="primary" icon="share" busy={trBusy === 'give'} onClick={() => transfer(1)}>Donner</Button>
                <Button icon="refresh" busy={trBusy === 'take'} onClick={() => transfer(-1)}>Reprendre</Button>
              </div>
            </>
          )}
        </Card>
      )}

{!servicesOnly && (
      <Card collapsible defaultOpen={false} title="Derniers mouvements de stock" icon="refresh" tone="violet">
        {!moves.length ? <Empty>Aucun mouvement pour l'instant.</Empty> : moves.slice(0, 15).map((m) => (
          <div className="row" key={m.id}>
            <div className="grow">
              <div>{m.product_name}</div>
              <div className="muted small">{MOVE_LABEL[m.type] || m.type}{m.ref ? ' · ' + m.ref : ''} · {fmtDate(m.created_at)} {fmtTime(m.created_at)}</div>
            </div>
            <span className={m.qty < 0 ? 'bad b' : 'good b'}>{m.qty > 0 ? '+' : ''}{m.qty}</span>
          </div>
        ))}
      </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Import d'une liste de produits
function ImportProducts() {
  const { products, actions, shop } = useShop();
  const withServices = !!(shop && shop.sells_services);
  const servicesOnly = withServices && !!shop.services_only;
  const [mode, setMode] = useState('product');
  const svc = servicesOnly || (withServices && mode === 'service');
  const toast = useToast();
  const [plan, setPlan] = useState(null);
  const [fileName, setFileName] = useState('');
  const [errors, setErrors] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState(null);
  const inputRef = useRef(null);

  async function pick(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setErr(''); setPlan(null); setErrors([]); setFileName(file.name);
    try {
      setBusy(true);
      const table = await readTable(file).finally(() => setBusy(false));
      const { rows, errors: errs } = parseProducts(table, { service: svc });
      if (!rows.length) return setErr(svc ? "Aucune prestation trouvée. Le fichier doit avoir une colonne « Prestation » (ou « Nom »), et si possible « Prix » et « Durée »." : "Aucun produit trouvé. Le fichier doit avoir une colonne « Nom » (ou « Produit »), et si possible « Prix » et « Stock ».");
      setErrors(errs);
      setPlan(planImport(rows, products, { service: svc }));
    } catch (x) {
      setErr(x.message || 'Fichier illisible.');
    }
  }
  async function run() {
    setBusy(true); setErr(''); setProg([0, plan.add.length + plan.update.length]);
    try {
      const n = await actions.importProducts(plan, (d, t) => setProg([d, t]));
      toast(plan.service ? plural(n, 'prestation importée', 'prestations importées') : plural(n, 'produit importé', 'produits importés'));
      setPlan(null); setFileName(''); setErrors([]);
    } catch (x) {
      setErr(errMsg(x) + ' — relancez l\'import : les produits déjà ajoutés ne seront pas recréés.');
    }
    setBusy(false); setProg(null);
  }
  const services = products.filter((p) => p.kind === 'service' && !p.archived);
  const goods = products.filter((p) => p.kind !== 'service');
  function template() {
    if (svc) {
      const rows = services.length ? services.map((p) => [p.name, p.price, fmtDuration(p.duration_min || 60)]) : [['Exemple : Tresses africaines', 15000, '2 h'], ['Exemple : Manucure', 5000, '45 min']];
      const csv = '\uFEFFPrestation;Prix (FCFA);Durée\r\n' + rows.map((r) => r.map((c) => String(c).replace(/;/g, ',')).join(';')).join('\r\n') + '\r\n';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = services.length ? 'mes-prestations.csv' : 'modele-prestations.csv';
      a.click();
      return;
    }
    if (goods.length) return exportProducts(goods);
    const csv = '\uFEFFProduit;Prix (FCFA);Stock\r\nExemple : Savon karité;1500;20\r\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'modele-produits.csv';
    a.click();
  }
  const fmtStock = (v) => (v == null ? 'illimité' : v);
  return (
    <Card collapsible defaultOpen={false} title="Importer une liste (Excel, Word, PDF)" icon="upload" tone="green">
      {withServices && !servicesOnly && (
        <Segmented value={mode} onChange={(m) => { setMode(m); setPlan(null); setFileName(''); setErrors([]); setErr(''); }} options={[{ id: 'product', label: 'Produits' }, { id: 'service', label: 'Prestations' }]} />
      )}
      {svc ? (
        <p className="muted small">
          Ajoutez ou mettez à jour toutes vos prestations d'un coup avec un fichier <b>Excel, Word, PDF</b> ou CSV : un tableau avec les colonnes <b>Prestation</b>, <b>Prix</b> et <b>Durée</b> (ex. « 2 h », « 45 min », « 1h30 »), ou une liste « Prestation – prix – durée » ligne par ligne. Sans durée, elle est mise à 1 h.
        </p>
      ) : (
      <p className="muted small">
        Ajoutez ou mettez à jour tous vos produits d'un coup avec un fichier <b>Excel, Word, PDF</b> ou CSV : un tableau avec les colonnes <b>Produit</b>, <b>Prix</b> et <b>Stock</b>, ou une liste « Produit – prix – stock » ligne par ligne. Les produits qui existent déjà gardent leur fiche : seuls le prix et le stock sont mis à jour.
      </p>
      )}
      <div className="grid2">
        <Button block icon="upload" onClick={() => inputRef.current && inputRef.current.click()}>Choisir le fichier</Button>
        <Button block icon="download" onClick={template}>{(svc ? services.length : goods.length) ? 'Ma liste actuelle' : 'Modèle à remplir'}</Button>
      </div>
      <p className="muted small">Astuce : téléchargez « Ma liste actuelle », corrigez {svc ? 'les prix et les durées' : 'les stocks'} dans Excel, puis importez le fichier.</p>
      <input ref={inputRef} type="file" accept=".xlsx,.csv,.txt,.docx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden onChange={pick} />
      <ErrorText>{err}</ErrorText>
      {plan && (
        <div className="import-plan">
          <div className="b">{fileName}</div>
          <div className="kpis three">
            <div className="kpi"><div className="v">{plan.add.length}</div><div className="l">Nouveaux</div></div>
            <div className="kpi"><div className="v">{plan.update.length}</div><div className="l">Mis à jour</div></div>
            <div className="kpi"><div className="v">{plan.same}</div><div className="l">Inchangés</div></div>
          </div>
          {errors.length > 0 && (
            <details className="import-errors"><summary>{plural(errors.length, 'ligne ignorée', 'lignes ignorées')}</summary>{errors.slice(0, 30).map((x) => <div key={x} className="muted small">{x}</div>)}</details>
          )}
          {(plan.add.length > 0 || plan.update.length > 0) && (
            <details className="import-preview">
              <summary>Voir le détail</summary>
              {plan.add.slice(0, 40).map((p) => <div className="row small" key={'a' + p.name}><span className="grow">+ {p.name}</span><span>{fmt(p.price)} · {plan.service ? fmtDuration(p.duration) : fmtStock(p.stock)}</span></div>)}
              {plan.update.slice(0, 40).map((u) => (
                <div className="row small" key={'u' + u.id}>
                  <span className="grow">{u.name}</span>
                  <span>{[u.price != null ? fmt(u.oldPrice) + ' → ' + fmt(u.price) : '', u.stock != null ? 'stock ' + fmtStock(u.oldStock) + ' → ' + u.stock : '', u.duration != null ? fmtDuration(u.oldDuration || 60) + ' → ' + fmtDuration(u.duration) : ''].filter(Boolean).join(' · ')}</span>
                </div>
              ))}
            </details>
          )}
          {prog && <div className="progress-line"><span style={{ width: Math.round((prog[0] / Math.max(1, prog[1])) * 100) + '%' }} /></div>}
          {plan.add.length + plan.update.length > 0 ? (
            <Button variant="primary" block icon="check" busy={busy} onClick={run}>Importer {plural(plan.add.length + plan.update.length, 'changement', 'changements')}</Button>
          ) : <p className="center ok-text">Tout est déjà à jour ✓</p>}
          {!busy && <button type="button" className="link muted" onClick={() => { setPlan(null); setFileName(''); }}>Annuler</button>}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Partage du stock du chef avec l'équipe
function ShareStock() {
  const { shop, products, actions } = useShop();
  const toast = useToast();
  const finite = products.filter((p) => p.stock != null);
  const initMode = shop && shop.share_stock ? 'all' : finite.some((p) => p.shared) ? 'some' : 'none';
  const [mode, setMode] = useState(initMode);
  const [sel, setSel] = useState(() => new Set(finite.filter((p) => p.shared && !(shop && shop.share_stock)).map((p) => p.id)));
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toggle = (id) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };
  const shown = finite.filter((p) => !search.trim() || normText(p.name).includes(normText(search)));
  async function save() {
    setBusy(true); setErr('');
    try {
      const ids = mode === 'some' ? [...sel] : [];
      await actions.setSharedStock(mode === 'all', ids);
      toast(mode === 'all' ? 'Tout votre stock est partagé avec l\'équipe' : mode === 'some' ? plural(ids.length, 'produit partagé', 'produits partagés') + ' avec l\'équipe' : 'Votre stock n\'est plus partagé');
    } catch (x) {
      setErr(/could not find|set_shared_stock/i.test(String(x && x.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(x));
    }
    setBusy(false);
  }
  const opt = (v, title, hint) => (
    <label className={'tpl-opt' + (mode === v ? ' on' : '')}>
      <input type="radio" name="share" checked={mode === v} onChange={() => setMode(v)} />
      <span><b>{title}</b><span className="muted small">{hint}</span></span>
    </label>
  );
  return (
    <div className="share-stock">
      <h4 className="sub">Partager mon stock avec les vendeurs</h4>
      <p className="muted small">Un produit partagé est visible par vos vendeurs <b>et ils peuvent le vendre</b> : la vente est retirée d'abord de leur propre stock, puis du vôtre.</p>
      {opt('none', 'Ne rien partager', 'Chaque vendeur vend seulement le stock que vous lui donnez.')}
      {opt('all', 'Partager tout mon stock', 'Tous vos produits sont vendables par toute l\'équipe.')}
      {opt('some', 'Choisir les produits', mode === 'some' ? sel.size + ' sélectionné(s)' : 'Seulement les produits que vous cochez.')}
      {mode === 'some' && (
        <div className="share-pick">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit" />
          <div className="row-btns">
            <button type="button" className="link" onClick={() => setSel(new Set(finite.map((p) => p.id)))}>Tout cocher</button>
            <button type="button" className="link" onClick={() => setSel(new Set())}>Tout décocher</button>
          </div>
          <div className="share-list">
            {shown.map((p) => (
              <label key={p.id} className="share-item">
                <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="grow">{p.name}</span>
                <span className="muted small">stock {p.stock}</span>
              </label>
            ))}
            {!shown.length && <Empty>Aucun produit.</Empty>}
          </div>
        </div>
      )}
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block icon="share" busy={busy} onClick={save}>Enregistrer le partage</Button>
    </div>
  );
}

// ---------------------------------------------------------------- Un collaborateur partage son stock
function ShareMyStock() {
  const { products, staff, me, actions } = useShop();
  const toast = useToast();
  const mine = products.filter((p) => p.stock != null && p.own_stock > 0);
  const others = staff.filter((m) => m.active && !m.removed_at && m.user_id && m.id !== (me && me.staffId));
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState('none');
  const [chef, setChef] = useState(false);
  const [to, setTo] = useState(() => new Set());
  const [sel, setSel] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    actions.myStockShare().then((v) => {
      if (v) {
        setChef(!!v.chef);
        setTo(new Set(v.to || []));
        setSel(new Set(v.products || []));
        setMode(v.all ? 'all' : (v.products || []).length ? 'some' : 'none');
      }
      setLoaded(true);
    }).catch(() => setLoaded(true));
  }, [actions]);
  const flip = (set, setter, id) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); setter(n); };
  const shown = mine.filter((p) => !search.trim() || normText(p.name).includes(normText(search)));
  async function save() {
    setErr('');
    if (mode !== 'none' && !chef && !to.size) return setErr('Choisissez avec qui partager.');
    if (mode === 'some' && !sel.size) return setErr('Cochez au moins un produit.');
    setBusy(true);
    try {
      const off = mode === 'none';
      await actions.setMyStockShare({ all: mode === 'all', products: off ? [] : [...sel], chef: off ? false : chef, to: off ? [] : [...to] });
      toast(off ? 'Votre stock n\'est plus partagé' : 'Partage enregistré ✓');
    } catch (x) {
      setErr(/could not find|set_my_stock_share/i.test(String(x && x.message)) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(x));
    }
    setBusy(false);
  }
  if (!loaded) return <p className="muted small">Chargement…</p>;
  const opt = (v, title, hint) => (
    <label className={'tpl-opt' + (mode === v ? ' on' : '')}>
      <input type="radio" name="myshare" checked={mode === v} onChange={() => setMode(v)} />
      <span><b>{title}</b><span className="muted small">{hint}</span></span>
    </label>
  );
  return (
    <div className="share-stock">
      <p className="muted small">Les personnes choisies voient votre stock <b>et peuvent le vendre</b>. Vous vendez ensemble sur le même stock.</p>
      {opt('none', 'Ne rien partager', 'Vous seul vendez votre stock.')}
      {opt('all', 'Partager tout mon stock', 'Tous vos produits.')}
      {opt('some', 'Choisir les produits', mode === 'some' ? sel.size + ' sélectionné(s)' : 'Seulement les produits que vous cochez.')}
      {mode !== 'none' && (
        <>
          <h4 className="sub">Avec qui ?</h4>
          <div className="share-list">
            <label className="share-item">
              <input type="checkbox" checked={chef} onChange={() => setChef(!chef)} />
              <span className="grow">Chef d'entreprise</span>
            </label>
            {others.map((m) => (
              <label key={m.id} className="share-item">
                <input type="checkbox" checked={to.has(m.id)} onChange={() => flip(to, setTo, m.id)} />
                <span className="grow" data-notr>{m.name}</span>
              </label>
            ))}
          </div>
        </>
      )}
      {mode === 'some' && (
        <div className="share-pick">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit" />
          <div className="share-list">
            {shown.map((p) => (
              <label key={p.id} className="share-item">
                <input type="checkbox" checked={sel.has(p.id)} onChange={() => flip(sel, setSel, p.id)} />
                <span className="grow">{p.name}</span>
                <span className="muted small">mon stock {p.own_stock}</span>
              </label>
            ))}
            {!shown.length && <Empty>Aucun produit dans votre stock.</Empty>}
          </div>
        </div>
      )}
      <ErrorText>{err}</ErrorText>
      <Button variant="primary" block icon="share" busy={busy} onClick={save}>Enregistrer le partage</Button>
    </div>
  );
}
