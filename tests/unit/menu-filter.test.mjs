// 上部メニュー「WordPress」の絞り込み（plugin/wp-evo-manager/assets/src/lib/menu-filter.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterMenuItems, normalizeMenuText } from '../../plugin/wp-evo-manager/assets/src/lib/menu-filter.js';

const MENU = [
  { label: 'ダッシュボード', en: ['Dashboard'], children: [{ label: 'ホーム', en: ['Home'] }, { label: '更新', en: ['Updates'] }] },
  { label: '投稿', en: ['Posts', 'Writing'], children: [{ label: '投稿一覧', en: ['All Posts'] }, { label: 'カテゴリー', en: ['Categories'] }, { label: 'タグ', en: ['Tags'] }] },
  { label: 'メディア', en: ['Media'], children: [{ label: 'ライブラリ', en: ['Library'] }] },
  { label: 'お問い合わせ', children: [{ label: 'コンタクトフォーム' }] },
];

const labels = (items) => items.map((m) => [m.label, (m.children || []).map((c) => c.label)]);

test('入力が空なら、すべての項目をそのまま出す', () => {
  assert.equal(filterMenuItems(MENU, ''), MENU);
  assert.equal(filterMenuItems(MENU, '   '), MENU);
});

test('親の名前に当たれば、その子をすべて出す', () => {
  assert.deepEqual(labels(filterMenuItems(MENU, '投稿')), [['投稿', ['投稿一覧', 'カテゴリー', 'タグ']]]);
});

test('親に当たらなければ、当たった子だけを親の下に出し、子だけに当たった印を付ける', () => {
  const found = filterMenuItems(MENU, 'カテゴリー');
  assert.deepEqual(labels(found), [['投稿', ['カテゴリー']]]);
  assert.equal(found[0].matchedChildren, true);
  assert.equal(filterMenuItems(MENU, '投稿')[0].matchedChildren, undefined);
});

test('日本語の画面でも、元の英語の名前で探せる（大文字・小文字は区別しない）', () => {
  assert.deepEqual(labels(filterMenuItems(MENU, 'media')), [['メディア', ['ライブラリ']]]);
  assert.deepEqual(labels(filterMenuItems(MENU, 'TAGS')), [['投稿', ['タグ']]]);
});

test('全角の英数字でも探せ、空白で区切った言葉はすべてを含むものに絞る', () => {
  assert.deepEqual(labels(filterMenuItems(MENU, 'ｐｏｓｔｓ')), [['投稿', ['投稿一覧', 'カテゴリー', 'タグ']]]);
  assert.deepEqual(labels(filterMenuItems(MENU, 'all posts')), [['投稿', ['投稿一覧']]]);
});

test('英語の名前がない項目（翻訳のないプラグインなど）も、表示の名前で探せる', () => {
  assert.deepEqual(labels(filterMenuItems(MENU, 'フォーム')), [['お問い合わせ', ['コンタクトフォーム']]]);
});

test('どれにも当たらなければ空にする', () => {
  assert.deepEqual(filterMenuItems(MENU, 'zzz'), []);
});

test('比べるときは、全角・半角と大文字・小文字の違いを無視する', () => {
  assert.equal(normalizeMenuText(' ＡＢＣ abc '), 'abc abc');
});
