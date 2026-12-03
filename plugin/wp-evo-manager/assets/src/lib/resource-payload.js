/**
 * コンテンツの編集画面（screens/ResourceEdit.jsx）の、保存で送る本体と、保存前の検証。画面の状態を持たない関数だけを置く。
 * window（wp.i18n・wpemBoot）にも触れないので、node だけで確かめられる（tests/unit/resource-payload.test.mjs）。
 * 使うのは screens/resource-edit/use-resource-save.js（公開日時の欄の表示は ResourceEdit.jsx が toLocalInput を使う）。
 *
 *   res  … 画面の値（lib/resource-form.js の fromRest・emptyResource の形）
 *   orig … 読み込んだとき・最後に保存したときの値（同じ形）。「変えたときだけ送る」の比較の相手。まだなければ null
 *   t    … 投稿タイプの情報（lib/api.js の postType() の形。supports・hierarchical・templates・link を使う）
 */

/** REST の date（サイトのローカル時刻 "YYYY-MM-DDTHH:MM:SS"）を datetime-local 用へ */
export const toLocalInput = (d) => (d ? d.slice(0, 16) : '');

/**
 * メニューの設定（[wpem_menu] に表示するか・メニューでの表示名）を送る項目。
 * 送り先が投稿タイプで 2 つに分かれるのは、サーバーの側の事情で、画面だけでは 1 つにまとめられない:
 *   - custom-fields に対応する投稿タイプ: コアの REST API の meta（register_post_meta で登録した _wpem_hide_in_menu・_wpem_menu_title）。
 *     この投稿タイプには wpem_menu の項目を登録していない（includes/class-tree-menus.php の register_rest_fields）ので、wpem_menu で送っても無視される
 *   - 対応しない投稿タイプ: コアが meta を出さず、meta で送っても無視されるので、同じ値を wpem_menu の項目で送る
 * 読むほうは lib/resource-form.js の menuSettingsFromRest（同じ 2 とおりを 1 つの形にする）。
 * @returns {object} 送る本体に足す項目（meta か wpem_menu のどちらか 1 つ）
 */
function menuPayload(res, t) {
  if (t.supports.includes('custom-fields')) return { meta: { _wpem_hide_in_menu: !!res.hide_in_menu, _wpem_menu_title: res.menu_title || '' } };
  return { wpem_menu: { hide: !!res.hide_in_menu, title: res.menu_title || '' } };
}

/**
 * 保存で送る本体（コアの REST API /wp/v2/{rest_base} への POST の data）を作る。
 * @param {object} res 画面の値
 * @param {object} ctx
 * @param {?object} ctx.orig 読み込んだとき・最後に保存したときの値
 * @param {object} ctx.t 投稿タイプの情報
 * @param {object[]} ctx.taxonomies 分類の一覧（boot.taxonomies。name と restBase を使う）
 * @param {boolean} ctx.dateTouched 公開日時の欄を触ったか
 */
export function buildPayload(res, { orig, t, taxonomies, dateTouched }) {
  const supports = (f) => t.supports.includes(f);
  const d = {
    title: res.title,
    status: res.status === 'future' ? 'publish' : res.status,
    slug: res.slug,
    password: res.status === 'private' ? '' : res.password,
  };
  // ページビルダーのページは本文を送らない（ビルダーの管理に任せる）
  if (supports('editor') && !res.builder) d.content = res.content;
  if (supports('excerpt')) d.excerpt = res.excerpt;
  // 親と並び順は、この画面で変えたときだけ送る（ほかのユーザーがツリーで並べ替えた結果を、開いたときの値で打ち消さないように）
  const changed = (k) => !res.id || !orig || String(res[k]) !== String(orig[k]);
  if (t.hierarchical && changed('parent')) d.parent = res.parent;
  if (t.hierarchical || supports('page-attributes')) {
    // 新規作成と親の変更で「順序」を変えていなければ、サーバーが新しい親の子の末尾の値にする（Rest_Tree::order_last。
    // 間隔のある値の設定がオフなら、サーバーは何もしない＝従来どおり新規は 0、親の変更は値のまま）
    const orderTouched = res.id ? changed('menu_order') : String(res.menu_order).trim() !== '0';
    if (orderTouched) d.menu_order = parseInt(res.menu_order, 10) || 0;
    else if (!res.id || (t.hierarchical && changed('parent'))) d.wpem_order = 'last';
  }
  if (t.templates.length) d.template = res.template;
  if (supports('comments')) d.comment_status = res.comment_status;
  if (supports('trackbacks')) d.ping_status = res.ping_status;
  if (supports('thumbnail')) d.featured_media = res.featured_media || 0;
  if (res.type === 'post') d.sticky = !!res.sticky;
  // メニューの設定は、設定があるか、変えたときだけ送る（既定のままのページに空のメタを作らない）
  if (res.hide_in_menu || res.menu_title || (orig && (orig.hide_in_menu || orig.menu_title))) Object.assign(d, menuPayload(res, t));
  if (dateTouched) d.date = res.date ? `${res.date.slice(0, 16)}:00` : null;
  // リンクだけのページ。リンク先は、選んでいる指定のしかた（URL / サイト内のページ）のものだけを送る
  if (t.link) d.wpem_link = { enabled: !!res.link_enabled, url: res.link_url, post_id: res.link_mode === 'post' ? res.link_post : 0, status: res.link_status };
  Object.entries(res.terms).forEach(([tax, ids]) => {
    const tx = (taxonomies || []).find((x) => x.name === tax);
    if (tx) d[tx.restBase] = ids;
  });
  // 公開終了日時は、変えたときだけ送る（空なら予定を消す）
  if (!orig || res.unpublish_at !== orig.unpublish_at || (res.unpublish_at && res.unpublish_to !== orig.unpublish_to)) {
    d.wpem_unpublish = { at: res.unpublish_at ? `${res.unpublish_at}:00` : '', to: res.unpublish_to };
  }
  return d;
}

/** 公開終了日時の検証の結果（validateUnpublish が返す。文言は画面の側で付ける） */
export const UNPUBLISH_NOT_FUTURE = 'not-future';
export const UNPUBLISH_NOT_AFTER_PUBLISH = 'not-after-publish';

/**
 * 公開終了日時の検証: いまより後（日時を変えたときだけ）で、公開日時より後であること。サーバーでも同じ検証をする。
 * @param {object} res 画面の値
 * @param {object} ctx
 * @param {?object} ctx.orig 読み込んだとき・最後に保存したときの値
 * @param {boolean} ctx.dateTouched 公開日時の欄を触ったか
 * @param {string} ctx.now サイトの時刻の「いま」（datetime-local と同じ "YYYY-MM-DDTHH:MM"）
 * @returns {string} 問題がなければ ''、あれば UNPUBLISH_NOT_FUTURE か UNPUBLISH_NOT_AFTER_PUBLISH
 */
export function validateUnpublish(res, { orig, dateTouched, now }) {
  if (!res.unpublish_at) return '';
  if ((!orig || res.unpublish_at !== orig.unpublish_at) && res.unpublish_at <= now) return UNPUBLISH_NOT_FUTURE;
  if ((res.date_gmt || dateTouched) && res.date && res.unpublish_at <= toLocalInput(res.date)) return UNPUBLISH_NOT_AFTER_PUBLISH;
  return '';
}
