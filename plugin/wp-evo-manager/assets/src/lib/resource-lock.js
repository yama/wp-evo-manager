/**
 * コンテンツの編集画面（screens/ResourceEdit.jsx）が、編集ロックの状態（lib/edit-lock.js の useEditLock）から決めること:
 * 書き込みを止めるか、書き込みを断ったときに何と知らせるか。
 * 画面の状態を持たない関数だけを置く。window にも触れないので、node だけで確かめられる（tests/unit/resource-lock.test.mjs）。
 * 使うのは screens/resource-edit/use-resource-lock.js。状態の意味は lib/edit-lock.js の先頭のコメント。
 */

/**
 * 書き込み（保存・ゴミ箱・リビジョンの復元）を止める状態。ロックを持っていない: ほかのユーザーが編集中（locked）・閲覧だけ（viewing）・
 * 引き継がれた（lost）・操作がなくて外した（idle）。対象外（off）・取りに行っている途中（checking）・持っている（held）では止めない
 */
export const LOCK_BLOCKING_STATUSES = ['locked', 'viewing', 'lost', 'idle'];

/**
 * この状態の間、画面の書き込みの操作を止めるか（ボタンを押せなくする・リビジョンを読むだけにする）。
 * @param {string} status useEditLock の status
 */
export function lockBlocksWrites(status) {
  return LOCK_BLOCKING_STATUSES.includes(status);
}

/** 書き込みを断った理由: ほかのユーザーが編集中 */
export const REFUSED_BY_HOLDER = 'holder';
/** 書き込みを断った理由: 操作がなくてロックを外した（編集を再開すれば書ける） */
export const REFUSED_IDLE = 'idle';
/** 書き込みを断った理由: ロックを持っていない（引き継げば書ける） */
export const REFUSED_NOT_HELD = 'not-held';

/**
 * 書き込みの直前の確認（useEditLock の ensure）が断ったときの理由。知らせの文言は、これを見て画面の側で選ぶ。
 * 編集中のユーザーが分かっていれば、状態によらずそのユーザーを知らせる（idle から locked に変わった直後など）。
 * @param {{ status: string, user: object|null }} state useEditLock の get() が返す、いまの状態
 * @returns {string} REFUSED_BY_HOLDER・REFUSED_IDLE・REFUSED_NOT_HELD
 */
export function lockRefusal({ status, user }) {
  if (user) return REFUSED_BY_HOLDER;
  if (status === 'idle') return REFUSED_IDLE;
  return REFUSED_NOT_HELD;
}
