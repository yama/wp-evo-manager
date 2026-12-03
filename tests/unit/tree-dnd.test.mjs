// ツリーのドラッグ＆ドロップの、落とす先の計算（plugin/wp-evo-manager/assets/src/lib/tree-dnd.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropPosition, canDropOnNode, canDropOnRoot, dropParent, parentsToRefresh } from '../../plugin/wp-evo-manager/assets/src/lib/tree-dnd.js';

const node = (id, parent = 0, type = 'page') => ({ id, parent, type, status: 'publish' });

test('行の上部 1/4 は前へ、下部 1/4 は後へ、その間は子として', () => {
  assert.equal(dropPosition(0, false), 'before');
  assert.equal(dropPosition(0.24, false), 'before');
  // 境目（ちょうど 1/4・3/4）は子として
  assert.equal(dropPosition(0.25, false), 'inside');
  assert.equal(dropPosition(0.5, false), 'inside');
  assert.equal(dropPosition(0.75, false), 'inside');
  assert.equal(dropPosition(0.76, false), 'after');
  assert.equal(dropPosition(1, false), 'after');
});

test('ゴミ箱のノードには子として落とせない（上半分は前へ、下半分は後へ）', () => {
  assert.equal(dropPosition(0.3, true), 'before');
  assert.equal(dropPosition(0.49, true), 'before');
  assert.equal(dropPosition(0.5, true), 'after');
  assert.equal(dropPosition(0.7, true), 'after');
});

test('ノードの上に落とせるのは、同じ種類の、自分以外のノードだけ', () => {
  const src = node(1);
  assert.equal(canDropOnNode(src, node(2)), true);
  assert.equal(canDropOnNode(src, node(1)), false);
  assert.equal(canDropOnNode(src, node(2, 0, 'post')), false);
  // つかんでいない（ほかの所から来たドラッグ）
  assert.equal(canDropOnNode(null, node(2)), false);
});

test('見出しの上に落とせるのは、同じ種類の、階層のある見出しだけ', () => {
  const src = node(1);
  assert.equal(canDropOnRoot(src, { name: 'page', hierarchical: true }), true);
  assert.equal(canDropOnRoot(src, { name: 'manual', hierarchical: true }), false);
  assert.equal(canDropOnRoot(node(1, 0, 'post'), { name: 'post', hierarchical: false }), false);
  assert.equal(canDropOnRoot(null, { name: 'page', hierarchical: true }), false);
});

test('移したあとの親は、子として落とすなら相手、前後に落とすなら相手の親', () => {
  const target = node(5, 3);
  assert.equal(dropParent({ id: 5, type: 'page', pos: 'inside' }, target), 5);
  assert.equal(dropParent({ id: 5, type: 'page', pos: 'before' }, target), 3);
  assert.equal(dropParent({ id: 5, type: 'page', pos: 'after' }, target), 3);
  // 見出しに落とす（ルート直下へ）
  assert.equal(dropParent({ id: 0, type: 'page', pos: 'inside' }, { id: 0, parent: 0 }), 0);
});

// ルート直下に 1・2、1 の下に 3、3 の下に 4、2 の下に 5
const CACHE = {
  'page:0': { nodes: [node(1), node(2)] },
  'page:1': { nodes: [node(3, 1)] },
  'page:3': { nodes: [node(4, 3)] },
  'page:2': { nodes: [node(5, 2)] },
};

test('読み込み直す枝は、移動元・移動先の親と、それぞれの親（子の数が変わる）', () => {
  // 4（3 の下）を 5 の子へ: 親は 3 と 5、祖父母は 1 と 2
  assert.deepEqual(parentsToRefresh(CACHE, 'page', 3, 5), [3, 5, 1, 2]);
  // 3（1 の下）を 2 の前へ（ルート直下へ）: 親は 1 と 0、1 の親は 0。ルートに祖父母はない
  assert.deepEqual(parentsToRefresh(CACHE, 'page', 1, 0), [1, 0, 0]);
  // ルート直下の中での並べ替え
  assert.deepEqual(parentsToRefresh(CACHE, 'page', 0, 0), [0, 0]);
});

test('読み込んでいない枝の親（祖父母）は足さない', () => {
  // 99 はどの枝にもない（検索や「さらに表示」の外など）
  assert.deepEqual(parentsToRefresh(CACHE, 'page', 99, 2), [99, 2, 0]);
  assert.deepEqual(parentsToRefresh({}, 'page', 3, 5), [3, 5]);
});
