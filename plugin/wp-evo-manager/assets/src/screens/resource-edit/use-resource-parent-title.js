/**
 * 編集画面（screens/ResourceEdit.jsx）の「親ページ」の表示名。
 *
 * 画面の値が持つのは親の ID（res.parent）だけなので、表示する名前（「タイトル (ID)」）は、親が変わるたびに REST から取る。
 * 親がない（0）ときは「(ルート)」、取れなかったとき（権限がない・削除済みなど）は「ID 12」と出す。
 * 階層のない投稿タイプ（投稿など）では何もしない（表示名は '' のまま。画面にも出さない）。
 * 親を変える操作（ツリーから選ぶ・最上位にする・外からの移動の取り込み）は ResourceEdit.jsx の側で、ここは res.parent を見るだけ。
 */
import { api, qs, typePath, rendered } from '../../lib/api';

const { useState, useEffect } = window.wp.element;
const { __ } = window.wp.i18n;

/**
 * @param {object} deps
 * @param {object|null} deps.res 編集中のコンテンツ（読み込み前は null）。使うのは parent（親の ID。0 は最上位）と type
 * @param {string} deps.type 投稿タイプ（読み込み前・新規作成ではルートの値）。変わったら取り直す
 * @param {object|undefined} deps.t 投稿タイプの設定（postType(type)）。hierarchical のときだけ取る
 * @returns {string} 親ページの表示名（「タイトル (ID)」・「(ルート)」・「ID 12」。まだ取れていない間と階層のない投稿タイプでは ''）
 */
export function useResourceParentTitle({ res, type, t }) {
  const [parentTitle, setParentTitle] = useState('');

  useEffect(() => {
    if (!res || !t || !t.hierarchical) return;
    if (!res.parent) {
      setParentTitle(__('(Root)', 'wp-evo-manager'));
      return;
    }
    api(qs(`${typePath(res.type)}/${res.parent}`, { context: 'edit', _fields: 'id,title' }))
      .then((p) => setParentTitle(`${rendered(p.title) || __('(no title)', 'wp-evo-manager')} (${p.id})`))
      .catch(() => setParentTitle(`ID ${res.parent}`));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 親の ID と種類が変わったときだけ取り直す（res を足すと入力のたびに取り直す）。res が null の間も比べられるよう、式のまま書く
  }, [res && res.parent, type]);

  return parentTitle;
}
