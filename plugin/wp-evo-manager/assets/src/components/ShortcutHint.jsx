/**
 * 「g」を押して続きを待っている間の案内（画面の下に「g …」と、続けて押せるキーを出す）。
 * 待つ時間とキーの判定は lib/keys.js・lib/key-sequence.js。ここは表示だけ。
 */
import { SHORTCUTS, usePendingKeys, hasShortcut } from '../lib/keys';
import { sequenceCandidates } from '../lib/key-sequence';

const { __ } = window.wp.i18n;

/** 案内に出す、ショートカットの短い名前（キーボード操作の一覧の説明より短く） */
function shortcutLabel(name) {
  switch (name) {
    case 'tree':
      return __('Tree', 'wp-evo-manager');
    case 'main':
      return __('Main pane', 'wp-evo-manager');
    case 'home':
      return __('Home', 'wp-evo-manager');
    case 'settings':
      return __('Settings', 'wp-evo-manager');
    case 'list':
      return __('Lists', 'wp-evo-manager');
    case 'menu':
      return __('Top menu', 'wp-evo-manager');
    case 'wpMenu':
      return __('WordPress menu', 'wp-evo-manager');
    case 'first':
      return __('First item', 'wp-evo-manager');
    default:
      return name;
  }
}

export default function ShortcutHint() {
  const pending = usePendingKeys();
  if (!pending.length) return null;
  const next = sequenceCandidates(SHORTCUTS, pending).filter((s) => hasShortcut(s.name));
  return (
    <div className="wpem-shortcut-hint" role="status">
      <kbd>{pending.join(' ')}</kbd>
      <span className="wpem-shortcut-hint__wait">…</span>
      {next.map((s) => (
        <span key={s.name} className="wpem-shortcut-hint__item">
          <kbd>{s.keys[pending.length]}</kbd> {shortcutLabel(s.name)}
        </span>
      ))}
    </div>
  );
}
