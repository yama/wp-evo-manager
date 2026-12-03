/**
 * 編集画面（screens/ResourceEdit.jsx）と編集ロック（lib/edit-lock.js の useEditLock）のやり取り。
 *
 * ロックを取る・更新する・外すのは useEditLock で、ここは、その結果を編集画面の動きにつなぐ:
 *   - lockBlocks: ロックを持っていない間（ほかのユーザーが編集中・閲覧だけ・引き継がれた・操作がなくて外した）は、書き込みの操作を止める
 *   - lockAllowsWrite: 書き込み（保存・リビジョンの復元）の直前に、ロックをまだ持っているかをその場で確かめる。持っていなければ知らせる
 *   - lockActions: ロックの表示（components/EditLock.jsx）の操作のあとの行き先（一覧へ戻る・引き継いだあとの開き直し・読み込み直す）
 * 状態は持たない（ロックの状態は useEditLock が持つ）。止めるかどうか・断った理由の判定は lib/resource-lock.js。
 * 外からの操作への追従（use-resource-external-changes.js）は、ロックの状態を見ない（閲覧だけの間も取り込む）ので、ここの値を渡さない。
 */
import { href } from '../../lib/app-context';
import { useEditLock } from '../../lib/edit-lock';
import { isQuick, notifyParent } from '../../lib/quick';
import { lockBlocksWrites, lockRefusal, REFUSED_BY_HOLDER, REFUSED_IDLE } from '../../lib/resource-lock';

const { __, sprintf } = window.wp.i18n;

/**
 * @param {object} deps
 * @param {object} deps.app useApp() の値（toast・navigate）
 * @param {object|null} deps.res 編集中のコンテンツ（読み込み前は null）。使うのは id と status（新規作成とゴミ箱の中はロックの対象外）
 * @param {string} deps.type 投稿タイプ（読み込み前・新規作成ではルートの値）。「戻る」の行き先の一覧
 * @param {{ current: boolean }} deps.aliveRef この編集画面がまだ表示されているか（離れたあとの画面に知らせを出さない）
 * @returns {{ lock: object, lockBlocks: boolean, lockAllowsWrite: () => Promise<boolean>, lockActions: { onBack: Function, onTakenOver: Function, onReload: Function } }}
 *   lock は useEditLock の値（EditLock にそのまま渡す）。lockBlocks は、その描画の時点で書き込みの操作を止めるか（ボタン・リビジョンの表示用）。
 *   lockAllowsWrite は毎回の描画で作り直す関数。確かめるのは useEditLock の ref の最新の状態なので、応答を待つ間に変わった状態も見る。
 *   lockActions は、読み込みが済んだ描画（res がある）で EditLock に渡す
 */
export function useResourceLock({ app, res, type, aliveRef }) {
  // 新規作成（未保存）とゴミ箱の中は対象外
  const lock = useEditLock(res ? res.id : 0, !!res && res.status !== 'trash');
  const lockBlocks = lockBlocksWrites(lock.status);

  // この画面からの書き込み（保存・リビジョンの復元）の直前の確認: 編集ロックをまだ持っているか。持っていなければ知らせて false。
  // 定期的な更新（最大 60 秒）の前に引き継がれていても、黙って上書きしないよう、その場で更新して確かめる（lib/edit-lock.js の ensure）
  async function lockAllowsWrite() {
    if (await lock.ensure()) return true;
    if (aliveRef.current) {
      const state = lock.get();
      const refusal = lockRefusal(state);
      let message = __('Not saved: take over editing first.', 'wp-evo-manager');
      /* translators: %s: user display name */
      if (refusal === REFUSED_BY_HOLDER) message = sprintf(__('Not saved: %s is currently editing this content.', 'wp-evo-manager'), state.user.name);
      else if (refusal === REFUSED_IDLE) message = __('Not saved: resume editing first.', 'wp-evo-manager');
      app.toast(message, 'error');
    }
    return false;
  }

  const lockActions = {
    // 「戻る」: 一覧へ。クイック編集ではパネルを閉じる
    onBack: () => (isQuick ? notifyParent('close') : app.navigate(href(`list/${type}`))),
    // 引き継いだあと・操作がなくて外したロックを取り直したあと: 最新の内容で開き直す
    // （未保存の入力を破棄する確認は、ロックを取る前に components/EditLock.jsx で済ませている）
    onTakenOver: () => app.navigate(href(`resource/${res.id}`), { force: true }),
    // 引き継がれたあとの「読み込み直す」: 未保存の変更があれば確認する
    onReload: () => app.navigate(href(`resource/${res.id}`)),
  };

  return { lock, lockBlocks, lockAllowsWrite, lockActions };
}
