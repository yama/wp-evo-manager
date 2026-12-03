// ツリーのキーボード操作の計算（plugin/wp-evo-manager/assets/src/lib/tree-keyboard.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleItems, resolveActiveKey, typeAheadMatch } from '../../plugin/wp-evo-manager/assets/src/lib/tree-keyboard.js';

const PAGE = { name: 'page', label: 'Pages', hierarchical: true };
const POST = { name: 'post', label: 'Blog', hierarchical: false };
const TYPES = [PAGE, POST];

const node = (id, title, over = {}) => ({ id, type: 'page', title, status: 'publish', children: 0, ...over });
// 固定ページ: About（子あり）・Contact、About の下に Team（子あり）・History、Team の下に Alice。投稿: Hello（children が付いていても開閉しない）
const N = {
  1: node(1, 'About', { children: 2 }),
  2: node(2, 'Contact'),
  3: node(3, 'Team', { children: 1 }),
  4: node(4, 'History'),
  5: node(5, 'Alice'),
  9: node(9, 'Hello', { type: 'post', children: 3 }),
};
const CACHE = {
  'page:0': { nodes: [N[1], N[2]] },
  'page:1': { nodes: [N[3], N[4]] },
  'page:3': { nodes: [N[5]] },
  'post:0': { nodes: [N[9]] },
};
const open = (...keys) => new Set(keys);
const keys = (visible) => visible.map((v) => v.key);

test('見えている項目は、種類の見出しと、開いている枝のノードを上から順に', () => {
  assert.deepEqual(keys(visibleItems(TYPES, CACHE, open(), null)), ['page:0', 'post:0']);
  assert.deepEqual(keys(visibleItems(TYPES, CACHE, open('page:0'), null)), ['page:0', 'page:1', 'page:2', 'post:0']);
  assert.deepEqual(
    keys(visibleItems(TYPES, CACHE, open('page:0', 'page:1', 'page:3', 'post:0'), null)),
    ['page:0', 'page:1', 'page:3', 'page:5', 'page:4', 'page:2', 'post:0', 'post:9']
  );
});

test('親が閉じていれば、開いた枝の中も見えない', () => {
  // page:1 は開いているが、見出し（page:0）が閉じている
  assert.deepEqual(keys(visibleItems(TYPES, CACHE, open('page:1', 'page:3'), null)), ['page:0', 'post:0']);
});

test('項目には、種類・親・開閉できるかが付く', () => {
  const visible = visibleItems(TYPES, CACHE, open('page:0', 'page:1', 'post:0'), null);
  const by = Object.fromEntries(visible.map((v) => [v.key, v]));
  assert.deepEqual({ kind: by['page:0'].kind, parentKey: by['page:0'].parentKey, expandable: by['page:0'].expandable }, { kind: 'root', parentKey: null, expandable: true });
  assert.equal(by['page:0'].t, PAGE);
  assert.deepEqual({ kind: by['page:1'].kind, parentKey: by['page:1'].parentKey, expandable: by['page:1'].expandable }, { kind: 'node', parentKey: 'page:0', expandable: true });
  assert.equal(by['page:1'].node, N[1]);
  assert.deepEqual({ parentKey: by['page:3'].parentKey, expandable: by['page:3'].expandable }, { parentKey: 'page:1', expandable: true });
  assert.equal(by['page:4'].expandable, false);
  // 階層のない種類のノードは、子の数があっても開閉しない
  assert.equal(by['post:9'].expandable, false);
});

test('読み込んでいない枝は、開いていても何も足さない', () => {
  assert.deepEqual(keys(visibleItems(TYPES, { 'page:0': { nodes: [N[1]] } }, open('page:0', 'page:1'), null)), ['page:0', 'page:1', 'post:0']);
});

test('検索中は、検索結果だけを届いた順に（見出しは出さない）', () => {
  const results = { nodes: [N[9], N[2], { id: 7, type: 'gone', title: 'X' }] };
  const visible = visibleItems(TYPES, CACHE, open('page:0'), results);
  assert.deepEqual(keys(visible), ['post:9', 'page:2', 'gone:7']);
  assert.deepEqual(visible.map((v) => v.kind), ['result', 'result', 'result']);
  assert.equal(visible[0].t, POST);
  assert.equal(visible[0].parentKey, null);
  // 起動データにない種類
  assert.equal(visible[2].t, undefined);
});

const active = (over) => resolveActiveKey({ focusKey: null, visibleKeys: [], prev: { results: false, keys: [] }, searching: false, cache: CACHE, currentKey: null, ...over });

test('覚えている項目が見えていれば、Tab で入るのはその項目', () => {
  assert.equal(active({ focusKey: 'page:2', visibleKeys: ['page:0', 'page:1', 'page:2'], currentKey: 'page:1' }), 'page:2');
});

test('最初は、右ペインで開いているもの。見えていなければ先頭', () => {
  const visibleKeys = ['page:0', 'page:1', 'page:2', 'post:0'];
  assert.equal(active({ visibleKeys, currentKey: 'page:2' }), 'page:2');
  assert.equal(active({ visibleKeys, currentKey: 'page:5' }), 'page:0');
  assert.equal(active({ visibleKeys }), 'page:0');
  assert.equal(active({ visibleKeys: [] }), null);
});

