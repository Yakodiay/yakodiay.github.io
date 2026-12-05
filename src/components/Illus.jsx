// Illustrations Yakodiay dessinées en SVG (légères, sans fichier à charger).
// Style « 3D doux » : dégradés, reflets et ombres portées.

const Shadow = ({ cx = 32, cy = 58, rx = 18 }) => <ellipse cx={cx} cy={cy} rx={rx} ry="3.5" fill="#0d0b1e" opacity=".18" />;

function Defs({ id, a, b }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor={a} />
        <stop offset="1" stopColor={b} />
      </linearGradient>
      <linearGradient id={id + 's'} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity=".55" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
    </defs>
  );
}

const SHORTCUTS = {
  scan: (
    <svg viewBox="0 0 64 64">
      <Defs id="isc" a="#3b82f6" b="#7c3aed" />
      <Shadow />
      <rect x="18" y="6" width="28" height="48" rx="7" fill="url(#isc)" />
      <rect x="21" y="11" width="22" height="34" rx="3" fill="#fff" />
      {[23, 26, 28, 31, 34, 36, 39].map((x, i) => <rect key={x} x={x} y="17" width={i % 2 ? 1.6 : 2.4} height="18" fill="#1e1650" />)}
      <rect x="19" y="25" width="26" height="2.4" rx="1.2" fill="#ec4899" />
      <rect x="20" y="8" width="24" height="10" rx="5" fill="url(#iscs)" />
    </svg>
  ),
  box: (
    <svg viewBox="0 0 64 64">
      <Defs id="ibx" a="#fb923c" b="#f97316" />
      <Shadow />
      <path d="M32 8 54 19v26L32 56 10 45V19z" fill="url(#ibx)" />
      <path d="M32 30 54 19v26L32 56z" fill="#c2410c" opacity=".55" />
      <path d="M32 8 54 19 32 30 10 19z" fill="#fdba74" />
      <path d="M21 13.5 43 24.5v7l-5 2.5v-7L16 16z" fill="#fff" opacity=".85" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 64 64">
      <Defs id="ius" a="#a78bfa" b="#7c3aed" />
      <Shadow />
      <circle cx="40" cy="22" r="8" fill="#f9a8d4" />
      <path d="M26 50c0-9 6-15 14-15s14 6 14 15z" fill="#ec4899" />
      <circle cx="25" cy="20" r="9" fill="url(#ius)" />
      <path d="M9 52c0-10 7-17 16-17s16 7 16 17z" fill="url(#ius)" />
      <ellipse cx="22" cy="16" rx="5" ry="3" fill="url(#iuss)" />
    </svg>
  ),
  truck: (
    <svg viewBox="0 0 64 64">
      <Defs id="itr" a="#22d3ee" b="#0891b2" />
      <Shadow rx="22" />
      <rect x="6" y="18" width="32" height="24" rx="4" fill="url(#itr)" />
      <path d="M38 26h10l8 9v7H38z" fill="#0e7490" />
      <path d="M41 29h6l5 6H41z" fill="#cffafe" />
      <circle cx="17" cy="45" r="6" fill="#1e1650" /><circle cx="17" cy="45" r="2.5" fill="#fff" />
      <circle cx="46" cy="45" r="6" fill="#1e1650" /><circle cx="46" cy="45" r="2.5" fill="#fff" />
      <rect x="9" y="21" width="26" height="6" rx="3" fill="url(#itrs)" />
      <path d="M14 33h14M14 37h9" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  ),
  wallet: (
    <svg viewBox="0 0 64 64">
      <Defs id="iwl" a="#34d399" b="#059669" />
      <Shadow />
      <circle cx="44" cy="14" r="8" fill="#fbbf24" /><circle cx="44" cy="14" r="5" fill="#f59e0b" />
      <circle cx="33" cy="10" r="6" fill="#fcd34d" />
      <rect x="8" y="20" width="46" height="32" rx="7" fill="url(#iwl)" />
      <rect x="36" y="30" width="20" height="12" rx="6" fill="#047857" />
      <circle cx="44" cy="36" r="3" fill="#fde68a" />
      <rect x="11" y="23" width="40" height="8" rx="4" fill="url(#iwls)" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 64 64">
      <Defs id="ich" a="#4ade80" b="#16a34a" />
      <Shadow />
      <path d="M8 14a8 8 0 0 1 8-8h22a8 8 0 0 1 8 8v12a8 8 0 0 1-8 8H22l-9 7v-7.5A8 8 0 0 1 8 26z" fill="url(#ich)" />
      <circle cx="19" cy="20" r="2.6" fill="#fff" /><circle cx="27" cy="20" r="2.6" fill="#fff" /><circle cx="35" cy="20" r="2.6" fill="#fff" />
      <path d="M26 34a7 7 0 0 1 7-7h17a7 7 0 0 1 7 7v9a7 7 0 0 1-7 7h-1v6l-8-6h-8a7 7 0 0 1-7-7z" fill="#a78bfa" />
      <path d="M42 34.5c-1.6-2.4-5.6-1.2-4.6 1.8.6 1.8 4.6 4.7 4.6 4.7s4-2.9 4.6-4.7c1-3-3-4.2-4.6-1.8z" fill="#fff" />
    </svg>
  ),
  chart: (
    <svg viewBox="0 0 64 64">
      <Defs id="ict" a="#60a5fa" b="#2563eb" />
      <Shadow rx="20" />
      <rect x="10" y="34" width="10" height="20" rx="3" fill="#93c5fd" />
      <rect x="24" y="24" width="10" height="30" rx="3" fill="url(#ict)" />
      <rect x="38" y="14" width="10" height="40" rx="3" fill="#7c3aed" />
      <path d="M9 30 23 19l9 6 18-16" fill="none" stroke="#ec4899" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M44 8h7v7" fill="none" stroke="#ec4899" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  gear: (
    <svg viewBox="0 0 64 64">
      <Defs id="igr" a="#94a3b8" b="#475569" />
      <Shadow />
      <path d="M28 6h8l1.5 6.5 5 2 5.6-3.6 5.7 5.7-3.6 5.6 2 5 6.3 1.3v8l-6.3 1.5-2 5 3.6 5.6-5.7 5.7-5.6-3.6-5 2L36 58h-8l-1.5-6.3-5-2-5.6 3.6-5.7-5.7 3.6-5.6-2-5L6 36v-8l6.3-1.5 2-5-3.6-5.6 5.7-5.7 5.6 3.6 5-2z" fill="url(#igr)" />
      <circle cx="32" cy="32" r="9" fill="#f97316" /><circle cx="32" cy="32" r="4" fill="#fff" />
    </svg>
  ),
};

