/**
 * ツリーの外の vim 風のキー（設定でオンのときだけ。lib/keys.js の useVimMode）。ツリーの中は tree/use-tree-keyboard.js が受ける。
 *
 * 一覧（右ペインの表）の行: j・k: 次・前の行へ / g g・G: 最初・最後の行へ / o: 行を開く / x: 行の選択の切り替え
 *   一覧の画面ごとに作らず、右ペインの表（.wpem-table）の行をたどる（コンテンツ・ユーザー・プラグインなど、どの一覧でも同じに動くように）。
 *   フォーカスがツリーにあるときは受けない（false を返し、ツリーの側の処理に回す）。
 * それ以外（一覧のない画面・メニュー・小さな画面）: h・j・k・l を ←・↓・↑・→、g g を Home、G を End として、フォーカスのある場所へ渡す。
 *   矢印キーを受ける部品（上部メニュー・右クリックメニュー・種類の選択など）は、そのまま矢印キーとして動く。
 *   どれも受けなければ、右ペイン（モーダルの中ならモーダルの本文）をスクロールする
 *   （ブラウザの矢印キーのスクロールの代わり。作ったキーの出来事ではスクロールしないため）。
 */
import { useShortcut, isTypingTarget, hasPendingKeys, cancelPendingKeys } from '../lib/keys';
import { SEQUENCE_TIMEOUT_MS } from '../lib/key-sequence';

const { useEffect } = window.wp.element;

/** h・j・k・l の代わりにする矢印キーと、どれも受けなかったときのスクロールの向き */
const VIM_ARROWS = {
  h: { key: 'ArrowLeft', left: -1, top: 0 },
  j: { key: 'ArrowDown', left: 0, top: 1 },
  k: { key: 'ArrowUp', left: 0, top: -1 },
  l: { key: 'ArrowRight', left: 1, top: 0 },
};
/** 1 回のスクロールの量（px。ブラウザの矢印キーと同じくらい） */
const SCROLL_STEP = 40;

/** 右ペインの表の、見えている行（「項目がありません」のような 1 列だけの行は除く） */
function listRows() {
  const main = document.getElementById('wpem-main');
  if (!main) return [];
  return [...main.querySelectorAll('table.wpem-table > tbody > tr')].filter((tr) => tr.offsetParent !== null && !tr.querySelector(':scope > td[colspan]'));
}

/** いまフォーカスがある行（なければ null） */
function currentRow(rows) {
  const a = document.activeElement;
  const tr = a && a.closest && a.closest('tr');
  return tr && rows.includes(tr) ? tr : null;
}

function inTree() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest('.wpem-tree-pane'));
}

function focusRow(tr) {
  if (!tr.hasAttribute('tabindex')) tr.setAttribute('tabindex', '-1');
  tr.focus({ preventScroll: true });
  tr.scrollIntoView({ block: 'nearest' });
}

/** 行を移る。行がない・ツリーにフォーカスがあるときは false（ほかの処理に回す） */
function moveRow(pick) {
  if (inTree()) return false;
  const rows = listRows();
  if (!rows.length) return false;
  const cur = currentRow(rows);
  focusRow(pick(rows, cur ? rows.indexOf(cur) : -1));
  return true;
}

/** フォーカスのある行の中の要素を押す（x: 選択のチェックボックス） */
function pressInRow(selector) {
  if (inTree()) return false;
  const row = currentRow(listRows());
  const el = row && row.querySelector(selector);
  if (!el) return false;
  el.click();
  return true;
}

/**
 * フォーカスのある行を開く。行のクリックで開く一覧（.wpem-row-link。lib/app-context.js の rowLinkProps）だけ。
 * 行の中のリンクは押さない（プラグインの一覧には、プラグインが足した操作のリンクも並ぶため）
 */
function openRow() {
  if (inTree()) return false;
  const row = currentRow(listRows());
  if (!row || !row.classList.contains('wpem-row-link')) return false;
  // 行のクリックは、文字を選んでいる間は開かない（選ぶためのドラッグで開かないように）。キーで開くときは選択を外してから
  const sel = window.getSelection && window.getSelection();
  if (sel) sel.removeAllRanges();
  row.click();
  return true;
}

