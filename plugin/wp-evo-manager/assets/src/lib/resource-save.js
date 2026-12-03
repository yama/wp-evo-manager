/**
 * コンテンツの編集画面（screens/ResourceEdit.jsx）の保存で、応答のあとに決めること:
 * 結果を 3 とおりのどれで画面に反映するか、送信後の入力を残すときの画面の値、保存のあとの行き先。
 * 画面の状態を持たない関数だけを置く。window にも触れないので、node だけで確かめられる（tests/unit/resource-save.test.mjs）。
 * 使うのは screens/resource-edit/use-resource-save.js。送る本体と保存前の検証は lib/resource-payload.js。
 */

/**
 * 本文エディタの最新の内容を、送る内容に反映する（エディタは、入力のたびには画面の値へ知らせないことがある）。
 * @param {object} cur 送る内容（画面の値）
 * @param {*} latest 本文エディタが返した最新の本文。エディタがない・返せないときは文字列でない値
 * @returns {object} 本文が違えば差し替えた新しい値、同じなら cur そのもの
 */
export function withLatestContent(cur, latest) {
  if (typeof latest === 'string' && latest !== cur.content) return { ...cur, content: latest };
  return cur;
}

/** 保存の結果: 送信後にさらに入力していた（その入力を残す） */
export const SAVE_KEEP_LATER_INPUT = 'keepLaterInput';
/** 保存の結果: 本体は保存できたが、カスタムフィールドに知らせること（保存できなかった・未保存の入力）が残った */
export const SAVE_FIELDS_LEFT = 'fieldsLeft';
/** 保存の結果: すべて保存できた */
export const SAVE_DONE = 'done';

/**
 * 保存の結果を、3 とおりのどれで画面に反映するか。送信後の入力があれば、カスタムフィールドの結果によらず、その入力を残すほうを選ぶ。
 * @param {object} state
 * @param {boolean} state.editedAfterSend 送ってから応答が返るまでに、本体の項目へ入力があったか
 * @param {?object} state.fieldsLeft カスタムフィールドの保存が残した通知（なければ null）
 * @returns {string} SAVE_KEEP_LATER_INPUT・SAVE_FIELDS_LEFT・SAVE_DONE
 */
export function saveOutcome({ editedAfterSend, fieldsLeft }) {
  if (editedAfterSend) return SAVE_KEEP_LATER_INPUT;
  if (fieldsLeft) return SAVE_FIELDS_LEFT;
  return SAVE_DONE;
}

/**
 * 送信後の入力を残すときの画面の値。応答から取り込むのは、サーバーが決める ID・状態・URL だけ。
 * 並び順もサーバーが決めることがある（新規作成・親の変更で末尾へ。Rest_Tree::order_last）ので、送信後に「順序」を変えていなければ
 * 保存後の値を取り込む（入力に送った値が残ると、次の保存で「順序を変えた」とみなして送り返してしまう）。
 * @param {object} prev いまの画面の値（送信後の入力を含む）
 * @param {object} cur 送った内容
 * @param {object} next 応答を画面の形にしたもの
 * @returns {object} 新しい画面の値
 */
export function keepLaterInput(prev, cur, next) {
  return {
    ...prev,
    id: next.id,
    status: next.status,
    link: next.link,
    ...(String(prev.menu_order) === String(cur.menu_order) ? { menu_order: next.menu_order } : {}),
  };
}

/**
 * すべて保存できたあとの行き先（「保存後の動作」）。クイック編集では「保存後の動作」は使わず、その場で続けて編集する。
 * @param {object} state
 * @param {string} state.afterSave 「保存後の動作」の値（'stay' 続けて編集・'new' 新規作成・'close' 一覧へ）
 * @param {boolean} state.quick クイック編集のパネルの中か
 * @param {boolean} state.wasNew 新規作成の保存だったか（送った内容に ID がない）
 * @param {boolean} state.hierarchical 階層のある投稿タイプか（新規作成へ移るとき、同じ親を引き継ぐ）
 * @param {object} state.next 応答を画面の形にしたもの（id・type・parent を使う）
 * @returns {?{ path: string, params: (object|undefined) }} 移る先（href() に渡すルートと引数）。その場に残るなら null
 */
export function afterSaveRoute({ afterSave, quick, wasNew, hierarchical, next }) {
  const after = quick ? 'stay' : afterSave;
  if (after === 'new') return { path: `new/${next.type}`, params: hierarchical && next.parent ? { parent: next.parent } : undefined };
  if (after === 'close') return { path: `list/${next.type}`, params: undefined };
  // 新規作成を保存したら、できたコンテンツの編集画面を開き直す
  if (wasNew) return { path: `resource/${next.id}`, params: undefined };
  return null;
}
