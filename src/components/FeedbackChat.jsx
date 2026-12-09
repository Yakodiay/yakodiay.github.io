// Discussion directe avec Madeyla : avis, idées, problèmes, et note de l'application
import { useCallback, useEffect, useRef, useState } from 'react';
import { sb } from '../lib/supabase.js';
import { errMsg, fmtDate, fmtTime } from '../lib/format.js';
import { Button, ErrorText, Icon } from './ui.jsx';

export function Bubbles({ list, mine }) {
  const end = useRef(null);
  useEffect(() => {
    if (end.current && end.current.scrollIntoView) end.current.scrollIntoView({ block: 'end' });
  }, [list.length]);
  let lastDay = '';
  return (
    <div className="chat-list">
      {list.map((m) => {
        const day = fmtDate(m.created_at);
        const showDay = day !== lastDay;
        lastDay = day;
        const me = m.sender === mine;
        return (
          <div key={m.id}>
            {showDay && <div className="chat-day">{day}</div>}
            <div className={'bubble ' + (me ? 'me' : 'them')}>
              {!me && <b className="bubble-author" data-notr>{m.sender === 'admin' ? 'Madeyla' : m.author || 'Boutique'}</b>}
              {m.rating ? <span className="bubble-stars" aria-label={m.rating + ' sur 5'}>{'★'.repeat(m.rating)}{'☆'.repeat(5 - m.rating)}</span> : null}
              {!(m.rating && /^Note : \d\/5$/.test(m.body)) && <span className="bubble-text" data-notr>{m.body}</span>}
              <small>{fmtTime(m.created_at)}</small>
            </div>
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

export function FeedbackChat() {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await sb.from('feedback_messages').select('*').order('created_at');
    if (error) {
      setErr(/does not exist|could not find|schema cache/i.test(error.message || '') ? "La discussion n'est pas encore installée : lancez la mise à jour SQL dans Supabase." : errMsg(error));
      setList([]);
      return;
    }
    setList(data || []);
    if ((data || []).some((m) => m.sender === 'admin' && !m.read_at)) {
      sb.rpc('feedback_mark_read').then(() => window.dispatchEvent(new Event('yak-feedback-read')));
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 15000);
    return () => clearInterval(t);
  }, [load]);
  async function send() {
    setErr('');
    if (!text.trim() && !rating) return setErr('Écrivez un message ou choisissez une note.');
    setBusy(true);
    const { error } = await sb.rpc('send_feedback', { p_body: text.trim(), p_rating: rating || null });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    setText('');
    setRating(0);
    load();
  }
  return (
    <div className="feedback">
      <p className="muted small">Dites-nous ce que vous pensez de Yaltris : ce qui vous plaît, ce qui vous gêne, vos idées. L'équipe Madeyla vous répond ici.</p>
      {list === null ? (
        <div className="loading"><span className="spinner dark" /> Chargement…</div>
      ) : list.length ? (
        <Bubbles list={list} mine="shop" />
      ) : (
        <div className="chat-empty"><Icon name="chat" size={28} /><span>Aucun message pour l'instant. Écrivez le premier !</span></div>
      )}
      <div className="chat-compose">
        <div className="stars" role="radiogroup" aria-label="Votre note">
          <span className="muted small">Votre note :</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button type="button" key={n} role="radio" aria-checked={rating === n} aria-label={n + ' sur 5'} className={'star' + (n <= rating ? ' on' : '')} onClick={() => setRating(rating === n ? 0 : n)}>★</button>
          ))}
        </div>
        <textarea rows={3} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder="Votre message à Madeyla…" />
        <ErrorText>{err}</ErrorText>
        <Button variant="primary" block icon="chat" busy={busy} onClick={send}>Envoyer</Button>
      </div>
    </div>
  );
}
