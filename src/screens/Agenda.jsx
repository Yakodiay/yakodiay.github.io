import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShop } from '../lib/store.jsx';
import { sb } from '../lib/supabase.js';
import { errMsg, fmt, fmtTime, normPhone, todayIso } from '../lib/format.js';
import { langInfo } from '../lib/i18n.js';
import { canPickContacts, pickContacts, saveContacts } from '../lib/contacts.js';
import { Button, Card, DateInput, Empty, ErrorText, Field, Icon, Pill, Segmented, Sheet, WhatsAppComposer, useToast } from '../components/ui.jsx';

export const DURATIONS = [15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];
export function fmtDuration(min) {
  if (!min) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return m + ' min';
  return h + ' h' + (m ? ' ' + String(m).padStart(2, '0') : '');
}
const STATUS = {
  prevu: { label: 'Prévu', tone: 'violet' },
  fait: { label: 'Fait', tone: 'ok' },
  absent: { label: 'Absent', tone: 'warn' },
  annule: { label: 'Annulé', tone: 'danger' },
};
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const dayLabel = (iso) => {
  const t = todayIso();
  const d = new Date(); d.setDate(d.getDate() + 1);
  if (iso === t) return "Aujourd'hui";
  if (iso === isoOf(d)) return 'Demain';
  const x = new Date(iso + 'T12:00:00');
  const s = x.toLocaleDateString(langInfo().locale, { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const whenText = (a) => {
  const iso = isoOf(new Date(a.starts_at));
  const lbl = dayLabel(iso);
  const day = lbl === "Aujourd'hui" ? "aujourd'hui" : lbl === 'Demain' ? 'demain' : 'le ' + lbl.toLowerCase();
  return day + ' à ' + fmtTime(a.starts_at);
};
const endOf = (a) => new Date(new Date(a.starts_at).getTime() + (a.duration_min || 0) * 60000);

function blankForm(services) {
  const s = services[0];
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return {
    name: '', phone: '', customer_id: null,
    service_id: s ? s.id : '', service_name: '',
    date: isoOf(d), time: pad(d.getHours()) + ':00',
    duration: String((s && s.duration_min) || 60), price: s ? String(s.price) : '', discount: '', deposit: '', notes: '', status: 'prevu',
  };
}

const netOf = (a) => Math.max(0, (a.price || 0) - (a.discount || 0));

export function Agenda({ goSell }) {
  const { products, customers, shop } = useShop();
  const toast = useToast();
  const services = useMemo(() => (products || []).filter((p) => p.kind === 'service'), [products]);
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [view, setView] = useState('today');
  const [form, setForm] = useState(null); // { ...champs, id? }
  const [remind, setRemind] = useState(null);
  const [confirm, setConfirm] = useState(null); // rendez-vous qui vient d'être enregistré : message WhatsApp à la cliente

  const load = useCallback(async () => {
    const from = new Date(); from.setDate(from.getDate() - 60);
    const { data, error } = await sb.from('appointments').select('*').gte('starts_at', from.toISOString()).order('starts_at');
    if (error) setLoadErr(/appointments|schema cache/i.test(error.message) ? 'Mise à jour en cours : réessayez dans quelques minutes.' : errMsg(error));
    else { setLoadErr(''); setList(data || []); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const today = todayIso();
  const shown = useMemo(() => {
    const now = Date.now();
    if (view === 'today') return list.filter((a) => isoOf(new Date(a.starts_at)) === today);
    if (view === 'next') return list.filter((a) => isoOf(new Date(a.starts_at)) > today && a.status !== 'annule');
    return list.filter((a) => endOf(a).getTime() < now || a.status === 'annule').slice().reverse();
  }, [list, view, today]);
  const groups = useMemo(() => {
    const g = [];
    shown.forEach((a) => {
      const k = isoOf(new Date(a.starts_at));
      if (!g.length || g[g.length - 1].k !== k) g.push({ k, items: [] });
      g[g.length - 1].items.push(a);
    });
    return g;
  }, [shown]);
  // Rappels de la veille : rendez-vous de demain pas encore rappelés (option « Rappels la veille »)
  const tomorrow = useMemo(() => { const d = new Date(); d.setDate(d.getDate() + 1); return isoOf(d); }, [today]);
  const toRemind = list.filter((a) => a.status === 'prevu' && a.customer_phone && !a.reminded_at && isoOf(new Date(a.starts_at)) === tomorrow);
  async function markReminded(a) {
    const at = new Date().toISOString();
    setList((l) => l.map((x) => (x.id === a.id ? { ...x, reminded_at: at } : x)));
    await sb.from('appointments').update({ reminded_at: at }).eq('id', a.id);
  }
  const todayCount = list.filter((a) => isoOf(new Date(a.starts_at)) === today && a.status === 'prevu').length;

  function openNew() { setForm(blankForm(services)); }
  function openEdit(a) {
    const d = new Date(a.starts_at);
    setForm({
      id: a.id, name: a.customer_name, phone: a.customer_phone || '', customer_id: a.customer_id,
      service_id: a.service_id || '', service_name: a.service_name || '',
      date: isoOf(d), time: pad(d.getHours()) + ':' + pad(d.getMinutes()),
      duration: String(a.duration_min), price: String(a.price || ''), discount: a.discount ? String(a.discount) : '', deposit: a.deposit ? String(a.deposit) : '', notes: a.notes || '', status: a.status,
    });
  }
  async function setStatus(a, status) {
    const { error } = await sb.from('appointments').update({ status }).eq('id', a.id);
    if (error) return toast(errMsg(error));
    setList((l) => l.map((x) => (x.id === a.id ? { ...x, status } : x)));
  }
  async function cash(a) {
    if (a.status !== 'fait') await setStatus(a, 'fait');
    const svc = services.find((s) => s.id === a.service_id);
    goSell({
      name: a.customer_name,
      phone: a.customer_phone || '',
      items: svc ? [{ id: svc.id, qty: 1 }] : [],
      discount: a.discount > 0 ? a.discount : 0,
      note: [a.discount > 0 ? 'Remise de ' + fmt(a.discount) + ' du rendez-vous déjà appliquée.' : '',
        a.deposit > 0 ? 'Acompte de ' + fmt(a.deposit) + ' demandé pour ce rendez-vous : s\'il a déjà été versé, il reste ' + fmt(Math.max(0, netOf(a) - a.deposit)) + ' à encaisser.' : ''].filter(Boolean).join(' '),
    });
  }
  const reminderText = (a) => 'Bonjour ' + a.customer_name + ' 😊 C\'est ' + ((shop && shop.company) || 'nous') + '. Petit rappel de votre rendez-vous'
    + (a.service_name ? ' (' + a.service_name + ')' : '') + ' ' + whenText(a) + '.'
    + ' À très bientôt !';
  const confirmText = (a) => 'Bonjour ' + a.customer_name + ' 😊 C\'est ' + ((shop && shop.company) || 'nous') + '. Votre rendez-vous'
    + (a.service_name ? ' pour ' + a.service_name : '') + ' est bien noté ' + whenText(a)
    + (a.duration_min ? ' (durée : ' + fmtDuration(a.duration_min) + ')' : '') + '.'
    + (a.price ? (a.discount > 0 ? ' Prix : ' + fmt(a.price) + ', avec une remise de ' + fmt(a.discount) + ', soit ' + fmt(netOf(a)) + ' à payer.' : ' Prix : ' + fmt(a.price) + '.') : '')
    + (a.deposit > 0 ? ' Pour confirmer votre rendez-vous, merci de verser un acompte de ' + fmt(a.deposit) + '.' : '')
    + ' À très bientôt !';

  return (
    <div className="stack-lg">
      <Card title="Rendez-vous" icon="calendar" tone="violet" right={todayCount ? <Pill tone="violet">{todayCount} aujourd'hui</Pill> : null}>
        <Button variant="primary" block icon="plus" onClick={openNew}>Nouveau rendez-vous</Button>
        {!services.length && <p className="muted small" style={{ marginTop: 10 }}>Astuce : ajoutez vos prestations (avec leur prix et leur durée) dans l'onglet Catalogue pour les choisir ici en un geste.</p>}
      </Card>

      {shop && shop.auto_reminders && toRemind.length > 0 && (
        <Card title="Rappels à envoyer pour demain" icon="bell" tone="violet" className="rdv-remind" right={<Pill tone="warn">{toRemind.length}</Pill>}>
          <p className="muted small">Un appui par cliente : WhatsApp s'ouvre avec le rappel prêt, il ne reste qu'à envoyer.</p>
          {toRemind.map((a) => (
            <div className="row rdv-remind-row" key={a.id}>
              <div className="grow"><b data-notr>{a.customer_name}</b><div className="muted small">{fmtTime(a.starts_at)}{a.service_name ? ' · ' + a.service_name : ''}</div></div>
              <a className="btn whatsapp small" target="_blank" rel="noopener noreferrer" href={'https://wa.me/' + normPhone(a.customer_phone) + '?text=' + encodeURIComponent(reminderText(a))} onClick={() => markReminded(a)}>
                <Icon name="chat" size={16} /> Envoyer
              </a>
            </div>
          ))}
        </Card>
      )}

      <Segmented value={view} onChange={setView} options={[{ id: 'today', label: "Aujourd'hui" }, { id: 'next', label: 'À venir' }, { id: 'past', label: 'Passés' }]} />

      {loading ? <div className="loading"><span className="spinner dark" /> Chargement…</div>
        : loadErr ? <ErrorText>{loadErr}</ErrorText>
        : !shown.length ? <Empty>{view === 'today' ? "Aucun rendez-vous aujourd'hui." : view === 'next' ? 'Aucun rendez-vous à venir.' : 'Aucun rendez-vous passé.'}</Empty>
        : groups.map((g) => (
          <Card key={g.k} title={dayLabel(g.k)} icon="calendar" tone="violet" className="rdv-day">
            {g.items.map((a) => {
              const st = STATUS[a.status] || STATUS.prevu;
              const rest = Math.max(0, netOf(a) - (a.deposit || 0));
              return (
                <div className={'rdv' + (a.status === 'annule' ? ' off' : '')} key={a.id}>
                  <div className="rdv-time" data-notr>
                    <b>{fmtTime(a.starts_at)}</b>
                    <small>{fmtTime(endOf(a))}</small>
                  </div>
                  <div className="grow">
                    <div className="rdv-head">
                      <b data-notr>{a.customer_name}</b>
                      <Pill tone={st.tone}>{st.label}</Pill>
                    </div>
                    <div className="muted small" data-notr>
                      {[a.service_name, fmtDuration(a.duration_min), a.price ? fmt(netOf(a)) : ''].filter(Boolean).join(' · ')}
                    </div>
                    {a.discount > 0 && <div className="small rdv-remise">Remise {fmt(a.discount)} (prix normal {fmt(a.price)})</div>}
                    {a.deposit > 0 && <div className="small ok-text">Acompte demandé {fmt(a.deposit)}{a.price ? ' · reste ' + fmt(rest) : ''}</div>}
                    {a.notes && <div className="muted small" data-notr>{a.notes}</div>}
                    <div className="rdv-actions">
                      {a.customer_phone && a.status === 'prevu' && <button type="button" className="chip" onClick={() => setRemind(a)}><Icon name="chat" size={15} /> {a.reminded_at ? 'Rappel envoyé ✓' : 'Rappel'}</button>}
                      {a.status === 'prevu' && <button type="button" className="chip" onClick={() => cash(a)}><Icon name="cash" size={15} /> Encaisser</button>}
                      {a.status === 'prevu' && endOf(a).getTime() < Date.now() && <button type="button" className="chip" onClick={() => setStatus(a, 'absent')}>Absent</button>}
                      {a.status !== 'prevu' && <button type="button" className="chip" onClick={() => setStatus(a, 'prevu')}><Icon name="refresh" size={15} /> Remettre prévu</button>}
                      <button type="button" className="chip" onClick={() => openEdit(a)} aria-label={'Modifier le rendez-vous de ' + a.customer_name}><Icon name="edit" size={15} /> Modifier</button>
                      {a.customer_phone && <button type="button" className="chip" onClick={() => saveContacts([{ name: a.customer_name, phone: a.customer_phone }], shop && shop.company)} aria-label={'Enregistrer ' + a.customer_name + ' dans les contacts du téléphone'}><Icon name="contact" size={15} /> Contact</button>}
                    </div>
                  </div>
                </div>
              );
            })}
          </Card>
        ))}

      {form && <AppointmentSheet form={form} setForm={setForm} services={services} customers={customers || []} list={list}
        onClose={() => setForm(null)}
        onSaved={(msg, row) => { setForm(null); toast(msg); load(); if (row && row.customer_phone && row.status === 'prevu') setConfirm(row); }} />}
      {confirm && (
        <Sheet title="Rendez-vous enregistré" onClose={() => setConfirm(null)}>
          <p className="muted small">Envoyez la confirmation à {confirm.customer_name} sur WhatsApp{confirm.deposit > 0 ? ', avec la demande d\'acompte' : ''}.</p>
          <WhatsAppComposer phone={confirm.customer_phone} initial={confirmText(confirm)} label="Envoyer la confirmation sur WhatsApp" />
          <Button block icon="contact" onClick={() => saveContacts([{ name: confirm.customer_name, phone: confirm.customer_phone }], shop && shop.company)}>Enregistrer {confirm.customer_name} dans mes contacts</Button>
          <button type="button" className="link muted" onClick={() => setConfirm(null)}>Plus tard</button>
        </Sheet>
      )}
      {remind && (
        <Sheet title={'Rappel à ' + remind.customer_name} onClose={() => setRemind(null)}>
          <WhatsAppComposer phone={remind.customer_phone} initial={reminderText(remind)} label="Envoyer le rappel sur WhatsApp" onSent={() => markReminded(remind)} />
        </Sheet>
      )}
    </div>
  );
}

function AppointmentSheet({ form: f, setForm, services, customers, list, onClose, onSaved }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [warned, setWarned] = useState('');
  const set = (k) => (e) => { setForm({ ...f, [k]: e.target.value }); if (k === 'discount' || k === 'deposit' || k === 'price') setErr(''); };
  const svc = services.find((s) => s.id === f.service_id);
  const q = f.name.trim().toLowerCase();
  const sugg = q.length >= 2 && !f.customer_id ? customers.filter((c) => (c.name || '').toLowerCase().includes(q) || normPhone(c.phone).includes(q.replace(/\D/g, '') || '§')).slice(0, 5) : [];

  function pickService(id) {
    const s = services.find((x) => x.id === id);
    setForm({ ...f, service_id: id, duration: s && s.duration_min ? String(s.duration_min) : f.duration, price: s ? String(s.price) : f.price });
  }
  async function save() {
    const name = f.name.trim();
    if (!name) return setErr('Saisissez le nom du client.');
    if (!f.date || !/^\d{2}:\d{2}$/.test(f.time || '')) return setErr('Choisissez la date et l\'heure.');
    const start = new Date(f.date + 'T' + f.time + ':00');
    if (isNaN(start.getTime())) return setErr('Date ou heure invalide.');
    const duration = parseInt(f.duration, 10) || 60;
    const price = f.price === '' ? 0 : parseInt(f.price, 10);
    const deposit = f.deposit === '' ? 0 : parseInt(f.deposit, 10);
    const discount = !f.discount ? 0 : parseInt(f.discount, 10);
    if (isNaN(price) || price < 0) return setErr('Le prix doit être un nombre positif.');
    if (isNaN(discount) || discount < 0) return setErr('La remise doit être un nombre positif.');
    if (discount > price) return setErr('La remise ne peut pas dépasser le prix.');
    if (isNaN(deposit) || deposit < 0) return setErr("L'acompte doit être un nombre positif.");
    if (price && deposit > price - discount) return setErr(discount ? "L'acompte ne peut pas dépasser le prix après remise." : "L'acompte ne peut pas dépasser le prix.");
    const serviceName = svc ? svc.name : f.service_name.trim();
    // chevauchement avec un autre rendez-vous prévu
    const end = start.getTime() + duration * 60000;
    const clash = list.find((a) => a.id !== f.id && a.status === 'prevu' && new Date(a.starts_at).getTime() < end && endOf(a).getTime() > start.getTime());
    const key = f.date + f.time + duration;
    if (clash && warned !== key) {
      setWarned(key);
      return setErr('Attention : ' + clash.customer_name + ' a déjà rendez-vous de ' + fmtTime(clash.starts_at) + ' à ' + fmtTime(endOf(clash)) + '. Touchez à nouveau « Enregistrer » pour garder ce créneau quand même.');
    }
    const phone = f.phone.trim();
    const match = f.customer_id ? null : customers.find((c) => phone && normPhone(c.phone) && normPhone(c.phone) === normPhone(phone));
    const row = {
      customer_name: name, customer_phone: phone, customer_id: f.customer_id || (match && match.id) || null,
      service_id: svc ? svc.id : null, service_name: serviceName,
      starts_at: start.toISOString(), duration_min: duration, price, discount, deposit, notes: f.notes.trim(), status: f.status || 'prevu',
    };
    setBusy(true); setErr('');
    const r = f.id ? await sb.from('appointments').update(row).eq('id', f.id).select().single() : await sb.from('appointments').insert(row).select().single();
    setBusy(false);
    if (r.error) return setErr(errMsg(r.error));
    onSaved(f.id ? 'Rendez-vous modifié' : 'Rendez-vous ajouté', r.data || row);
  }
  async function del() {
    if (!window.confirm('Supprimer ce rendez-vous ?')) return;
    const { error } = await sb.from('appointments').delete().eq('id', f.id);
    if (error) return setErr(errMsg(error));
    onSaved('Rendez-vous supprimé');
  }

  return (
    <Sheet title={f.id ? 'Modifier le rendez-vous' : 'Nouveau rendez-vous'} onClose={onClose}>
      <div className="stack">
        {canPickContacts() && (
          <button type="button" className="btn small block contact-pick" onClick={async () => {
            try { const [c] = await pickContacts(false); if (c) setForm({ ...f, name: c.name, phone: c.phone, customer_id: null }); } catch { /* annulé */ }
          }}><Icon name="contact" size={18} /> Choisir dans les contacts du téléphone</button>
        )}
        <Field label="Client">
          <input value={f.name} onChange={(e) => setForm({ ...f, name: e.target.value, customer_id: null })} placeholder="Nom du client" autoComplete="off" />
          {sugg.length > 0 && (
            <div className="shop-sugg" data-notr>
              {sugg.map((c) => (
                <button type="button" key={c.id} onClick={() => setForm({ ...f, name: c.name, phone: c.phone || '', customer_id: c.id })}>
                  <Icon name="user" size={15} /> {c.name}{c.phone ? ' · ' + c.phone : ''}
                </button>
              ))}
            </div>
          )}
        </Field>
        <Field label="Téléphone (pour le rappel WhatsApp)">
          <input type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="Ex. 77 123 45 67" />
        </Field>
        <Field label="Prestation">
          {services.length ? (
            <select value={f.service_id} onChange={(e) => pickService(e.target.value)}>
              {services.map((s) => <option key={s.id} value={s.id}>{s.name} · {fmt(s.price)}{s.duration_min ? ' · ' + fmtDuration(s.duration_min) : ''}</option>)}
              <option value="">Autre prestation…</option>
            </select>
          ) : null}
          {(!services.length || !f.service_id) && <input value={f.service_name} onChange={set('service_name')} placeholder="Ex. Tresses, massage, consultation" style={services.length ? { marginTop: 8 } : undefined} />}
        </Field>
        <div className="grid2">
          <Field label="Date"><DateInput value={f.date} min={f.id ? undefined : todayIso()} onChange={set('date')} aria-label="Date du rendez-vous" /></Field>
          <Field label="Heure"><input type="time" value={f.time} onChange={set('time')} step="300" /></Field>
        </div>
        <div className="grid2">
          <Field label="Durée">
            <select value={f.duration} onChange={set('duration')}>
              {(DURATIONS.includes(parseInt(f.duration, 10)) ? DURATIONS : [...DURATIONS, parseInt(f.duration, 10)].sort((a, b) => a - b)).map((m) => <option key={m} value={m}>{fmtDuration(m)}</option>)}
            </select>
          </Field>
          <Field label="Prix (FCFA)"><input type="number" inputMode="numeric" min="0" step="500" value={f.price} onChange={set('price')} placeholder="0" /></Field>
        </div>
        <Field label="Remise pour la cliente (FCFA)" hint={(() => { const pr = parseInt(f.price, 10) || 0; const d = parseInt(f.discount, 10) || 0; return d > 0 && pr >= d ? 'Prix après remise : ' + fmt(pr - d) : 'Facultatif : montant retiré du prix.'; })()}>
          <input type="number" inputMode="numeric" min="0" step="500" value={f.discount} onChange={set('discount')} placeholder="0" aria-label="Remise en FCFA" />
        </Field>
        <Field label="Montant de l'acompte (FCFA)" hint="Facultatif : il sera demandé à la cliente dans le message WhatsApp de confirmation.">
          <input type="number" inputMode="numeric" min="0" step="500" value={f.deposit} onChange={set('deposit')} placeholder="0" />
        </Field>
        <Field label="Note (facultatif)"><input value={f.notes} onChange={set('notes')} maxLength={500} placeholder="Ex. apporte ses mèches" /></Field>
        {f.id && (
          <Field label="Statut">
            <select value={f.status} onChange={set('status')}>
              {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
        )}
        <ErrorText>{err}</ErrorText>
        <Button variant="primary" block icon="save" busy={busy} onClick={save}>{f.phone.trim() ? 'Enregistrer et envoyer sur WhatsApp' : 'Enregistrer'}</Button>
        {f.id && <button type="button" className="link-btn danger" onClick={del}><Icon name="trash" size={15} /> Supprimer le rendez-vous</button>}
      </div>
    </Sheet>
  );
}
