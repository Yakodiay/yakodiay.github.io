import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { sb } from '../lib/supabase.js';
import { fmt, plural } from '../lib/format.js';
import { CATEGORIES, catLabel } from '../lib/categories.js';
import { Icon, Sheet, Thumb } from '../components/ui.jsx';
import { LangPicker } from '../components/LangPicker.jsx';

const CART_KEY = 'yak_marche_cart';
const INFO_KEY = 'yak_marche_info';
function load(key, def) {
  try { return JSON.parse(localStorage.getItem(key) || '') || def; } catch { return def; }
}
function save(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* stockage indisponible */ }
}

function ShopLogo({ shop, size = 56 }) {
  return shop.logo
    ? <img className="m-logo" src={shop.logo} alt="" width={size} height={size} />
    : <span className="m-logo m-initial" style={{ width: size, height: size }}>{(shop.name || '?').charAt(0).toUpperCase()}</span>;
}

/** Yaltris Marché : les produits de toutes les boutiques Premium, commande en ligne, paiement à la réception. */
export function Marche() {
  const [home, setHome] = useState(undefined);
  const [cat, setCat] = useState(null);
  const [shopF, setShopF] = useState(null);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cart, setCart] = useState(() => load(CART_KEY, {}));
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(() => load(INFO_KEY, { name: '', phone: '', address: '' }));
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => { document.title = 'Yaltris Marché'; }, []);
  useEffect(() => {
    if (!sb) return setHome(null);
    sb.rpc('market_home').then(({ data, error }) => setHome(error ? null : data || { shops: [], categories: {} }));
    return undefined;
  }, []);
  useEffect(() => { const id = setTimeout(() => setQ(search.trim()), 350); return () => clearTimeout(id); }, [search]);
  useEffect(() => save(CART_KEY, cart), [cart]);

  const fetchPage = useCallback(async (offset) => {
    setLoading(true);
    const { data, error } = await sb.rpc('market_products', { p_category: cat, p_shop: shopF ? shopF.id : null, p_search: q || null, p_offset: offset });
    setLoading(false);
    const rows = error ? [] : data || [];
    setItems((prev) => (offset ? [...prev, ...rows] : rows));
    setMore(rows.length === 24);
  }, [cat, shopF, q]);
  useEffect(() => { if (home) fetchPage(0); }, [home, fetchPage]);

  const lines = Object.values(cart);
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const byShop = useMemo(() => {
    const m = {};
    lines.forEach((l) => { (m[l.shop] = m[l.shop] || { name: l.shop_name, logo: l.shop_logo, lines: [] }).lines.push(l); });
    return m;
  }, [cart]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (p) => setCart((c) => ({ ...c, [p.id]: { id: p.id, name: p.name, price: p.price, photo: p.photo, shop: p.shop, shop_name: p.shop_name, shop_logo: p.shop_logo, qty: ((c[p.id] && c[p.id].qty) || 0) + 1 } }));
  const dec = (id) => setCart((c) => {
    const n = { ...c };
    if (n[id].qty <= 1) delete n[id]; else n[id] = { ...n[id], qty: n[id].qty - 1 };
    return n;
  });

  async function order() {
    setErr('');
    const name = info.name.trim(); const phone = info.phone.trim(); const address = info.address.trim();
    if (name.length < 2) return setErr('Indiquez votre prénom.');
    if (phone.replace(/\D/g, '').length < 8) return setErr('Indiquez votre numéro de téléphone.');
    if (address.length < 2) return setErr('Indiquez votre adresse de livraison (quartier, repère).');
    setBusy(true);
    save(INFO_KEY, { name, phone, address });
    const ok = [];
    for (const shopId of Object.keys(byShop)) {
      const g = byShop[shopId];
      const { data, error } = await sb.rpc('market_order', { p_shop: shopId, p_items: g.lines.map((l) => ({ id: l.id, qty: l.qty })), p_name: name, p_phone: phone, p_address: address, p_note: note.trim() });
      if (error) {
        setBusy(false);
        setErr(g.name + ' : ' + ((error.message || '').replace(/^.*?: /, '') || 'commande impossible pour le moment.'));
        if (ok.length) { setCart((c) => { const n = { ...c }; ok.forEach((o) => byShop[o.shopId].lines.forEach((l) => delete n[l.id])); return n; }); setDone(ok); }
        return;
      }
      ok.push({ ...data, shopId });
    }
    setBusy(false);
    setCart({});
    setNote('');
    setDone(ok);
  }

  if (home === undefined) return <div className="splash"><img src="./icon.svg" alt="" width="64" height="64" /></div>;

  const cats = CATEGORIES.filter((c) => home && home.categories && home.categories[c.id]);
  const shops = (home && home.shops) || [];

  return (
    <div className="vitrine marche">
      <header className="v-top m-top">
        <div className="v-brand">
          <img src="./icon.svg" alt="" width="36" height="36" />
          <div><strong>Yaltris Marché</strong><span>Les boutiques de nos adhérentes</span></div>
        </div>
        <LangPicker light />
      </header>

      <div className="home">
        <div className="topsearch">
          <div className="search-pill">
            <Icon name="search" size={20} />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Un produit, une boutique…" aria-label="Rechercher" />
          </div>
        </div>

        {!shops.length ? (
          <div className="empty-art small"><span>Les boutiques arrivent bientôt sur Yaltris Marché.</span></div>
        ) : (<>
          <div className="section-head"><h3>Nos boutiques</h3><span className="muted">{plural(shops.length, 'boutique', 'boutiques')}</span></div>
          <div className="m-shops">
            {shops.map((s) => (
              <button key={s.id} type="button" className={'m-shop' + (shopF && shopF.id === s.id ? ' on' : '')} onClick={() => setShopF(shopF && shopF.id === s.id ? null : s)}>
                <ShopLogo shop={s} />
                <span data-notr>{s.name}</span>
              </button>
            ))}
          </div>

          <div className="section-head"><h3>Catégories</h3></div>
          <div className="m-cats">
            <button type="button" className={!cat ? 'on' : ''} onClick={() => setCat(null)}><span>🛒</span>Tout</button>
            {cats.map((c) => (
              <button key={c.id} type="button" className={cat === c.id ? 'on' : ''} onClick={() => setCat(cat === c.id ? null : c.id)}><span>{c.emoji}</span>{c.label}</button>
            ))}
          </div>

          <div className="section-head">
            <h3>{shopF ? shopF.name : cat ? catLabel(cat) : q ? 'Résultats' : 'Tous les produits'}</h3>
            {(shopF || cat) && <button type="button" className="linkish" onClick={() => { setShopF(null); setCat(null); }}>Tout voir</button>}
          </div>
          {!items.length && !loading ? (
            <div className="empty-art small"><span>Aucun produit ici pour le moment.</span></div>
          ) : (
            <div className="pgrid shop">
              {items.map((p) => {
                const n = (cart[p.id] && cart[p.id].qty) || 0;
                return (
                  <button key={p.id} className={'ptile' + (n ? ' in' : '') + (!p.available ? ' out' : '')} disabled={!p.available} onClick={() => add(p)}>
                    {n > 0 && <span className="badge">{n}</span>}
                    <span className="pimg"><Thumb name={p.name} photo={p.photo} size={84} /></span>
                    <span className="pn" data-notr>{p.name}</span>
                    <span className="pp">{fmt(p.price)}</span>
                    <span className="m-by" data-notr>{p.shop_name}</span>
                    <span className="ps">{!p.available ? 'Épuisé' : p.kind === 'service' ? 'Réserver' : 'Ajouter au panier'}</span>
                  </button>
                );
              })}
            </div>
          )}
          {more && <button type="button" className="btn block" disabled={loading} onClick={() => fetchPage(items.length)}>{loading ? 'Chargement…' : 'Voir plus de produits'}</button>}
        </>)}

        <p className="v-foot">Paiement à la réception · Livraison par chaque boutique</p>
        <nav className="v-legal" aria-label="Informations légales">
          <a href="./confidentialite.html#marche">Confidentialité</a>
          <a href="./conditions.html#vitrine">Conditions</a>
          <a href="./mentions-legales.html">Mentions légales</a>
        </nav>
      </div>

      {!open && count > 0 && createPortal(
        <button type="button" className="v-cartbar" onClick={() => setOpen(true)}>
          <span className="v-cart-ico"><Icon name="cart" size={22} /><b>{count}</b></span>
          <span>Voir mon panier</span>
          <strong>{fmt(total)}</strong>
        </button>,
        document.body,
      )}

      {open && createPortal(
        <Sheet title={done ? 'Commande envoyée' : 'Mon panier'} onClose={() => { setOpen(false); setDone(null); setErr(''); }}>
          {done ? (
            <div className="m-done">
              <div className="m-done-ico"><Icon name="check" size={34} /></div>
              <p><b>Merci {info.name} !</b> Votre commande est bien envoyée{done.length > 1 ? ' aux ' + done.length + ' boutiques' : ''}.</p>
              {done.map((o) => (
                <div className="row" key={o.code}><div className="grow"><b data-notr>{o.shop}</b><div className="muted small">Commande n° {o.code}</div></div><b>{fmt(o.total)}</b></div>
              ))}
              <p className="muted small">La boutique vous appelle ou vous écrit sur WhatsApp pour organiser la livraison. Vous payez à la réception.</p>
              <button type="button" className="btn primary block" onClick={() => { setOpen(false); setDone(null); }}>Continuer mes achats</button>
            </div>
          ) : !count ? (
            <p className="muted center">Votre panier est vide.</p>
          ) : (
            <div className="cart">
              {Object.keys(byShop).map((sid) => {
                const g = byShop[sid];
                return (
                  <div className="m-group" key={sid}>
                    <div className="m-group-head"><ShopLogo shop={g} size={26} /><b data-notr>{g.name}</b></div>
                    {g.lines.map((l) => (
                      <div className="row" key={l.id}>
                        <Thumb name={l.name} photo={l.photo} size={44} />
                        <div className="grow"><div data-notr>{l.name}</div><div className="muted small">{fmt(l.price)}</div></div>
                        <div className="qty">
                          <button onClick={() => dec(l.id)} aria-label="Retirer un"><Icon name="minus" size={16} /></button>
                          <span>{l.qty}</span>
                          <button onClick={() => add(l)} aria-label="Ajouter un"><Icon name="plus" size={16} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
              <div className="total"><span>Total</span><span>{fmt(total)}</span></div>
              <label className="lf"><span>Votre prénom</span><input value={info.name} onChange={(e) => { setErr(''); setInfo({ ...info, name: e.target.value }); }} placeholder="Ex. Awa" autoComplete="given-name" /></label>
              <label className="lf"><span>Votre téléphone</span><input type="tel" value={info.phone} onChange={(e) => { setErr(''); setInfo({ ...info, phone: e.target.value }); }} placeholder="Ex. 77 123 45 67" autoComplete="tel" /></label>
              <label className="lf"><span>Adresse de livraison</span><input value={info.address} onChange={(e) => { setErr(''); setInfo({ ...info, address: e.target.value }); }} placeholder="Quartier, rue, repère" autoComplete="street-address" /></label>
              <label className="lf"><span>Note (taille, couleur, heure…)</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Facultatif" /></label>
              {err && <p className="error">{err}</p>}
              <button type="button" className="btn primary block" disabled={busy} onClick={order}>{busy ? 'Envoi…' : 'Valider ma commande · ' + fmt(total)}</button>
              <p className="muted small center"><b>Paiement à la réception.</b> Les frais de livraison éventuels vous sont indiqués par la boutique.</p>
              <p className="form-notice">Votre prénom, votre téléphone et votre adresse sont transmis uniquement aux boutiques de votre panier, pour traiter votre commande. <a href="./confidentialite.html#marche" target="_blank" rel="noopener">En savoir plus</a></p>
            </div>
          )}
        </Sheet>,
        document.body,
      )}
    </div>
  );
}
