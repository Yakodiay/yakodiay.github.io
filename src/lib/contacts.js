import { downloadFile } from './receipt.js';
import { todayIso } from './format.js';

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');

function vcard(c, shopName) {
  const note = ['Client ' + (shopName || 'Yakodiay'), c.zone, c.address].filter(Boolean).join(' - ');
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:' + esc(c.name),
    'N:' + esc(c.name) + ';;;;',
    'TEL;TYPE=CELL:+' + c.phone,
    c.zone || c.address ? 'ADR;TYPE=HOME:;;' + esc(c.address) + ';' + esc(c.zone) + ';;;Sénégal' : null,
    'NOTE:' + esc(note),
    'END:VCARD',
  ].filter(Boolean).join('\r\n');
}

/**
 * Enregistre une ou plusieurs clients dans les contacts du téléphone (fichier .vcf).
 * Sur téléphone : le partage propose l'appli Contacts ; sinon le fichier est téléchargé,
 * il suffit de l'ouvrir pour importer les contacts.
 */
export async function saveContacts(list, shopName) {
  const withPhone = list.filter((c) => c.phone);
  if (!withPhone.length) return 0;
  const name = withPhone.length === 1
    ? withPhone[0].name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() + '.vcf'
    : 'clients-' + todayIso() + '.vcf';
  const file = new File([withPhone.map((c) => vcard(c, shopName)).join('\r\n') + '\r\n'], name, { type: 'text/vcard' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Contacts' });
      return withPhone.length;
    } catch (e) {
      if (e && e.name === 'AbortError') return 0;
    }
  }
  downloadFile(file);
  return withPhone.length;
}

/** Le téléphone permet-il de choisir directement dans ses contacts ? (Chrome Android) */
export const canPickContacts = () => typeof navigator !== 'undefined' && !!navigator.contacts && typeof navigator.contacts.select === 'function';

/** Ouvre le carnet d'adresses du téléphone et renvoie [{ name, phone }]. */
export async function pickContacts(multiple = false) {
  const list = await navigator.contacts.select(['name', 'tel'], { multiple });
  return list
    .map((c) => ({ name: ((c.name && c.name[0]) || '').trim(), phone: ((c.tel && c.tel[0]) || '').trim() }))
    .filter((c) => c.name || c.phone)
    .map((c) => ({ ...c, name: c.name || c.phone }));
}

/** Lit un fichier .vcf (contacts partagés depuis un iPhone ou Android). */
export function parseVcf(text) {
  const out = [];
  String(text).replace(/\r\n[ \t]/g, '').split(/BEGIN:VCARD/i).slice(1).forEach((card) => {
    const get = (re) => {
      const m = card.match(re);
      return m ? m[1].replace(/\\([,;\\])/g, '$1').trim() : '';
    };
    let name = get(/\nFN[^:]*:(.*)/i);
    if (!name) name = get(/\nN[^:]*:(.*)/i).split(';').filter(Boolean).reverse().join(' ');
    const phone = get(/\nTEL[^:]*:(.*)/i);
    const adr = get(/\nADR[^:]*:(.*)/i).split(';').filter(Boolean).join(', ');
    if (name || phone) out.push({ name: name || phone, phone, address: adr });
  });
  return out;
}
