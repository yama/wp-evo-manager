/**
 * ツリーの読み込み済みの枝（components/Tree.jsx の cache）をたどる関数。状態を持たない。
 *
 * cache: { '種類:親のID': { nodes: [ノード...], … } }。子は展開したときに読み込むので、たどれるのは読み込み済みの範囲だけ。
 */

/** 枝のキー（種類と親の ID） */
export const keyOf = (type, parent) => `${type}:${parent}`;

/** その種類の読み込み済みのノード（id → ノード） */
export function nodesOfType(cache, type) {
  const map = new Map();
  Object.keys(cache).forEach((k) => {
    if (k.startsWith(`${type}:`)) cache[k].nodes.forEach((n) => map.set(n.id, n));
  });
  return map;
}

/** そのノードの親の ID（ルート直下なら 0）。読み込み済みの枝になければ null */
export function parentOf(cache, type, id) {
  const prefix = `${type}:`;
  const holder = Object.keys(cache).find((k) => k.startsWith(prefix) && cache[k].nodes.some((n) => n.id === id));
  return holder ? parseInt(holder.slice(prefix.length), 10) || 0 : null;
}

/** そのノードの祖先の ID（近い順。ルートの 0 は含まない） */
export function ancestorsOf(cache, type, id) {
  const out = [];
  let cur = id;
  for (let guard = 0; cur && guard < 100; guard++) {
    cur = parentOf(cache, type, cur);
    if (cur) out.push(cur);
  }
  return out;
}

/** そのノード自身か、その祖先のどれかが、ids（Set・Map など has() を持つもの）に含まれるか */
export function isUnder(cache, type, id, ids) {
  return !!id && (ids.has(id) || ancestorsOf(cache, type, id).some((p) => ids.has(p)));
}

/** ツリーの上から順のノード。isOpen(枝のキー) を渡すと、開いている枝だけ（画面に見えているもの） */
export function orderedNodes(cache, type, isOpen = () => true) {
  const out = [];
  const walk = (parent, guard) => {
    const c = cache[keyOf(type, parent)];
    if (!c || guard > 100 || !isOpen(keyOf(type, parent))) return;
    c.nodes.forEach((n) => {
      out.push(n);
      walk(n.id, guard + 1);
    });
  };
  walk(0, 0);
  return out;
}
