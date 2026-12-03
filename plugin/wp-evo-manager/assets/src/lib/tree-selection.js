/**
 * ツリーの複数選択（components/tree/use-tree-selection.js の sel）の計算。状態を持たない。
 * window（wp.i18n・wpemBoot）にも触れないので、node だけで確かめられる（tests/unit/tree-selection.test.mjs）。
 *
 *   sel    … 選択中のノード（Map: id → ノード）。1 つの種類（投稿タイプ）の中だけ
 *   anchor … 範囲選択の起点 { id, type }。なければ null
 *   cache  … 読み込み済みの枝（lib/tree-cache.js）
 */
import { isUnder } from './tree-cache.js';

/** 選択中の種類（何も選んでいなければ null） */
export const selectionType = (sel) => (sel.size ? sel.values().next().value.type : null);

/**
 * 選択の切り替え（選んでいれば外し、選んでいなければ足す）。元の Map は書き換えない。
 * @param {Map} sel いまの選択
 * @param {object} node 切り替えるノード
 * @param {boolean} restart 選択をやり直すか（ほかの種類を選んでいたとき。そのノードだけの選択にする）
 * @returns {Map}
 */
export function toggleInSelection(sel, node, restart) {
  const next = new Map(restart ? [] : sel);
  if (next.has(node.id)) next.delete(node.id);
  else next.set(node.id, node);
  return next;
}

/**
 * 範囲選択: 起点からそのノードまでの、見えているノード（ゴミ箱のものは除く）。
 * @param {object[]} visible 見えているノード（その種類の、ツリーの上から順。tree-cache.js の orderedNodes）
 * @param {{id: number, type: string}|null} anchor 起点
 * @param {object} node 相手のノード
 * @returns {object[]|null} 起点がない・種類が違う・どちらかが見えていないときは null（範囲を作れない）
 */
export function rangeBetween(visible, anchor, node) {
  const from = anchor && anchor.type === node.type ? visible.findIndex((n) => n.id === anchor.id) : -1;
  const to = visible.findIndex((n) => n.id === node.id);
  if (from < 0 || to < 0) return null;
  return visible.slice(Math.min(from, to), Math.max(from, to) + 1).filter((n) => n.status !== 'trash');
}

/**
 * ノードを、ツリーの上から順に並べる。読み込み済みの枝にないものは、元の順のまま末尾へ。
 * @param {object[]} items 並べるノード
 * @param {object[]} ordered その種類の読み込み済みのノード（ツリーの上から順。orderedNodes）
 * @returns {object[]}
 */
export function sortByTreeOrder(items, ordered) {
  const order = new Map(ordered.map((n, i) => [n.id, i]));
  const at = (n) => (order.has(n.id) ? order.get(n.id) : Infinity);
  return [...items].sort((a, b) => at(a) - at(b));
}

/**
 * 祖先も選ばれているものを除く（移動は、いちばん上のものだけを対象にする。子は親に付いていく）。
 * ゴミ箱へ移すときは使わない（親と子の両方を移す。use-tree-selection.js の bulkTrash）。
 */
export function topMost(cache, type, items, sel) {
  return items.filter((item) => !isUnder(cache, type, item.parent, sel));
}

/**
 * 読み込み直したあとの選択。ツリーからなくなったもの・ゴミ箱へ移ったものは外し、残りは新しい内容（状態など）に差し替える。
 * @param {Map} sel いまの選択
 * @param {Map} live その種類の読み込み済みのノード（id → ノード。tree-cache.js の nodesOfType）
 * @returns {Map} 新しい選択。何も変わらなければ、渡された sel そのもの（状態を更新しないで済むように）
 */
export function syncSelection(sel, live) {
  let changed = false;
  const next = new Map();
  sel.forEach((n, id) => {
    const cur = live.get(id);
    if (cur && cur.status !== 'trash') next.set(id, cur);
    if (cur !== n) changed = true;
  });
  return changed ? next : sel;
}
