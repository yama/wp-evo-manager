/**
 * ツリーのドラッグ＆ドロップ（components/Tree.jsx の項目・見出しの行）の状態と、落としたときの移動。
 *
 * ノードの上部 1/4 = 前へ、下部 1/4 = 後へ、中央 = 子として末尾へ。見出しの上 = ルート直下へ。同じ種類の中だけ。
 * 落とす先の計算は lib/tree-dnd.js の、状態を持たない関数。移動と「元に戻す」は lib/content-actions.js の moveWithUndo。
 * 行の描画（draggable にするか・落とす先の印のクラス）は Tree.jsx が持ち、ここが返す drop・isDragging を読む。
 */
import { moveWithUndo } from '../../lib/content-actions';
import { keyOf } from '../../lib/tree-cache';
import { dropPosition, canDropOnNode, canDropOnRoot, dropParent, parentsToRefresh } from '../../lib/tree-dnd';

const { useState, useRef } = window.wp.element;

/**
 * @param {object} deps ツリーが持つもの（どれも Tree.jsx の中の、枝の読み込み・開閉と共有する）
 * @param {object} deps.app useApp() の値（moveWithUndo へ渡す）
 * @param {{current: object}} deps.cacheRef 読み込み済みの枝の ref。移動が済んだあと（非同期）に最新の枝を見るので、値ではなく ref で受け取る
 * @param {(type: string, parent: number) => Promise} deps.load 枝の読み込み
 * @param {(key: string, on: boolean) => void} deps.setExpand 枝の開閉
 * @param {(type: string, parents: number[]) => void} deps.refreshParents 枝の読み込み直し（重なりは呼ばれる側が除く）
 * @returns {{
 *   drop: {id: number, type: string, pos: 'before'|'after'|'inside'}|null,
 *   isDragging: (node: object) => boolean,
 *   nodeDragProps: (node: object) => object,
 *   rootDragProps: (t: object) => object,
 * }}
 *   drop          … 落とす先の候補（行に is-drop-* の印を出す）。なければ null
 *   isDragging    … そのノードをつかんでいるか（描画のときの値。行に is-dragging の印を出す）
 *   nodeDragProps … ノードの行に付けるイベント（onDragStart・onDragEnd・onDragOver・onDragLeave・onDrop）
 *   rootDragProps … 見出しの行に付けるイベント（onDragOver・onDragLeave・onDrop）
 */
export function useTreeDnd({ app, cacheRef, load, setExpand, refreshParents }) {
  const [drop, setDrop] = useState(null);
  // つかんでいるノード。dragover のたびに読むので、描画を待たない ref に持つ
  const dragRef = useRef(null);

  const onDragStart = (e, node) => {
    dragRef.current = node;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(node.id));
  };
  const onDragEnd = () => {
    dragRef.current = null;
    setDrop(null);
  };
  const onDragOver = (e, node) => {
    if (!canDropOnNode(dragRef.current, node)) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = dropPosition((e.clientY - rect.top) / rect.height, node.status === 'trash');
    if (!drop || drop.id !== node.id || drop.pos !== pos) setDrop({ id: node.id, type: node.type, pos });
  };
  const onRootDragOver = (e, t) => {
    if (!canDropOnRoot(dragRef.current, t)) return;
    e.preventDefault();
    if (!drop || drop.id !== 0 || drop.type !== t.name) setDrop({ id: 0, type: t.name, pos: 'inside' });
  };
  const doDrop = async (e, target) => {
    e.preventDefault();
    const src = dragRef.current;
    const d = drop;
    // 先に片付ける（移動の応答を待つ間、落とす先の印を残さない）
    onDragEnd();
    if (!src || !d) return;
    const newParent = dropParent(d, target);
    // 移動元・移動先の親と、子の数が変わる祖父母を再読み込みする（移したあとと、元に戻したあと）。
    // 祖父母は、移した直後の枝から 1 度だけ求め、元に戻すときも同じものを使う
    let parents;
    const refreshMoved = () => {
      if (!parents) parents = parentsToRefresh(cacheRef.current, src.type, src.parent, newParent);
      refreshParents(src.type, parents);
    };
    // 編集画面で開いているコンテンツ（移したもの・並び順が振り直された兄弟）への追従は moveWithUndo が知らせる
    const moved = await moveWithUndo(app, src, { target: d.id, position: d.pos }, { onMoved: refreshMoved });
    if (moved && d.pos === 'inside' && d.id) {
      // 子にした場合は移動先を展開して子を読み込む
      setExpand(keyOf(src.type, d.id), true);
      load(src.type, d.id);
    }
  };

  const isDragging = (node) => !!dragRef.current && dragRef.current.id === node.id;
  const nodeDragProps = (node) => ({
    onDragStart: (e) => onDragStart(e, node),
    onDragEnd,
    onDragOver: (e) => onDragOver(e, node),
    onDragLeave: () => drop && drop.id === node.id && setDrop(null),
    onDrop: (e) => doDrop(e, node),
  });
  const rootDragProps = (t) => ({
    onDragOver: (e) => onRootDragOver(e, t),
    onDragLeave: () => drop && drop.id === 0 && setDrop(null),
    onDrop: (e) => doDrop(e, { id: 0, parent: 0 }),
  });

  return { drop, isDragging, nodeDragProps, rootDragProps };
}
