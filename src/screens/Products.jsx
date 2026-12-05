import { useCallback, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { FREE_PRODUCTS, isPro } from '../lib/plans.js';
import { errMsg, fmt, fmtDate, fmtTime, imageToDataUrl, plural } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Thumb, useToast } from '../components/ui.jsx';
import { Scanner } from '../components/Scanner.jsx';

const MOVE_LABEL = { initial: 'Stock initial', vente: 'Vente', reassort: 'Réapprovisionnement', annulation: 'Annulation', correction: 'Correction' };
const blank = { name: '', price: '', barcode: '', stock: '', photo: '' };

export function Products() {
  const { products, moves, actions, shop } = useShop();
  const toast = useToast();
  const [f, setF] = useState(blank);
  const [editing, setEditing] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const [restockId, setRestockId] = useState('');
  const [restockQty, setRestockQty] = useState('');
  const [restockErr, setRestockErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  function reset() {
    setF(blank);
    setEditing(null);
    setErr('');
    setScan(false);
  }
  function edit(p) {
    setEditing(p);
    setF({ name: p.name, price: String(p.price), barcode: p.barcode || '', stock: p.stock == null ? '' : String(p.stock), photo: p.photo || '' });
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
    const name = f.name.trim();
    const price = parseInt(f.price, 10);
    const stock = f.stock.trim() === '' ? null : parseInt(f.stock, 10);
    const barcode = f.barcode.trim();
    if (!name) return setErr('Saisissez le nom du produit.');
    if (!(price > 0)) return setErr('Saisissez un prix supérieur à 0.');
    if (stock !== null && (isNaN(stock) || stock < 0)) return setErr('Le stock doit être un nombre positif, ou vide pour un stock illimité.');
    if (barcode) {
      const dup = products.find((p) => p.barcode === barcode && (!editing || p.id !== editing.id));
      if (dup) return setErr('Ce code-barres est déjà utilisé par « ' + dup.name + ' ».');
    }
    setBusy(true);
    setErr('');
    try {
      const data = { name, price, barcode, stock, photo: f.photo };
      if (editing) {
        await actions.updateProduct(editing.id, data, stock !== editing.stock);
        toast('Produit modifié');
      } else {
        await actions.addProduct(data);
        toast('Produit ajouté');
      }
      reset();
    } catch (e) {
      setErr(errMsg(e));
    }
    setBusy(false);
  }
  async function del(p) {
    if (!window.confirm('Supprimer « ' + p.name + ' » du catalogue ? L\'historique des ventes est conservé.')) return;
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
    const p = products.find((x) => x.id === (restockId || (products[0] && products[0].id)));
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
      <Card title={editing ? 'Modifier le produit' : 'Ajouter un produit'} icon="tag" tone="cyan">
        <div className="split">
          <div className="split-fields">
            <label className="lf">
              <span>Nom du produit</span>
              <input value={f.name} onChange={set('name')} placeholder="Ex. Thiakry 500 g" autoComplete="off" />
            </label>
            <div className="lf-row">
              <label className="lf">
                <span>Prix (FCFA)</span>
                <input type="number" inputMode="numeric" min="1" step="50" value={f.price} onChange={set('price')} placeholder="Ex. 1500" />
              </label>
              <label className="lf">
                <span>Stock</span>
                <input type="number" inputMode="numeric" min="0" step="1" value={f.stock} onChange={set('stock')} placeholder="Illimité" />
              </label>
            </div>
            <label className="lf">
              <span>Code-barres (facultatif)</span>
              <input value={f.barcode} onChange={set('barcode')} inputMode="numeric" placeholder="Ex. 6111000000011" autoComplete="off" />
            </label>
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
            <button type="button" className="side-btn" onClick={() => setScan(true)} aria-label="Scanner le code-barres"><Icon name="scan" size={20} /><span>Scanner</span></button>
          </div>
        </div>
        {scan && <Scanner onCode={onCode} onClose={() => setScan(false)} />}
        {!isPro(shop) && !editing && (
          <p className={'muted small' + (products.length >= FREE_PRODUCTS ? ' warn b' : '')}>
            Forfait Gratuit : {products.length} / {FREE_PRODUCTS} produits{products.length >= FREE_PRODUCTS ? ' · passez au Pro (Réglages) pour en ajouter' : ''}
          </p>
        )}
        <ErrorText>{err}</ErrorText>
        <div className="stack">
          <Button variant="primary" block icon={editing ? 'save' : 'plus'} busy={busy} onClick={save}>{editing ? 'Enregistrer' : 'Ajouter le produit'}</Button>
          {editing && <button type="button" className="link-btn" onClick={reset}><Icon name="x" size={15} /> Annuler la modification</button>}
        </div>
      </Card>

      <Card collapsible title="Catalogue" icon="box" tone="blue" right={<span className="muted">{plural(products.length, 'produit', 'produits')}</span>}>
        {!products.length ? (
          <Empty>Aucun produit pour l'instant. Ajoutez le premier ci-dessus.</Empty>
        ) : (
          products.map((p) => (
            <div className="row" key={p.id}>
              <Thumb name={p.name} photo={p.photo} size={44} />
              <div className="grow">
                <div className="b">{p.name}</div>
                <div className="muted small">
                  {p.barcode || 'Sans code-barres'} ·{' '}
                  <span className={p.stock != null && p.stock <= 0 ? 'bad' : p.stock != null && p.stock <= p.low_stock ? 'warn' : ''}>
                    {p.stock == null ? 'Stock illimité' : 'Stock : ' + p.stock + (p.stock <= p.low_stock ? ' (faible)' : '')}
                  </span>
                </div>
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

      {products.length > 0 && (
        <Card collapsible title="Réapprovisionner" icon="plus" tone="green">
          <Field label="Produit">
            <select value={restockId} onChange={(e) => setRestockId(e.target.value)}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.stock == null ? ' (illimité)' : ' (stock ' + p.stock + ')'}</option>
              ))}
            </select>
          </Field>
          <Field label="Quantité reçue">
            <input type="number" inputMode="numeric" min="1" step="1" value={restockQty} onChange={(e) => setRestockQty(e.target.value)} placeholder="Ex. 20" />
          </Field>
          <ErrorText>{restockErr}</ErrorText>
          <Button block icon="plus" onClick={restock}>Ajouter au stock</Button>
        </Card>
      )}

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
    </div>
  );
}
