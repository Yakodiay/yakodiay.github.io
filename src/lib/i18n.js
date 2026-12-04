import { DICT, LANG_ORDER } from './i18n-dict.js';

export const LANGS = [
  { id: 'fr', label: 'Français', locale: 'fr-FR', speech: 'fr-FR' },
  { id: 'wo', label: 'Wolof', locale: 'fr-SN', speech: 'fr-FR' },
  { id: 'en', label: 'English', locale: 'en-GB', speech: 'en-US' },
  { id: 'es', label: 'Español', locale: 'es-ES', speech: 'es-ES' },
  { id: 'it', label: 'Italiano', locale: 'it-IT', speech: 'it-IT' },
  { id: 'ar', label: 'العربية', locale: 'ar', speech: 'ar-SA', rtl: true },
  { id: 'pt', label: 'Português', locale: 'pt-PT', speech: 'pt-PT' },
];

const KEY = 'yak_lang';
function initial() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && LANGS.some((l) => l.id === saved)) return saved;
  } catch {
    /* stockage indisponible */
  }
  return 'fr';
}
let current = initial();
export const lang = () => current;
export const langInfo = () => LANGS.find((l) => l.id === current) || LANGS[0];

/** Traduit un texte français (renvoie le français s'il n'y a pas de traduction). */
export function t(fr) {
  if (current === 'fr' || fr == null) return fr;
  const row = DICT[fr];
  const i = LANG_ORDER.indexOf(current);
  return (row && row[i]) || fr;
}

// ---- Traduction automatique de l'écran (textes et champs) ----
const EDGE = /^([\s·:,«»()–\-→]*)(.*?)([\s·:,«»()–\-…]*)$/s;
function translateString(s) {
  if (!s || current === 'fr') return null;
  const direct = DICT[s.trim()];
  const i = LANG_ORDER.indexOf(current);
  if (direct && direct[i]) {
    const lead = s.match(/^\s*/)[0];
    const trail = s.match(/\s*$/)[0];
    return lead + direct[i] + trail;
  }
  const m = s.match(EDGE);
  if (m && m[2]) {
    const row = DICT[m[2]];
    if (row && row[i]) return m[1] + row[i] + m[3];
  }
  return null;
}
const SKIP = new Set(['TEXTAREA', 'SCRIPT', 'STYLE', 'INPUT']);
const originals = new WeakMap();
function skip(el) {
  return !el || SKIP.has(el.tagName) || (el.closest && el.closest('[data-notr]'));
}
function doText(node) {
  if (skip(node.parentElement)) return;
  const v = node.nodeValue;
  if (!v || !v.trim()) return;
  const tr = translateString(v);
  if (tr && tr !== v) {
    originals.set(node, v);
    node.nodeValue = tr;
  }
}
const ATTRS = ['placeholder', 'aria-label', 'title'];
function doAttrs(el) {
  if (!el || !el.getAttribute || (el.closest && el.closest('[data-notr]'))) return;
  for (const a of ATTRS) {
    const v = el.getAttribute && el.getAttribute(a);
    if (!v) continue;
    const tr = translateString(v);
    if (tr && tr !== v) el.setAttribute(a, tr);
  }
}
function walk(root) {
  if (current === 'fr' || !root) return;
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  doAttrs(root);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = tw.nextNode();
  while (n) {
    if (n.nodeType === 3) doText(n);
    else doAttrs(n);
    n = tw.nextNode();
  }
}

let observer = null;
function applyDocument() {
  const L = langInfo();
  document.documentElement.lang = L.id === 'wo' ? 'wo' : L.id;
  document.documentElement.dir = L.rtl ? 'rtl' : 'ltr';
  if (observer) observer.disconnect();
  if (current === 'fr') return;
  walk(document.body);
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

export function startI18n() {
  applyDocument();
}

/** Change la langue et recharge l'écran. */
export function setLang(id) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
  window.location.reload();
}
