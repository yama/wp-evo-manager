/**
 * ツリーのキーボード操作（components/tree/use-tree-keyboard.js）の計算。状態を持たない。
 * window（wp.i18n・wpemBoot）にも DOM にも触れないので、node だけで確かめられる（tests/unit/tree-keyboard.test.mjs）。
 *
 *   visible … 見えている項目を上から順に並べたもの。矢印キーの行き先と、Tab で入る 1 項目（roving tabindex）を決めるのに使う。
 *     { key, kind, t, node, parentKey, expandable }
 *       key        項目のキー（枝のキーと同じ「種類:ID」。見出しは ID が 0）
 *       kind       'root'（種類の見出し）・'node'（ツリーのノード）・'result'（検索結果）
 *       t          投稿タイプの情報（検索結果で、起動データにない種類なら undefined）
 *       node       ノード（見出しにはない）
 *       parentKey  親の項目のキー（見出し・検索結果は null）
 *       expandable 開閉できるか（見出しは常に。ノードは、階層のある種類で子があるとき。検索結果にはない）
 */
import { keyOf, parentOf, ancestorsOf } from './tree-cache.js';

/**
 * 見えている項目を上から順に並べる。検索中は検索結果だけ、そうでなければ種類の見出しと、開いている枝のノード。
 * @param {object[]} types 投稿タイプの一覧（boot.postTypes）
 * @param {object} cache 読み込み済みの枝（lib/tree-cache.js）
 * @param {{has: (key: string) => boolean}} expanded 開いている枝のキー
 * @param {{nodes: object[]}|null} results 検索結果（検索していなければ null）
 * @returns {object[]}
 */
export function visibleItems(types, cache, expanded, results) {
  const visible = [];
  if (results) {
    results.nodes.forEach((node) => visible.push({ key: keyOf(node.type, node.id), kind: 'result', node, t: types.find((x) => x.name === node.type), parentKey: null }));
    return visible;
  }
  types.forEach((t) => {
    const rootKey = keyOf(t.name, 0);
    visible.push({ key: rootKey, kind: 'root', t, parentKey: null, expandable: true });
    const walk = (parent, parentKey, guard) => {
      const c = cache[keyOf(t.name, parent)];
      if (!c || guard > 100 || !expanded.has(keyOf(t.name, parent))) return;
      c.nodes.forEach((node) => {
        const key = keyOf(t.name, node.id);
        const expandable = !!(t.hierarchical && node.children > 0);
        visible.push({ key, kind: 'node', t, node, parentKey, expandable });
        if (expandable) walk(node.id, key, guard + 1);
      });
    };
    walk(0, rootKey, 0);
  });
  return visible;
}

/**
 * Tab で入る項目のキー。覚えている項目（focusKey）が見えていればそれ。見えなくなっていたら代わりを決める:
 *   閉じた枝の中にある → 見えているいちばん近い祖先 / なくなった（ゴミ箱へ移したなど）→ 同じ位置に来た項目 /
 *   どちらでもない（最初・検索を始めた／やめたなど）→ 右ペインで開いているもの、なければ先頭
 * @param {object} p
 * @param {string|null} p.focusKey 覚えている項目のキー
 * @param {string[]} p.visibleKeys いま見えている項目のキー（上から順）
 * @param {{results: boolean, keys: string[]}} p.prev 前の描画で見えていたもの（results は検索中だったか）
 * @param {boolean} p.searching いま検索中か
 * @param {object} p.cache 読み込み済みの枝
 * @param {string|null} p.currentKey 右ペインで開いているコンテンツのキー
 * @returns {string|null} 見えている項目がなければ null
 */
export function resolveActiveKey({ focusKey, visibleKeys, prev, searching, cache, currentKey }) {
  if (visibleKeys.includes(focusKey)) return focusKey;
  let activeKey = null;
  if (focusKey && prev.results === searching) {
    const [type, idStr] = focusKey.split(':');
    const id = parseInt(idStr, 10) || 0;
    if (!searching && id && parentOf(cache, type, id) !== null) {
      const up = [...ancestorsOf(cache, type, id), 0].map((a) => keyOf(type, a)).find((k) => visibleKeys.includes(k));
      if (up) activeKey = up;
    }
    const was = prev.keys.indexOf(focusKey);
    if (!activeKey && was >= 0 && visibleKeys.length) activeKey = visibleKeys[Math.min(was, visibleKeys.length - 1)];
  }
  if (!activeKey) activeKey = currentKey && visibleKeys.includes(currentKey) ? currentKey : visibleKeys[0] || null;
  return activeKey;
}

/** 項目の、文字の入力で探すときの名前（見出しは種類の名前、ほかはタイトル。小文字にそろえる） */
const typeAheadTitle = (v) => String(v.kind === 'root' ? v.t.label : v.node.title || '').toLocaleLowerCase();

/**
 * 文字の入力で移る先。打った文字（続けて打った分。buf）で始まる次の項目を、いまの項目から下へ、末尾まで行ったら先頭から探す。
 * 同じ文字の連打（「aaa」）は、その 1 文字で始まる項目を順に巡る（いまの項目の次から探す）。
 * そうでなければ、いまの項目も含めて探す（打ち足しても、合っている間は動かない）。
 * @param {object[]} visible 見えている項目
 * @param {string} buf 続けて打った文字（小文字にそろえたもの）
 * @param {number} idx いまの項目の位置
 * @returns {string|null} 移る先の項目のキー。合うものがなければ null
 */
export function typeAheadMatch(visible, buf, idx) {
  const chars = [...buf];
  const same = chars.every((c) => c === chars[0]);
  const q = same ? chars[0] : buf;
  const start = same ? idx + 1 : idx;
  for (let i = 0; i < visible.length; i++) {
    const v = visible[(start + i) % visible.length];
    if (typeAheadTitle(v).startsWith(q)) return v.key;
  }
  return null;
}
