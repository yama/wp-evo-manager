// コンテンツの編集画面が、編集ロックの状態から決めること（plugin/wp-evo-manager/assets/src/lib/resource-lock.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockBlocksWrites, lockRefusal, LOCK_BLOCKING_STATUSES, REFUSED_BY_HOLDER, REFUSED_IDLE, REFUSED_NOT_HELD } from '../../plugin/wp-evo-manager/assets/src/lib/resource-lock.js';

const holder = { id: 2, name: 'Editor', avatar: '' };

test('書き込みを止めるのは、ロックを持っていない 4 つの状態', () => {
  assert.deepEqual(LOCK_BLOCKING_STATUSES, ['locked', 'viewing', 'lost', 'idle']);
});

test('ほかのユーザーが編集中・閲覧だけ・引き継がれた・操作がなくて外した間は、書き込みを止める', () => {
  for (const status of ['locked', 'viewing', 'lost', 'idle']) assert.equal(lockBlocksWrites(status), true, status);
});

test('対象外・ロックを取りに行っている途中・ロックを持っている間は、書き込みを止めない', () => {
  for (const status of ['off', 'checking', 'held']) assert.equal(lockBlocksWrites(status), false, status);
});

test('編集中のユーザーが分かっていれば、断った理由はそのユーザー', () => {
  assert.equal(lockRefusal({ status: 'locked', user: holder }), REFUSED_BY_HOLDER);
  assert.equal(lockRefusal({ status: 'viewing', user: holder }), REFUSED_BY_HOLDER);
  assert.equal(lockRefusal({ status: 'lost', user: holder }), REFUSED_BY_HOLDER);
});

test('操作がなくて外したあとは、編集の再開を促す', () => {
  assert.equal(lockRefusal({ status: 'idle', user: null }), REFUSED_IDLE);
});

test('操作がなくて外したあとでも、編集中のユーザーが分かっていれば、そのユーザーを知らせる', () => {
  assert.equal(lockRefusal({ status: 'idle', user: holder }), REFUSED_BY_HOLDER);
});

test('閲覧だけ・引き継がれたあとで、もう誰も編集していなければ、引き継ぎを促す', () => {
  assert.equal(lockRefusal({ status: 'viewing', user: null }), REFUSED_NOT_HELD);
  assert.equal(lockRefusal({ status: 'lost', user: null }), REFUSED_NOT_HELD);
});
