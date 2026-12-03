// コンテンツの編集画面が、画面の外からの操作を取り込むときの項目と値（plugin/wp-evo-manager/assets/src/lib/resource-external.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { externalFields, externalPatch, EXTERNAL_FIELDS, EXTERNAL_REST_FIELDS } from '../../plugin/wp-evo-manager/assets/src/lib/resource-external.js';

/** REST の応答（_fields=id,status,parent,menu_order,link） */
const rest = (over = {}) => ({ id: 10, status: 'publish', parent: 3, menu_order: 2, link: 'http://example.test/a/', ...over });

test('取り込む対象は、状態・親・並び順だけ', () => {
  assert.deepEqual(EXTERNAL_FIELDS, ['status', 'parent', 'menu_order']);
});

test('REST から取る項目は、id・取り込む対象・link', () => {
  assert.equal(EXTERNAL_REST_FIELDS, 'id,status,parent,menu_order,link');
});

test('知らせの項目のうち、取り込む対象のものを、知らせの順のまま返す', () => {
  assert.deepEqual(externalFields({ fields: ['status'] }), ['status']);
  assert.deepEqual(externalFields({ fields: ['parent', 'menu_order'] }), ['parent', 'menu_order']);
  assert.deepEqual(externalFields({ fields: ['menu_order'] }), ['menu_order']);
});

test('取り込む対象でない項目（タイトル・本文など）は外す', () => {
  assert.deepEqual(externalFields({ fields: ['title', 'status', 'content', 'link'] }), ['status']);
  assert.deepEqual(externalFields({ fields: ['title'] }), []);
});

test('項目のない知らせ（読み込み直し・削除）では、取り込むものがない', () => {
  assert.deepEqual(externalFields({}), []);
  assert.deepEqual(externalFields({ reload: true }), []);
  assert.deepEqual(externalFields({ fields: [] }), []);
});

test('状態を変えた操作では、状態と link だけを合わせる（親と並び順は触らない）', () => {
  assert.deepEqual(externalPatch(['status'], rest({ status: 'draft' })), { link: 'http://example.test/a/', status: 'draft' });
});

test('移動では、親・並び順と link を合わせる（状態は触らない）', () => {
  assert.deepEqual(externalPatch(['parent', 'menu_order'], rest()), { link: 'http://example.test/a/', parent: 3, menu_order: 2 });
});

test('兄弟の並び順の振り直しでは、並び順と link だけを合わせる', () => {
  assert.deepEqual(externalPatch(['menu_order'], rest({ menu_order: 5 })), { link: 'http://example.test/a/', menu_order: 5 });
});

test('親・並び順が応答にない（最上位・階層のない投稿タイプ）ときは 0 にする', () => {
  assert.deepEqual(externalPatch(['parent', 'menu_order'], { id: 10, status: 'publish', link: 'u' }), { link: 'u', parent: 0, menu_order: 0 });
  assert.deepEqual(externalPatch(['parent'], rest({ parent: null })), { link: 'http://example.test/a/', parent: 0 });
});

test('link は、項目がなくてもいつも合わせる', () => {
  assert.deepEqual(externalPatch([], rest()), { link: 'http://example.test/a/' });
});
