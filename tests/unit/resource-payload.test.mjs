// コンテンツの編集画面が保存で送る本体と、保存前の検証（plugin/wp-evo-manager/assets/src/lib/resource-payload.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, validateUnpublish, toLocalInput, UNPUBLISH_NOT_FUTURE, UNPUBLISH_NOT_AFTER_PUBLISH } from '../../plugin/wp-evo-manager/assets/src/lib/resource-payload.js';

// 投稿タイプの情報（lib/api.js の postType() の形のうち、使うものだけ）
const PAGE = { hierarchical: true, link: true, templates: [{ file: 'wide.php', name: 'Wide' }], supports: ['title', 'editor', 'excerpt', 'thumbnail', 'comments', 'page-attributes', 'custom-fields', 'revisions'] };
const POST = { hierarchical: false, link: false, templates: [], supports: ['title', 'editor', 'excerpt', 'thumbnail', 'comments', 'trackbacks', 'custom-fields'] };
// 階層型のカスタム投稿タイプ（custom-fields に対応しない）
const MANUAL = { hierarchical: true, link: false, templates: [], supports: ['title', 'editor'] };
// 階層型ではないが、並び順を持つ投稿タイプ
const ORDERED = { hierarchical: false, link: false, templates: [], supports: ['title', 'page-attributes'] };
const BARE = { hierarchical: false, link: false, templates: [], supports: ['title'] };

const TAXONOMIES = [
  { name: 'category', restBase: 'categories' },
  { name: 'post_tag', restBase: 'tags' },
];

/** 保存済みのコンテンツを開いたときの画面の値（fromRest の形） */
const saved = (over = {}) => ({
  id: 10,
  type: 'page',
  title: 'About',
  content: '<p>Hello</p>',
  excerpt: 'Short',
  slug: 'about',
  status: 'publish',
  date: '2026-11-01T09:30:00',
  date_gmt: '2026-11-01T00:30:00',
  password: '',
  parent: 3,
  menu_order: 20,
  template: '',
  comment_status: 'closed',
  ping_status: 'closed',
  sticky: false,
  featured_media: 0,
  hide_in_menu: false,
  menu_title: '',
  terms: {},
  link: 'https://example.test/about/',
  link_enabled: false,
  link_mode: 'url',
  link_url: '',
  link_post: 0,
  link_post_title: '',
  link_status: 302,
  unpublish_at: '',
  unpublish_to: 'draft',
  ...over,
});

/** 新規作成の画面の値（emptyResource の形） */
const fresh = (over = {}) => saved({ id: 0, title: '', content: '', excerpt: '', slug: '', status: 'draft', date: '', date_gmt: undefined, parent: 0, menu_order: 0, link: '', ...over });

/** 保存済みのコンテンツで、over だけを画面で変えたときに送る本体 */
const payloadAfter = (over, t = PAGE, extra = {}) => {
  const orig = saved(extra.orig);
  return buildPayload({ ...orig, ...over }, { orig, t, taxonomies: TAXONOMIES, dateTouched: false, ...extra.ctx });
};

const LINK_OFF = { enabled: false, url: '', post_id: 0, status: 302 };

test('何も変えずに保存すると、親・並び順・メニューの設定・公開終了・日時は送らない', () => {
  assert.deepEqual(payloadAfter({}), {
    title: 'About',
    status: 'publish',
    slug: 'about',
    password: '',
    content: '<p>Hello</p>',
    excerpt: 'Short',
    template: '',
    comment_status: 'closed',
    featured_media: 0,
    wpem_link: LINK_OFF,
  });
});

test('新規作成では、親と「末尾へ」（wpem_order）と公開終了を送る', () => {
  const res = fresh({ title: 'New', parent: 3 });
  assert.deepEqual(buildPayload(res, { orig: res, t: PAGE, taxonomies: TAXONOMIES, dateTouched: false }), {
    title: 'New',
    status: 'draft',
    slug: '',
    password: '',
    content: '',
    excerpt: '',
    parent: 3,
    wpem_order: 'last',
    template: '',
    comment_status: 'closed',
    featured_media: 0,
    wpem_link: LINK_OFF,
  });
  // 読み込んだ値がまだない（orig が null）ときは、公開終了も送る
  assert.deepEqual(buildPayload(res, { orig: null, t: PAGE, taxonomies: TAXONOMIES, dateTouched: false }).wpem_unpublish, { at: '', to: 'draft' });
});

