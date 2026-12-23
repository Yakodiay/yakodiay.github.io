import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { startI18n } from './lib/i18n.js';

// Proposition d'installation (Android / Chrome) : on la garde pour le bouton « Installer »
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__yakInstallPrompt = e;
  window.dispatchEvent(new Event('yak-install-ready'));
});

createRoot(document.getElementById('root')).render(<App />);
startI18n();

// Onde lumineuse au clic sur les boutons principaux
if (!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest && e.target.closest('.btn.primary, .btn.whatsapp, .scan-btn, .seg button');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect();
    const size = Math.max(r.width, r.height);
    const s = document.createElement('span');
    s.className = 'ripple';
    s.style.width = s.style.height = size + 'px';
    s.style.left = e.clientX - r.left - size / 2 + 'px';
    s.style.top = e.clientY - r.top - size / 2 + 'px';
    b.appendChild(s);
    setTimeout(() => s.remove(), 650);
  }, { passive: true });
}

// Application installable (téléphone, Play Store) : met en cache l'interface
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        // Vérifie les mises à jour quand on revient sur l'application
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch(() => {});
    // Nouvelle version installée : on recharge seulement quand l'appli est en arrière-plan,
    // jamais pendant qu'on tape (et pas à la toute première visite).
    const hadController = !!navigator.serviceWorker.controller;
    let pendingReload = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || pendingReload) return;
      pendingReload = true;
      if (document.visibilityState === 'hidden') window.location.reload();
    });
    document.addEventListener('visibilitychange', () => {
      if (pendingReload && document.visibilityState === 'hidden') window.location.reload();
    });
  });
}
