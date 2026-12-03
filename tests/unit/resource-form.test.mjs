// コンテンツの編集画面の「画面の値」を作る関数（plugin/wp-evo-manager/assets/src/lib/resource-form.js）。
// REST の応答の形 → 画面の値の形、新規作成の空の値。ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromRest, emptyResource, linkValues, menuSettingsFromRest } from '../../plugin/wp-evo-manager/assets/src/lib/resource-form.js';
import { buildPayload } from '../../plugin/wp-evo-manager/assets/src/lib/resource-payload.js';

// 投稿タイプの情報（lib/api.js の postType() の形のうち、使うものだけ）
const PAGE = { taxonomies: [], hierarchical: true, link: true, templates: [], supports: ['title', 'editor', 'page-attributes', 'custom-fields'] };
const POST = { taxonomies: ['category', 'post_tag'], hierarchical: false, link: false, templates: [], supports: ['title', 'editor', 'custom-fields'] };

const TAXONOMIES = [
  { name: 'category', restBase: 'categories' },
  { name: 'post_tag', restBase: 'tags' },
];

// lib/api.js の rendered・safeDecode の代わり（本物は document に頼るので、ここでは「通ったこと」が分かる形にする）
const rendered = (v) => `T:${v && typeof v === 'object' ? v.raw : v || ''}`;
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
};
const ctx = (t = PAGE) => ({ t, taxonomies: TAXONOMIES, rendered, safeDecode });

/** コアの REST の応答（/wp/v2/pages/10?context=edit）のうち、画面が使うもの */
const restPage = (over = {}) => ({
  id: 10,
  type: 'page',
  title: { raw: 'About', rendered: 'About' },
  content: { raw: '<p>Hello</p>', rendered: '<p>Hello</p>\n' },
  excerpt: { raw: 'Short', rendered: '<p>Short</p>\n' },
  slug: '%e4%bc%9a%e7%a4%be',
  generated_slug: 'about',
  status: 'publish',
  date: '2026-11-01T09:30:00',
  date_gmt: '2026-11-01T00:30:00',
  modified: '2026-11-02T10:00:00',
  password: '',
  parent: 3,
  menu_order: 20,
  template: 'wide.php',
  comment_status: 'open',
  ping_status: 'open',
  featured_media: 7,
  author: 1,
  link: 'http://example.test/about/',
  meta: { _wpem_hide_in_menu: true, _wpem_menu_title: 'Company' },
  wpem_link: { enabled: false, url: '', post_id: 0, post_title: '', status: 302, permalink: 'http://example.test/about/' },
  wpem_unpublish: { at: '2026-12-31T23:59:00', to: 'private' },
  ...over,
});

test('linkValues: 設定がない（null・undefined）ときは、リンクではない既定の値にする', () => {
  const expected = { link_enabled: false, link_mode: 'url', link_url: '', link_post: 0, link_post_title: '', link_status: 302, own_url: '' };
  assert.deepEqual(linkValues(null), expected);
  assert.deepEqual(linkValues(undefined), expected);
});

test('linkValues: URL へのリンクは link_mode が url になる', () => {
  assert.deepEqual(linkValues({ enabled: true, url: 'https://example.com/', post_id: 0, status: 301, permalink: 'http://example.test/go/' }), {
    link_enabled: true,
    link_mode: 'url',
    link_url: 'https://example.com/',
    link_post: 0,
    link_post_title: '',
    link_status: 301,
    own_url: 'http://example.test/go/',
  });
});

test('linkValues: サイト内のページへのリンク（post_id がある）は link_mode が post になる', () => {
  const v = linkValues({ enabled: true, url: '', post_id: 12, post_title: 'Contact', status: 302 });
  assert.equal(v.link_mode, 'post');
  assert.equal(v.link_post, 12);
  assert.equal(v.link_post_title, 'Contact');
});

test('linkValues: 転送の種類は 301 のときだけ 301、それ以外（302・未指定・ほかの値）は 302 にする', () => {
  assert.equal(linkValues({ status: 301 }).link_status, 301);
  assert.equal(linkValues({ status: 302 }).link_status, 302);
  assert.equal(linkValues({}).link_status, 302);
  assert.equal(linkValues({ status: 307 }).link_status, 302);
  // 文字列の '301' は 301 とみなさない（REST は数値で返す）
  assert.equal(linkValues({ status: '301' }).link_status, 302);
});

