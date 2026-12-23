import { useRef } from 'react';
import { Sheet } from './ui.jsx';

// Appui long (téléphone) ou clic droit (ordinateur) : ouvre un menu sans déclencher le clic normal
export function useLongPress(onLong, ms = 550) {
  const t = useRef(null);
  const start = useRef(null);
  const fired = useRef(false);
  const clear = () => { if (t.current) clearTimeout(t.current); t.current = null; };
  return {
    onPointerDown(e) {
      if (e.button && e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      clear();
      t.current = setTimeout(() => {
        fired.current = true;
        if (navigator.vibrate) { try { navigator.vibrate(30); } catch { /* ignoré */ } }
        onLong();
      }, ms);
    },
    onPointerMove(e) {
      if (!start.current) return;
      if (Math.abs(e.clientX - start.current.x) > 10 || Math.abs(e.clientY - start.current.y) > 10) clear();
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu(e) { e.preventDefault(); clear(); fired.current = true; onLong(); },
    onClickCapture(e) { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } },
  };
}

// Petit menu d'actions (bas de l'écran)
export function ActionMenu({ title, items, onClose }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="action-menu">
        {items.filter(Boolean).map((it) => (
          <button key={it.label} type="button" className={'btn block' + (it.danger ? ' danger' : '')}
            onClick={() => { onClose(); it.onClick(); }}>{it.label}</button>
        ))}
        <button type="button" className="btn block ghost" onClick={onClose}>Annuler</button>
      </div>
    </Sheet>
  );
}

// Ligne de liste avec appui long (onLong absent : ligne normale)
export function PressRow({ onLong, children, ...rest }) {
  const lp = useLongPress(onLong || (() => {}));
  return <button type="button" {...rest} {...(onLong ? lp : {})}>{children}</button>;
}

// Confirmation forte pour « tout supprimer »
export function confirmAll(what, n) {
  if (!window.confirm('Supprimer ' + what + ' (' + n + ') ?\n\nIls iront dans la corbeille et pourront être restaurés pendant 30 jours.')) return false;
  const t = window.prompt('Pour confirmer, écrivez SUPPRIMER');
  return !!t && t.trim().toUpperCase() === 'SUPPRIMER';
}
