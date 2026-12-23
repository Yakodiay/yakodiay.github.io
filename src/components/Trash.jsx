// Corbeille : tout ce qui est supprimé reste 30 jours et peut être restauré
import { useCallback, useEffect, useState } from 'react';
import { sb } from '../lib/supabase.js';
import { errMsg, fmtDate } from '../lib/format.js';
import { Button, Empty, ErrorText, Icon, useToast } from './ui.jsx';

export const TRASH_KINDS = {
  customers: { label: 'Client', icon: 'user' },
  sales: { label: 'Vente(s)', icon: 'sale' },
  prospects: { label: 'Prospect', icon: 'users' },
  products: { label: 'Produit', icon: 'box' },
  staff: { label: 'Collaborateur', icon: 'users' },
  shop: { label: 'Boutique', icon: 'store' },
  admin_leads: { label: 'Prospect Pro Max', icon: 'users' },
  group_templates: { label: 'Message proposé', icon: 'chat' },
  admin_notes: { label: 'Note de test', icon: 'check' },
};

const daysLeft = (iso) => Math.max(0, Math.ceil((new Date(iso) - Date.now()) / 86400000));

/** rpc : 'my_trash' (boutique) ou 'admin_trash' (Pro Max). onRestored : pour recharger l'écran parent. */
export function TrashList({ rpc = 'my_trash', args, onRestored }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => {
    sb.rpc(rpc, args).then(({ data, error }) => {
      if (error) setErr(/could not find|my_trash|admin_trash/i.test(error.message || '') ? 'La corbeille arrive avec la prochaine mise à jour.' : errMsg(error));
      else { setErr(''); setList(data || []); }
    });
  }, [rpc, args && JSON.stringify(args)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  async function restore(t) {
    setBusy(t.id);
    const { error } = await sb.rpc('restore_trash', { p_id: t.id });
    setBusy(null);
    if (error) return setErr(errMsg(error));
    toast('« ' + t.label + ' » est restauré');
    load();
    if (onRestored) onRestored(t);
  }
  return (
    <div className="trash">
      <p className="muted small">Ce que vous supprimez reste ici <b>30 jours</b>. Appuyez sur « Restaurer » pour le récupérer ; après 30 jours, il est effacé définitivement.</p>
      <ErrorText>{err}</ErrorText>
      {!list && !err && <div className="loading"><span className="spinner dark" /> Chargement…</div>}
      {list && !list.length && <Empty>La corbeille est vide.</Empty>}
      <div className="list">
        {(list || []).map((t) => {
          const k = TRASH_KINDS[t.kind] || { label: 'Élément', icon: 'trash' };
          const left = daysLeft(t.restore_until);
          return (
            <div className="row" key={t.id}>
              <span className="thumb ph"><Icon name={k.icon} size={18} /></span>
              <div className="grow">
                <div className="b">{t.label || k.label}</div>
                <div className="muted small">
                  {k.label}{t.shop_name ? ' · ' + t.shop_name : ''} · supprimé le {fmtDate(t.deleted_at)} · {left > 1 ? left + ' jours pour restaurer' : 'dernier jour'}
                </div>
              </div>
              <Button small busy={busy === t.id} disabled={!!busy} onClick={() => restore(t)}>Restaurer</Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