let lastG = 0; // 一覧・ツリーの外で「g」を押した時刻（g g を見分ける。0 は押していない）

/**
 * キーの出来事を作って、フォーカスのある場所へ渡す。どれも受けなければ（preventDefault されなければ）scroll を呼ぶ
 * （作った出来事では、ブラウザはスクロールなどの標準の動きをしないため）。
 */
function sendKey(target, key, scroll) {
  const ev = new window.KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true });
  if (target.dispatchEvent(ev)) scroll();
}

/**
 * ツリーと一覧の行の外で、vim 風のキーを受ける（document の捕捉の段階で受け、元のキーは止める。
 * 止めないと、開いているメニューが「ショートカットのキーが押された」として閉じてしまう）。
 *   h・j・k・l → ←・↓・↑・→ / g g → Home / G → End
 */
function sendVimKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
  const isG = e.key === 'g';
  const secondG = isG && lastG > 0 && Date.now() - lastG <= SEQUENCE_TIMEOUT_MS;
  // 「g」以外のキーを押したら、g g の始まりを忘れる（「g」「x」「g」は g g にしない）
  if (!['Shift', 'CapsLock'].includes(e.key)) lastG = isG && !secondG ? Date.now() : 0;
  const map = VIM_ARROWS[e.key];
  if (!map && !secondG && e.key !== 'G') return;
  // g のあとのキー（g h・g l など）は、ショートカットに任せる（g g の 2 つ目だけは、ここで受ける）
  if (!secondG && hasPendingKeys()) return;
  const target = document.activeElement || document.body;
  if (isTypingTarget(target)) return;
  // ツリーの項目は、ツリーが自分で受ける（j・k のほかに o・x・G・g g も）
  if (target.closest && target.closest('[role="tree"]')) return;
  const main = document.getElementById('wpem-main');
  // モーダルの中では、モーダルの本文をスクロールする（モーダルは右ペインの中にも出るので、後ろの画面を動かさないように）
  const modal = target.closest && target.closest('.wpem-modal');
  const inMainPane = !modal && (target === document.body || !!(main && main.contains(target)));
  // 一覧の j・k・g g・G は行の移動（ショートカットの rowDown・rowUp・first・last に任せる）
  if (e.key !== 'h' && e.key !== 'l' && inMainPane && listRows().length) return;
  const scroller = modal ? modal.querySelector('.wpem-modal__body') : inMainPane && main;
  e.preventDefault();
  e.stopPropagation();
  if (secondG) {
    cancelPendingKeys(); // 1 つ目の「g」で始まった、ショートカットの続きを待つのをやめる
    sendKey(target, 'Home', () => scroller && scroller.scrollTo({ top: 0 }));
  } else if (e.key === 'G') {
    sendKey(target, 'End', () => scroller && scroller.scrollTo({ top: scroller.scrollHeight }));
  } else {
    sendKey(target, map.key, () => scroller && scroller.scrollBy({ left: map.left * SCROLL_STEP, top: map.top * SCROLL_STEP }));
  }
}

/** @param {boolean} active vim 風のキーがオンか */
export function useVimKeys(active) {
  useEffect(() => {
    if (!active) return undefined;
    document.addEventListener('keydown', sendVimKey, true);
    return () => document.removeEventListener('keydown', sendVimKey, true);
  }, [active]);
  // 行にフォーカスがなければ、j も k も最初の行から始める
  useShortcut('rowDown', () => moveRow((rows, i) => rows[i < 0 ? 0 : Math.min(i + 1, rows.length - 1)]), active);
  useShortcut('rowUp', () => moveRow((rows, i) => rows[i < 0 ? 0 : Math.max(i - 1, 0)]), active);
  useShortcut('first', () => moveRow((rows) => rows[0]), active);
  useShortcut('last', () => moveRow((rows) => rows[rows.length - 1]), active);
  useShortcut('rowOpen', openRow, active);
  useShortcut('rowToggle', () => pressInRow('.wpem-col-check input[type="checkbox"]:not(:disabled)'), active);
}