test('新規作成で「順序」を 0 以外にすると、その値を送り、「末尾へ」は送らない', () => {
  const res = fresh({ menu_order: ' 7 ' });
  const d = buildPayload(res, { orig: res, t: PAGE, taxonomies: TAXONOMIES, dateTouched: false });
  assert.equal(d.menu_order, 7);
  assert.ok(!('wpem_order' in d));
  // 数にならない入力は 0 として送る
  const junk = fresh({ menu_order: 'abc' });
  assert.equal(buildPayload(junk, { orig: junk, t: PAGE, taxonomies: TAXONOMIES, dateTouched: false }).menu_order, 0);
  // 空白つきの 0 は、変えていないとみなす
  const zero = fresh({ menu_order: ' 0 ' });
  assert.equal(buildPayload(zero, { orig: zero, t: PAGE, taxonomies: TAXONOMIES, dateTouched: false }).wpem_order, 'last');
});

test('親だけを変えると、親と「末尾へ」を送る。並び順も変えると、並び順の値を送る', () => {
  const moved = payloadAfter({ parent: 5 });
  assert.equal(moved.parent, 5);
  assert.equal(moved.wpem_order, 'last');
  assert.ok(!('menu_order' in moved));

  const both = payloadAfter({ parent: 5, menu_order: '30' });
  assert.equal(both.parent, 5);
  assert.equal(both.menu_order, 30);
  assert.ok(!('wpem_order' in both));
});

test('並び順だけを変えると、並び順だけを送る（文字と数の違いは、変更とみなさない）', () => {
  const d = payloadAfter({ menu_order: '21' });
  assert.equal(d.menu_order, 21);
  assert.ok(!('parent' in d));
  assert.ok(!('wpem_order' in d));

  const same = payloadAfter({ menu_order: '20', parent: '3' });
  assert.ok(!('menu_order' in same));
  assert.ok(!('parent' in same));
  assert.ok(!('wpem_order' in same));
});

test('階層型ではない投稿タイプは親を送らず、並び順を持つときだけ並び順を送る', () => {
  const ordered = payloadAfter({ parent: 5, menu_order: 21 }, ORDERED);
  assert.ok(!('parent' in ordered));
  assert.equal(ordered.menu_order, 21);
  // 親が変わっても、階層型でなければ「末尾へ」は送らない
  assert.ok(!('wpem_order' in payloadAfter({ parent: 5 }, ORDERED)));
  // 新規作成は「末尾へ」
  const res = fresh({ type: 'ordered' });
  assert.equal(buildPayload(res, { orig: res, t: ORDERED, taxonomies: [], dateTouched: false }).wpem_order, 'last');

  const bare = payloadAfter({ parent: 5, menu_order: 21 }, BARE);
  assert.deepEqual(bare, { title: 'About', status: 'publish', slug: 'about', password: '' });
});

test('投稿タイプが対応する項目だけを送る（本文・抜粋・テンプレート・コメント・トラックバック・アイキャッチ・先頭に固定）', () => {
  const d = payloadAfter({ type: 'post', sticky: 1, featured_media: 44, ping_status: 'open' }, POST, { orig: { type: 'post' } });
  assert.deepEqual(d, {
    title: 'About',
    status: 'publish',
    slug: 'about',
    password: '',
    content: '<p>Hello</p>',
    excerpt: 'Short',
    comment_status: 'closed',
    ping_status: 'open',
    featured_media: 44,
    sticky: true,
  });
  // テンプレートは、選べるものがある投稿タイプだけ
  assert.equal(payloadAfter({ template: 'wide.php' }).template, 'wide.php');
  assert.ok(!('template' in payloadAfter({ template: 'wide.php' }, MANUAL)));
});

test('ページビルダーのページは本文を送らない', () => {
  assert.ok(!('content' in payloadAfter({ builder: 'elementor' })));
  assert.equal(payloadAfter({ builder: '' }).content, '<p>Hello</p>');
});

