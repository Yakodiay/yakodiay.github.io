import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { PAYMENTS, errMsg, fmt, plural } from '../lib/format.js';
import { Button, Card, Empty, ErrorText, Field, Icon, Thumb, useToast } from '../components/ui.jsx';
import { Scanner } from '../components/Scanner.jsx';

export function Sell({ prefill, clearPrefill, openReceipt, unlocked, setUnlocked }) {
  const { products, staff, pending, customers, actions } = useShop();
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [sellerId, setSellerId] = useState(unlocked || '');
  const [pin, setPin] = useState('');
  const [cart, setCart] = useState({});
  const [search, setSearch] = useState('');
  const [code, setCode] = useState('');
  const [scan, setScan] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [payment, setPayment] = useState('especes');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (prefill) {
      setName(prefill.name || '');
      setPhone(prefill.phone || '');
      clearPrefill();
    }
  }, [prefill, clearPrefill]);

  const team = staff.filter((m) => m.active);
  const seller = team.find((m) => m.id === sellerId);
  const isUnlocked = seller && unlocked === seller.id;

  // Quantités déjà réservées par des ventes hors ligne pas encore envoyées
  const reserved = useMemo(() => {
    const r = {};
    pending.filter((p) => !p.error).forEach((p) => p.items.forEach((i) => (r[i.product_id] = (r[i.product_id] || 0) + i.qty)));
    return r;
  }, [pending]);
  const available = (p) => (p.stock == null ? Infinity : p.stock - (reserved[p.id] || 0) - (cart[p.id] || 0));

  const list = products.filter((p) => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const lines = Object.keys(cart)
    .map((id) => {
      const p = products.find((x) => x.id === id);
      return p && { product_id: id, name: p.name, unit_price: p.price, qty: cart[id], sub: p.price * cart[id] };
    })
    .filter(Boolean);
  const total = lines.reduce((s, l) => s + l.sub, 0);
  const count = lines.reduce((s, l) => s + l.qty, 0);

  function add(p) {
    if (available(p) <= 0) {
      setErr('Stock insuffisant pour ' + p.name + '.');
      return false;
    }
    setErr('');
    setCart((c) => ({ ...c, [p.id]: (c[p.id] || 0) + 1 }));
    return true;
  }
  function dec(id) {
    setCart((c) => {
      const n = { ...c, [id]: c[id] - 1 };
      if (n[id] <= 0) delete n[id];
      return n;
    });
  }
  function remove(id) {
    setCart((c) => {
      const n = { ...c };
      delete n[id];
      return n;
    });
  }

  const addByCode = useCallback(
    (raw) => {
      const c = String(raw).trim();
      setScan(false);
      const p = products.find((x) => x.barcode === c);
      if (!p) {
        setScanMsg('');
        setErr('Code ' + c + ' inconnu. Ajoutez ce produit dans l\'onglet Produits.');
        return;
      }
      if (add(p)) setScanMsg('Ajouté : ' + p.name);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products, cart, reserved],
  );

  // Suggestion de cliente déjà connue à partir du nom ou du numéro
  const known = useMemo(() => {
    const n = name.trim().toLowerCase();
    const d = phone.replace(/\D/g, '');
    if (!n && d.length < 4) return [];
    return customers
      .filter((c) => (d.length >= 4 && (c.phone || '').includes(d)) || (n.length >= 2 && c.name.toLowerCase().startsWith(n)))
      .filter((c) => !(c.name === name.trim() && (c.phone || '').endsWith(d) && d))
      .slice(0, 3);
  }, [customers, name, phone]);

  async function validate() {
    setErr('');
    if (!name.trim()) return setErr('Saisissez le nom de la cliente.');
    if (!lines.length) return setErr('Ajoutez au moins un produit au panier.');
    if (team.length) {
      if (!seller) return setErr('Choisissez la vendeuse avant de valider.');
      if (!isUnlocked) {
        if (seller.failed_attempts >= 5) return setErr('Accès bloqué pour ' + seller.name + '. Le responsable doit réinitialiser son code (Synthèse > Équipe).');
        if (!/^\d{4}$/.test(pin)) return setErr('Saisissez le code à 4 chiffres de ' + seller.name + '.');
        setBusy(true);
        try {
          const r = await actions.verifyPin(seller.id, pin);
          setPin('');
          if (!r.ok) {
            setBusy(false);
            return setErr(r.locked ? 'Trop d\'essais : accès bloqué pour ' + seller.name + '.' : 'Code incorrect. Il reste ' + r.remaining + ' essai(s).');
          }
          setUnlocked(seller.id);
        } catch (e) {
          setBusy(false);
          return setErr(errMsg(e));
        }
      }
    }
    setBusy(true);
    try {
      const sale = await actions.createSale({ items: lines, customerName: name.trim(), customerPhone: phone.trim(), payment, staff: seller || null });
      setCart({});
      setName('');
      setPhone('');
      setPayment('especes');
      setScanMsg('');
      openReceipt(sale);
      toast(sale.pending ? 'Vente gardée sur le téléphone (hors ligne)' : 'Vente enregistrée');
    } catch (e) {
      setErr(errMsg(e));
      actions.reload();
    }
    setBusy(false);
  }

  return (
    <div className={'stack-lg' + (lines.length ? ' with-cartbar' : '')}>
      <Card title="Cliente">
        <div className="grid2">
          <Field label="Nom de la cliente">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Awa Diop" autoComplete="off" />
          </Field>
          <Field label="Numéro WhatsApp">
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Ex. 77 123 45 67" autoComplete="off" />
          </Field>
        </div>
        {known.length > 0 && (
          <div className="chips">
            {known.map((c) => (
              <button key={c.id} className="chip" onClick={() => { setName(c.name); setPhone(c.phone || ''); }}>
                <Icon name="users" size={14} /> {c.name}
              </button>
            ))}
          </div>
        )}
        <Field label="Vendeuse">
          <select value={sellerId} onChange={(e) => { setSellerId(e.target.value); setUnlocked(null); setPin(''); }}>
            <option value="">{team.length ? 'Choisir…' : 'Non précisé'}</option>
            {team.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </Field>
        {seller && !isUnlocked && (
          <input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder={'Code de ' + seller.name + ' (4 chiffres)'} autoComplete="off" />
        )}
        {isUnlocked && (
          <div className="unlocked">
            <span><Icon name="check" size={16} /> Caisse ouverte pour {seller.name}</span>
            <Button small variant="ghost" icon="lock" onClick={() => { setUnlocked(null); toast('Caisse verrouillée'); }}>Verrouiller</Button>
          </div>
        )}
      </Card>

      <Card>
        <Button variant="primary" block icon="scan" onClick={() => { setErr(''); setScan(true); }}>Scanner un code-barres</Button>
        {scan && <Scanner onCode={addByCode} onClose={() => setScan(false)} />}
        {scanMsg && <div className="okmsg">{scanMsg}</div>}
        <form className="inline" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { addByCode(code); setCode(''); } }}>
          <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder="Ou saisissez le code" autoComplete="off" />
          <Button type="submit">Ajouter</Button>
        </form>
        <div className="search">
          <Icon name="search" size={18} />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit" />
        </div>
      </Card>

      <Card title="Produits" right={<span className="muted">{plural(list.length, 'produit', 'produits')}</span>}>
        {!list.length ? (
          <Empty>{products.length ? 'Aucun produit ne correspond.' : 'Ajoutez vos produits dans l\'onglet Produits.'}</Empty>
        ) : (
          <div className="pgrid">
            {list.map((p) => {
              const left = available(p);
              const out = left <= 0;
              const low = !out && p.stock != null && left <= p.low_stock;
              const n = cart[p.id] || 0;
              return (
                <button key={p.id} className={'ptile' + (n ? ' in' : '') + (out ? ' out' : low ? ' low' : '')} disabled={out} onClick={() => add(p)}>
                  {n > 0 && <span className="badge">{n}</span>}
                  <Thumb name={p.name} photo={p.photo} size={44} />
                  <span className="pn">{p.name}</span>
                  <span className="pp">{fmt(p.price)}</span>
                  <span className="ps">{p.stock == null ? 'Stock illimité' : out ? 'Rupture' : 'Stock : ' + left}</span>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      <Card title="Panier" right={<span className="muted">{plural(count, 'article', 'articles')}</span>} className="cart">
        {!lines.length ? (
          <Empty>Touchez un produit pour l'ajouter au panier.</Empty>
        ) : (
          lines.map((l) => (
            <div className="row" key={l.product_id}>
              <div className="grow">
                <div>{l.name}</div>
                <div className="muted small">{fmt(l.unit_price)}</div>
              </div>
              <div className="qty">
                <button onClick={() => dec(l.product_id)} aria-label="Retirer un"><Icon name="minus" size={16} /></button>
                <span>{l.qty}</span>
                <button onClick={() => add(products.find((p) => p.id === l.product_id))} aria-label="Ajouter un"><Icon name="plus" size={16} /></button>
              </div>
              <button className="rm" onClick={() => remove(l.product_id)}>Retirer</button>
            </div>
          ))
        )}
        <div className="pay">
          <span className="field-label">Paiement</span>
          <div className="chips">
            {PAYMENTS.map((p) => (
              <button key={p.id} className={'chip pay-' + p.id + (payment === p.id ? ' on' : '')} onClick={() => setPayment(p.id)}>{p.label}</button>
            ))}
          </div>
        </div>
        <div className="total"><span>Total</span><span>{fmt(total)}</span></div>
        <ErrorText>{err}</ErrorText>
        <Button variant="primary" block busy={busy} onClick={validate}>Valider la vente</Button>
      </Card>

      {lines.length > 0 && (
        <button className="cartbar" onClick={() => document.querySelector('.cart').scrollIntoView({ behavior: 'smooth' })}>
          <span>{plural(count, 'article', 'articles')}</span>
          <strong>{fmt(total)}</strong>
          <span>Voir le panier</span>
        </button>
      )}
    </div>
  );
}
