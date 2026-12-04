/**
 * 「g」「l」で開く、一覧へ移る種類を選ぶ小さな画面。数字のキーか、矢印キーと Enter で選ぶ。
 * 種類ごとにキーを割り当てない（種類が増えても、キーがほかのショートカットとぶつからないように。docs/PLAN.md）。
 */
import { Modal, Icon } from './ui';

const { useRef } = window.wp.element;
const { __, sprintf } = window.wp.i18n;

/* translators: %s: post type label */
const listLabel = (t) => sprintf(__('%s list', 'wp-evo-manager'), t.label);

/** 数字のキーで選べる数（1〜9） */
const MAX_NUMBERED = 9;

/**
 * @param {object} props
 * @param {object[]} props.types 種類（boot.postTypes）
 * @param {(type: object) => void} props.onPick 選んだとき
 * @param {() => void} props.onClose 閉じるとき（Esc・× ボタン）
 */
export default function ListPicker({ types, onPick, onClose }) {
  const listRef = useRef(null);
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= Math.min(types.length, MAX_NUMBERED)) {
      e.preventDefault();
      onPick(types[n - 1]);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...listRef.current.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  };
  return (
    <Modal title={__('Go to a list', 'wp-evo-manager')} onClose={onClose} width={360}>
      <ul className="wpem-list-picker" ref={listRef} onKeyDown={onKeyDown}>
        {types.map((t, i) => (
          <li key={t.name}>
            <button type="button" className="wpem-list-picker__item" data-autofocus={i === 0 ? '' : undefined} onClick={() => onPick(t)}>
              {i < MAX_NUMBERED ? <kbd>{i + 1}</kbd> : <span className="wpem-list-picker__nokey" />}
              <Icon name={t.icon || 'admin-page'} />
              <span>{listLabel(t)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
