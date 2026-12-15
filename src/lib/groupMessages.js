// Messages groupés : proposés par Yaltris (Pro Max) et choisis ou réécrits par chaque boutique
import { useEffect, useState } from 'react';
import { sb } from './supabase.js';

export const GROUP_FALLBACK =
  "Bonjour {cliente} 😊 Toute l'équipe de {boutique} vous remercie pour votre fidélité ! Passez nous voir : de nouveaux articles vous attendent.";

let cache = null;
let loading = null;
const subs = new Set();

export function loadGroupTemplates(force) {
  if (!sb) return Promise.resolve([]);
  if (loading && !force) return loading;
  loading = sb.from('group_templates').select('*').order('sort').order('created_at')
    .then(({ data, error }) => {
      if (!error) cache = data || [];
      subs.forEach((f) => f(cache || []));
      return cache || [];
    })
    .catch(() => cache || []);
  return loading;
}

/** Liste des messages groupés proposés (rechargée à chaque ouverture). */
export function useGroupTemplates() {
  const [list, setList] = useState(cache || []);
  useEffect(() => {
    subs.add(setList);
    loadGroupTemplates(true);
    return () => subs.delete(setList);
  }, []);
  return [list, () => loadGroupTemplates(true)];
}

/** Le message groupé de la boutique : le sien s'il l'a écrit, sinon celui proposé qu'elle a choisi. */
export function groupMessage(shop, list) {
  const own = shop && shop.msg_group && shop.msg_group.trim();
  if (own) return own;
  const t = (list || []).find((x) => shop && x.id === shop.msg_group_tpl) || (list || [])[0];
  return t ? t.body : GROUP_FALLBACK;
}

export const fillGroup = (text, shop, name) =>
  String(text || '')
    .replace(/\{cliente\}/g, name || '')
    .replace(/\{boutique\}/g, (shop && shop.company) || '');
