// ツリーの検索結果の組み立て（plugin/wp-evo-manager/assets/src/lib/tree-search.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nextSearchScope,
  nextSearchOffset,
  mergeSearchPage,
  shouldSearchBody,
  failedSearch,
  searchHasMore,
  searchSetSize,
  searchListTypes,
} from '../../plugin/wp-evo-manager/assets/src/lib/tree-search.js';

const node = (id, type = 'page', match = 'title') => ({ id, type, title: `Item ${id}`, status: 'publish', match });
/** /wpem/v1/tree/search の応答 */
const page = (over = {}) => ({ mode: 'text', nodes: [], total: 0, more: false, next_offset: 0, ...over });

/** フックと同じ手順で、応答を 1 つ足す */
const step = (results, q, response) => {
  const scope = nextSearchScope(results);
  return { scope, offset: nextSearchOffset(results, scope), results: mergeSearchPage(results, q, scope, response) };
};

test('最初はタイトルを先頭から探す', () => {
  assert.equal(nextSearchScope(null), 'title');
  assert.equal(nextSearchOffset(null, 'title'), 0);
});

test('タイトルの一致に続きがある間は、続きの位置からタイトルを探す（本文はまだ探さない）', () => {
  const first = step(null, 'about', page({ nodes: [node(1), node(2)], total: 5, more: true, next_offset: 2 })).results;
  assert.deepEqual(
    { total: first.total, titleNext: first.titleNext, titleDone: first.titleDone, bodyNext: first.bodyNext, bodyMore: first.bodyMore },
    { total: 5, titleNext: 2, titleDone: false, bodyNext: 0, bodyMore: null }
  );
  assert.equal(shouldSearchBody(first), false);
  assert.equal(searchHasMore(first), true);
  assert.equal(nextSearchScope(first), 'title');
  assert.equal(nextSearchOffset(first, 'title'), 2);

  const second = step(first, 'about', page({ nodes: [node(3)], total: 5, more: true, next_offset: 3 })).results;
  assert.deepEqual(second.nodes.map((n) => n.id), [1, 2, 3]);
  assert.equal(second.titleNext, 3);
});

test('タイトルの一致を出し切ったら、続けて本文を先頭から探す', () => {
  const titles = step(null, 'about', page({ nodes: [node(1)], total: 1 })).results;
  assert.equal(titles.titleDone, true);
  assert.equal(shouldSearchBody(titles), true);
  assert.equal(nextSearchScope(titles), 'body');
  assert.equal(nextSearchOffset(titles, 'body'), 0);

  const body = step(titles, 'about', page({ nodes: [node(7, 'page', 'body')], more: true, next_offset: 20 })).results;
  assert.deepEqual(body.nodes.map((n) => n.id), [1, 7]);
  // 本文の応答では、タイトルの件数と位置を変えない
  assert.deepEqual({ total: body.total, titleNext: body.titleNext, titleDone: body.titleDone }, { total: 1, titleNext: 0, titleDone: true });
  assert.deepEqual({ bodyNext: body.bodyNext, bodyMore: body.bodyMore }, { bodyNext: 20, bodyMore: true });
  assert.equal(shouldSearchBody(body), false);
  assert.equal(searchHasMore(body), true);
  assert.equal(nextSearchOffset(body, 'body'), 20);
});

test('本文の一致も出し切ったら、続きはない', () => {
  const titles = step(null, 'about', page({ nodes: [node(1)], total: 1 })).results;
  const body = step(titles, 'about', page({ nodes: [node(7, 'page', 'body')], next_offset: 1 })).results;
  assert.equal(body.bodyMore, false);
  assert.equal(searchHasMore(body), false);
});

test('ID での検索は本文を探さない', () => {
  const r = step(null, '12', page({ mode: 'id', nodes: [node(12)], total: 1 })).results;
  assert.equal(r.mode, 'id');
  assert.equal(r.bodyMore, false);
  assert.equal(shouldSearchBody(r), false);
  assert.equal(searchHasMore(r), false);
});

test('すでに出ている項目は足さない（種類が違えば、同じ ID でも別の項目）', () => {
  const first = step(null, 'a', page({ nodes: [node(1), node(2)], total: 4, more: true, next_offset: 2 })).results;
  const second = step(first, 'a', page({ nodes: [node(2), node(2, 'post'), node(3)], total: 4, more: false, next_offset: 4 })).results;
  assert.deepEqual(second.nodes.map((n) => `${n.type}:${n.id}`), ['page:1', 'page:2', 'post:2', 'page:3']);
});

test('応答を足しても、これまでの結果を書き換えない', () => {
  const first = step(null, 'a', page({ nodes: [node(1)], total: 2, more: true, next_offset: 1 })).results;
  const copy = structuredClone(first);
  step(first, 'a', page({ nodes: [node(2)], total: 2, next_offset: 2 }));
  assert.deepEqual(first, copy);
});

test('取得に失敗したら、届いている分を残して続きはないものとする', () => {
  assert.deepEqual(failedSearch(null, 'about'), { q: 'about', mode: 'text', nodes: [], total: 0, titleDone: true, bodyMore: false, loading: false });

  const first = step(null, 'about', page({ nodes: [node(1)], total: 3, more: true, next_offset: 1 })).results;
  const failed = failedSearch(first, 'about');
  assert.deepEqual(failed.nodes.map((n) => n.id), [1]);
  assert.equal(failed.total, 3);
  assert.equal(searchHasMore(failed), false);
  assert.equal(failed.loading, false);
});

test('項目数（aria-setsize）は、続きがない・取得中でないときだけ分かる', () => {
  const done = { nodes: [node(1), node(2)], titleDone: true, bodyMore: false, loading: false };
  assert.equal(searchSetSize(done), 2);
  assert.equal(searchSetSize({ ...done, loading: true }), -1);
  assert.equal(searchSetSize({ ...done, bodyMore: true }), -1);
  assert.equal(searchSetSize({ ...done, bodyMore: null }), -1);
  assert.equal(searchSetSize({ ...done, titleDone: false }), -1);
});

test('「一覧で検索」のリンクは、結果に出ている種類を、出ている順に 1 つずつ', () => {
  const types = [{ name: 'page' }, { name: 'post' }, { name: 'book' }];
  const results = { nodes: [node(1, 'post'), node(2, 'page'), node(3, 'post'), node(4, 'gone')] };
  // 起動データにない種類（gone）は出さない
  assert.deepEqual(searchListTypes(results, types).map((t) => t.name), ['post', 'page']);
});
