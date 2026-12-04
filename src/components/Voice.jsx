import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

/** Bouton micro : parlez, le texte s'écrit tout seul (Chrome / Android, connexion internet). */
export function DictateButton({ onText, label = 'Dicter' }) {
  const [on, setOn] = useState(false);
  const rec = useRef(null);
  useEffect(() => () => rec.current && rec.current.abort(), []);
  if (!Recognition) return null;
  function toggle() {
    if (on) {
      rec.current && rec.current.stop();
      return;
    }
    const r = new Recognition();
    r.lang = 'fr-FR';
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const t = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim();
      if (t) onText(t);
    };
    r.onend = () => setOn(false);
    r.onerror = () => setOn(false);
    rec.current = r;
    setOn(true);
    r.start();
  }
  return (
    <button type="button" className={'mic' + (on ? ' on' : '')} onClick={toggle} aria-label={on ? 'Arrêter la dictée' : label} title={label}>
      <Icon name="mic" size={18} />
    </button>
  );
}

/** Note vocale (60 s max) : idéale pour les personnes pressées ou qui préfèrent parler qu'écrire. */
export function VoiceNote({ value, onSave, busy }) {
  const [rec, setRec] = useState(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState('');
  const chunks = useRef([]);
  const timer = useRef(null);

  useEffect(() => () => { clearInterval(timer.current); if (rec && rec.state !== 'inactive') rec.stop(); }, [rec]);

  if (typeof window === 'undefined' || !window.MediaRecorder || !navigator.mediaDevices) {
    return <p className="muted small">Les notes vocales ne sont pas disponibles sur cet appareil.</p>;
  }

  async function start() {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const r = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 24000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        clearInterval(timer.current);
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: r.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => onSave(reader.result);
        reader.readAsDataURL(blob);
        setRec(null);
      };
      r.start();
      setRec(r);
      setSecs(0);
      timer.current = setInterval(() => {
        setSecs((s) => {
          if (s + 1 >= 60) r.stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      setErr('Micro non autorisé. Autorisez le micro dans le navigateur.');
    }
  }

  return (
    <div className="voice">
      {value && !rec && <audio controls src={value} preload="none" />}
      <div className="voice-row">
        {rec ? (
          <button type="button" className="btn small danger-ghost rec" onClick={() => rec.stop()}>
            <span className="dot" /> Arrêter ({60 - secs} s)
          </button>
        ) : (
          <button type="button" className="btn small" onClick={start} disabled={busy}>
            <Icon name="mic" size={16} /> {value ? 'Réenregistrer' : 'Enregistrer une note vocale'}
          </button>
        )}
        {value && !rec && (
          <button type="button" className="icon-btn danger" onClick={() => onSave(null)} disabled={busy} aria-label="Supprimer la note vocale"><Icon name="trash" size={18} /></button>
        )}
      </div>
      {err && <div className="err small">{err}</div>}
    </div>
  );
}
