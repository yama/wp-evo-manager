/**
 * ツリーのキーボード操作とフォーカス（components/Tree.jsx のツリー・検索結果の一覧）。WAI-ARIA のツリービューにならう。
 *
 * Tab で入れるのは 1 項目だけ（roving tabindex）で、矢印キーで項目を移る。フォーカスは項目（li[role=treeitem]）に置き、
 * 中のボタンは Tab の順路から外す（マウスで押したときは、クリックのあとで項目へ移す）。
 *   ↑↓: 前後の項目（先頭の項目で ↑ は検索欄へ）/ →: 開く・最初の子へ / ←: 閉じる・親へ / Home・End / 文字: その文字で始まる項目へ /
 *   Enter: 開く / Space: 選択の切り替え / Shift+↑↓: 範囲選択 / Shift+F10・メニューキー: 右クリックメニュー / Delete: ゴミ箱へ
 * ここが持つのは「どのキーで何を頼むか」と「フォーカスをどこへ置くか」。開く・選ぶ・メニュー・ゴミ箱の中身は
 * Tree.jsx がコールバックで渡す（選択・右クリックメニュー・値を選ぶモードの中身をここは知らない）。
 * 見えている項目の並び・Tab で入る項目・文字の入力で移る先の計算は lib/tree-keyboard.js の、状態を持たない関数。
 */
import { resolveActiveKey, typeAheadMatch } from '../../lib/tree-keyboard';
import { isShortcutKey, useVimMode, hasPendingKeys } from '../../lib/keys';

const { useState, useLayoutEffect, useRef } = window.wp.element;

/** 文字の入力で項目を探すとき、続けて打った文字をひとまとまりとして扱う時間 */
const TYPE_AHEAD_MS = 700;

/** vim 風のキー（設定でオンのとき）と、同じ動きをするキー。g g（最初の項目へ）は続けて押すので lib/keys.js のショートカットで受ける */
const VIM_TREE_KEYS = { j: 'ArrowDown', k: 'ArrowUp', h: 'ArrowLeft', l: 'ArrowRight', G: 'End', o: 'Enter', x: ' ' };

/**
 * その項目へフォーカスを移す（li は子の一覧も含むので、スクロールは行だけを見える位置へ）。
 * フックの外（ツリーへフォーカスを移すショートカット・値を選ぶモード）からも、ref だけで呼べる。
 * @param {Element|null} treeEl ツリー（ul[role=tree]）
 * @param {string|null} key 項目のキー
 */
export function focusTreeItem(treeEl, key) {
  const el = key && treeEl && [...treeEl.querySelectorAll('[role="treeitem"]')].find((x) => x.dataset.key === key);
  if (!el) return;
  el.focus({ preventScroll: true });
  const row = el.querySelector('.wpem-node');
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
}

/** 行の中のボタンにフォーカスがあれば、その項目（li）を返す */
const itemOfButton = (el) => (el && el.matches && el.matches('.wpem-node__label, .wpem-node__toggle') ? el.closest('[role="treeitem"]') : null);

/**
 * @param {object} deps
 * @param {{current: Element|null}} deps.treeRef ツリー（ul）の ref。Tree.jsx が持つ（フックより前のエフェクトも使うため）。treeProps で ul に付ける
 * @param {{current: string|null}} deps.activeKeyRef Tab で入る項目のキーを書き込む ref。Tree.jsx が持つ（同上）。描画のたびにここが更新する
 * @param {object[]} deps.visible 見えている項目（lib/tree-keyboard.js の visibleItems）
 * @param {boolean} deps.searching 検索結果を表示しているか
 * @param {object} deps.cache 読み込み済みの枝（閉じた枝に隠れた項目の、見えている祖先を探す）
 * @param {Set<string>} deps.expanded 開いている枝のキー（→ ← で開閉するかを決める）
 * @param {string|null} deps.currentKey 右ペインで開いているコンテンツのキー（最初に Tab で入る項目）
 * @param {boolean} deps.picking 値を選ぶモードか（その間は Space・Shift+↑↓ で選択しない）
 * @param {boolean} deps.menuOpen 右クリックメニューが開いているか（開いている間は、contextmenu で開き直さない）
 * @param {(type: string, id: number) => void} deps.toggle 枝の開閉（→ ←）
 * @param {(item: object) => void} deps.onActivate Enter（クリックと同じ）
 * @param {(node: object) => void} deps.onToggleSelect Space
 * @param {(from: object, to: object) => void} deps.onExtendSelection Shift+↑↓（いまのノードから、移る先のノードまで）
 * @param {(item: object) => void} deps.onDelete Delete・Cmd+Backspace
 * @param {(item: object, li: Element) => void} deps.onMenu Shift+F10・メニューキー（li はその項目の要素。メニューを出す位置に使う）
 * @param {() => void} deps.onExitTop 先頭の項目で ↑（検索欄へ戻る。検索欄の ↓ で先頭の項目へ移るのと対になる）
 * @returns {{ treeProps: object, itemProps: (key: string) => object }}
 *   treeProps … ツリー・検索結果の ul[role=tree] に付ける（ref と、キー・クリック・フォーカス・contextmenu のイベント）
 *   itemProps … 項目（li[role=treeitem]）に付ける（data-key と tabIndex。Tab で入れるのは 1 つだけ）
 */
