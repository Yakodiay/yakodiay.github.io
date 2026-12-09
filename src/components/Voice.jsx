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
    // résultats intermédiaires activés : sur iPhone, sans eux, le texte arrive parfois vide
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    let text = '';
    r.onresult = (e) => { text = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim(); };
    // sécurité : on arrête l'écoute au bout de 12 secondes
    setTimeout(() => { try { r.stop(); } catch (e) { /* déjà arrêtée */ } }, 12000);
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
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 1;
      let got = false;
      let last = '';
      // le texte s'affiche pendant qu'on parle, et le dernier résultat est gardé
      r.onresult = (e) => {
        const t = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim();
        if (t && t !== last) {
          last = t;
          got = true;
          onText(t);
        }
      };
      setTimeout(() => { try { r.stop(); } catch (e2) { /* déjà arrêtée */ } }, 12000);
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

const cleanMime = (t) => (String(t || '').split(';')[0].trim() || 'audio/mp4');

/** Lecture d'une note : passe par un fichier temporaire (plus fiable sur iPhone qu'un lien « data: »). */
function VoicePlayer({ value }) {
  const [src, setSrc] = useState('');
  const [bad, setBad] = useState('');
  useEffect(() => {
    setBad(''); setSrc('');
    const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(value || '');
    if (!m) { setSrc(value || ''); return undefined; }
    const mime = cleanMime(m[1]);
    const probe = document.createElement('audio');
    if (probe.canPlayType && !probe.canPlayType(mime)) {
      setBad(mime.includes('webm')
        ? "Cette note a été enregistrée sur un téléphone Android ou un ordinateur : l'iPhone ne sait pas la lire. Réenregistrez-la depuis ce téléphone."
        : 'Ce téléphone ne sait pas lire cette note. Réenregistrez-la.');
      return undefined;
    }
    try {
      const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      setSrc(url);
      return () => URL.revokeObjectURL(url);
    } catch (e) {
      setSrc(value);
      return undefined;
    }
  }, [value]);
  if (bad) return <p className="muted small">{bad}</p>;
  return src ? <audio controls src={src} preload="metadata" onError={() => setBad('La note ne peut pas être lue sur ce téléphone. Réenregistrez-la.')} /> : null;
}

/** Note vocale (60 s max) : idéale pour les personnes pressées ou qui préfèrent parler qu'écrire. */
export function VoiceNote({ value, onSave, busy }) {
  const [rec, setRec] = useState(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState('');
  const chunks = useRef([]);
  const timer = useRef(null);

  const recRef = useRef(null);
  recRef.current = rec;
  // arrêt propre seulement quand l'écran se ferme (pas à chaque changement d'état)
  useEffect(() => () => {
    clearInterval(timer.current);
    const r = recRef.current;
    if (r && r.state !== 'inactive') { try { r.stop(); } catch (e) { /* déjà arrêté */ } }
  }, []);

  if (typeof window === 'undefined' || !window.MediaRecorder || !navigator.mediaDevices) {
    return <p className="muted small">Les notes vocales ne sont pas disponibles sur cet appareil.</p>;
  }

  async function start() {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      // MP4 d'abord : lisible sur iPhone comme sur Android
      const can = (t) => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } };
      const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(can) || '';
      let r;
      try {
        r = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
      } catch (e) {
        r = new MediaRecorder(stream);
      }
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        clearInterval(timer.current);
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: cleanMime(r.mimeType || type || (chunks.current[0] && chunks.current[0].type) || 'audio/mp4') });
        setRec(null);
        if (!blob.size) { setErr("L'enregistrement est vide. Gardez le doigt loin du micro et réessayez."); return; }
        if (blob.size > 1000000) { setErr('Note trop longue. Faites une note plus courte (moins d\'une minute).'); return; }
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            await onSave(String(reader.result).replace(/^data:[^,]*?;base64,/, 'data:' + blob.type + ';base64,'));
          } catch (e) {
            setErr("La note n'a pas pu être enregistrée. Vérifiez la connexion et réessayez.");
          }
        };
        reader.readAsDataURL(blob);
      };
      // pas de découpage en morceaux : sur iPhone, il peut donner un enregistrement vide ou illisible
      r.start();
      setRec(r);
      setSecs(0);
      timer.current = setInterval(() => {
        setSecs((s) => {
          if (s + 1 >= 60 && r.state !== 'inactive') r.stop();
          return s + 1;
        });
      }, 1000);
    } catch (e) {
      const n = (e && e.name) || '';
      setErr(n === 'NotAllowedError' || n === 'SecurityError'
        ? "Micro bloqué. Autorisez le micro pour ce site (cadenas à gauche de l'adresse, ou Réglages du téléphone > Safari/Chrome > Micro), puis réessayez."
        : n === 'NotFoundError' ? 'Aucun micro trouvé sur cet appareil.'
        : n === 'NotReadableError' ? 'Le micro est utilisé par une autre application (appel, WhatsApp…). Fermez-la et réessayez.'
        : "Impossible d'enregistrer sur ce téléphone. Mettez à jour le navigateur et réessayez.");
    }
  }

  return (
    <div className="voice">
      {value && !rec && <VoicePlayer value={value} />}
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
