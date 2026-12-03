// ツリーの枝の読み込みと開閉の計算（plugin/wp-evo-manager/assets/src/lib/tree-branches.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBranchKey,
  branchLoading,
  branchLoaded,
  branchFailed,
  withTrashCount,
  withBranch,
  openedBranches,
  ancestorKeys,
  revealSteps,
} from '../../plugin/wp-evo-manager/assets/src/lib/tree-branches.js';

const node = (id, parent = 0) => ({ id, parent, type: 'page', title: `Item ${id}`, status: 'publish' });
/** /wpem/v1/tree/children の応答 */
const page = (over = {}) => ({ nodes: [], total: 0, more: 0, next_offset: 0, large: false, trashed: 0, ...over });

test('枝のキーを、種類と親の ID に分ける（見出しは 0）', () => {
  assert.deepEqual(parseBranchKey('page:12'), { type: 'page', parent: 12 });
  assert.deepEqual(parseBranchKey('post:0'), { type: 'post', parent: 0 });
  // 保存された値が壊れていても、見出しとして扱う
  assert.deepEqual(parseBranchKey('page:x'), { type: 'page', parent: 0 });
  assert.deepEqual(parseBranchKey('page'), { type: 'page', parent: 0 });
});

test('読み込み中にしても、すでに出ている中身は残す。はじめての枝は空から', () => {
  const cache = { 'page:0': { nodes: [node(1)], total: 1, loaded: true, loading: false } };
  const next = branchLoading(cache, 'page:0');
  assert.deepEqual(next['page:0'], { nodes: [node(1)], total: 1, loaded: true, loading: true });
  assert.deepEqual(branchLoading(cache, 'page:1')['page:1'], { nodes: [], loading: true });
  // 元の cache は書き換えない
  assert.equal(cache['page:0'].loading, false);
  assert.equal('page:1' in cache, false);
});

test('届いた応答で、枝の中身を入れ替える（読み込み直し）', () => {
  const cache = { 'page:0': { nodes: [node(1), node(2)], loading: true }, 'page:1': { nodes: [node(3, 1)] } };
  const next = branchLoaded(cache, 'page:0', page({ nodes: [node(2), node(4)], total: 9, more: 7, next_offset: 2, large: true, trashed: 3 }), false);
  assert.deepEqual(next['page:0'], { nodes: [node(2), node(4)], total: 9, more: 7, nextOffset: 2, large: true, trashed: 3, loading: false, loaded: true });
  // ほかの枝はそのまま
  assert.equal(next['page:1'], cache['page:1']);
});

test('続きの読み込みは、いまの中身の後ろに足す（すでにあるノードは足さない）', () => {
  const cache = { 'page:0': { nodes: [node(1), node(2)], more: 3, nextOffset: 2, loading: true, loaded: true } };
  const next = branchLoaded(cache, 'page:0', page({ nodes: [node(2), node(3), node(4)], total: 5, more: 1, next_offset: 4 }), true);
  assert.deepEqual(next['page:0'].nodes.map((n) => n.id), [1, 2, 3, 4]);
  assert.deepEqual({ more: next['page:0'].more, nextOffset: next['page:0'].nextOffset }, { more: 1, nextOffset: 4 });
  // 枝がまだないのに続きが届いたら、届いた分だけ
  assert.deepEqual(branchLoaded({}, 'page:0', page({ nodes: [node(1)] }), true)['page:0'].nodes.map((n) => n.id), [1]);
});

test('読み込みに失敗した枝は、中身を空にして理由を持つ', () => {
  const cache = { 'page:0': { nodes: [node(1)], loading: true } };
  assert.deepEqual(branchFailed(cache, 'page:0', 'Forbidden')['page:0'], { nodes: [], loading: false, loaded: true, error: 'Forbidden' });
});

