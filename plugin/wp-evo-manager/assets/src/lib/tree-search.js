/**
 * ツリーの検索結果（components/tree/use-tree-search.js の results）を組み立てる・読む関数。状態を持たない。
 * window（wp.i18n・wpemBoot）にも触れないので、node だけで確かめられる（tests/unit/tree-search.test.mjs）。
 *
 * サーバー（PHP の Rest_Tree::search）は、タイトルに一致するもの（scope=title。件数つき）と、
 * 本文にだけ一致するもの（scope=body）を別々に、少しずつ返す。画面はタイトルの一致を出し切ってから本文を続ける。
 *
 *   results … {
 *     q         検索の言葉
 *     mode      'id'（ID での検索）か 'text'
 *     nodes     これまでに届いた項目（タイトルの一致 → 本文の一致の順）
 *     total     タイトルの一致の件数
 *     titleNext タイトルの一致の、次に取る位置
 *     titleDone タイトルの一致を出し切ったか
 *     bodyNext  本文の一致の、次に取る位置
 *     bodyMore  本文の一致に続きがあるか（null は本文をまだ探していない）
 *     loading   取得中か（フックが付ける）
 *   }
 *   page … /wpem/v1/tree/search の応答 { mode, nodes, total, more, next_offset }
 */
import { keyOf } from './tree-cache.js';

/** 次に探す範囲。タイトルの一致を出し切るまでは 'title'、そのあとは 'body' */
export const nextSearchScope = (results) => (results && results.titleDone ? 'body' : 'title');

/** その範囲で次に取る位置（最初は 0） */
export function nextSearchOffset(results, scope) {
  if (!results) return 0;
  return scope === 'body' ? results.bodyNext : results.titleNext;
}

/**
 * 届いた 1 回分の応答を、これまでの結果の後ろに足す（すでにある項目は足さない）。
 * @param {object|null} results これまでの結果（最初は null）
 * @param {string} q 検索の言葉
 * @param {'title'|'body'} scope 応答の範囲（nextSearchScope で決めたもの）
 * @param {object} page 応答
 * @returns {object} 新しい結果（loading は含まない）
 */
export function mergeSearchPage(results, q, scope, page) {
  const before = results ? results.nodes : [];
  const seen = new Set(before.map((n) => keyOf(n.type, n.id)));
  const isTitle = scope === 'title';
  return {
    q,
    mode: page.mode,
    nodes: [...before, ...page.nodes.filter((n) => !seen.has(keyOf(n.type, n.id)))],
    total: isTitle ? page.total : results.total,
    titleNext: isTitle ? page.next_offset : results.titleNext,
    titleDone: isTitle ? !page.more : true,
    bodyNext: isTitle ? 0 : page.next_offset,
    // ID での検索は本文を探さない
    bodyMore: isTitle ? (page.mode === 'id' ? false : null) : page.more,
  };
}

/** タイトルの一致を出し切り、本文をまだ探していない（続けて本文を探す） */
export const shouldSearchBody = (results) => results.titleDone && results.bodyMore === null;

/** 取得に失敗したときの結果。届いている分は残し、続きはないものとする */
export function failedSearch(results, q) {
  if (results) return { ...results, titleDone: true, bodyMore: false, loading: false };
  return { q, mode: 'text', nodes: [], total: 0, titleDone: true, bodyMore: false, loading: false };
}

/** 続きがあるか（タイトルの一致が残っている、または本文の一致の続きがある） */
export function searchHasMore(results) {
  return !results.titleDone || results.bodyMore === true;
}

/** 検索結果の項目数（aria-setsize）。続きの件数が分からない間は -1 */
export function searchSetSize(results) {
  return results.titleDone && results.bodyMore === false && !results.loading ? results.nodes.length : -1;
}

/** 「一覧で検索」のリンクを出す種類（結果に出ている順）。types は投稿タイプの一覧（boot.postTypes） */
export function searchListTypes(results, types) {
  const names = [...new Set(results.nodes.map((n) => n.type))];
  return names.map((name) => types.find((t) => t.name === name)).filter(Boolean);
}
