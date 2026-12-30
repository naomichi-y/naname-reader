import { useEffect } from 'react';
import { t } from './i18n.js';
import { useModal } from './ui.jsx';

// When a key is added to or removed from the key handler of App.jsx, change this list and "Keyboard shortcuts" in docs/*/articles.md too
const SHORTCUTS = [
  { keys: ['j'], id: 'next', text: () => t('shortcuts.next') },
  { keys: ['k'], id: 'previous', text: () => t('shortcuts.previous') },
  { keys: ['v'], id: 'open_original', text: () => t('shortcuts.open_original') },
  { keys: ['m'], id: 'toggle_read', text: () => t('shortcuts.toggle_read') },
  { keys: ['b'], id: 'toggle_bookmark', text: () => t('shortcuts.toggle_bookmark') },
  { keys: ['Alt', '↑ / ↓'], id: 'reorder', text: () => t('shortcuts.reorder') },
  { keys: ['?'], id: 'show', text: () => t('shortcuts.show') },
];

export function ShortcutsDialog({ onClose }) {
  const modal = useModal();

  // The dialog has no entry in the history: Back and Forward change the screen behind it, so it closes
  useEffect(() => {
    window.addEventListener('popstate', onClose);
    return () => window.removeEventListener('popstate', onClose);
  }, [onClose]);

  return (
    <dialog className="dialog shortcuts" onClose={onClose} aria-labelledby="shortcuts-title" {...modal}>
      <h2 id="shortcuts-title">{t('shortcuts.title')}</h2>
      <p className="hint">{t('shortcuts.note')}</p>
      <table>
        <tbody>
          {SHORTCUTS.map(({ keys, id, text }) => (
            <tr key={id}>
              <th scope="row">
                {keys.map((key, i) => (
                  <span key={key}>
                    {i > 0 && ' + '}
                    <kbd>{key}</kbd>
                  </span>
                ))}
              </th>
              <td>{text()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="dialog-actions">
        <button type="button" className="primary" onClick={onClose} autoFocus>
          {t('common.close')}
        </button>
      </div>
    </dialog>
  );
}
