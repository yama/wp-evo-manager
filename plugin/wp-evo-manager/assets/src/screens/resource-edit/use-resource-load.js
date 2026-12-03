/**
 * 編集画面（screens/ResourceEdit.jsx）の「読み込み」と、読み込んだ画面の値。
 *
 * 画面の値（res）・読み込んだとき／最後に保存したときの値（orig。「変えたときだけ送る」の比較の相手）・読み込みのエラー・
 * 本文エディタの種類を持ち、画面を開いたときに 1 回読み込む:
 *   - 新規作成: 空の値（lib/resource-form.js の emptyResource）。REST は呼ばない
 *   - 既存: /wpem/v1/tree/path/{id}（投稿タイプ・ページビルダー）→ コアの REST（context=edit）→ 画面の値（fromRest）。
 *     ツリーの選択も合わせる（app.setCurrent・app.revealInTree）
 *   - 独自の編集画面を持つ投稿タイプ（WooCommerce の商品など）: 標準の管理画面（右ペインの iframe）へ移る
 * REST の応答を画面の値にする変換は lib/resource-form.js の、状態を持たない関数。
 * 読み込んだあとに値を変える操作（入力とゴミ箱からの復元は ResourceEdit.jsx、保存の結果の反映は use-resource-save.js、
 * 外からの操作の取り込みは use-resource-external-changes.js）は、ここが返す setRes・setOrig・patchRes を使う。
 */
import { api, boot, postType, typePath, qs, errorMessage, rendered, safeDecode } from '../../lib/api';
import { classicHref } from '../../lib/app-context';
import { editorModeFor } from '../../lib/storage';
import { useLoad } from '../../lib/hooks';
import { fromRest, emptyResource } from '../../lib/resource-form';

const { useState, useRef } = window.wp.element;
const { __, sprintf } = window.wp.i18n;

/**
 * REST の応答を、編集画面の値にする（lib/resource-form.js の fromRest に、起動時の分類の一覧と lib/api.js の文字の戻し方を渡す）。
 * 読み込みのほか、保存（use-resource-save.js）・ゴミ箱からの復元（ResourceEdit.jsx）も、応答をこれで画面の値にする。
 * @param {object} raw REST の応答（context=edit）
 * @param {object} t 投稿タイプの情報（postType() の形）
 */
export const resourceFromRest = (raw, t) => fromRest(raw, { t, taxonomies: boot.taxonomies, rendered, safeDecode });

/**
 * @param {object} deps
 * @param {object} deps.app useApp() の値（navigate・setCurrent・revealInTree）
 * @param {number|undefined} deps.id 開くコンテンツの ID（新規作成ではなし）
 * @param {string|undefined} deps.newType 新規作成の投稿タイプ
 * @param {number|undefined} deps.newParent 新規作成の親の ID
 * @param {boolean|undefined} deps.newLink 新規作成をリンクだけのページとして始めるか
 * @returns {{
 *   res: object|null,
 *   setRes: Function,
 *   orig: object|null,
 *   setOrig: Function,
 *   resRef: { current: object|null },
 *   error: string|null,
 *   editorMode: string,
 *   setEditorMode: Function,
 *   patchRes: (patch: object) => boolean,
 * }}
 *   res           … 画面の値（読み込み前は null）
 *   orig          … 読み込んだとき・最後に保存したときの値
 *   resRef        … いつも最新の res（古い描画の関数や、応答を待ったあとの処理から読む）
 *   error         … 読み込めなかったときの文言（読み込めたら null のまま）
 *   editorMode    … 本文エディタの種類（'rich'・'html'。ブロックの本文は HTML 直接編集で開く）
 *   patchRes      … 画面の値の一部を書き換える。値が 1 つでも変わったら true（変わらなければ何もしないで false）
 */
export function useResourceLoad({ app, id, newType, newParent, newLink }) {
  const isNew = !id;
  const [res, setRes] = useState(null);
  const [orig, setOrig] = useState(null);
  const [error, setError] = useState(null);
  const [editorMode, setEditorMode] = useState('rich');
  const resRef = useRef(res);
  resRef.current = res;

  // 読み込み（応答を待つ間に別の画面へ移っていたら、ツリーの選択や画面を変えない）
  useLoad(async (alive) => {
    try {
      let r;
      if (isNew) {
        if (!postType(newType)) throw new Error(__('This post type cannot be edited.', 'wp-evo-manager'));
        // 独自の編集画面を持つ投稿タイプ（WooCommerce の商品など）は標準画面で作成する
        if (postType(newType).classicEditor) {
          /* translators: %s: post type name */
          const classicTitle = sprintf(__('New %s', 'wp-evo-manager'), postType(newType).singular || postType(newType).label);
          app.navigate(classicHref(`${boot.site.admin}post-new.php?post_type=${newType}`, classicTitle), { force: true, replace: true });
          return;
        }
        r = emptyResource(newType, newParent, newLink && postType(newType).link);
      } else {
        const info = await api(`/wpem/v1/tree/path/${id}`);
        if (!alive()) return;
        if (info.classic) {
          // 独自の編集画面を持つ投稿タイプは標準画面（右ペインの iframe）で編集する
          app.setCurrent({ id, type: info.type });
          app.revealInTree(id, info.type);
          app.navigate(classicHref(`${boot.site.admin}post.php?post=${id}&action=edit`, postType(info.type) ? postType(info.type).singular : ''), { force: true, replace: true });
          return;
        }
        const raw = await api(qs(`${typePath(info.type)}/${id}`, { context: 'edit' }));
        if (!alive()) return;
        r = resourceFromRest(raw, postType(info.type));
        r.builder = info.builder || '';
        app.setCurrent({ id: r.id, type: r.type });
        app.revealInTree(r.id, r.type);
      }
      if (!alive()) return;
      setRes(r);
      setOrig(r);
      const saved = editorModeFor(r.id);
      setEditorMode(/<!--\s*wp:/.test(r.content) ? 'html' : saved);
    } catch (e) {
      if (!alive()) return;
      const notFound = e && (e.code === 'wpem_not_found' || e.code === 'rest_post_invalid_id' || (e.data && e.data.status === 404));
      setError(notFound ? __('This content was not found. It may have been deleted.', 'wp-evo-manager') : errorMessage(e));
    }
  }, [id, newType]);

  // 値が変わったときだけ書き換える（エディタはキー操作のたびに同じ内容で呼ぶことがある）。
  // 比べる相手は描画の res ではなく resRef（同じ描画の中で続けて呼ばれても、古い描画の関数から呼ばれても、最新の値と比べる）
  const patchRes = (patch) => {
    const cur = resRef.current || {};
    if (Object.keys(patch).every((k) => cur[k] === patch[k])) return false;
    setRes((r) => ({ ...r, ...patch }));
    return true;
  };

  return { res, setRes, orig, setOrig, resRef, error, editorMode, setEditorMode, patchRes };
}
