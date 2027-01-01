import { createPortal } from 'react-dom';
import { useBackLayer } from '../lib/backstack.js';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { normPhone } from '../lib/format.js';

// ---------- Icônes (traits simples, 24 px) ----------
const PATHS = {
  sale: 'M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2M10 21h.01M17 21h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  users: 'M16 20v-1.5A3.5 3.5 0 0 0 12.5 15h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
  box: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  scan: 'M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M11 8v8M14 8v8M17 8v8',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  x: 'M18 6 6 18M6 6l12 12',
  check: 'M20 6 9 17l-5-5',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  next: 'M9 18l6-6-6-6',
  sound: 'M11 5 6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13',
  mute: 'M11 5 6 9H3v6h3l5 4V5zM22 9l-6 6M16 9l6 6',
  video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  share: 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  chat: 'M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5z',
  camera: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  back: 'M15 18l-6-6 6-6',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  refresh: 'M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01',
  eye: 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeoff: 'M17.9 17.9A10.4 10.4 0 0 1 12 19C5 19 1 12 1 12a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9.9 9.9 0 0 1 12 4c7 0 11 8 11 8a18.6 18.6 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2M1 1l22 22',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8',
  truck: 'M1 3h15v13H1zM16 8h4l3 3v5h-7zM5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  wallet: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7M16 14h.01',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  chevron: 'M6 9l6 6 6-6',
  save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8',
  key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4',
  login: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3',
  userplus: 'M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM20 8v6M23 11h-6',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6',
  cash: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01',
  card: 'M2 5h20v14H2zM2 10h20M6 15h4',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  calendar: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
  contact: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10z',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8zM7 7h.01',
  cart: 'M9 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM20 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  trend: 'M23 6l-9.5 9.5-5-5L1 18M17 6h6v6',
  star: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z',
  pin: 'M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  store: 'M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
};
export function Icon({ name, size = 20, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      <path d={PATHS[name]} />
    </svg>
  );
}

// ---------- Blocs de base ----------
export function Card({ title, icon, tone, right, children, className = '', collapsible, defaultOpen = true, ...rest }) {
  const [open, setOpen] = useState(defaultOpen);
  const shown = !collapsible || open;
  const heading = title && (
    <h2>
      {icon && <span className={'card-ico ' + (tone || 'blue')}><Icon name={icon} size={16} /></span>}
      {title}
    </h2>
  );
  return (
    <section className={'card ' + className + (collapsible ? ' collapsible' + (open ? ' open' : ' closed') : '')} {...rest}>
      {(title || right) && (collapsible ? (
        <button type="button" className="card-head as-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          {heading}
          <span className="head-right">
            {right}
            <span className="chev-btn" aria-hidden="true"><Icon name="chevron" size={18} /></span>
          </span>
        </button>
      ) : (
        <div className="card-head">
          {heading}
          {right}
        </div>
      ))}
      {shown && <div className="card-body">{children}</div>}
    </section>
  );
}

