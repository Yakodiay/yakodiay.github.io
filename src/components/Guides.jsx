import { useEffect, useRef, useState } from 'react';
import { GUIDES, guidesFor, guideSeconds } from '../lib/guides.js';
import { Icon, Sheet } from './ui.jsx';

const speechOk = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

function frenchVoice() {
  if (!speechOk) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return voices.find((v) => /^fr[-_]FR/i.test(v.lang)) || voices.find((v) => /^fr/i.test(v.lang)) || null;
}

/** Vidéo animée : captures de l'appli, zone à toucher en surbrillance, texte lu par la voix du téléphone. */
export function GuidePlayer({ id, onClose, onNext, nextTitle }) {
  const guide = GUIDES[id];
  const [i, setI] = useState(0);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(!speechOk);
  const [done, setDone] = useState(false);
  const timer = useRef(null);
  const step = guide.steps[i];
  const last = i === guide.steps.length - 1;

  useEffect(() => () => { clearTimeout(timer.current); if (speechOk) window.speechSynthesis.cancel(); }, []);
  useEffect(() => {
    guide.steps.forEach((s) => { const im = new Image(); im.src = './guides/' + s.img; });
    if (speechOk) window.speechSynthesis.getVoices();
  }, [guide]);

  const advance = () => {
    if (last) { setPlaying(false); setDone(true); return; }
    setI((n) => n + 1);
  };

  useEffect(() => {
    clearTimeout(timer.current);
    if (speechOk) window.speechSynthesis.cancel();
    if (!started || !playing) return undefined;
    const fallback = Math.max(4000, step.text.split(' ').length * 420);
    if (muted || !speechOk) {
      timer.current = setTimeout(advance, fallback);
      return undefined;
    }
    const u = new window.SpeechSynthesisUtterance(step.text);
    const v = frenchVoice();
    if (v) u.voice = v;
    u.lang = (v && v.lang) || 'fr-FR';
    u.rate = 0.98;
    let ended = false;
    u.onend = () => { if (ended) return; ended = true; timer.current = setTimeout(advance, 700); };
    u.onerror = () => { if (ended) return; ended = true; timer.current = setTimeout(advance, fallback); };
    window.speechSynthesis.speak(u);
    // certains téléphones ne signalent pas la fin de la lecture : filet de sécurité
    const guard = setTimeout(() => { if (!ended) { ended = true; advance(); } }, fallback + 6000);
    return () => clearTimeout(guard);
  }, [i, started, playing, muted]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => { setStarted(true); setPlaying(true); setDone(false); };
  const replay = () => { setI(0); setDone(false); setStarted(true); setPlaying(true); };
  const box = step.box;

  return (
    <Sheet title={guide.title} onClose={onClose}>
      <div className="guide">
        <div className="guide-screen">
          <img key={step.img} className="guide-img" src={'./guides/' + step.img} alt="" />
          {box && started && !done && (
            <span className="guide-ring" style={{ left: box[0] + '%', top: box[1] + '%', width: box[2] + '%', height: box[3] + '%' }} />
          )}
          {!started && (
            <button type="button" className="guide-start" onClick={start} aria-label="Lancer la vidéo">
              <span className="guide-play"><Icon name="play" size={34} /></span>
              <b>Lancer la vidéo</b>
              <small>{guide.steps.length} étapes · environ {Math.max(1, Math.round(guideSeconds(id) / 60))} min{speechOk ? ' · avec le son' : ''}</small>
            </button>
          )}
          {done && (
            <div className="guide-start guide-end">
              <span className="guide-play ok"><Icon name="check" size={34} /></span>
              <b>C'est tout pour cette vidéo !</b>
              <button type="button" className="btn small" onClick={replay}><Icon name="refresh" size={15} /> Revoir</button>
              {onNext && nextTitle && <button type="button" className="btn primary small" onClick={onNext}>Vidéo suivante : {nextTitle}</button>}
            </div>
          )}
        </div>
        <p className="guide-text" aria-live="polite">{step.text}</p>
        <div className="guide-dots">{guide.steps.map((s, k) => <span key={s.img} className={k === i ? 'on' : k < i ? 'seen' : ''} />)}</div>
        <div className="guide-ctrl">
          <button type="button" className="icon-btn" disabled={i === 0} onClick={() => { setDone(false); setI(i - 1); }} aria-label="Étape précédente"><Icon name="back" size={20} /></button>
          <button type="button" className="guide-pp" onClick={() => (!started ? start() : done ? replay() : setPlaying(!playing))} aria-label={playing ? 'Pause' : 'Lecture'}>
            <Icon name={playing && !done ? 'pause' : 'play'} size={24} />
          </button>
          <button type="button" className="icon-btn" disabled={last && !done ? false : last} onClick={() => { if (!started) setStarted(true); advance(); }} aria-label="Étape suivante"><Icon name="next" size={20} /></button>
          {speechOk && (
            <button type="button" className="icon-btn" onClick={() => setMuted(!muted)} aria-label={muted ? 'Activer le son' : 'Couper le son'}>
              <Icon name={muted ? 'mute' : 'sound'} size={20} />
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** Liste des vidéos proposées selon « Ce que je vends ». */
export function GuidesList({ activity, onPlay }) {
  return (
    <div className="guides-list">
      {guidesFor(activity).map((gid) => (
        <button key={gid} type="button" className="guide-item" onClick={() => onPlay(gid)}>
          <span className="guide-thumb"><img src={'./guides/' + GUIDES[gid].steps[0].img} alt="" /><span><Icon name="play" size={18} /></span></span>
          <span className="guide-item-txt"><b>{GUIDES[gid].title}</b><small>{GUIDES[gid].steps.length} étapes · environ {Math.max(1, Math.round(guideSeconds(gid) / 60))} min</small></span>
          <Icon name="next" size={18} />
        </button>
      ))}
    </div>
  );
}

/** Lecteur de la liste : enchaîne les vidéos d'une même activité. */
export function GuidesFlow({ activity, first, onClose }) {
  const ids = guidesFor(activity);
  const [cur, setCur] = useState(first || null);
  if (!cur) return null;
  const k = ids.indexOf(cur);
  const next = k >= 0 && k < ids.length - 1 ? ids[k + 1] : null;
  return <GuidePlayer key={cur} id={cur} onClose={onClose} onNext={next ? () => setCur(next) : null} nextTitle={next ? GUIDES[next].title : null} />;
}

/** Accueil après la création du compte : propose les vidéos adaptées (une seule fois par boutique et par téléphone). */
export function WelcomeGuides({ shop, activity, isOwner }) {
  const key = 'yak_guides_seen_' + ((shop && shop.user_id) || '');
  const isNew = shop && shop.created_at && Date.now() - new Date(shop.created_at).getTime() < 14 * 86400000;
  const [open, setOpen] = useState(() => {
    try { return !!(isOwner && isNew && !localStorage.getItem(key)); } catch { return false; }
  });
  const [play, setPlay] = useState(null);
  const close = () => { try { localStorage.setItem(key, '1'); } catch { /* ignoré */ } setOpen(false); };
  if (play) return <GuidesFlow activity={activity} first={play} onClose={() => { setPlay(null); close(); }} />;
  if (!open) return null;
  return (
    <Sheet title="Bienvenue sur Yaltris !" onClose={close}>
      <p className="muted">Regardez ces courtes vidéos pour bien démarrer. Vous les retrouverez à tout moment dans <b>Réglages › Vidéos d'aide</b>.</p>
      <GuidesList activity={activity} onPlay={setPlay} />
      <button type="button" className="btn block" onClick={close}>Plus tard</button>
    </Sheet>
  );
}

/** Petit bouton « Voir la vidéo » en haut de chaque onglet concerné (masquable). */
const TAB_GUIDE = { sale: 'vente', clients: 'synthese', sales: 'synthese', agenda: 'prestation', team: 'collaborateur' };
export function TabGuide({ tab, activity }) {
  const id = tab === 'products' ? (activity === 'services' ? 'prestation' : 'produit') : TAB_GUIDE[tab];
  const key = 'yak_guide_hide_' + id;
  const [hidden, setHidden] = useState(() => { try { return !!localStorage.getItem(key); } catch { return false; } });
  const [play, setPlay] = useState(false);
  useEffect(() => { try { setHidden(!!localStorage.getItem(key)); } catch { setHidden(false); } }, [key]);
  if (!id || !GUIDES[id] || !guidesFor(activity).includes(id)) return null;
  return (
    <>
      {!hidden && (
        <div className={'tab-guide' + (tab === 'team' ? ' light' : '')}>
          <button type="button" className="tab-guide-btn" onClick={() => setPlay(true)}>
            <span className="tab-guide-ico"><Icon name="play" size={14} /></span>
            <span>Vidéo : {GUIDES[id].title}</span>
          </button>
          <button type="button" className="tab-guide-x" aria-label="Masquer ce bouton" onClick={() => { try { localStorage.setItem(key, '1'); } catch { /* ignoré */ } setHidden(true); }}>×</button>
        </div>
      )}
      {play && <GuidePlayer id={id} onClose={() => setPlay(false)} />}
    </>
  );
}
