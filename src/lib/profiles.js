// Profils enregistrés sur ce téléphone (comme « Qui regarde ? ») : on touche son avatar,
// puis on tape seulement son mot de passe. Aucun mot de passe n'est gardé.
const KEY = 'yak_profiles';
export const AVATAR_COLORS = ['blue', 'violet', 'pink', 'orange', 'cyan', 'green', 'indigo', 'rose'];

export function getProfiles() {
  let l = [];
  try {
    l = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(l)) l = [];
  } catch (e) {
    return [];
  }
  // anciens profils (un par vendeur) regroupés en une seule tuile « Collaborateurs » par entreprise
  const seen = new Set();
  const out = [];
  l.forEach((p) => {
    const q = p.type === 'staff' ? { ...p, id: 'c:' + (p.company || '').trim().toLowerCase(), name: p.company, login: undefined } : p;
    if (!seen.has(q.id)) { seen.add(q.id); out.push(q); }
  });
  // ordre : pour chaque entreprise, la tuile Entreprise puis la tuile Collaborateurs
  const key = (p) => (p.type === 'staff' ? (p.company || '') : (p.name || '')).trim().toLowerCase() + (p.type === 'staff' ? '~2' : '~1');
  return out.sort((a, b) => key(a).localeCompare(key(b)));
}
function put(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 8))); } catch (e) { /* stockage indisponible */ }
}
// Une tuile « Entreprise » (le chef) et une tuile « Collaborateurs » par entreprise
const idOf = (p) => (p.type === 'staff' ? 'c:' + (p.company || '').trim().toLowerCase() : 'e:' + (p.email || '').toLowerCase());

export function saveProfile(p) {
  const list = getProfiles();
  const id = idOf(p);
  const old = list.find((x) => x.id === id);
  const used = list.map((x) => x.color);
  const color = (old && old.color) || AVATAR_COLORS.find((c) => !used.includes(c)) || AVATAR_COLORS[list.length % AVATAR_COLORS.length];
  const next = { ...(old || {}), ...p, id, color, at: Date.now() };
  put([next, ...list.filter((x) => x.id !== id)]);
}
// Le chef s'est connecté : sa tuile prend le nom de la boutique, et la tuile « Collaborateurs » est ajoutée
export function renameProfileByEmail(email, name) {
  if (!email || !name) return;
  const list = getProfiles();
  const p = list.find((x) => x.type === 'owner' && (x.email || '').toLowerCase() === email.toLowerCase());
  if (p && p.name !== name) { p.name = name; put(list); }
  if (p && !list.some((x) => x.type === 'staff' && (x.company || '').trim().toLowerCase() === name.trim().toLowerCase())) {
    saveProfile({ type: 'staff', company: name, name });
  }
}
export function removeProfile(id) {
  put(getProfiles().filter((x) => x.id !== id));
}
export const initialsOf = (name) => String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
