/**
 * キーボード操作の一覧（「?」で開く。上部メニュー「サイト」からも開ける）。
 * ここに載せる操作は lib/keys.js（画面全体）、components/Tree.jsx（ツリー）、ContextMenu.jsx・TopMenu.jsx（メニュー）にある。
 */
import { Modal, Button, Checkbox } from './ui';
import { IS_MAC, useVimMode, setVimMode } from '../lib/keys';
import { isQuick } from '../lib/quick';
import { boot } from '../lib/api';

const { __ } = window.wp.i18n;

// キーの表記。macOS では Ctrl+S は ⌘S
const SAVE = IS_MAC ? ['⌘', 'S'] : ['Ctrl', 'S'];
const DELETE = IS_MAC ? [['Delete'], ['⌘', 'Backspace']] : [['Delete']];

/** 続けて押すキー（「g」のあとに「t」など）。キーの組み合わせ（+）と区別できるよう、この印を付けて渡す */
const seq = (...keys) => ({ seq: keys });

/** キーの組み合わせ（配列）を並べる。複数の書き方があるものは「/」で区切る。続けて押すものはキーを空白で区切る */
function Keys({ combos }) {
  return (
    <span className="wpem-keys__combo">
      {combos.map((combo, i) => (
        <span key={i} className="wpem-keys__alt">
          {i > 0 && <span className="wpem-keys__or">/</span>}
          {(combo.seq || combo).map((k, j) => (
            <span key={j}>
              {j > 0 && (combo.seq ? ' ' : '+')}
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
      <KeyTable rows={rows} />
    </section>
  );
}

function KeyTable({ rows }) {
  return (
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
  );
}

export default function KeyboardHelp({ onClose }) {
  const vim = useVimMode();
  const anywhere = [
    ...(isQuick
      ? []
      : [
          [[['/']], __('Move to the tree search box', 'wp-evo-manager')],
          [[seq('g', 't')], __('Move to the tree (opens the tree if it is hidden)', 'wp-evo-manager')],
        ]),
    [[seq('g', 'm')], __('Move to the heading of the main pane', 'wp-evo-manager')],
    ...(isQuick
      ? []
      : [
          [[seq('g', 'h')], __('Go to Home', 'wp-evo-manager')],
          ...(boot.user.caps.manage_options ? [[[seq('g', 's')], __('Go to the settings', 'wp-evo-manager')]] : []),
          [[seq('g', 'l')], __('Go to a list (choose the type with a number key)', 'wp-evo-manager')],
          [[seq('g', 'n')], __('Move to the top menu', 'wp-evo-manager')],
          [[seq('g', 'w')], __('Open the WordPress menu and move to its filter box', 'wp-evo-manager')],
          [[['c']], __('Create new content (of the type focused in the tree, otherwise the same as the “+” button)', 'wp-evo-manager')],
        ]),
    [[SAVE], __('Save (on screens that can be saved)', 'wp-evo-manager')],
    [[['Esc']], __('Close the dialog or menu, clear the selection, or stop choosing from the tree', 'wp-evo-manager')],
    [[['?']], __('Show this list', 'wp-evo-manager')],
  ];
  const tree = [
    [[['↑'], ['↓']], __('Move to the previous or next item', 'wp-evo-manager')],
    [[['→']], __('Expand the item, or move to its first child', 'wp-evo-manager')],
    [[['←']], __('Collapse the item, or move to its parent', 'wp-evo-manager')],
    [[['Home'], ['End']], __('Move to the first or last item', 'wp-evo-manager')],
    [[[__('Letters', 'wp-evo-manager')]], __('Move to the next item whose title starts with the typed letters (except “g” and “c”, which are shortcuts)', 'wp-evo-manager')],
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
  const vimRows = [
    [[['j'], ['k']], __('Move to the next or previous item (in the tree) or row (in a list). Elsewhere, the same as ↓ ↑ (scrolls the main pane)', 'wp-evo-manager')],
    [[['h'], ['l']], __('Collapse or expand the item (in the tree). Elsewhere, the same as ← →', 'wp-evo-manager')],
    [[seq('g', 'g'), ['G']], __('Move to the first or last item or row. Elsewhere, the same as Home End', 'wp-evo-manager')],
    [[['o']], __('Open the item or row', 'wp-evo-manager')],
    [[['x']], __('Select or deselect the item or row', 'wp-evo-manager')],
  ];
  return (
    <Modal
      title={__('Keyboard shortcuts', 'wp-evo-manager')}
      onClose={onClose}
      width={640}
      footer={
        // 最初のフォーカスは「閉じる」に置く（vim 風のキーの切り替えより先に。開いてすぐ Enter で閉じられるように）
        <Button variant="primary" onClick={onClose} data-autofocus="">
          {__('Close', 'wp-evo-manager')}
        </Button>
      }
    >
      <div className="wpem-keys">
        <Section title={__('Anywhere', 'wp-evo-manager')} rows={anywhere} />
        {!isQuick && <Section title={__('In the tree', 'wp-evo-manager')} rows={tree} />}
        {!isQuick && <Section title={__('In menus', 'wp-evo-manager')} rows={menus} />}
        {!isQuick && (
          <section className="wpem-keys__section">
            <h3>{__('Vim-style keys', 'wp-evo-manager')}</h3>
            <Checkbox checked={vim} onChange={setVimMode} label={__('Use vim-style keys (saved in this browser)', 'wp-evo-manager')} />
            {vim && (
              <>
                <KeyTable rows={vimRows} />
                <p className="wpem-keys__note">{__('While vim-style keys are on, typing letters in the tree does not move to items. Use “/” to search instead.', 'wp-evo-manager')}</p>
              </>
            )}
          </section>
        )}
        <p className="wpem-keys__note">
          {__('Keys shown with a space, such as “g t”, are pressed one after the other. The shortcuts without Ctrl do not work while you are typing in a field. Press Tab to leave the field first.', 'wp-evo-manager')}
        </p>
      </div>
    </Modal>
  );
}