test('menuSettingsFromRest: custom-fields に対応する投稿タイプでは meta から読む', () => {
  assert.deepEqual(menuSettingsFromRest({ meta: { _wpem_hide_in_menu: true, _wpem_menu_title: 'Menu' } }), { hide_in_menu: true, menu_title: 'Menu' });
});

test('menuSettingsFromRest: meta がない投稿タイプでは wpem_menu の項目から読む', () => {
  assert.deepEqual(menuSettingsFromRest({ wpem_menu: { hide: true, title: 'Manual' } }), { hide_in_menu: true, menu_title: 'Manual' });
});

test('menuSettingsFromRest: meta が空の配列（PHP の空の連想配列）のときは wpem_menu を使う', () => {
  assert.deepEqual(menuSettingsFromRest({ meta: [], wpem_menu: { hide: true, title: 'Manual' } }), { hide_in_menu: true, menu_title: 'Manual' });
});

test('menuSettingsFromRest: meta に値があれば、偽の値（false・空文字）でも wpem_menu より優先する', () => {
  assert.deepEqual(menuSettingsFromRest({ meta: { _wpem_hide_in_menu: false, _wpem_menu_title: '' }, wpem_menu: { hide: true, title: 'Other' } }), { hide_in_menu: false, menu_title: '' });
});

test('menuSettingsFromRest: どちらもないときは「表示する・表示名なし」にする', () => {
  assert.deepEqual(menuSettingsFromRest({}), { hide_in_menu: false, menu_title: '' });
});

test('emptyResource: 新規作成の値は、id が 0 の下書きで、親は渡した ID になる', () => {
  const r = emptyResource('page', 5);
  assert.equal(r.id, 0);
  assert.equal(r.type, 'page');
  assert.equal(r.status, 'draft');
  assert.equal(r.parent, 5);
  assert.equal(r.title, '');
  assert.equal(r.content, '');
  assert.equal(r.link_enabled, false);
  assert.equal(r.unpublish_at, '');
  assert.equal(r.unpublish_to, 'draft');
  assert.deepEqual(r.terms, {});
});

test('emptyResource: 親を渡さない（undefined・NaN）ときは最上位（0）にする', () => {
  assert.equal(emptyResource('page').parent, 0);
  assert.equal(emptyResource('page', NaN).parent, 0);
});

test('emptyResource: リンクとして作り始めると link_enabled が true になる（URL の指定から始める）', () => {
  const r = emptyResource('page', 0, true);
  assert.equal(r.link_enabled, true);
  assert.equal(r.link_mode, 'url');
  // link は表示用の URL（まだない）。リンクの設定とは別の項目
  assert.equal(r.link, '');
});

test('emptyResource: 何も入力しないで作った値から、保存で送る本体を作れる（buildPayload が読む項目がそろっている）', () => {
  const d = buildPayload(emptyResource('page', 5), { orig: emptyResource('page', 5), t: PAGE, taxonomies: TAXONOMIES, dateTouched: false });
  assert.equal(d.title, '');
  assert.equal(d.status, 'draft');
});

test('fromRest: コアの REST の応答を、画面の値の形にする', () => {
  assert.deepEqual(fromRest(restPage(), ctx()), {
    id: 10,
    type: 'page',
    title: 'T:About',
    content: '<p>Hello</p>',
    excerpt: 'Short',
    slug: '会社',
    generated_slug: 'about',
    status: 'publish',
    date: '2026-11-01T09:30:00',
    date_gmt: '2026-11-01T00:30:00',
    modified: '2026-11-02T10:00:00',
    password: '',
    parent: 3,
    menu_order: 20,
    template: 'wide.php',
    comment_status: 'open',
    ping_status: 'open',
    sticky: false,
    featured_media: 7,
    hide_in_menu: true,
    menu_title: 'Company',
    author: 1,
    terms: {},
    link: 'http://example.test/about/',
    link_enabled: false,
    link_mode: 'url',
    link_url: '',
    link_post: 0,
    link_post_title: '',
    link_status: 302,
    own_url: 'http://example.test/about/',
    unpublish_at: '2026-12-31T23:59',
    unpublish_to: 'private',
  });
});

