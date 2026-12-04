// 続けて押すキーの判定（plugin/wp-evo-manager/assets/src/lib/key-sequence.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepSequence, sequenceCandidates } from '../../plugin/wp-evo-manager/assets/src/lib/key-sequence.js';

const SHORTCUTS = [
  { name: 'help', keys: ['?'] },
  { name: 'tree', keys: ['g', 't'] },
  { name: 'home', keys: ['g', 'h'] },
  { name: 'new', keys: ['c'] },
];

const press = (keys) => keys.reduce((s, k) => stepSequence(SHORTCUTS, s.pending, k), { pending: [], match: null });

test('1 つのキーのショートカットは、押したときに決まる', () => {
  assert.equal(press(['?']).match.name, 'help');
  assert.equal(press(['c']).match.name, 'new');
});

test('「g」だけでは決まらず、続きを待つ', () => {
  assert.deepEqual(press(['g']), { pending: ['g'], match: null });
});

test('「g」のあとに「t」で、ツリーへ移るショートカットに決まる', () => {
  assert.deepEqual(press(['g', 't']), { pending: [], match: SHORTCUTS[1] });
});

test('続かないキーを押したら、待つのをやめる', () => {
  assert.deepEqual(press(['g', 'x']), { pending: [], match: null });
});

test('続かないキーが別のショートカットの始まりなら、そこから数え直す', () => {
  assert.equal(press(['g', 'c']).match.name, 'new');
  assert.deepEqual(press(['g', 'g']), { pending: ['g'], match: null });
  assert.equal(press(['g', 'g', 'h']).match.name, 'home');
});

test('ショートカットに関係のないキーは、何も起こさない', () => {
  assert.deepEqual(press(['t']), { pending: [], match: null });
});

test('待っている間に続けて押せるショートカットを返す', () => {
  assert.deepEqual(sequenceCandidates(SHORTCUTS, ['g']).map((s) => s.name), ['tree', 'home']);
  assert.deepEqual(sequenceCandidates(SHORTCUTS, []), []);
});
