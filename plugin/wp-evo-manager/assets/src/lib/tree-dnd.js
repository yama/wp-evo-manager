/**
 * ツリーのドラッグ＆ドロップ（components/tree/use-tree-dnd.js）の、落とす先の計算。状態を持たない。
 * window（wp.i18n・wpemBoot）にも DOM にも触れないので、node だけで確かめられる（tests/unit/tree-dnd.test.mjs）。
 *
 *   src  … つかんでいるノード（ツリーのノード。id・type・parent を使う）。つかんでいなければ null
 *   drop … 落とす先の候補 { id, type, pos }。id は相手のノードの ID（見出しは 0）、
 *          pos は 'before'（前へ）・'after'（後へ）・'inside'（子として末尾へ）
 */
import { parentOf } from './tree-cache.js';

/** 行の上端・下端からこの割合までは「前へ」「後へ」、その間は「子として」 */
export const DROP_EDGE = 0.25;

/**
 * 行の中の縦の位置から、落とす位置を決める。
 * ゴミ箱のノードは子を持たせられないので、上半分 = 前へ、下半分 = 後へ。
 * @param {number} y 行の上端を 0、下端を 1 とした位置
 * @param {boolean} trashed 相手がゴミ箱のノードか
 * @returns {'before'|'after'|'inside'}
 */
export function dropPosition(y, trashed) {
  if (trashed) return y < 0.5 ? 'before' : 'after';
  if (y < DROP_EDGE) return 'before';
  return y > 1 - DROP_EDGE ? 'after' : 'inside';
}

/** そのノードの上に落とせるか（同じ種類の、自分以外のノード） */
export function canDropOnNode(src, node) {
  return !!src && src.type === node.type && src.id !== node.id;
}

/** 見出しの上に落とせるか（同じ種類の、階層のある見出しだけ。ルート直下へ移す）。t は投稿タイプの情報 */
export function canDropOnRoot(src, t) {
  return !!src && src.type === t.name && !!t.hierarchical;
}

/**
 * 移したあとの親の ID。子として落とすなら相手、前後に落とすなら相手の親。
 * @param {{id: number, pos: string}} drop 落とす先
 * @param {{parent: number}} target 落とした相手のノード（見出しは { id: 0, parent: 0 }）
 */
export function dropParent(drop, target) {
  return drop.pos === 'inside' ? drop.id : target.parent;
}

/**
 * 移したあとに読み込み直す枝（親の ID の一覧。重なりは除かない）。
 * 移動元・移動先の親と、子の数が変わるそれぞれの親（祖父母）。祖父母は、読み込み済みの枝から分かるものだけ。
 * @param {object} cache 読み込み済みの枝（lib/tree-cache.js）
 * @param {string} type 種類
 * @param {number} fromParent 移動元の親（ルート直下なら 0）
 * @param {number} toParent 移動先の親
 * @returns {number[]}
 */
export function parentsToRefresh(cache, type, fromParent, toParent) {
  const parents = [fromParent, toParent];
  [fromParent, toParent].forEach((p) => {
    const gp = p ? parentOf(cache, type, p) : null;
    if (gp !== null) parents.push(gp);
  });
  return parents;
}