export function Button({ variant = 'secondary', icon, children, block, small, busy, className = '', ...rest }) {
  return (
    <button
      className={['btn', variant, block && 'block', small && 'small', className].filter(Boolean).join(' ')}
      disabled={busy || rest.disabled}
      {...rest}
    >
      {busy ? <span className="spinner" /> : icon && <Icon name={icon} size={small ? 16 : 18} />}
      {children}
    </button>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export const Pill = ({ tone = 'neutral', children }) => <span className={'pill ' + tone}>{children}</span>;
export const Empty = ({ children }) => <div className="empty">{children}</div>;
export const ErrorText = ({ children }) => (children ? <div className="err" role="alert">{children}</div> : null);

export function Segmented({ value, options, onChange }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={value === o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Fenêtre qui monte du bas de l'écran (mobile) ou s'ouvre au centre (ordinateur). */
export function Sheet({ title, onClose, children, footer, noBack }) {
  // le bouton Retour du téléphone ferme la fenêtre
  useBackLayer(!!onClose && !noBack, onClose);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose && onClose();
    document.addEventListener('keydown', onKey);
    document.body.classList.add('noscroll');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('noscroll');
    };
  }, [onClose]);
  // rendue directement dans la page (et pas dans l'écran qui peut glisser), pour toujours s'afficher en entier
  return createPortal(
    <div className="sheet-back" onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h3>{title}</h3>
          {onClose && (
            <button className="icon-btn" onClick={onClose} aria-label="Fermer">
              <Icon name="x" />
            </button>
          )}
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------- Messages éphémères ----------
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [msg, setMsg] = useState(null);
  const t = useRef(null);
  const show = useCallback((m) => {
    setMsg(m);
    clearTimeout(t.current);
    t.current = setTimeout(() => setMsg(null), 2600);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className={'toast' + (msg ? ' show' : '')} role="status" aria-live="polite">{msg}</div>
    </ToastCtx.Provider>
  );
}

// ---------- Vignette produit ----------
const HUES = [215, 200, 230, 190, 245, 205, 180, 225];
export function Thumb({ name, photo, size = 48 }) {
  if (photo) return <img className="thumb" src={photo} alt="" style={{ width: size, height: size }} />;
  const h = HUES[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
  return (
    <div className="thumb letter" style={{ width: size, height: size, background: `hsl(${h} 45% 92%)`, color: `hsl(${h} 45% 32%)` }}>
      {String(name || '?').trim().charAt(0).toUpperCase()}
    </div>
  );
}

/** Champ mot de passe avec bouton pour l'afficher ou le masquer. */
export function PasswordInput({ value, onChange, ...rest }) {
  const [show, setShow] = useState(false);
  return (
    <div className="pwd">
      <input type={show ? 'text' : 'password'} value={value} onChange={onChange} {...rest} />
      <button type="button" className="icon-btn" onClick={() => setShow(!show)}
        aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} aria-pressed={show}>
        <Icon name={show ? 'eyeoff' : 'eye'} size={18} />
      </button>
    </div>
  );
}

/** Message WhatsApp proposé, modifiable avant l'envoi. */
export function WhatsAppComposer({ phone, initial, label = 'Envoyer sur WhatsApp', onSent }) {
  const [text, setText] = useState(initial);
  useEffect(() => {
    setText(initial);
  }, [initial]);
  const num = normPhone(phone);
  return (
    <div className="wa-compose">
      <span className="field-label">Message WhatsApp (modifiable)</span>
      <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="wa-row">
        {text !== initial && <button type="button" className="link muted" onClick={() => setText(initial)}>Remettre le message proposé</button>}
        <a className="btn whatsapp block" target="_blank" rel="noopener noreferrer"
          href={'https://wa.me/' + num + '?text=' + encodeURIComponent(text)} onClick={() => { if (onSent) onSent(); }}>
          <Icon name="chat" size={18} /> {label}
        </a>
      </div>
    </div>
  );
}

/** Relance : un seul bouton. Le message s'ouvre en appuyant dessus, ou tout seul le jour de la relance. */
export function RelanceButton({ phone, initial, followUp }) {
  const today = new Date();
  const iso = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
  const due = !!followUp && followUp <= iso;
  const [open, setOpen] = useState(due);
  return (
    <div className={'relance' + (due ? ' due' : '')}>
      {!open ? (
        <button type="button" className="btn whatsapp block" onClick={() => setOpen(true)}>
          <Icon name="chat" size={18} /> Relancer sur WhatsApp
        </button>
      ) : (
        <>
          <div className="relance-head">
            <b><Icon name="chat" size={16} /> {due ? "C'est le jour de la relance" : 'Relancer sur WhatsApp'}</b>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Fermer"><Icon name="x" size={18} /></button>
          </div>
          <WhatsAppComposer phone={phone} label="Envoyer la relance" initial={initial} />
        </>
      )}
    </div>
  );
}

/** Bouton Enregistrer qui devient « Enregistré ✓ » jusqu'à la prochaine modification. */
export function SaveButton({ saved, busy, onClick, children = 'Enregistrer', savedLabel = 'Enregistré' }) {
  return saved ? (
    <button type="button" className="btn block saved-btn" disabled><Icon name="check" size={18} /> {savedLabel}</button>
  ) : (
    <Button variant="primary" block icon="save" busy={busy} onClick={onClick}>{children}</Button>
  );
}

/** Moyens de paiement en cercles de couleur. */
export function PayPicker({ value, onChange, options, small }) {
  return (
    <div className={'paygrid' + (small ? ' small' : '')} role="radiogroup" aria-label="Moyen de paiement">
      {options.map((p) => (
        <button key={p.id} type="button" role="radio" aria-checked={value === p.id} className={'payopt' + (value === p.id ? ' on' : '')}
          style={{ '--c': p.color }} onClick={() => onChange(p.id)}>
          <span className="disc">{p.icon ? <Icon name={p.icon} size={small ? 18 : 22} /> : p.mark}</span>
          {p.label}
        </button>
      ))}
    </div>
  );
}

/** Petit rond de couleur devant un moyen de paiement (listes). */
export function PayDot({ p }) {
  if (!p) return null;
  return <span className="pdot" style={{ '--c': p.color }}>{p.icon ? <Icon name={p.icon} size={12} /> : p.mark}</span>;
}

/** Montant qui « monte » jusqu'à sa valeur. */
export function CountUp({ value, format = (v) => v }) {
  const [v, setV] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    const end = Number(value) || 0;
    if (start === end || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      setV(end);
      from.current = end;
      return undefined;
    }
    let raf;
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 700);
      const e = 1 - Math.pow(1 - k, 3);
      setV(Math.round(start + (end - start) * e));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = end;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format(v)}</>;
}

/** Petite pluie de confettis (vente validée). */
export function confetti() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  const colors = ['#2563eb', '#7c3aed', '#06b6d4', '#ec4899', '#f97316', '#10b981'];
  for (let i = 0; i < 44; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + '%';
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = Math.random() * 0.25 + 's';
    p.style.animationDuration = 0.9 + Math.random() * 0.9 + 's';
    p.style.setProperty('--dx', (Math.random() * 160 - 80).toFixed(0) + 'px');
    p.style.setProperty('--r', (Math.random() * 720 - 360).toFixed(0) + 'deg');
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 2200);
}

// Champ date affiché en jour/mois/année quel que soit le réglage du téléphone
export function DateInput({ value, onChange, min, max, className = '', ...rest }) {
  const shown = value ? value.split('-').reverse().join('/') : 'jj/mm/aaaa';
  return (
    <span className={'date-input ' + className}>
      <span className={'date-text' + (value ? '' : ' empty')} aria-hidden="true">{shown}</span>
      <Icon name="calendar" size={18} />
      <input type="date" value={value || ''} min={min} max={max} onChange={onChange} {...rest} />
    </span>
  );
}