test('予約（future）は publish として送り、非公開ではパスワードを空にする', () => {
  assert.equal(payloadAfter({ status: 'future' }).status, 'publish');
  assert.equal(payloadAfter({ status: 'private', password: 'secret' }).password, '');
  assert.equal(payloadAfter({ status: 'publish', password: 'secret' }).password, 'secret');
});

test('公開日時は、欄を触ったときだけ送る（空にしたら null）', () => {
  assert.ok(!('date' in payloadAfter({ date: '2026-12-24T10:00' })));
  assert.equal(payloadAfter({ date: '2026-12-24T10:00' }, PAGE, { ctx: { dateTouched: true } }).date, '2026-12-24T10:00:00');
  assert.equal(payloadAfter({}, PAGE, { ctx: { dateTouched: true } }).date, '2026-11-01T09:30:00');
  assert.equal(payloadAfter({ date: '' }, PAGE, { ctx: { dateTouched: true } }).date, null);
});

test('メニューの設定は、custom-fields に対応する投稿タイプでは meta で送る', () => {
  assert.deepEqual(payloadAfter({ hide_in_menu: true, menu_title: '短い名前' }).meta, { _wpem_hide_in_menu: true, _wpem_menu_title: '短い名前' });
  assert.ok(!('wpem_menu' in payloadAfter({ hide_in_menu: true })));
  assert.deepEqual(payloadAfter({ menu_title: 'T' }).meta, { _wpem_hide_in_menu: false, _wpem_menu_title: 'T' });
});

test('メニューの設定は、custom-fields に対応しない投稿タイプでは wpem_menu で送る', () => {
  const d = payloadAfter({ hide_in_menu: true, menu_title: '設定' }, MANUAL);
  assert.deepEqual(d.wpem_menu, { hide: true, title: '設定' });
  assert.ok(!('meta' in d));
});

test('メニューの設定は、既定のままなら送らず、設定を既定に戻したときは送る', () => {
  for (const t of [PAGE, MANUAL]) {
    const untouched = payloadAfter({}, t);
    assert.ok(!('meta' in untouched) && !('wpem_menu' in untouched));
  }
  // 設定があるものは、変えていなくても送る
  assert.deepEqual(payloadAfter({}, PAGE, { orig: { menu_title: 'T' } }).meta, { _wpem_hide_in_menu: false, _wpem_menu_title: 'T' });
  // 既定に戻した
  assert.deepEqual(payloadAfter({ hide_in_menu: false }, PAGE, { orig: { hide_in_menu: true } }).meta, { _wpem_hide_in_menu: false, _wpem_menu_title: '' });
  assert.deepEqual(payloadAfter({ hide_in_menu: false, menu_title: '' }, MANUAL, { orig: { hide_in_menu: true, menu_title: 'T' } }).wpem_menu, { hide: false, title: '' });
  // 読み込んだ値がまだなく、既定のままなら送らない
  const res = fresh();
  const d = buildPayload(res, { orig: null, t: PAGE, taxonomies: [], dateTouched: false });
  assert.ok(!('meta' in d) && !('wpem_menu' in d));
});

test('リンクだけのページの設定は、対応する投稿タイプでいつも送り、リンク先は選んでいる指定のしかたのものだけにする', () => {
  assert.deepEqual(payloadAfter({ link_enabled: true, link_mode: 'url', link_url: 'https://example.com/', link_post: 8, link_status: 301 }).wpem_link, { enabled: true, url: 'https://example.com/', post_id: 0, status: 301 });
  assert.deepEqual(payloadAfter({ link_enabled: true, link_mode: 'post', link_url: 'https://example.com/', link_post: 8 }).wpem_link, { enabled: true, url: 'https://example.com/', post_id: 8, status: 302 });
  assert.ok(!('wpem_link' in payloadAfter({ link_enabled: true }, POST)));
});

test('分類は、登録されているものだけを REST の名前で送る', () => {
  const d = payloadAfter({ terms: { category: [1, 2], post_tag: [], unknown_tax: [9] } }, POST);
  assert.deepEqual(d.categories, [1, 2]);
  assert.deepEqual(d.tags, []);
  assert.ok(!('unknown_tax' in d));
  // 分類の一覧がなくても落ちない
  assert.ok(!('categories' in buildPayload(saved({ terms: { category: [1] } }), { orig: saved(), t: POST, taxonomies: undefined, dateTouched: false })));
});