test('ゴミ箱の件数は、変わったときだけ新しい表にする', () => {
  const counts = { page: 2 };
  assert.equal(withTrashCount(counts, 'page', 2), counts);
  assert.deepEqual(withTrashCount(counts, 'page', 0), { page: 0 });
  assert.deepEqual(withTrashCount(counts, 'post', 1), { page: 2, post: 1 });
  assert.deepEqual(counts, { page: 2 });
});

test('枝を 1 つ開く・閉じる（ほかの枝はそのまま。元の Set は書き換えない）', () => {
  const expanded = new Set(['page:0', 'page:1']);
  assert.deepEqual([...withBranch(expanded, 'page:5', true)], ['page:0', 'page:1', 'page:5']);
  assert.deepEqual([...withBranch(expanded, 'page:1', false)], ['page:0']);
  // すでに開いている・閉じているものは、そのまま
  assert.deepEqual([...withBranch(expanded, 'page:1', true)], ['page:0', 'page:1']);
  assert.deepEqual([...withBranch(expanded, 'page:9', false)], ['page:0', 'page:1']);
  assert.deepEqual([...expanded], ['page:0', 'page:1']);
});

test('自動開閉がオンなら、枝を開くと、その枝と祖先だけを残してほかの枝を閉じる', () => {
  const expanded = new Set(['page:0', 'page:1', 'page:3', 'post:0']);
  // 2 を開く（祖先は見出しだけ）: 1・3 と、投稿の見出しは閉じる
  assert.deepEqual([...openedBranches(expanded, ['page:0', 'page:2'], true)], ['page:0', 'page:2']);
});

test('自動開閉がオフなら、開いている枝はそのままで、開く枝を足す', () => {
  const expanded = new Set(['page:0', 'page:1', 'post:0']);
  assert.deepEqual([...openedBranches(expanded, ['page:0', 'page:2'], false)], ['page:0', 'page:1', 'post:0', 'page:2']);
  assert.deepEqual([...expanded], ['page:0', 'page:1', 'post:0']);
});

// ルート直下に 1、1 の下に 3、3 の下に 5
const CACHE = { 'page:0': { nodes: [node(1)] }, 'page:1': { nodes: [node(3, 1)] }, 'page:3': { nodes: [node(5, 3)] } };

test('祖先の枝のキーは、見出しと、読み込み済みの枝をたどって分かる祖先', () => {
  assert.deepEqual(ancestorKeys(CACHE, 'page', 5), ['page:0', 'page:3', 'page:1']);
  assert.deepEqual(ancestorKeys(CACHE, 'page', 1), ['page:0']);
  // 見出し・読み込み済みの枝にないノードは、見出しだけ
  assert.deepEqual(ancestorKeys(CACHE, 'page', 0), ['page:0']);
  assert.deepEqual(ancestorKeys(CACHE, 'page', 99), ['page:0']);
});

test('ノードを開くと（自動開閉がオン）、開くのはそのノードと祖先の枝だけ', () => {
  const expanded = new Set(['page:0', 'page:1', 'page:9', 'post:0']);
  const next = openedBranches(expanded, [...ancestorKeys(CACHE, 'page', 3), 'page:3'], true);
  assert.deepEqual([...next].sort(), ['page:0', 'page:1', 'page:3']);
});

test('該当ノードの表示は、見出しから順に、次に開く子（最後は対象）を含めて読み込む', () => {
  assert.deepEqual(revealSteps(true, [1, 3], 5), [
    { parent: 0, want: 1 },
    { parent: 1, want: 3 },
    { parent: 3, want: 5 },
  ]);
  // ルート直下のノード
  assert.deepEqual(revealSteps(true, [], 2), [{ parent: 0, want: 2 }]);
});

test('階層のない種類は、見出しの直下だけをたどる', () => {
  assert.deepEqual(revealSteps(false, [], 40), [{ parent: 0, want: 40 }]);
  // 祖先が返ってきても使わない
  assert.deepEqual(revealSteps(false, [7], 40), [{ parent: 0, want: 40 }]);
});
