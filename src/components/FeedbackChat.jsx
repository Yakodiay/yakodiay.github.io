// Chat instantané avec Yaltris (kind = 'chat') et avis sur l'application (kind = 'avis')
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
              {!me && <b className="bubble-author" data-notr>{m.sender === 'admin' ? 'Yaltris' : m.author || 'Boutique'}</b>}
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

export function FeedbackChat({ kind = 'avis' }) {
  const isChat = kind === 'chat';
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await sb.from('feedback_messages').select('*').eq('kind', kind).order('created_at');
    if (error) {
      setErr(/does not exist|could not find|schema cache/i.test(error.message || '') ? "La discussion n'est pas encore installée : lancez la mise à jour SQL dans Supabase." : errMsg(error));
      setList([]);
      return;
    }
    setList(data || []);
    if ((data || []).some((m) => m.sender === 'admin' && !m.read_at)) {
      sb.rpc('feedback_mark_read', { p_kind: kind }).then(() => window.dispatchEvent(new Event('yak-feedback-read')));
    }
  }, []);
  useEffect(() => {
    load();
    // chat : nouvelles réponses toutes les 4 secondes ; avis : toutes les 15 secondes
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, isChat ? 4000 : 15000);
    return () => clearInterval(t);
  }, [load, isChat]);
  async function send() {
    setErr('');
    if (!text.trim() && (isChat || !rating)) return setErr(isChat ? 'Écrivez votre message.' : 'Écrivez un message ou choisissez une note.');
    setBusy(true);
    const { error } = await sb.rpc('send_feedback', { p_body: text.trim(), p_rating: isChat ? null : rating || null, p_kind: kind });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    setText('');
    setRating(0);
    load();
  }
  return (
    <div className="feedback">
      <p className="muted small">{isChat
        ? "Un souci, une question ? Écrivez à l'équipe Yaltris : on vous répond ici, en direct."
        : 'Dites-nous ce que vous pensez de Yaltris : ce qui vous plaît, ce qui vous gêne, vos idées, et donnez une note.'}</p>
      {list === null ? (
        <div className="loading"><span className="spinner dark" /> Chargement…</div>
      ) : list.length ? (
        <Bubbles list={list} mine="shop" />
      ) : (
        <div className="chat-empty"><Icon name="chat" size={28} /><span>{isChat ? 'Bonjour 👋 Comment pouvons-nous vous aider ?' : "Aucun avis pour l'instant. Donnez le premier !"}</span></div>
      )}
      <div className="chat-compose">
        {!isChat && <div className="stars" role="radiogroup" aria-label="Votre note">
          <span className="muted small">Votre note :</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button type="button" key={n} role="radio" aria-checked={rating === n} aria-label={n + ' sur 5'} className={'star' + (n <= rating ? ' on' : '')} onClick={() => setRating(rating === n ? 0 : n)}>★</button>
          ))}
        </div>}
        <textarea rows={isChat ? 2 : 3} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder={isChat ? 'Votre message…' : 'Votre avis sur Yaltris…'}
          onKeyDown={(e) => { if (isChat && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <ErrorText>{err}</ErrorText>
        <Button variant="primary" block icon="chat" busy={busy} onClick={send}>Envoyer</Button>
      </div>
    </div>
  );
}
