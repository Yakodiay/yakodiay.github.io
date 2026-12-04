import { useCallback, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { errMsg, fmt, fmtDate, fmtTime, imageToDataUrl, plural } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Thumb, useToast } from '../components/ui.jsx';
import { Scanner } from '../components/Scanner.jsx';

const MOVE_LABEL = { initial: 'Stock initial', vente: 'Vente', reassort: 'Réassort', annulation: 'Annulation', correction: 'Correction' };
const blank = { name: '', price: '', barcode: '', stock: '', photo: '' };

export function Products() {
  const { products, moves, actions } = useShop();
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
      <Card title={editing ? 'Modifier le produit' : 'Ajouter un produit'}>
        <Field label="Nom du produit"><input value={f.name} onChange={set('name')} placeholder="Ex. Thiakry 500 g" autoComplete="off" /></Field>
        <div className="grid2">
          <Field label="Prix de vente (FCFA)"><input type="number" inputMode="numeric" min="1" step="50" value={f.price} onChange={set('price')} placeholder="Ex. 1500" /></Field>
          <Field label={editing ? 'Stock actuel (vide = illimité)' : 'Stock initial (vide = illimité)'}>
            <input type="number" inputMode="numeric" min="0" step="1" value={f.stock} onChange={set('stock')} placeholder="Ex. 40" />
          </Field>
        </div>
        <span className="field-label">Photo du produit (facultatif)</span>
        <div className="photo-row">
          <Thumb name={f.name || '?'} photo={f.photo} size={72} />
          <div className="stack grow">
            <label className="btn secondary small">
              <Icon name="camera" size={16} /> Prendre une photo
              <input type="file" accept="image/*" capture="environment" hidden onChange={onPhoto} />
            </label>
            <label className="btn secondary small">
              <Icon name="image" size={16} /> Choisir dans la galerie
              <input type="file" accept="image/*" hidden onChange={onPhoto} />
            </label>
            {f.photo && <button type="button" className="link-btn danger" onClick={() => setF({ ...f, photo: '' })}><Icon name="trash" size={15} /> Retirer la photo</button>}
          </div>
        </div>
        <Field label="Code-barres (facultatif)">
          <div className="inline">
            <input value={f.barcode} onChange={set('barcode')} inputMode="numeric" placeholder="Ex. 6111000000011" autoComplete="off" />
            <button type="button" className="scan-btn" onClick={() => setScan(true)} aria-label="Scanner le code-barres"><Icon name="scan" size={20} /></button>
          </div>
        </Field>
        {scan && <Scanner onCode={onCode} onClose={() => setScan(false)} />}
        <ErrorText>{err}</ErrorText>
        <div className="stack">
          <Button variant="primary" block icon={editing ? 'save' : 'plus'} busy={busy} onClick={save}>{editing ? 'Enregistrer' : 'Ajouter le produit'}</Button>
          {editing && <button type="button" className="link-btn" onClick={reset}><Icon name="x" size={15} /> Annuler la modification</button>}
        </div>
      </Card>

      <Card title="Catalogue" right={<span className="muted">{plural(products.length, 'produit', 'produits')}</span>}>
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
        <Card title="Réassort">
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

      <Card title="Derniers mouvements de stock">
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
