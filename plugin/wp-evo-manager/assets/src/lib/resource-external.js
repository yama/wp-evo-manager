/**
 * コンテンツの編集画面（screens/ResourceEdit.jsx）が、画面の外からの操作（ツリーのドラッグ＆ドロップ・右クリックメニュー・一括操作と、
 * その「元に戻す」）を、未保存の変更を残したまま取り込むときの「どの項目を、どの値に合わせるか」。
 * 画面の状態を持たない関数だけを置く。window にも触れないので、node だけで確かめられる（tests/unit/resource-external.test.mjs）。
 * 使うのは screens/resource-edit/use-resource-external-changes.js。知らせる側（操作ごとの fields）は lib/content-actions.js の CHANGES。
 */

/**
 * 外からの操作に合わせる項目。保存がこれらも送る（lib/resource-payload.js の buildPayload）ので、合わせないと、保存したときに
 * 古い値で操作を打ち消してしまう。ほかの項目は、未保存の変更かもしれないので触らない
 */
export const EXTERNAL_FIELDS = ['status', 'parent', 'menu_order'];

/** 取り込むときに REST から取る項目（_fields）。id は応答が開いているコンテンツのものかを確かめるため、link は表示用の URL */
export const EXTERNAL_REST_FIELDS = ['id', ...EXTERNAL_FIELDS, 'link'].join(',');

/**
 * 知らせ（content-changed）が「変えた」と言う項目のうち、取り込む対象のもの。
 * @param {{ fields?: string[] }} ev lib/content-actions.js の contentChanged が送る知らせ
 * @returns {string[]} 知らせの順のまま。なければ空（取り込むものがない）
 */
export function externalFields(ev) {
  return (ev.fields || []).filter((f) => EXTERNAL_FIELDS.includes(f));
}

/**
 * 画面の値（res）と比較の相手（orig）の両方に当てる patch。操作が変えた項目だけを、サーバーの値にする。
 * @param {string[]} fields externalFields() の結果
 * @param {object} r REST の応答（_fields は EXTERNAL_REST_FIELDS）
 */
export function externalPatch(fields, r) {
  const server = { status: r.status, parent: r.parent || 0, menu_order: r.menu_order || 0 };
  // link は入力する項目ではない（状態や親で変わる表示用の URL）ので、いつも合わせる
  const patch = { link: r.link };
  fields.forEach((f) => (patch[f] = server[f]));
  return patch;
}
