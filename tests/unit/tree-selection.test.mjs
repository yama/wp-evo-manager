// ツリーの複数選択の計算（plugin/wp-evo-manager/assets/src/lib/tree-selection.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionType, toggleInSelection, rangeBetween, sortByTreeOrder, topMost, syncSelection } from '../../plugin/wp-evo-manager/assets/src/lib/tree-selection.js';
import { orderedNodes, nodesOfType } from '../../plugin/wp-evo-manager/assets/src/lib/tree-cache.js';

const node = (id, parent = 0, over = {}) => ({ id, parent, type: 'page', status: 'publish', ...over });
const selOf = (...nodes) => new Map(nodes.map((n) => [n.id, n]));
const ids = (items) => items.map((n) => n.id);

// ルート直下に 1・2・6、1 の下に 3・4（4 はゴミ箱）、3 の下に 5
const N = { 1: node(1), 2: node(2), 3: node(3, 1), 4: node(4, 1, { status: 'trash' }), 5: node(5, 3), 6: node(6) };
const CACHE = {
  'page:0': { nodes: [N[1], N[2], N[6]] },
  'page:1': { nodes: [N[3], N[4]] },
  'page:3': { nodes: [N[5]] },
};
// すべての枝が開いているときの見える順: 1, 3, 5, 4, 2, 6
const ALL = orderedNodes(CACHE, 'page');

test('選択中の種類は、選んでいるものの種類（何も選んでいなければ null）', () => {
  assert.equal(selectionType(new Map()), null);
  assert.equal(selectionType(selOf(N[1], N[2])), 'page');
});

test('選択の切り替えは、選んでいなければ足し、選んでいれば外す（元の選択は書き換えない）', () => {
  const sel = selOf(N[1]);
  assert.deepEqual([...toggleInSelection(sel, N[2], false).keys()], [1, 2]);
  assert.deepEqual([...toggleInSelection(sel, N[1], false).keys()], []);
  assert.deepEqual([...sel.keys()], [1]);
});

test('ほかの種類を選んでいたら、選択をやり直してそのノードだけにする', () => {
  const post = node(9, 0, { type: 'post' });
  assert.deepEqual([...toggleInSelection(selOf(N[1], N[2]), post, true).keys()], [9]);
});

test('範囲選択は、起点から相手までの見えているノード（上からでも下からでも同じ）', () => {
  assert.deepEqual(ids(rangeBetween(ALL, { id: 3, type: 'page' }, N[2])), [3, 5, 2]);
  assert.deepEqual(ids(rangeBetween(ALL, { id: 2, type: 'page' }, N[3])), [3, 5, 2]);
  // 起点と相手が同じなら、その 1 つ
  assert.deepEqual(ids(rangeBetween(ALL, { id: 6, type: 'page' }, N[6])), [6]);
});

test('範囲選択は、間にあるゴミ箱のノードを選ばない', () => {
  assert.deepEqual(ids(rangeBetween(ALL, { id: 1, type: 'page' }, N[6])), [1, 3, 5, 2, 6]);
});

test('範囲選択は、閉じた枝の中のノード（見えていないもの）を選ばない', () => {
  // 3 を閉じている: 見える順は 1, 3, 4, 2, 6
  const visible = orderedNodes(CACHE, 'page', (key) => key !== 'page:3');
  assert.deepEqual(ids(rangeBetween(visible, { id: 1, type: 'page' }, N[2])), [1, 3, 2]);
});

test('起点がない・種類が違う・起点や相手が見えていないときは、範囲を作れない', () => {
  assert.equal(rangeBetween(ALL, null, N[2]), null);
  assert.equal(rangeBetween(ALL, { id: 1, type: 'post' }, N[2]), null);
  // 起点（5）が閉じた枝の中
  const visible = orderedNodes(CACHE, 'page', (key) => key !== 'page:3');
  assert.equal(rangeBetween(visible, { id: 5, type: 'page' }, N[2]), null);
  assert.equal(rangeBetween(visible, { id: 1, type: 'page' }, N[5]), null);
});

test('選んだものは、選んだ順ではなくツリーの上から順に並べる', () => {
  assert.deepEqual(ids(sortByTreeOrder([N[6], N[5], N[1], N[3]], ALL)), [1, 3, 5, 6]);
});

test('ゴミ箱へは、ツリーの上から順の逆（子 → 親）で移す', () => {
  // 親（1）・子（3）・孫（5）をすべて選んでいる。bulkTrash は、上から順に並べたものを逆にして渡す
  const order = sortByTreeOrder([N[3], N[1], N[5]], ALL).reverse();
  assert.deepEqual(ids(order), [5, 3, 1]);
});

test('読み込み済みの枝にないものは、元の順のまま末尾に並べる', () => {
  const gone1 = node(98);
  const gone2 = node(99);
  assert.deepEqual(ids(sortByTreeOrder([gone2, N[2], gone1, N[1]], ALL)), [1, 2, 99, 98]);
});

test('移動は、祖先も選ばれているものを除く（子は親に付いていく）', () => {
  const sel = selOf(N[1], N[3], N[5], N[2]);
  assert.deepEqual(ids(topMost(CACHE, 'page', [N[1], N[3], N[5], N[2]], sel)), [1, 2]);
  // 親を選んでいなければ、子が対象。孫は、選んだ子に付いていく
  const sel2 = selOf(N[3], N[5], N[6]);
  assert.deepEqual(ids(topMost(CACHE, 'page', [N[3], N[5], N[6]], sel2)), [3, 6]);
});

test('読み込み直しても内容が同じなら、選択をそのまま返す（状態を更新しない）', () => {
  const sel = selOf(N[1], N[3]);
  assert.equal(syncSelection(sel, nodesOfType(CACHE, 'page')), sel);
});

test('読み込み直したら、なくなったもの・ゴミ箱へ移ったものを外し、残りを新しい内容に差し替える', () => {
  const sel = selOf(N[1], N[2], N[3], N[6]);
  const draft2 = { ...N[2], status: 'draft' };
  const trashed3 = { ...N[3], status: 'trash' };
  // 1 はそのまま、2 は下書きになった、3 はゴミ箱へ移った、6 はなくなった
  const live = new Map([[1, N[1]], [2, draft2], [3, trashed3]]);
  const next = syncSelection(sel, live);
  assert.notEqual(next, sel);
  assert.deepEqual([...next.keys()], [1, 2]);
  assert.equal(next.get(1), N[1]);
  assert.equal(next.get(2), draft2);
  // 元の選択は書き換えない
  assert.deepEqual([...sel.keys()], [1, 2, 3, 6]);
});
