/**
 * キーボード操作の一覧（「?」で開く。上部メニュー「サイト」からも開ける）。
 * ここに載せる操作は lib/keys.js（画面全体）、components/Tree.jsx（ツリー）、ContextMenu.jsx・TopMenu.jsx（メニュー）にある。
 */
import { Modal, Button } from './ui';
import { IS_MAC } from '../lib/keys';
import { isQuick } from '../lib/quick';

const { __ } = window.wp.i18n;

// キーの表記。macOS では Alt は Option、Ctrl+S は ⌘S
const ALT = IS_MAC ? 'Option' : 'Alt';
const SAVE = IS_MAC ? ['⌘', 'S'] : ['Ctrl', 'S'];
const DELETE = IS_MAC ? [['Delete'], ['⌘', 'Backspace']] : [['Delete']];

/** キーの組み合わせ（配列）を並べる。複数の書き方があるものは「/」で区切る */
function Keys({ combos }) {
  return (
    <span className="wpem-keys__combo">
      {combos.map((combo, i) => (
        <span key={i} className="wpem-keys__alt">
          {i > 0 && <span className="wpem-keys__or">/</span>}
          {combo.map((k, j) => (
            <span key={j}>
              {j > 0 && '+'}
              <kbd>{k}</kbd>
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

function Section({ title, rows }) {
  return (
    <section className="wpem-keys__section">
      <h3>{title}</h3>
      <table className="wpem-keys__table">
        <tbody>
          {rows.map(([combos, text], i) => (
            <tr key={i}>
              <th scope="row">
                <Keys combos={combos} />
              </th>
              <td>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function KeyboardHelp({ onClose }) {
  const anywhere = [
    ...(isQuick
      ? []
      : [
          [[['/']], __('Move to the tree search box', 'wp-evo-manager')],
          [[[ALT, 'T']], __('Move to the tree (opens the tree if it is hidden)', 'wp-evo-manager')],
        ]),
    [[[ALT, 'M']], __('Move to the heading of the main pane', 'wp-evo-manager')],
    ...(isQuick ? [] : [[[[ALT, 'N']], __('Create new content (of the type focused in the tree, otherwise the same as the “+” button)', 'wp-evo-manager')]]),
    [[SAVE], __('Save (on screens that can be saved)', 'wp-evo-manager')],
    [[['Esc']], __('Close the dialog or menu, clear the selection, or stop choosing from the tree', 'wp-evo-manager')],
    [[['?']], __('Show this list', 'wp-evo-manager')],
  ];
  const tree = [
    [[['↑'], ['↓']], __('Move to the previous or next item', 'wp-evo-manager')],
    [[['→']], __('Expand the item, or move to its first child', 'wp-evo-manager')],
    [[['←']], __('Collapse the item, or move to its parent', 'wp-evo-manager')],
    [[['Home'], ['End']], __('Move to the first or last item', 'wp-evo-manager')],
    [[[__('Letters', 'wp-evo-manager')]], __('Move to the next item whose title starts with the typed letters', 'wp-evo-manager')],
    [[['Enter']], __('Open the item (while choosing from the tree: choose it)', 'wp-evo-manager')],
    [[['Space']], __('Select or deselect the item', 'wp-evo-manager')],
    [[['Shift', '↑'], ['Shift', '↓']], __('Extend the selection', 'wp-evo-manager')],
    [[['Shift', 'F10'], [__('Menu key', 'wp-evo-manager')]], __('Open the context menu of the item', 'wp-evo-manager')],
    [DELETE, __('Move to trash (with a confirmation and undo). When the item is part of a selection, the whole selection', 'wp-evo-manager')],
  ];
  const menus = [
    [[['Enter'], ['Space'], ['↓']], __('Open the menu and move to its first item', 'wp-evo-manager')],
    [[['↑'], ['↓']], __('Move between the items', 'wp-evo-manager')],
    [[['←'], ['→']], __('Move to the next menu (top menu)', 'wp-evo-manager')],
    [[['Esc']], __('Close the menu and return to where you were', 'wp-evo-manager')],
  ];
  return (
    <Modal title={__('Keyboard shortcuts', 'wp-evo-manager')} onClose={onClose} width={640} footer={<Button variant="primary" onClick={onClose}>{__('Close', 'wp-evo-manager')}</Button>}>
      <div className="wpem-keys">
        <Section title={__('Anywhere', 'wp-evo-manager')} rows={anywhere} />
        {!isQuick && <Section title={__('In the tree', 'wp-evo-manager')} rows={tree} />}
        {!isQuick && <Section title={__('In menus', 'wp-evo-manager')} rows={menus} />}
        <p className="wpem-keys__note">
          {IS_MAC
            ? __('“/”, “?” and the Option shortcuts do not work while you are typing in a field (Option+letter types a character on macOS). Press Tab to leave the field first.', 'wp-evo-manager')
            : __('“/” and “?” do not work while you are typing in a field. The Alt shortcuts work there too, except inside the rich text editor.', 'wp-evo-manager')}
        </p>
      </div>
    </Modal>
  );
}
