import { useEffect, useRef, useState } from 'react';
import { Button } from './ui.jsx';

/** Lecture de code-barres avec la caméra (Chrome Android et la plupart des navigateurs récents). */
export function Scanner({ onCode, onClose }) {
  const video = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stream = null;
    let timer = null;
    let stopped = false;
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('Scan par caméra indisponible sur cet appareil. Saisissez le code à la main.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        video.current.srcObject = s;
        video.current.play();
        const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code'] });
        timer = setInterval(() => {
          detector
            .detect(video.current)
            .then((codes) => {
              if (codes.length && !stopped) {
                stopped = true;
                if (navigator.vibrate) navigator.vibrate(60);
                onCode(codes[0].rawValue);
              }
            })
            .catch(() => {});
        }, 350);
      })
      .catch(() => setError('Caméra non autorisée ou indisponible. Saisissez le code à la main.'));
    return () => {
      stopped = true;
      clearInterval(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="scanner">
      {error ? <div className="err">{error}</div> : <video ref={video} playsInline muted className="scanvid" />}
      {!error && <div className="scan-frame" aria-hidden="true" />}
      <Button small variant="ghost" icon="x" onClick={onClose}>Arrêter la caméra</Button>
    </div>
  );
}