export function Shortcut({ name }) {
  return <span className="illus">{SHORTCUTS[name]}</span>;
}

// ---- Bannières
export function BannerArt({ name }) {
  if (name === 'pay') {
    return (
      <svg viewBox="0 0 140 110" className="banner-art">
        <ellipse cx="72" cy="102" rx="46" ry="5" fill="#000" opacity=".25" />
        <rect x="46" y="8" width="52" height="90" rx="12" fill="#1e1650" />
        <rect x="51" y="16" width="42" height="72" rx="6" fill="#fff" />
        <circle cx="72" cy="44" r="15" fill="#10b981" />
        <path d="M64 44l6 6 11-12" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="58" y="66" width="28" height="5" rx="2.5" fill="#c4b5fd" />
        <rect x="62" y="75" width="20" height="4" rx="2" fill="#e9d5ff" />
        <circle cx="26" cy="74" r="14" fill="#fbbf24" /><circle cx="26" cy="74" r="9" fill="#f59e0b" />
        <text x="26" y="78" textAnchor="middle" fontSize="11" fontWeight="900" fill="#fff">F</text>
        <circle cx="118" cy="30" r="10" fill="#1dc8f2" /><text x="118" y="34" textAnchor="middle" fontSize="10" fontWeight="900" fill="#fff">W</text>
        <circle cx="120" cy="62" r="10" fill="#ff7900" /><text x="120" y="65.5" textAnchor="middle" fontSize="8" fontWeight="900" fill="#fff">OM</text>
        <rect x="20" y="20" width="6" height="10" rx="2" fill="#ec4899" transform="rotate(25 23 25)" />
        <rect x="108" y="88" width="6" height="10" rx="2" fill="#22d3ee" transform="rotate(-30 111 93)" />
        <rect x="34" y="40" width="5" height="9" rx="2" fill="#a78bfa" transform="rotate(-20 36 44)" />
      </svg>
    );
  }
  if (name === 'chat') {
    return (
      <svg viewBox="0 0 140 110" className="banner-art">
        <ellipse cx="72" cy="102" rx="46" ry="5" fill="#000" opacity=".25" />
        <path d="M14 22a12 12 0 0 1 12-12h52a12 12 0 0 1 12 12v22a12 12 0 0 1-12 12H40l-16 12V55A12 12 0 0 1 14 44z" fill="#22c55e" />
        <rect x="26" y="22" width="46" height="5" rx="2.5" fill="#fff" />
        <rect x="26" y="33" width="32" height="5" rx="2.5" fill="#dcfce7" />
        <path d="M54 58a11 11 0 0 1 11-11h50a11 11 0 0 1 11 11v20a11 11 0 0 1-11 11h-6v12l-14-12H65a11 11 0 0 1-11-11z" fill="#fff" />
        <path d="M90 62c-3-4.6-10.6-2.4-8.8 3.4 1.2 3.5 8.8 9 8.8 9s7.6-5.5 8.8-9c1.8-5.8-5.8-8-8.8-3.4z" fill="#ec4899" />
        <circle cx="114" cy="16" r="12" fill="#7c3aed" /><text x="114" y="21" textAnchor="middle" fontSize="13" fontWeight="900" fill="#fff">3</text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 140 110" className="banner-art">
      <ellipse cx="70" cy="102" rx="50" ry="5" fill="#000" opacity=".25" />
      <path d="M100 10c-11 0-19 8-19 18 0 14 19 32 19 32s19-18 19-32c0-10-8-18-19-18z" fill="#ec4899" />
      <circle cx="100" cy="28" r="7" fill="#fff" />
      <rect x="20" y="52" width="44" height="26" rx="6" fill="#f97316" />
      <rect x="24" y="56" width="36" height="7" rx="3.5" fill="#fff" opacity=".45" />
      <path d="M64 60h18l14 14v10H64z" fill="#2563eb" />
      <path d="M68 64h12l9 10H68z" fill="#bfdbfe" />
      <circle cx="36" cy="88" r="11" fill="#1e1650" /><circle cx="36" cy="88" r="4.5" fill="#fff" />
      <circle cx="84" cy="88" r="11" fill="#1e1650" /><circle cx="84" cy="88" r="4.5" fill="#fff" />
      <path d="M8 62h8M4 70h10M8 78h6" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}
