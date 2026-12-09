import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sb } from '../lib/supabase.js';
import { fmt, plural, waLink } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { Icon, Sheet, Thumb } from '../components/ui.jsx';
import { BannerArt } from '../components/Illus.jsx';
import { LangPicker } from '../components/LangPicker.jsx';

/** Vitrine publique d'une boutique : les clients voient les produits et commandent par WhatsApp. */
export function Vitrine({ slug }) {
  const [shop, setShop] = useState(undefined);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [cart, setCart] = useState({});
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [zone, setZone] = useState('');
  const [note, setNote] = useState('');
  const [slide, setSlide] = useState(0);
  const track = useRef(null);

  useEffect(() => {
    if (!sb) return setShop(null);
    sb.rpc('vitrine', { p_slug: slug }).then(({ data, error }) => setShop(error ? null : data || null));
    return undefined;
  }, [slug]);
  useEffect(() => {
    if (shop && shop.name) document.title = shop.name + ' · Yaltris';
  }, [shop]);

  const banners = useMemo(() => {
    const b = [];
    if (shop && shop.message) b.push({ id: 'chat', title: shop.name, text: shop.message });
    b.push({ id: 'pay', title: 'Commandez en un clic', text: 'Choisissez vos articles, la boutique vous répond sur WhatsApp.' });
    b.push({ id: 'truck', title: 'Livraison', text: 'Indiquez votre quartier : la boutique vous dit si elle peut livrer, et à quel prix.' });
    return b;
  }, [shop]);
  useEffect(() => {
    const id = setInterval(() => {
      const el = track.current;
      if (!el) return;
      const next = (Math.round(el.scrollLeft / el.clientWidth) + 1) % banners.length;
      el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
    }, 5000);
    return () => clearInterval(id);
  }, [banners.length]);

  if (shop === undefined) return <div className="splash"><img src="./icon.svg" alt="" width="64" height="64" /></div>;
  if (!shop) {
    return (
      <div className="vitrine">
        <div className="empty-art" style={{ marginTop: 80 }}>
          <img src="./icon.svg" alt="" width="64" height="64" />
          <strong>Boutique introuvable</strong>
          <span>Ce lien n'existe pas ou la vitrine n'est pas encore ouverte.</span>
        </div>
      </div>
    );
  }

  const products = shop.products || [];
  const list = products
    .filter((p) => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()))
    .filter((p) => (filter === 'new' ? p.new : filter === 'stock' ? p.available : true));
  const lines = Object.keys(cart).map((id) => ({ ...products.find((p) => p.id === id), qty: cart[id] })).filter((l) => l.name);
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const add = (p) => setCart((c) => ({ ...c, [p.id]: (c[p.id] || 0) + 1 }));
  const dec = (id) => setCart((c) => {
    const n = { ...c, [id]: c[id] - 1 };
    if (n[id] <= 0) delete n[id];
    return n;
  });

  const message = [
    t('Bonjour') + ' ' + shop.name + ' !' + (name.trim() ? ' ' + t("Je m'appelle") + ' ' + name.trim() + '.' : ''),
    t('Je voudrais commander :'),
    ...lines.map((l) => '• ' + l.qty + ' × ' + l.name + ' (' + fmt(l.price * l.qty) + ')'),
    t('Total') + ' : ' + fmt(total),
    zone.trim() ? t('Livraison à') + ' : ' + zone.trim() : '',
    note.trim() ? t('Note') + ' : ' + note.trim() : '',
  ].filter(Boolean).join('\n');

  return (
    <div className="vitrine">
      <header className="v-top">
        <div className="v-brand">
          <span className="v-logo">{(shop.name || 'Y').charAt(0).toUpperCase()}</span>
          <div>
            <strong>{shop.name}</strong>
            {shop.address && <span><Icon name="pin" size={13} /> {shop.address}</span>}
          </div>
        </div>
        <LangPicker light />
      </header>

      <div className="home">
        <div className="topsearch">
          <div className="search-pill">
            <Icon name="search" size={20} />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Que cherchez-vous ?" aria-label="Rechercher un produit" />
          </div>
        </div>

        {!search.trim() && (
          <div className="banners">
            <div className="banner-track" ref={track} onScroll={(e) => setSlide(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
              {banners.map((b) => (
                <div className={'banner b-' + b.id} key={b.id + b.title}>
                  <div className="banner-text">
                    <strong data-notr={b.title === shop.name ? '' : undefined}>{b.title}</strong>
                    <span data-notr={b.text === shop.message ? '' : undefined}>{b.text}</span>
                  </div>
                  <BannerArt name={b.id} />
                </div>
              ))}
            </div>
            <div className="dots">
              {banners.map((b, k) => <button key={k} className={k === slide ? 'on' : ''} aria-label={'Bannière ' + (k + 1)}
                onClick={() => track.current && track.current.scrollTo({ left: k * track.current.clientWidth, behavior: 'smooth' })} />)}
            </div>
          </div>
        )}

        <div className="section-head">
          <h3>{search.trim() ? 'Résultats' : 'Tous les produits'}</h3>
          <span className="muted">{plural(list.length, 'produit', 'produits')}</span>
        </div>
        <div className="filter-tabs">
          {[{ id: 'all', label: 'Tous' }, { id: 'new', label: 'Nouveautés' }, { id: 'stock', label: 'Disponibles' }].map((f) => (
            <button key={f.id} type="button" className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>

        {!list.length ? (
          <div className="empty-art small"><span>Aucun produit pour le moment.</span></div>
        ) : (
          <div className="pgrid shop">
            {list.map((p) => {
              const n = cart[p.id] || 0;
              return (
                <button key={p.id} className={'ptile' + (n ? ' in' : '') + (!p.available ? ' out' : '')} disabled={!p.available} onClick={() => add(p)}>
                  {p.new && <span className="ribbon">Nouveau</span>}
                  {n > 0 && <span className="badge">{n}</span>}
                  <span className="pimg"><Thumb name={p.name} photo={p.photo} size={84} /></span>
                  <span className="pn" data-notr>{p.name}</span>
                  <span className="pp">{fmt(p.price)}</span>
                  <span className="ps">{p.available ? 'Ajouter au panier' : 'Épuisé'}</span>
                </button>
              );
            })}
          </div>
        )}
        {!shop.pro && <p className="v-foot">Boutique propulsée par <b data-notr>Yaltris<span className="by-small">by Madeyla</span></b></p>}
        <nav className="v-legal" aria-label="Informations légales">
          <a href="./confidentialite.html#vitrine">Confidentialité</a>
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
        <Sheet title="Mon panier" onClose={() => setOpen(false)}>
          <div className="cart">
            {lines.map((l) => (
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
            <div className="frow"><label className="lf"><span>Votre prénom</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Awa" /></label><span /></div>
            <div className="frow"><label className="lf"><span>Quartier de livraison (facultatif)</span><input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Ex. Médina" /></label><span /></div>
            <div className="frow"><label className="lf"><span>Note (taille, couleur…)</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Facultatif" /></label><span /></div>
            <div className="total"><span>Total</span><span>{fmt(total)}</span></div>
            {shop.phone ? (
              <a className="btn whatsapp block" href={waLink(shop.phone, message)} target="_blank" rel="noopener noreferrer">
                <Icon name="chat" size={18} /> Commander sur WhatsApp
              </a>
            ) : (
              <p className="muted small">Cette boutique n'a pas encore indiqué son numéro WhatsApp.</p>
            )}
            <p className="form-notice">En touchant « Commander sur WhatsApp », votre prénom, votre quartier et votre commande sont envoyés à cette boutique par WhatsApp. C'est la boutique qui les utilise pour traiter votre commande ; Yaltris ne les enregistre pas. <a href="./confidentialite.html#vitrine" target="_blank" rel="noopener">En savoir plus</a></p>
            <p className="muted small center">Le paiement, la livraison, les échanges et les remboursements se règlent directement avec la boutique.</p>
          </div>
        </Sheet>,
        document.body,
      )}
    </div>
  );
}
