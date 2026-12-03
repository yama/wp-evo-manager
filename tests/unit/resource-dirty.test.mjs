// 編集画面の「未保存」の印（plugin/wp-evo-manager/assets/src/lib/resource-dirty.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIRTY_MARK, stripDirtyMark, titleWithDirtyMark } from '../../plugin/wp-evo-manager/assets/src/lib/resource-dirty.js';

const TITLE = 'Evo Manager ‹ Site — WordPress';

test('未保存なら、タイトルの先頭に印を付ける', () => {
  assert.equal(DIRTY_MARK, '● ');
  assert.equal(titleWithDirtyMark(TITLE, true), `● ${TITLE}`);
});

test('すでに印があるタイトルに、印を 2 つは付けない', () => {
  assert.equal(titleWithDirtyMark(`● ${TITLE}`, true), `● ${TITLE}`);
});

test('未保存でなければ、印を外したタイトルにする', () => {
  assert.equal(titleWithDirtyMark(`● ${TITLE}`, false), TITLE);
  assert.equal(titleWithDirtyMark(TITLE, false), TITLE);
});

test('印を外すのは先頭の 1 つだけで、途中の「●」や、空白の続かない「●」は残す', () => {
  assert.equal(stripDirtyMark(`● ● ${TITLE}`), `● ${TITLE}`);
  assert.equal(stripDirtyMark(`A ● ${TITLE}`), `A ● ${TITLE}`);
  assert.equal(stripDirtyMark(`●${TITLE}`), `●${TITLE}`);
  assert.equal(stripDirtyMark(''), '');
});
