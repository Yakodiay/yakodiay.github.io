import { LANGS, lang, setLang } from '../lib/i18n.js';
import { Icon } from './ui.jsx';

/** Choix de la langue de l'application. */
export function LangPicker({ light }) {
  return (
    <label className={'lang-picker' + (light ? ' light' : '')} data-notr>
      <Icon name="globe" size={16} />
      <select value={lang()} onChange={(e) => setLang(e.target.value)} aria-label="Langue / Language">
        {LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
    </label>
  );
}