test('公開終了は、日時を変えたとき・日時があって終了後の状態を変えたときだけ送る', () => {
  assert.deepEqual(payloadAfter({ unpublish_at: '2027-01-01T00:00' }).wpem_unpublish, { at: '2027-01-01T00:00:00', to: 'draft' });
  // 予定を消す
  assert.deepEqual(payloadAfter({ unpublish_at: '' }, PAGE, { orig: { unpublish_at: '2027-01-01T00:00', unpublish_to: 'trash' } }).wpem_unpublish, { at: '', to: 'trash' });
  // 終了後の状態だけを変えた
  assert.deepEqual(payloadAfter({ unpublish_to: 'private' }, PAGE, { orig: { unpublish_at: '2027-01-01T00:00' } }).wpem_unpublish, { at: '2027-01-01T00:00:00', to: 'private' });
  // 日時がないまま、終了後の状態だけを変えても送らない
  assert.ok(!('wpem_unpublish' in payloadAfter({ unpublish_to: 'private' })));
  // 変えていない
  assert.ok(!('wpem_unpublish' in payloadAfter({}, PAGE, { orig: { unpublish_at: '2027-01-01T00:00', unpublish_to: 'trash' } })));
});

test('toLocalInput は、REST の日時を datetime-local の形にする', () => {
  assert.equal(toLocalInput('2026-11-01T09:30:00'), '2026-11-01T09:30');
  assert.equal(toLocalInput(''), '');
  assert.equal(toLocalInput(undefined), '');
});

test('公開終了の検証: 日時がなければ問題なし', () => {
  assert.equal(validateUnpublish(saved(), { orig: saved(), dateTouched: false, now: '2026-12-03T12:00' }), '');
});

test('公開終了の検証: 変えた日時は、いまより後でなければならない（変えていない過去の日時は通す）', () => {
  const now = '2026-12-03T12:00';
  const orig = saved();
  assert.equal(validateUnpublish(saved({ unpublish_at: '2026-12-03T11:59' }), { orig, dateTouched: false, now }), UNPUBLISH_NOT_FUTURE);
  assert.equal(validateUnpublish(saved({ unpublish_at: now }), { orig, dateTouched: false, now }), UNPUBLISH_NOT_FUTURE);
  assert.equal(validateUnpublish(saved({ unpublish_at: '2026-12-03T12:01' }), { orig, dateTouched: false, now }), '');
  // 読み込んだ値がまだないときは、変えたものとして確かめる
  assert.equal(validateUnpublish(saved({ unpublish_at: '2026-12-03T11:59' }), { orig: null, dateTouched: false, now }), UNPUBLISH_NOT_FUTURE);
  // 保存済みの過去の日時（公開終了の処理を待っている）は、そのまま保存できる
  const past = saved({ unpublish_at: '2026-12-01T00:00' });
  assert.equal(validateUnpublish(past, { orig: past, dateTouched: false, now }), '');
});

test('公開終了の検証: 公開日時より後でなければならない（公開日時が決まっているか、欄を触ったとき）', () => {
  const now = '2026-12-03T12:00';
  const orig = saved();
  const scheduled = { date: '2026-12-24T10:00:00', date_gmt: '2026-12-24T01:00:00' };
  assert.equal(validateUnpublish(saved({ ...scheduled, unpublish_at: '2026-12-24T10:00' }), { orig, dateTouched: false, now }), UNPUBLISH_NOT_AFTER_PUBLISH);
  assert.equal(validateUnpublish(saved({ ...scheduled, unpublish_at: '2026-12-24T10:01' }), { orig, dateTouched: false, now }), '');
  // 下書き（公開日時が決まっていない。date_gmt が空）は、公開日時の欄を触ったときだけ比べる
  const draft = { date: '2026-12-24T10:00:00', date_gmt: null, unpublish_at: '2026-12-10T00:00' };
  assert.equal(validateUnpublish(saved(draft), { orig, dateTouched: false, now }), '');
  assert.equal(validateUnpublish(saved(draft), { orig, dateTouched: true, now }), UNPUBLISH_NOT_AFTER_PUBLISH);
  // 公開日時を空にしたら比べない
  assert.equal(validateUnpublish(saved({ ...draft, date: '' }), { orig, dateTouched: true, now }), '');
});
