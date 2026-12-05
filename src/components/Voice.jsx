import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';
import { langInfo } from '../lib/i18n.js';

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

const DICTATE_ERRORS = {
  'not-allowed': "Micro bloqué. Cliquez sur le cadenas à gauche de l'adresse du site, puis Micro → Autoriser, et réessayez.",
  'service-not-allowed': "Ce navigateur ne permet pas la dictée. Utilisez Google Chrome, ou le micro de votre clavier.",
  network: "La dictée a besoin d'une connexion internet. Sinon, utilisez le micro de votre clavier.",
  'no-speech': "Je n'ai rien entendu. Touchez le micro puis parlez tout de suite.",
  'audio-capture': 'Aucun micro détecté sur cet appareil.',
  'language-not-supported': "La dictée en français n'est pas disponible sur ce navigateur.",
};

/** Écoute une seule phrase et renvoie le texte (ou '' si rien n'a été entendu). */
export function listenOnce() {
  return new Promise((resolve, reject) => {
    if (!Recognition) return reject(new Error('service-not-allowed'));
    const r = new Recognition();
    r.lang = langInfo().speech;
    r.interimResults = false;
    r.continuous = false;
    let text = '';
    r.onresult = (e) => { text = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim(); };
    r.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? resolve('') : reject(new Error(e.error)));
    r.onend = () => resolve(text);
    try { r.start(); } catch (e) { reject(e); }
  });
}
export const canDictate = !!Recognition;

/**
 * Dictée enchaînée : nom, puis numéro, puis adresse.
 * steps = [{ key, label, apply(text) }]
 */
export function DictateChain({ steps, onStep }) {
  const [step, setStep] = useState(-1);
  const [msg, setMsg] = useState('');
  const stop = useRef(false);
  if (!Recognition) return null;
  async function run() {
    if (step >= 0) { stop.current = true; return; }
    stop.current = false;
    setMsg('');
    for (let i = 0; i < steps.length; i++) {
      if (stop.current) break;
      setStep(i);
      if (onStep) onStep(steps[i].key);
      try {
        const t = await listenOnce();
        if (t) steps[i].apply(t.replace(/\.$/, ''));
      } catch (e) {
        setMsg(DICTATE_ERRORS[e.message] || 'La dictée a échoué. Réessayez.');
        break;
      }
    }
    setStep(-1);
    if (onStep) onStep(null);
  }
  return (
    <span className="mic-wrap">
      <button type="button" className={'mic' + (step >= 0 ? ' on' : '')} onClick={run} aria-label={step >= 0 ? 'Arrêter la dictée' : 'Dicter le nom, le numéro et l\'adresse'}>
        <Icon name="mic" size={18} />
      </button>
      {step >= 0 && <span className="mic-tip">🎙️ {steps[step].label}</span>}
      {step < 0 && msg && <span className="mic-tip err" role="alert">{msg}</span>}
    </span>
  );
}

/** Bouton micro : parlez, le texte s'écrit tout seul (Chrome / Android, connexion internet). */
export function DictateButton({ onText, label = 'Dicter' }) {
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  const rec = useRef(null);
  useEffect(() => () => rec.current && rec.current.abort(), []);
  useEffect(() => {
    if (!msg) return undefined;
    const t = setTimeout(() => setMsg(''), 6000);
    return () => clearTimeout(t);
  }, [msg]);
  if (!Recognition) return null;

  function toggle() {
    if (on) {
      if (rec.current) rec.current.stop();
      return;
    }
    if (!window.isSecureContext) {
      setMsg('La dictée ne marche que sur le site sécurisé (https).');
      return;
    }
    let r;
    try {
      r = new Recognition();
      r.lang = langInfo().speech;
      r.interimResults = false;
      r.continuous = false;
      r.maxAlternatives = 1;
      let got = false;
      r.onresult = (e) => {
        const t = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim();
        if (t) {
          got = true;
          onText(t);
        }
      };
      r.onerror = (e) => {
        setOn(false);
        if (e.error !== 'aborted') setMsg(DICTATE_ERRORS[e.error] || 'La dictée a échoué (' + e.error + '). Réessayez.');
      };
      r.onend = () => {
        setOn(false);
        if (!got) setMsg((m) => m || "Je n'ai rien entendu. Touchez le micro puis parlez tout de suite.");
      };
      rec.current = r;
      r.start();
      setMsg('');
      setOn(true);
    } catch (e) {
      setOn(false);
      setMsg("Impossible de démarrer la dictée sur ce navigateur. Utilisez le micro de votre clavier.");
    }
  }
  return (
    <span className="mic-wrap">
      <button type="button" className={'mic' + (on ? ' on' : '')} onClick={toggle} aria-label={on ? 'Arrêter la dictée' : label} title={label}>
        <Icon name="mic" size={18} />
      </button>
      {on && <span className="mic-tip">Parlez maintenant…</span>}
      {!on && msg && <span className="mic-tip err" role="alert">{msg}</span>}
    </span>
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
