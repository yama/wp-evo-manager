/**
 * コンテンツのゴミ箱・復元・完全削除（ツリー・編集画面・一覧で共通）。
 * 確認・API の呼び出し・「元に戻す」付きの通知・ツリーの再読み込みをここで行い、
 * 画面ごとの後始末（編集画面を読み込み直す・一覧へ移るなど）は呼び出し側が on〜 で渡す。
 *
 * item: { id, type, parent, title }
 */
import { api, qs, typePath, errorMessage } from './api';

const name = (item) => `「${item.title || '(無題)'}」`;

export const apiTrash = (item) => api({ path: `${typePath(item.type)}/${item.id}`, method: 'DELETE' });
export const apiUntrash = (item) => api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: item.id } });
export const apiDeletePermanently = (item) => api({ path: qs(`${typePath(item.type)}/${item.id}`, { force: true }), method: 'DELETE' });

const refresh = (app, items) => {
  const byType = {};
  items.forEach((i) => {
    byType[i.type] = byType[i.type] || new Set();
    byType[i.type].add(i.parent || 0);
  });
  Object.entries(byType).forEach(([type, parents]) => app.refreshTree({ type, parents: [...parents] }));
};

/** 編集中で未保存の変更があるなら、それも破棄されることを伝える一文 */
const dirtyNote = (app, item) => (app.current && app.current.id === item.id && app.isDirty() ? '編集中の保存されていない変更は破棄されます。' : '');

/**
 * 確認してゴミ箱へ移し、「元に戻す」付きで知らせる。移したら true。
 * options.extraMessage: 確認の文に足す文（「子ページはそのまま残ります」など）
 * options.undo: false なら「元に戻す」を付けない（クイック編集など、通知が見えない場合）
 * options.onTrashed / onRestored: 移したあと・元に戻したあとの画面ごとの後始末
 */
export async function trashWithUndo(app, item, { extraMessage = '', undo = true, onTrashed, onRestored } = {}) {
  const ok = await app.confirm({
    title: 'ゴミ箱へ移動',
    message: `${name(item)}をゴミ箱へ移動しますか？${extraMessage}${dirtyNote(app, item)}`,
    okLabel: 'ゴミ箱へ移動',
    danger: true,
  });
  if (!ok) return false;
  try {
    await apiTrash(item);
  } catch (e) {
    app.toast(errorMessage(e), 'error');
    return false;
  }
  if (undo) {
    app.toast(`${name(item)}をゴミ箱へ移動しました。`, 'success', {
      action: { label: '元に戻す', onClick: () => restore(app, item, { onRestored, message: 'ゴミ箱から戻しました。' }) },
    });
  }
  refresh(app, [item]);
  if (onTrashed) onTrashed();
  return true;
}

/** 複数をゴミ箱へ移し、まとめて「元に戻す」付きで知らせる（一覧の一括操作）。移した件数を返す。 */
export async function trashManyWithUndo(app, items, { onRestored } = {}) {
  if (!(await app.confirm({ title: 'ゴミ箱へ移動', message: `${items.length} 件をゴミ箱へ移動しますか？`, danger: true, okLabel: 'ゴミ箱へ移動' }))) return 0;
  const done = [];
  const errors = [];
  for (const item of items) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await apiTrash(item);
      done.push(item);
    } catch (e) {
      errors.push(`ID ${item.id}: ${errorMessage(e)}`);
    }
  }
  if (done.length) {
    app.toast(`${done.length} 件をゴミ箱へ移動しました。`, 'success', {
      action: {
        label: '元に戻す',
        onClick: async () => {
          const failed = [];
          for (const item of done) {
            try {
              // eslint-disable-next-line no-await-in-loop
              await apiUntrash(item);
            } catch (e) {
              failed.push(`ID ${item.id}: ${errorMessage(e)}`);
            }
          }
          refresh(app, done);
          if (failed.length) app.toast(failed.join(' / '), 'error');
          else app.toast(`${done.length} 件をゴミ箱から戻しました。`, 'info');
          if (onRestored) onRestored();
        },
      },
    });
  }
  if (errors.length) app.toast(errors.join(' / '), 'error');
  refresh(app, done);
  return done.length;
}

/** ゴミ箱から戻す（元の状態に戻る）。戻したら true。 */
export async function restore(app, item, { onRestored, message = '復元しました。' } = {}) {
  try {
    await apiUntrash(item);
  } catch (e) {
    app.toast(errorMessage(e), 'error');
    return false;
  }
  app.toast(message, message === '復元しました。' ? 'success' : 'info');
  refresh(app, [item]);
  if (onRestored) onRestored();
  return true;
}

/** 確認して完全に削除する。削除したら true。 */
export async function deletePermanently(app, item, { onDeleted } = {}) {
  const ok = await app.confirm({ title: '完全に削除', message: `${name(item)}を完全に削除します。この操作は取り消せません。`, okLabel: '完全に削除', danger: true });
  if (!ok) return false;
  try {
    await apiDeletePermanently(item);
  } catch (e) {
    app.toast(errorMessage(e), 'error');
    return false;
  }
  app.toast('完全に削除しました。', 'success');
  refresh(app, [item]);
  if (onDeleted) onDeleted();
  return true;
}
