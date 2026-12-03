/**
 * ツリーの枝の読み込みと開閉（components/tree/use-tree-branches.js）の計算。状態を持たない。
 * window（wp.i18n・wpemBoot）にも触れないので、node だけで確かめられる（tests/unit/tree-branches.test.mjs）。
 * どの関数も、渡された cache・Set・件数の表を書き換えず、新しいものを返す。
 *
 *   cache    … 読み込み済みの枝 { '種類:親のID': 枝 }（たどる関数は lib/tree-cache.js）
 *   枝       … { nodes, total, more（残りの件数）, nextOffset, large, trashed, loading, loaded, error }
 *   expanded … 開いている枝のキーの Set
 *   page     … /wpem/v1/tree/children の応答 { nodes, total, more, next_offset, large, trashed }
 */
import { keyOf, ancestorsOf } from './tree-cache.js';

/** 枝のキー（「種類:親のID」）を、種類と親の ID に分ける */
export function parseBranchKey(key) {
  const [type, parent] = key.split(':');
  return { type, parent: parseInt(parent, 10) || 0 };
}

/** その枝を読み込み中にする（すでに出ている中身は残す） */
export function branchLoading(cache, key) {
  return { ...cache, [key]: { ...(cache[key] || { nodes: [] }), loading: true } };
}

/**
 * 届いた応答を枝に入れる。
 * @param {object} cache
 * @param {string} key 枝のキー
 * @param {object} page 応答
 * @param {boolean} more 続きの読み込みか（true なら、いまの中身の後ろに足す。すでにあるノードは足さない。false なら入れ替える）
 */
export function branchLoaded(cache, key, page, more) {
  const before = more && cache[key] ? cache[key].nodes : [];
  const seen = new Set(before.map((n) => n.id));
  const nodes = [...before, ...page.nodes.filter((n) => !seen.has(n.id))];
  return { ...cache, [key]: { nodes, total: page.total, more: page.more, nextOffset: page.next_offset, large: page.large, trashed: page.trashed, loading: false, loaded: true } };
}

/** 読み込みに失敗した枝（中身は空にして、理由を持つ） */
export function branchFailed(cache, key, message) {
  return { ...cache, [key]: { nodes: [], loading: false, loaded: true, error: message } };
}

/** 種類ごとのゴミ箱の件数の表に 1 つ入れる。同じ値なら、渡された表そのものを返す（状態を更新しないで済むように） */
export function withTrashCount(counts, type, trashed) {
  return counts[type] === trashed ? counts : { ...counts, [type]: trashed };
}

/** 枝を 1 つ開く・閉じる（ほかの枝はそのまま） */
export function withBranch(expanded, key, on) {
  const next = new Set(expanded);
  if (on) next.add(key);
  else next.delete(key);
  return next;
}

/**
 * 枝を開いたあとの、開いている枝。
 * 自動開閉がオン（既定。開きっぱなしにしない。MODX 1.3 にならう）なら、開く枝（keys）だけを残して、ほかに開いていた枝を閉じる。
 * オフなら、いまの展開に足す。
 * @param {Set<string>} expanded いま開いている枝
 * @param {string[]} keys 開く枝（開くノードと、その祖先・見出し）
 * @param {boolean} autoCollapse 自動開閉がオンか
 * @returns {Set<string>}
 */
export function openedBranches(expanded, keys, autoCollapse) {
  return autoCollapse ? new Set(keys) : new Set([...expanded, ...keys]);
}

/** そのノードの祖先（見出しを含む）の枝のキー（見出し、そのあとは近い祖先から順）。読み込み済みの枝をたどって求める */
export function ancestorKeys(cache, type, id) {
  return [0, ...ancestorsOf(cache, type, id)].map((p) => keyOf(type, p));
}

/**
 * 該当ノードを表示する（reveal）ときにたどる階層。上から順に、開く枝の親の ID と、その枝に含まれていてほしい子の ID。
 * 階層のない種類は、見出しの直下だけ。
 * @param {boolean} hierarchical 階層のある種類か
 * @param {number[]} ancestors 対象の祖先の ID（上から順。/wpem/v1/tree/path の ancestors）
 * @param {number} id 対象の ID
 * @returns {{parent: number, want: number}[]}
 */
export function revealSteps(hierarchical, ancestors, id) {
  const chain = hierarchical ? [0, ...ancestors] : [0];
  const targets = [...chain.slice(1), id];
  return chain.map((parent, i) => ({ parent, want: targets[i] }));
}