test('fromRest: 本文と抜粋は raw（編集用の内容）を使い、rendered は使わない', () => {
  const r = fromRest(restPage({ content: { raw: '[shortcode]', rendered: '<p>expanded</p>' }, excerpt: { raw: '', rendered: '<p>auto</p>' } }), ctx());
  assert.equal(r.content, '[shortcode]');
  assert.equal(r.excerpt, '');
});

test('fromRest: 投稿タイプが対応しない項目（応答にない項目）は既定の値にする', () => {
  const r = fromRest({ id: 11, type: 'manual', title: { raw: 'Bare' }, status: 'draft', slug: '' }, ctx());
  assert.equal(r.content, '');
  assert.equal(r.excerpt, '');
  assert.equal(r.slug, '');
  assert.equal(r.generated_slug, '');
  assert.equal(r.date, '');
  assert.equal(r.password, '');
  assert.equal(r.parent, 0);
  assert.equal(r.menu_order, 0);
  assert.equal(r.template, '');
  assert.equal(r.comment_status, 'closed');
  assert.equal(r.ping_status, 'closed');
  assert.equal(r.sticky, false);
  assert.equal(r.featured_media, 0);
  assert.equal(r.hide_in_menu, false);
  assert.equal(r.menu_title, '');
  assert.equal(r.link_enabled, false);
  assert.equal(r.unpublish_at, '');
  assert.equal(r.unpublish_to, 'draft');
});

test('fromRest: 不正な % の並びのスラッグは、例外にせずそのまま持つ', () => {
  assert.equal(fromRest(restPage({ slug: '100%-off' }), ctx()).slug, '100%-off');
});

test('fromRest: 分類は、投稿タイプが持つものだけを、分類の名前をキーにして持つ（REST の項目名は restBase）', () => {
  const r = fromRest(restPage({ type: 'post', categories: [2, 5], tags: [], unrelated: [9] }), ctx(POST));
  assert.deepEqual(r.terms, { category: [2, 5], post_tag: [] });
});

test('fromRest: 応答にない分類・一覧にない分類は terms に入れない', () => {
  // tags が応答にない
  assert.deepEqual(fromRest(restPage({ type: 'post', categories: [2] }), ctx(POST)).terms, { category: [2] });
  // 投稿タイプは genre を持つが、分類の一覧（boot.taxonomies）にない
  assert.deepEqual(fromRest(restPage({ genre: [1] }), ctx({ ...PAGE, taxonomies: ['genre'] })).terms, {});
  // 分類の一覧がない（undefined）
  assert.deepEqual(fromRest(restPage({ type: 'post', categories: [2] }), { ...ctx(POST), taxonomies: undefined }).terms, {});
});

test('fromRest: リンクだけのページの設定（wpem_link）を画面の値にする。表示用の URL（link）とは別に持つ', () => {
  const r = fromRest(restPage({ wpem_link: { enabled: true, url: '', post_id: 12, post_title: 'Contact', status: 301, permalink: 'http://example.test/go/' } }), ctx());
  assert.equal(r.link, 'http://example.test/about/');
  assert.equal(r.link_enabled, true);
  assert.equal(r.link_mode, 'post');
  assert.equal(r.link_post, 12);
  assert.equal(r.link_post_title, 'Contact');
  assert.equal(r.link_status, 301);
  assert.equal(r.own_url, 'http://example.test/go/');
});

test('fromRest: 公開終了日時は datetime-local の形（分まで）にし、設定がなければ空・公開終了後は下書きにする', () => {
  assert.equal(fromRest(restPage(), ctx()).unpublish_at, '2026-12-31T23:59');
  const none = fromRest(restPage({ wpem_unpublish: { at: '', to: '' } }), ctx());
  assert.equal(none.unpublish_at, '');
  assert.equal(none.unpublish_to, 'draft');
  const missing = fromRest(restPage({ wpem_unpublish: undefined }), ctx());
  assert.equal(missing.unpublish_at, '');
  assert.equal(missing.unpublish_to, 'draft');
});

test('fromRest: 読み込んだままの値からは、保存で送る本体に「変えたときだけ送る」親と並び順が入らない', () => {
  const r = fromRest(restPage(), ctx());
  const d = buildPayload(r, { orig: r, t: PAGE, taxonomies: TAXONOMIES, dateTouched: false });
  assert.equal('parent' in d, false);
  assert.equal('menu_order' in d, false);
});
