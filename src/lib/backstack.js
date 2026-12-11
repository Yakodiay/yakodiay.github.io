// Bouton « Retour » du téléphone : il ferme la dernière fenêtre ouverte ou revient à la page
// précédente, au lieu de faire sortir de l'application.
import { useEffect, useRef } from 'react';

let seq = 0;
const stack = []; // [{ id, onBack }]
let pendingBack = null; // id d'une entrée d'historique à retirer (fenêtre fermée par un bouton)
let exitArmed = false;
let started = false;
let notify = null;

const curId = () => {
  try { return (window.history.state && window.history.state.yak) || 0; } catch (e) { return 0; }
};

function onPop() {
  if (pendingBack !== null) { pendingBack = null; }
  const cur = curId();
  // ferme toutes les fenêtres ouvertes après la page où l'on revient
  let closed = false;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].id > cur) {
      const l = stack.splice(i, 1)[0];
      closed = true;
      try { l.onBack(); } catch (e) { /* ignoré */ }
    }
  }
  if (closed || cur > 0) return;
  let root = false;
  try { root = !(window.history.state && window.history.state.yakRoot); } catch (e) { root = true; }
  if (!root) return;
  // tout en haut : on demande une confirmation avant de quitter
  if (exitArmed) { exitArmed = false; try { window.history.back(); } catch (e) { /* ignoré */ } return; }
  exitArmed = true;
  try { window.history.pushState({ yakRoot: 1 }, ''); } catch (e) { /* ignoré */ }
  if (notify) notify('Appuyez encore sur Retour pour quitter Yaltris');
  setTimeout(() => { exitArmed = false; }, 2500);
}

export function startBackStack(toast) {
  notify = toast || notify;
  if (started || typeof window === 'undefined') return;
  started = true;
  try {
    if (!(window.history.state && (window.history.state.yakRoot || window.history.state.yak))) {
      window.history.pushState({ yakRoot: 1 }, '');
    }
  } catch (e) { /* ignoré */ }
  window.addEventListener('popstate', onPop);
}

export function pushLayer(onBack) {
  const id = Date.now() * 1000 + (++seq % 1000); // ids toujours croissants, même après un rechargement
  const entry = { yak: id };
  try {
    if (pendingBack !== null && curId() === pendingBack) {
      // la fenêtre précédente vient d'être fermée : on réutilise son entrée d'historique
      pendingBack = null;
      window.history.replaceState(entry, '');
    } else {
      window.history.pushState(entry, '');
    }
  } catch (e) { /* ignoré */ }
  stack.push({ id, onBack });
  return id;
}

export function popLayer(id) {
  const i = stack.findIndex((l) => l.id === id);
  if (i < 0) return; // déjà fermée par le bouton Retour
  stack.splice(i, 1);
  if (curId() === id) {
    pendingBack = id;
    setTimeout(() => {
      if (pendingBack === id && curId() === id) {
        pendingBack = null;
        try { window.history.back(); } catch (e) { /* ignoré */ }
      }
    }, 0);
  }
}

/** Tant que `active` est vrai, le bouton Retour appelle onBack (fermer, revenir…). */
export function useBackLayer(active, onBack) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active) return undefined;
    const id = pushLayer(() => ref.current && ref.current());
    return () => popLayer(id);
  }, [active]);
}
