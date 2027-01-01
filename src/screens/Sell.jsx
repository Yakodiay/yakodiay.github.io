import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShop } from '../lib/store.jsx';
import { zonesOf } from '../lib/clients.js';
import { PAYMENTS, capFirst, capName, errMsg, fmt, fmtIso, plural, todayIso } from '../lib/format.js';
import { Button, DateInput, ErrorText, Field, Icon, PayPicker, Sheet, Thumb, confetti, useToast } from '../components/ui.jsx';
import { Shortcut } from '../components/Illus.jsx';
import { Scanner } from '../components/Scanner.jsx';
import { DictateButton } from '../components/Voice.jsx';
import { canPickContacts, pickContacts } from '../lib/contacts.js';
import { fmtDuration } from './Agenda.jsx';
import { isPremium } from '../lib/plans.js';
import { MarketOrdersBanner } from '../components/MarketOrders.jsx';

const FILTERS = [
  { id: 'all', label: 'Tous' },
  { id: 'new', label: 'Nouveautés' },
  { id: 'stock', label: 'En stock' },
  { id: 'low', label: 'Petit stock' },
];

const PASSAGE = 'Client de passage';

export function Sell({ prefill, clearPrefill, openReceipt, unlocked, setUnlocked, go }) {
  const { products, staff, pending, customers, actions, me, shop } = useShop();
  const isStaff = me && me.role === 'staff';
  const canDate = !isStaff;
  const minDate = (() => { const d = new Date(); d.setDate(d.getDate() - 7); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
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
  const [saleDate, setSaleDate] = useState(''); // '' = aujourd'hui (chef d'entreprise seulement)
  const [dueDays, setDueDays] = useState('30');
  const [deposit, setDeposit] = useState('');
  const [discount, setDiscount] = useState('');
  const [feeOn, setFeeOn] = useState(false);
  const [fee, setFee] = useState('');
  const [delivery, setDelivery] = useState(false);
  const [zone, setZone] = useState('');
  const [address, setAddress] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [checkout, setCheckout] = useState(false);
  const [rdvNote, setRdvNote] = useState(''); // encaissement d'un rendez-vous : acompte déjà versé
  const [step, setStep] = useState('cart'); // cart → pay
  const [finder, setFinder] = useState(false);
  const listening = null;

  useEffect(() => {
    if (prefill) {
      setName(prefill.name || '');
      setPhone(prefill.phone || '');
      if (prefill.items && prefill.items.length) {
        setCart(Object.fromEntries(prefill.items.map((i) => [i.id, i.qty || 1])));
        setCheckout(true);
      }
      setDiscount(prefill.discount ? String(prefill.discount) : '');
      setRdvNote(prefill.note || '');
      clearPrefill();
    }
  }, [prefill, clearPrefill]);

  // vendeurs « au code » (sur le téléphone du chef) ; un employé connecté vend en son nom
  // plus de choix du vendeur ni de code : chaque compte vend en son propre nom
  const team = [];
  const zones = useMemo(() => zonesOf(customers), [customers]);
  const seller = team.find((m) => m.id === sellerId);
  const isUnlocked = seller && unlocked === seller.id;

  // Quantités déjà réservées par des ventes hors ligne pas encore envoyées
  const reserved = useMemo(() => {
    const r = {};
    pending.filter((p) => !p.error).forEach((p) => p.items.forEach((i) => (r[i.product_id] = (r[i.product_id] || 0) + i.qty)));
    return r;
  }, [pending]);
  const available = (p) => (p.stock == null ? Infinity : p.stock - (reserved[p.id] || 0) - (cart[p.id] || 0));

  const isNew = (p) => p.created_at && Date.now() - Date.parse(p.created_at) < 7 * 86400000;
  // les prestations ne s'affichent pas dans la grille des ventes (elles s'encaissent depuis l'Agenda)
  const list = products
    .filter((p) => p.kind !== 'service')
    .filter((p) => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()) || (p.barcode || '') === search.trim())
    .filter((p) => filter === 'all' ? true
      : filter === 'new' ? isNew(p)
      : filter === 'stock' ? available(p) > 0
      : p.stock != null && available(p) > 0 && available(p) <= p.low_stock);
  const lines = Object.keys(cart)
    .map((id) => {
      const p = products.find((x) => x.id === id);
      return p && { product_id: id, name: p.name, unit_price: p.price, qty: cart[id], sub: p.price * cart[id] };
    })
    .filter(Boolean);
  const subtotal = lines.reduce((s, l) => s + l.sub, 0);
  const discRaw = Math.max(0, parseInt(discount, 10) || 0);
  const disc = Math.min(discRaw, subtotal);
  const feeVal = feeOn ? Math.max(0, Math.min(1000000, parseInt(fee, 10) || 0)) : 0;
  const total = subtotal - disc + feeVal;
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

  // Suggestion de client déjà connue à partir du nom ou du numéro
  const known = useMemo(() => {
    const n = name.trim().toLowerCase();
    const d = phone.replace(/\D/g, '');
    if (!n && d.length < 4) return [];
    return customers
      .filter((c) => (d.length >= 4 && (c.phone || '').includes(d)) || (n.length >= 2 && c.name.toLowerCase().startsWith(n)))
      .filter((c) => !(c.name === name.trim() && (c.phone || '').endsWith(d) && d))
      .slice(0, 3);
  }, [customers, name, phone]);

  // Étape 1 : vérifier le panier et le client, puis afficher les moyens de paiement
  function toPayment() {
    setErr('');
    if (!lines.length) return setErr('Ajoutez au moins un produit au panier.');
    if (team.length && !seller) return setErr('Choisissez le vendeur avant de valider.');
    if (seller && !isUnlocked && !/^\d{4}$/.test(pin)) return setErr('Saisissez le code à 4 chiffres de ' + seller.name + '.');
    if (delivery && !zone.trim()) return setErr('Indiquez la zone de livraison.');
    if (discRaw > subtotal) return setErr('La remise dépasse le montant de la vente.');
    setStep('pay');
  }
  async function choosePay(m) {
    setPayment(m);
    setErr('');
    if (m === 'credit' && !name.trim()) return setErr('Pour une vente à crédit, saisissez le nom du client.');
    if (m !== 'credit') await validate(m);
  }
  const [contactHelp, setContactHelp] = useState(false);
  async function pickContact() {
    try {
      const [c] = await pickContacts(false);
      if (c) { setName(c.name); setPhone(c.phone); }
    } catch { /* annulé */ }
  }

  async function validate(method = payment) {
    setErr('');
    if (method === 'credit' && !name.trim()) return setErr('Pour une vente à crédit, saisissez le nom du client.');
    if (!lines.length) return setErr('Ajoutez au moins un produit au panier.');
    if (team.length) {
      if (!seller) return setErr('Choisissez le vendeur avant de valider.');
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
    const dep = parseInt(deposit, 10) || 0;
    if (method === 'credit' && dep > total) return setErr("L'acompte ne peut pas dépasser le total.");
    if (delivery && !zone.trim()) return setErr('Indiquez la zone de livraison.');
    const due = new Date(Date.now() + Number(dueDays) * 86400000);
    const extras = {
      dueDate: method === 'credit' ? due.toISOString().slice(0, 10) : null,
      deposit: method === 'credit' ? dep : 0,
      delivery,
      zone: zone.trim(),
      address: address.trim(),
      discount: disc,
      deliveryFee: feeVal,
      saleDate: canDate && saleDate && saleDate !== todayIso() ? saleDate : null,
    };
    setBusy(true);
    try {
      const sale = await actions.createSale({ items: lines, customerName: name.trim() || (phone.trim() ? 'Client' : PASSAGE), customerPhone: phone.trim(), payment: method, staff: isStaff ? { id: me.staffId, name: me.staffName } : seller || null, extras });
      confetti();
      setCart({});
      setRdvNote('');
      setName('');
      setPhone('');
      setPayment('especes');
      setSaleDate('');
      setDeposit('');
      setDiscount('');
      setFeeOn(false);
      setFee('');
      setDelivery(false);
      setZone('');
      setAddress('');
      setScanMsg('');
      setCheckout(false);
      setStep('cart');
      openReceipt(sale);
      if (shop && shop.services_only && shop.sells_services && go) go('agenda'); // prestations seulement : retour à l'Agenda
      toast(sale.pending ? 'Vente gardée sur le téléphone (hors ligne)' : 'Vente enregistrée');
    } catch (e) {
      setErr(errMsg(e));
      actions.reload();
    }
    setBusy(false);
  }

  function onSearch(e) {
    e.preventDefault();
    const v = search.trim();
    if (/^\d{4,}$/.test(v) && products.some((p) => p.barcode === v)) {
      addByCode(v);
      setSearch('');
    }
  }
  return (
    <div className="home">
      {isPremium(shop) && go && <MarketOrdersBanner go={go} />}
      <div className="section-head">
        <h3>{search.trim() ? 'Résultats' : 'Tous les produits'}</h3>
        <button type="button" className={'round-btn accent small' + (finder ? ' on' : '')} onClick={() => { setFinder(!finder); if (finder) { setSearch(''); setScan(false); } }}
          aria-label={finder ? 'Fermer la recherche' : 'Rechercher ou scanner un produit'} aria-expanded={finder}>
          <Icon name={finder ? 'x' : 'search'} size={20} />
        </button>
      </div>
      {finder && (
        <form className="topsearch" onSubmit={onSearch} role="search">
          <div className="search-pill">
            <Icon name="search" size={20} />
            <input type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nom ou code-barres" aria-label="Rechercher un produit" />
            <DictateButton label="Dicter le produit" onText={(t) => setSearch(t.replace(/\.$/, ''))} />
          </div>
          <button type="button" className="round-btn accent" onClick={() => { setErr(''); setScan(!scan); }} aria-label="Scanner un code-barres"><Icon name="scan" size={20} /></button>
        </form>
      )}
      {scan && <Scanner onCode={addByCode} onClose={() => setScan(false)} />}
      {scanMsg && <div className="okmsg small">{scanMsg}</div>}
      {!checkout && <ErrorText>{err}</ErrorText>}


      <div className="filter-tabs" role="tablist">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>

      {!products.length ? (
        <div className="empty-art">
          <Shortcut name="box" />
          <strong>Ajoute ton premier produit</strong>
          <span>Tes articles apparaîtront ici, prêts à être vendus en un geste.</span>
          <Button variant="primary" icon="plus" onClick={() => go('products')}>Ajouter un produit</Button>
        </div>
      ) : !list.length ? (
        <div className="empty-art small"><span>Aucun produit ne correspond.</span></div>
      ) : (
        <div className="pgrid shop compact">
          {list.map((p) => {
            const left = available(p);
            const out = left <= 0;
            const low = !out && p.stock != null && left <= p.low_stock;
            const n = cart[p.id] || 0;
            return (
              <button key={p.id} className={'ptile' + (n ? ' in' : '') + (out ? ' out' : low ? ' low' : '')} disabled={out} onClick={() => add(p)}>
                {isNew(p) && <span className="ribbon">Nouveau</span>}
                {n > 0 && <span className="badge">{n}</span>}
                <span className="pimg"><Thumb name={p.name} photo={p.photo} size={52} /></span>
                <span className="pn">{p.name}</span>
                <span className="pp">{fmt(p.price)}</span>
                <span className="ps">{p.kind === 'service' ? 'Prestation' + (p.duration_min ? ' · ' + fmtDuration(p.duration_min) : '') : p.stock == null ? 'Stock illimité' : out ? 'Rupture' : 'Stock : ' + left}</span>
              </button>
            );
          })}
        </div>
      )}

      {!checkout && createPortal(
        <button type="button" className={'fab' + (count ? ' has' : '')} onClick={() => setCheckout(true)} aria-label={'Panier : ' + plural(count, 'article', 'articles')}>
        <Icon name="cart" size={28} />
        {count > 0 && <b className="fab-count">{count}</b>}
      </button>,
        document.body,
      )}

      {checkout && createPortal(
        <Sheet title={step === 'pay' ? 'Paiement' : 'Panier'} onClose={() => { setCheckout(false); setStep('cart'); if (shop && shop.services_only && shop.sells_services && go) go('agenda'); }}>
          {rdvNote && <div className="okmsg" style={{ marginBottom: 10 }}>{rdvNote}</div>}
          {step === 'cart' ? (
          <div className="cart">
            {!lines.length ? (
              <div className="empty-art small"><span>Touchez un produit pour l'ajouter au panier.</span></div>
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
                  <button className="rm" onClick={() => remove(l.product_id)} aria-label="Retirer"><Icon name="trash" size={16} /></button>
                </div>
              ))
            )}

            <h4 className="sub">Client <span className="muted small">(facultatif)</span></h4>
            {canPickContacts() ? (
              <button type="button" className="btn small block contact-pick" onClick={pickContact}><Icon name="contact" size={18} /> Choisir dans les contacts du téléphone</button>
            ) : /Android/i.test(navigator.userAgent) ? (
              <button type="button" className="btn small block contact-pick" onClick={() => setContactHelp(!contactHelp)}><Icon name="contact" size={18} /> Choisir dans les contacts du téléphone</button>
            ) : /iPhone|iPad/i.test(navigator.userAgent) ? (
              <p className="muted small">Sur iPhone, Apple ne permet pas d'ouvrir le répertoire depuis une appli web : dictez le nom et le numéro avec le micro, ou importez vos contacts une fois dans Clients.</p>
            ) : null}
            {contactHelp && (
              <div className="okmsg small">
                {/SamsungBrowser/i.test(navigator.userAgent) ? 'Samsung Internet' : 'Ce navigateur'} ne donne pas accès aux contacts. Ouvrez Yaltris avec <b>Google Chrome</b> (et installez-le depuis Chrome) pour choisir vos clientes dans le répertoire.
                <div className="install-actions"><a className="btn small primary" href="intent://yakodiay.github.io/#Intent;scheme=https;package=com.android.chrome;end">Ouvrir dans Chrome</a></div>
              </div>
            )}
            <div className={'frow' + (listening === 'name' ? ' listening' : '')}>
              <label className="lf">
                <span>Nom du client</span>
                <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setName(capName(name))} placeholder="Laisser vide : client de passage" autoComplete="off" />
              </label>
              <DictateButton label="Dicter le nom" onText={(t) => setName(capName(t.replace(/\.$/, '')))} />
            </div>
            <div className={'frow' + (listening === 'phone' ? ' listening' : '')}>
              <label className="lf">
                <span>Numéro WhatsApp</span>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Ex. 77 123 45 67" autoComplete="off" />
              </label>
              <span className="side-pair">
                <DictateButton label="Dicter le numéro" onText={(t) => setPhone(/\d/.test(t) ? t.replace(/[^\d ]/g, '').trim() : t)} />
              </span>
            </div>
            <div className={'frow' + (listening === 'address' ? ' listening' : '')}>
              <label className="lf">
                <span>Adresse</span>
                <input value={address} onChange={(e) => setAddress(e.target.value)} onBlur={() => setAddress(capFirst(address))} placeholder="Ex. Médina, Rue 11 x 22" autoComplete="off" />
              </label>
              <DictateButton label="Dicter l'adresse" onText={(t) => setAddress(capFirst(t.replace(/\.$/, '')))} />
            </div>
            {known.length > 0 && (
              <div className="chips">
                {known.map((c) => (
                  <button key={c.id} className="chip" onClick={() => { setName(c.name); setPhone(c.phone || ''); setZone(c.zone || ''); setAddress(c.address || ''); }}>
                    <Icon name="users" size={14} /> {c.name}
                  </button>
                ))}
              </div>
            )}

            {lines.length > 0 && (feeOn ? (
              <div className="row fee-row">
                <div className="grow">
                  <div><Icon name="truck" size={16} /> Livraison</div>
                  <div className="muted small">Ajoutée au total de la vente</div>
                </div>
                <label className="fee-input">
                  <input type="number" inputMode="numeric" min="0" step="1" value={fee} onChange={(e) => { setFee(e.target.value); setErr(''); }} placeholder="0" aria-label="Prix de la livraison en FCFA" autoFocus />
                  <em>F</em>
                </label>
                <button className="rm" onClick={() => { setFeeOn(false); setFee(''); setDelivery(false); }} aria-label="Retirer la livraison"><Icon name="trash" size={16} /></button>
              </div>
            ) : (
              <button type="button" className="btn small block fee-add" onClick={() => setFeeOn(true)}><Icon name="plus" size={16} /> Ajouter la livraison</button>
            ))}
            {lines.length > 0 && feeOn && (
              <div className="fee-track">
                <label className="check">
                  <input type="checkbox" checked={delivery} onChange={(e) => setDelivery(e.target.checked)} />
                  <span><b>Suivre la livraison</b> : validée, en livraison, livrée</span>
                </label>
                {delivery && (
                  <Field label="Zone / quartier de livraison">
                    <input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Ex. Médina" list="zones-list" />
                  </Field>
                )}
              </div>
            )}
            <datalist id="zones-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
            <div className="discount-row">
              <span><Icon name="tag" size={18} /> Remise</span>
              <input type="number" inputMode="numeric" min="0" step="1" value={discount} onChange={(e) => { setDiscount(e.target.value); setErr(''); }} placeholder="0" aria-label="Montant de la remise en FCFA" />
              <em>FCFA</em>
            </div>
            {(disc > 0 || feeVal > 0) && (
              <div className="subtotals">
                <div><span>Sous-total</span><span>{fmt(subtotal)}</span></div>
                {disc > 0 && <div className="disc"><span>Remise</span><span>− {fmt(disc)}</span></div>}
                {feeVal > 0 && <div><span>Livraison</span><span>+ {fmt(feeVal)}</span></div>}
              </div>
            )}
            <div className="total"><span>Total</span><span>{fmt(total)}</span></div>
            <ErrorText>{err}</ErrorText>
            <Button variant="primary" block icon="check" onClick={toPayment}>Valider la vente</Button>
          </div>
          ) : (
          <div className="cart pay-step">
            <div className="pay-total">
              <span>{name.trim() || 'Client'} · {plural(count, 'article', 'articles')}</span>
              <strong>{fmt(total)}</strong>
              {disc > 0 && <small className="pay-disc">Remise de {fmt(disc)} incluse</small>}
            </div>
            {canDate && (
              <div className="sale-date">
                <label>
                  <span>Date de la vente</span>
                  <DateInput value={saleDate || todayIso()} min={minDate} max={todayIso()} onChange={(e) => setSaleDate(e.target.value)} aria-label="Date de la vente" />
                </label>
                {saleDate && saleDate !== todayIso() ? (
                  <small className="sale-date-note">
                    Vente datée du {fmtIso(saleDate)}. La date et l'heure réelles de saisie restent enregistrées.{' '}
                    <button type="button" className="link" onClick={() => setSaleDate('')}>Remettre aujourd'hui</button>
                  </small>
                ) : (
                  <small className="sale-date-note muted">Vente oubliée ? Vous pouvez la dater jusqu'à 7 jours en arrière.</small>
                )}
              </div>
            )}
            <h4 className="sub">Comment le client paie-t-il ?</h4>
            <PayPicker value={payment === 'credit' ? 'credit' : ''} onChange={choosePay} options={PAYMENTS} />
            {busy && <div className="loading"><span className="spinner dark" /> Enregistrement…</div>}
            {payment === 'credit' && !busy && (
              <>
                <div className="sub-form grid2">
                  <Field label="À payer dans">
                    <select value={dueDays} onChange={(e) => setDueDays(e.target.value)}>
                      <option value="7">7 jours</option>
                      <option value="15">15 jours</option>
                      <option value="30">30 jours</option>
                      <option value="60">60 jours</option>
                    </select>
                  </Field>
                  <Field label="Acompte versé (FCFA)">
                    <input type="number" inputMode="numeric" min="0" value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="0" />
                  </Field>
                </div>
                <Button variant="primary" block icon="check" busy={busy} onClick={() => validate('credit')}>Confirmer la vente à crédit</Button>
              </>
            )}
            <ErrorText>{err}</ErrorText>
            <button type="button" className="link-btn" onClick={() => { setStep('cart'); setPayment('especes'); setErr(''); }}><Icon name="back" size={15} /> Revenir au panier</button>
          </div>
          )}
        </Sheet>,
        document.body,
      )}
    </div>
  );
}