export function useTreeKeyboard({
  treeRef,
  activeKeyRef,
  visible,
  searching,
  cache,
  expanded,
  currentKey,
  picking,
  menuOpen,
  toggle,
  onActivate,
  onToggleSelect,
  onExtendSelection,
  onDelete,
  onMenu,
  onExitTop,
}) {
  // Tab で入る項目（枝のキーと同じ「種類:ID」。見出しは ID が 0）
  const [focusKey, setFocusKey] = useState(null);
  const treeFocusRef = useRef(false); // フォーカスがツリーの中にあるか（項目が消えたときに、代わりの項目へ移すため）
  const prevVisibleRef = useRef({ results: false, keys: [] });
  const typeRef = useRef({ buf: '', timer: 0 });
  const vim = useVimMode();

  const visibleKeys = visible.map((v) => v.key);
  // 覚えている項目が見えなくなっていたら、代わりを決める（lib/tree-keyboard.js の resolveActiveKey）
  const activeKey = resolveActiveKey({ focusKey, visibleKeys, prev: prevVisibleRef.current, searching, cache, currentKey });
  activeKeyRef.current = activeKey;

  const focusDom = (key) => focusTreeItem(treeRef.current, key);
  const focusItem = (key) => {
    setFocusKey(key);
    focusDom(key);
  };

  // 依存の配列なし: 描画のたびに、見えていた項目を覚え直す（次の描画で「なくなった項目と同じ位置」を求めるのに使う）
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 依存の配列はわざと書かない（描画のたびに覚え直す）。setFocusKey は activeKey と違うときだけ呼ぶので、繰り返さない
  useLayoutEffect(() => {
    prevVisibleRef.current = { results: searching, keys: visibleKeys };
    if (activeKey !== focusKey) setFocusKey(activeKey);
    // フォーカスのあった項目がなくなった・閉じた枝に隠れたら、代わりの項目へ移す（フォーカスが行き場をなくさないように）
    if (!treeFocusRef.current || !activeKey) return;
    const a = document.activeElement;
    const inTree = a && treeRef.current && treeRef.current.contains(a);
    const gone = !a || a === document.body || (inTree && a.matches('[role="treeitem"]') && !visibleKeys.includes(a.dataset.key));
    if (gone) focusDom(activeKey);
  });

  const onTreeFocus = (e) => {
    treeFocusRef.current = true;
    const li = e.target.closest('[role="treeitem"]');
    if (!li) return;
    // 中のボタンをマウスで押したときも、Tab で入る項目はその項目にする
    if (e.target !== li && !e.target.matches('.wpem-node__label, .wpem-node__toggle')) return;
    if (li.dataset.key !== focusKey) setFocusKey(li.dataset.key);
  };
  // 中のボタンをクリックしたあとは、項目へフォーカスを移す（続けて矢印キーなどで操作できる）。
  // 押した時点（mousedown）で移すと、ブラウザがドラッグを始めなくなるので、クリックが済んでから移す
  const onTreeClick = (e) => {
    const li = itemOfButton(e.target.closest('button'));
    if (li && li.isConnected && treeRef.current && treeRef.current.contains(document.activeElement)) li.focus({ preventScroll: true });
  };
  const onTreeBlur = (e) => {
    // ツリーの外へ移った（Tab・クリック）ときだけ「ツリーの外」とする。項目が消えてフォーカスを失ったときは、代わりの項目へ移す
    const to = e.relatedTarget;
    if (to ? !e.currentTarget.contains(to) : e.target.isConnected && document.activeElement !== e.target) treeFocusRef.current = false;
  };

  /** 文字の入力: その文字（続けて打った文字）で始まる次の項目へ。同じ文字の連打は、その文字で始まる項目を順に巡る */
  const typeAhead = (ch, idx) => {
    const ta = typeRef.current;
    window.clearTimeout(ta.timer);
    ta.buf += ch.toLocaleLowerCase();
    ta.timer = window.setTimeout(() => {
      ta.buf = '';
    }, TYPE_AHEAD_MS);
    const key = typeAheadMatch(visible, ta.buf, idx);
    if (key) focusItem(key);
  };

  const onTreeKeyDown = (e) => {
    let li = e.target;
    if (e.isComposing || !li.matches) return;
    // 行の中のボタンにフォーカスが残っているとき（ドラッグしたあとなど）は、項目へ移してから受ける
    const owner = itemOfButton(li);
    if (owner) {
      owner.focus({ preventScroll: true });
      li = owner;
    }
    if (!li.matches('[role="treeitem"]')) return;
    const idx = visibleKeys.indexOf(li.dataset.key);
    if (idx < 0) return;
    const item = visible[idx];
    const { node, t } = item;
    const mod = e.ctrlKey || e.metaKey || e.altKey;
    // macOS のノート型には Delete キーがないので、Cmd+Backspace（Finder と同じ）でも受ける
    if ((e.key === 'Delete' && !mod && !e.shiftKey) || (e.key === 'Backspace' && e.metaKey && !e.ctrlKey && !e.altKey)) {
      e.preventDefault();
      onDelete(item);
      return;
    }
    if ((e.key === 'F10' && e.shiftKey && !mod) || e.key === 'ContextMenu') {
      e.preventDefault();
      onMenu(item, li);
      return;
    }
    if (mod) return;
    const isOpen = item.expandable && expanded.has(item.key);
    // g のあとのキー（g l など）は、vim 風のキーとして受けない
    const key = (vim && !hasPendingKeys() && VIM_TREE_KEYS[e.key]) || e.key;
    switch (key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        const next = visible[idx + (key === 'ArrowDown' ? 1 : -1)];
        if (!next && key === 'ArrowUp' && !e.shiftKey) onExitTop();
        if (!next) return;
        if (e.shiftKey && !picking && item.kind === 'node' && next.kind === 'node' && next.t === t) onExtendSelection(node, next.node);
        focusItem(next.key);
        return;
      }
      case 'ArrowRight':
        e.preventDefault();
        if (!item.expandable) return;
        if (!isOpen) toggle(t.name, node ? node.id : 0);
        else if (visible[idx + 1] && visible[idx + 1].parentKey === item.key) focusItem(visible[idx + 1].key);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        if (isOpen) toggle(t.name, node ? node.id : 0);
        else if (item.parentKey) focusItem(item.parentKey);
        return;
      case 'Home':
        e.preventDefault();
        focusItem(visibleKeys[0]);
        return;
      case 'End':
        e.preventDefault();
        focusItem(visibleKeys[visibleKeys.length - 1]);
        return;
      case 'Enter':
        e.preventDefault();
        onActivate(item);
        return;
      case ' ':
        e.preventDefault();
        if (item.kind === 'node' && !picking) onToggleSelect(node);
        return;
      default:
    }
    // 画面全体のショートカットのキー（「/」「?」「c」、「g」とその続き）は、そちら（lib/keys.js）に任せる。
    // vim 風のキーがオンの間は、文字で項目へ移るのをやめる（j・k などとぶつかるため）
    if (e.key.length === 1 && !vim && !isShortcutKey(e)) {
      e.preventDefault();
      typeAhead(e.key, idx);
    }
  };

  // メニューキー・Shift+F10 を離したときにブラウザが出す右クリックメニューを止め、自前のメニューを出す
  const onTreeContextMenu = (e) => {
    const li = e.target;
    if (!li.matches || !li.matches('[role="treeitem"]')) return;
    e.preventDefault();
    const item = visible.find((v) => v.key === li.dataset.key);
    if (item && !menuOpen) onMenu(item, li);
  };

  const treeProps = { ref: treeRef, onKeyDown: onTreeKeyDown, onClick: onTreeClick, onFocus: onTreeFocus, onBlur: onTreeBlur, onContextMenu: onTreeContextMenu };
  /** 項目（li[role=treeitem]）に共通の属性。Tab で入れるのは 1 つだけ */
  const itemProps = (key) => ({ 'data-key': key, tabIndex: key === activeKey ? 0 : -1 });

  return { treeProps, itemProps };
}