test('閉じた枝に隠れたら、見えているいちばん近い祖先へ', () => {
  // Alice（5）にいて、About（1）を閉じた: Team（3）も隠れるので About へ
  const prev = { results: false, keys: ['page:0', 'page:1', 'page:3', 'page:5', 'page:4', 'page:2', 'post:0'] };
  assert.equal(active({ focusKey: 'page:5', visibleKeys: ['page:0', 'page:1', 'page:2', 'post:0'], prev }), 'page:1');
  // Team（3）だけを閉じた: Team へ
  assert.equal(active({ focusKey: 'page:5', visibleKeys: ['page:0', 'page:1', 'page:3', 'page:4', 'page:2', 'post:0'], prev }), 'page:3');
  // 見出しを閉じた: 見出しへ
  assert.equal(active({ focusKey: 'page:5', visibleKeys: ['page:0', 'post:0'], prev }), 'page:0');
});

test('なくなった項目（ゴミ箱へ移したなど）の代わりは、同じ位置に来た項目。末尾だったら新しい末尾', () => {
  // Contact（2）がなくなった（読み込み済みの枝からも消えている）
  const cache = { 'page:0': { nodes: [N[1]] }, 'post:0': { nodes: [N[9]] } };
  const prev = { results: false, keys: ['page:0', 'page:1', 'page:2', 'post:0'] };
  assert.equal(active({ focusKey: 'page:2', visibleKeys: ['page:0', 'page:1', 'post:0'], prev, cache }), 'post:0');
  const prevLast = { results: false, keys: ['page:0', 'page:1', 'page:2'] };
  assert.equal(active({ focusKey: 'page:2', visibleKeys: ['page:0', 'page:1'], prev: prevLast, cache }), 'page:1');
});

test('検索を始めた・やめたときは、前の位置を引き継がない（開いているもの、なければ先頭）', () => {
  const prev = { results: false, keys: ['page:0', 'page:1', 'page:2'] };
  assert.equal(active({ focusKey: 'page:2', visibleKeys: ['post:9', 'page:4'], prev, searching: true }), 'post:9');
  assert.equal(active({ focusKey: 'page:2', visibleKeys: ['post:9', 'page:4'], prev, searching: true, currentKey: 'page:4' }), 'page:4');
});

test('検索結果の中でなくなった項目の代わりは、同じ位置に来た項目（祖先はたどらない）', () => {
  // page:5 は読み込み済みの枝にあるが、検索中は祖先（page:3）へは行かない
  const prev = { results: true, keys: ['page:2', 'page:5', 'page:4'] };
  assert.equal(active({ focusKey: 'page:5', visibleKeys: ['page:2', 'page:4'], prev, searching: true }), 'page:4');
});

// 見える順: Pages（見出し）, About, Team, Alice, History, Contact, Blog（見出し）, Hello
const VISIBLE = visibleItems(TYPES, CACHE, open('page:0', 'page:1', 'page:3', 'post:0'), null);
const at = (key) => VISIBLE.findIndex((v) => v.key === key);

test('文字を打つと、いまの項目より下の、その文字で始まる項目へ（末尾まで行ったら先頭から）', () => {
  assert.equal(typeAheadMatch(VISIBLE, 'h', at('page:0')), 'page:4');
  // History から「h」: 次の Hello
  assert.equal(typeAheadMatch(VISIBLE, 'h', at('page:4')), 'post:9');
  // Hello から「h」: 先頭へ戻って History
  assert.equal(typeAheadMatch(VISIBLE, 'h', at('post:9')), 'page:4');
});

test('同じ文字の連打は、その文字で始まる項目を順に巡る', () => {
  // About にいて「a」→ Alice、「aa」→ About
  assert.equal(typeAheadMatch(VISIBLE, 'a', at('page:1')), 'page:5');
  assert.equal(typeAheadMatch(VISIBLE, 'aa', at('page:5')), 'page:1');
});

test('続けて違う文字を打つと、その並びで始まる項目へ。いまの項目が合っていれば動かない', () => {
  // 「c」で Contact へ移ったあと「co」: Contact のまま
  assert.equal(typeAheadMatch(VISIBLE, 'co', at('page:2')), 'page:2');
  // History にいて「he」: Hello
  assert.equal(typeAheadMatch(VISIBLE, 'he', at('page:4')), 'post:9');
});

test('見出しは種類の名前で探す。大文字と小文字は区別しない。合うものがなければ動かない', () => {
  assert.equal(typeAheadMatch(VISIBLE, 'b', at('page:1')), 'post:0');
  assert.equal(typeAheadMatch(VISIBLE, 'p', at('page:1')), 'page:0');
  assert.equal(typeAheadMatch(VISIBLE, 'z', at('page:1')), null);
});

test('タイトルのない項目は、文字の入力では見つからない', () => {
  const visible = visibleItems([PAGE], { 'page:0': { nodes: [node(1, ''), node(2, 'Beta')] } }, open('page:0'), null);
  assert.equal(typeAheadMatch(visible, 'b', 0), 'page:2');
  assert.equal(typeAheadMatch(visible, 'x', 0), null);
});
