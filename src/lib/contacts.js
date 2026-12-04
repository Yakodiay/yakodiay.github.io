import { downloadFile } from './receipt.js';
import { todayIso } from './format.js';

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');

function vcard(c, shopName) {
  const note = ['Cliente ' + (shopName || 'Yakodiay'), c.zone, c.address].filter(Boolean).join(' - ');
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
 * Enregistre une ou plusieurs clientes dans les contacts du téléphone (fichier .vcf).
 * Sur téléphone : le partage propose l'appli Contacts ; sinon le fichier est téléchargé,
 * il suffit de l'ouvrir pour importer les contacts.
 */
export async function saveContacts(list, shopName) {
  const withPhone = list.filter((c) => c.phone);
  if (!withPhone.length) return 0;
  const name = withPhone.length === 1
    ? withPhone[0].name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() + '.vcf'
    : 'clientes-' + todayIso() + '.vcf';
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
