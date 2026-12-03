// コンテンツの編集画面の保存で、応答のあとに決めること（plugin/wp-evo-manager/assets/src/lib/resource-save.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withLatestContent, saveOutcome, keepLaterInput, afterSaveRoute, SAVE_KEEP_LATER_INPUT, SAVE_FIELDS_LEFT, SAVE_DONE } from '../../plugin/wp-evo-manager/assets/src/lib/resource-save.js';

/** 画面の値（保存に関わる項目だけ） */
const res = (over = {}) => ({ id: 10, type: 'page', parent: 3, status: 'draft', link: 'http://example.test/?page_id=10', title: 'A', content: '<p>a</p>', menu_order: 2, ...over });

const fieldsLeft = { message: 'm', type: 'error', dirty: true };

test('本文エディタの最新の内容が違えば、送る内容の本文を差し替える（元の値は書き換えない）', () => {
  const cur = res();
  const next = withLatestContent(cur, '<p>b</p>');
  assert.equal(next.content, '<p>b</p>');
  assert.equal(next.title, 'A');
  assert.equal(cur.content, '<p>a</p>');
});

test('本文エディタの内容が同じなら、送る内容をそのまま返す', () => {
  const cur = res();
  assert.equal(withLatestContent(cur, '<p>a</p>'), cur);
});

test('本文エディタがない・本文を返せないときは、送る内容をそのまま返す', () => {
  const cur = res();
  assert.equal(withLatestContent(cur, undefined), cur);
  assert.equal(withLatestContent(cur, null), cur);
});

test('本文エディタが空の文字列を返したら、本文を空にする', () => {
  assert.equal(withLatestContent(res(), '').content, '');
});

test('送信後の入力がなく、カスタムフィールドにも残りがなければ「すべて保存できた」', () => {
  assert.equal(saveOutcome({ editedAfterSend: false, fieldsLeft: null }), SAVE_DONE);
});

test('送信後の入力がなく、カスタムフィールドに知らせが残ったら「カスタムフィールドが残った」', () => {
  assert.equal(saveOutcome({ editedAfterSend: false, fieldsLeft }), SAVE_FIELDS_LEFT);
});

test('送信後に入力していたら、カスタムフィールドの結果によらず「送信後の入力を残す」', () => {
  assert.equal(saveOutcome({ editedAfterSend: true, fieldsLeft: null }), SAVE_KEEP_LATER_INPUT);
  assert.equal(saveOutcome({ editedAfterSend: true, fieldsLeft }), SAVE_KEEP_LATER_INPUT);
});

test('送信後の入力を残すとき、応答から取り込むのは ID・状態・URL で、入力した項目は残す', () => {
  const cur = res({ id: 0, link: '', title: 'A' });
  const prev = { ...cur, title: 'A（送信後に入力）' };
  const next = res({ id: 25, status: 'publish', link: 'http://example.test/a/', title: 'A' });
  const kept = keepLaterInput(prev, cur, next);
  assert.equal(kept.id, 25);
  assert.equal(kept.status, 'publish');
  assert.equal(kept.link, 'http://example.test/a/');
  assert.equal(kept.title, 'A（送信後に入力）');
});

test('送信後に「順序」を変えていなければ、サーバーが決めた並び順を取り込む', () => {
  const cur = res({ menu_order: 0 });
  const kept = keepLaterInput({ ...cur, title: 'B' }, cur, res({ menu_order: 120 }));
  assert.equal(kept.menu_order, 120);
});

test('入力欄の文字列の「順序」も、送った値と同じなら変えていないとみなす', () => {
  const cur = res({ menu_order: '5' });
  assert.equal(keepLaterInput({ ...cur, menu_order: 5 }, cur, res({ menu_order: 120 })).menu_order, 120);
});

test('送信後に「順序」を変えていたら、その入力を残す', () => {
  const cur = res({ menu_order: 2 });
  assert.equal(keepLaterInput({ ...cur, menu_order: '7' }, cur, res({ menu_order: 120 })).menu_order, '7');
});

test('「続けて編集」で既存のコンテンツを保存したら、その場に残る', () => {
  assert.equal(afterSaveRoute({ afterSave: 'stay', quick: false, wasNew: false, hierarchical: true, next: res() }), null);
});

test('「続けて編集」で新規作成を保存したら、できたコンテンツの編集画面へ移る', () => {
  assert.deepEqual(afterSaveRoute({ afterSave: 'stay', quick: false, wasNew: true, hierarchical: true, next: res({ id: 25 }) }), { path: 'resource/25', params: undefined });
});

test('「新規作成」は、階層のある投稿タイプなら同じ親で新規作成へ移る', () => {
  assert.deepEqual(afterSaveRoute({ afterSave: 'new', quick: false, wasNew: false, hierarchical: true, next: res({ parent: 3 }) }), { path: 'new/page', params: { parent: 3 } });
});

test('「新規作成」は、最上位のコンテンツ・階層のない投稿タイプでは親を渡さない', () => {
  assert.deepEqual(afterSaveRoute({ afterSave: 'new', quick: false, wasNew: false, hierarchical: true, next: res({ parent: 0 }) }), { path: 'new/page', params: undefined });
  assert.deepEqual(afterSaveRoute({ afterSave: 'new', quick: false, wasNew: true, hierarchical: false, next: res({ type: 'post', parent: 3 }) }), { path: 'new/post', params: undefined });
});

test('「一覧へ」は、その投稿タイプの一覧へ移る（新規作成の保存でも）', () => {
  assert.deepEqual(afterSaveRoute({ afterSave: 'close', quick: false, wasNew: false, hierarchical: true, next: res() }), { path: 'list/page', params: undefined });
  assert.deepEqual(afterSaveRoute({ afterSave: 'close', quick: false, wasNew: true, hierarchical: true, next: res({ id: 25 }) }), { path: 'list/page', params: undefined });
});

test('クイック編集では「保存後の動作」を使わず、その場に残る（新規作成の保存だけ、できたコンテンツの編集画面へ移る）', () => {
  assert.equal(afterSaveRoute({ afterSave: 'new', quick: true, wasNew: false, hierarchical: true, next: res() }), null);
  assert.equal(afterSaveRoute({ afterSave: 'close', quick: true, wasNew: false, hierarchical: true, next: res() }), null);
  assert.deepEqual(afterSaveRoute({ afterSave: 'close', quick: true, wasNew: true, hierarchical: true, next: res({ id: 25 }) }), { path: 'resource/25', params: undefined });
});

test('覚えている「保存後の動作」が知らない値なら「続けて編集」と同じに扱う', () => {
  assert.equal(afterSaveRoute({ afterSave: 'unknown', quick: false, wasNew: false, hierarchical: true, next: res() }), null);
});
