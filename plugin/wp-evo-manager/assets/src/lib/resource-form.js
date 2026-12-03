/**
 * コンテンツの編集画面（screens/ResourceEdit.jsx）の「画面の値」を作る関数。REST の応答 → 画面の値、新規作成の空の値。
 * 画面の状態を持たない関数だけを置く。window（wp.i18n・wpemBoot・document）にも触れないので、node だけで確かめられる
 * （tests/unit/resource-form.test.mjs）。起動時の値（分類の一覧）と、文字を戻す関数（lib/api.js。document に頼る）は引数で受け取る。
 * 使うのは screens/resource-edit/use-resource-load.js（読み込み）と、保存（use-resource-save.js）・ゴミ箱からの復元（ResourceEdit.jsx）。
 * 逆向き（画面の値 → 保存で送る本体）は lib/resource-payload.js。
 */
import { toLocalInput } from './resource-payload.js';

/** リンクだけのページの設定（REST の wpem_link）を、編集画面の値にする */
export function linkValues(l) {
  const v = l || {};
  return {
    link_enabled: !!v.enabled,
    // リンク先の指定のしかた: URL / サイト内のページ
    link_mode: v.post_id ? 'post' : 'url',
    link_url: v.url || '',
    link_post: v.post_id || 0,
    link_post_title: v.post_title || '',
    link_status: v.status === 301 ? 301 : 302,
    // ページ自身の URL（ここへの要求を転送する）
    own_url: v.permalink || '',
  };
}

/**
 * 新規作成の画面の値（まだ保存していないので id は 0）。
 * @param {string} type 投稿タイプ
 * @param {number} [parent] 親の ID（ツリーの「この下に作成」から。なければ最上位）
 * @param {boolean} [link] リンクだけのページとして作り始めるか
 */
export function emptyResource(type, parent, link) {
  return {
    ...linkValues({ enabled: !!link }),
    id: 0,
    type,
    title: '',
    content: '',
    excerpt: '',
    slug: '',
    status: 'draft',
    date: '',
    password: '',
    parent: parent || 0,
    menu_order: 0,
    template: '',
    comment_status: 'closed',
    ping_status: 'closed',
    sticky: false,
    featured_media: 0,
    hide_in_menu: false,
    menu_title: '',
    terms: {},
    link: '',
    unpublish_at: '',
    unpublish_to: 'draft',
  };
}

/**
 * メニューの設定（[wpem_menu] に表示するか・メニューでの表示名）の読み書き。
 * 投稿メタ（_wpem_hide_in_menu・_wpem_menu_title）として、コアの REST API の meta で本体と一緒に保存する。
 * コアは custom-fields に対応する投稿タイプにだけ meta を出すので、対応しない投稿タイプでは同じ値を wpem_menu の項目で送る
 * （includes/class-tree-menus.php）。送るほうは lib/resource-payload.js の menuPayload。
 */
export function menuSettingsFromRest(r) {
  const meta = r.meta && !Array.isArray(r.meta) ? r.meta : {};
  const field = r.wpem_menu || {};
  return {
    hide_in_menu: !!(meta._wpem_hide_in_menu ?? field.hide),
    menu_title: meta._wpem_menu_title ?? field.title ?? '',
  };
}

/**
 * REST の応答（/wp/v2/{rest_base}/{id}?context=edit）を、編集画面の値にする。
 * @param {object} r REST の応答
 * @param {object} ctx
 * @param {object} ctx.t 投稿タイプの情報（lib/api.js の postType() の形。taxonomies を使う）
 * @param {object[]} [ctx.taxonomies] 分類の一覧（boot.taxonomies。name と restBase を使う）
 * @param {(v: any) => string} ctx.rendered タイトル（{ raw, rendered }）を文字にする（lib/api.js の rendered）
 * @param {(s: string) => string} ctx.safeDecode URL エンコードされたスラッグを読める形に戻す（lib/api.js の safeDecode）
 */
export function fromRest(r, { t, taxonomies, rendered, safeDecode }) {
  const terms = {};
  t.taxonomies.forEach((tax) => {
    const tx = (taxonomies || []).find((x) => x.name === tax);
    if (tx && Array.isArray(r[tx.restBase])) terms[tax] = r[tx.restBase];
  });
  return {
    id: r.id,
    type: r.type,
    title: rendered(r.title),
    content: r.content ? r.content.raw || '' : '',
    excerpt: r.excerpt ? r.excerpt.raw || '' : '',
    slug: safeDecode(r.slug || ''),
    generated_slug: safeDecode(r.generated_slug || ''),
    status: r.status,
    date: r.date || '',
    date_gmt: r.date_gmt,
    modified: r.modified,
    password: r.password || '',
    parent: r.parent || 0,
    menu_order: r.menu_order || 0,
    template: r.template || '',
    comment_status: r.comment_status || 'closed',
    ping_status: r.ping_status || 'closed',
    sticky: !!r.sticky,
    featured_media: r.featured_media || 0,
    ...menuSettingsFromRest(r),
    author: r.author,
    terms,
    link: r.link,
    ...linkValues(r.wpem_link),
    // 公開終了日時（サイトの時刻）と公開終了後の状態（includes/class-unpublish.php の REST 項目 wpem_unpublish）
    unpublish_at: r.wpem_unpublish ? toLocalInput(r.wpem_unpublish.at) : '',
    unpublish_to: (r.wpem_unpublish && r.wpem_unpublish.to) || 'draft',
  };
}
