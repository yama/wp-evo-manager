/**
 * コンテンツのゴミ箱・復元・完全削除（ツリー・編集画面・一覧で共通）。
 * 確認・API の呼び出し・「元に戻す」付きの通知・ツリーの再読み込みをここで行い、
 * 画面ごとの後始末（編集画面を読み込み直す・一覧へ移るなど）は呼び出し側が on〜 で渡す。
 *
 * item: { id, type, parent, title }
 */
import { api, qs, typePath, errorMessage } from './api';

const { __, _n, sprintf } = window.wp.i18n;

const titleOf = (item) => item.title || __('(no title)', 'wp-evo-manager');

/** 文をつなぐ（つなぎ方は訳で決める。日本語は間を空けない） */
const joinSentences = (...parts) =>
  parts.filter(Boolean).reduce((a, b) =>
    /* translators: joins two sentences. 1: first sentence, 2: next sentence */
    sprintf(__('%1$s %2$s', 'wp-evo-manager'), a, b)
  );

export const apiTrash = (item) => api({ path: `${typePath(item.type)}/${item.id}`, method: 'DELETE' });
export const apiUntrash = (item) => api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: item.id } });
export const apiDeletePermanently = (item) => api({ path: qs(`${typePath(item.type)}/${item.id}`, { force: true }), method: 'DELETE' });

/**
 * ツリーを読み込み直す。親の枝だけでなく、その投稿タイプの読み込み済みの枝をすべて読み直す
 * （見出しのゴミ箱の件数や、上の階層の子の数も変わるため。親の枝だけだと「ゴミ箱を空にする」が使えないままになる）
 */
const refresh = (app, items) => {
  [...new Set(items.map((i) => i.type))].forEach((type) => app.refreshTree({ type }));
};

/** 編集中で未保存の変更があるなら、それも破棄されることを伝える一文 */
const dirtyNote = (app, item) => (app.current && app.current.id === item.id && app.isDirty() ? __('Unsaved changes in the content you are editing will be discarded.', 'wp-evo-manager') : '');

/**
 * 確認してゴミ箱へ移し、「元に戻す」付きで知らせる。移したら true。
 * options.extraMessage: 確認の文に足す文（「子ページはそのまま残ります」など）
 * options.undo: false なら「元に戻す」を付けない（クイック編集など、通知が見えない場合）
 * options.onTrashed / onRestored: 移したあと・元に戻したあとの画面ごとの後始末
 */
export async function trashWithUndo(app, item, { extraMessage = '', undo = true, onTrashed, onRestored } = {}) {
  const ok = await app.confirm({
    title: __('Move to trash', 'wp-evo-manager'),
    message: joinSentences(
      /* translators: %s: content title */
      sprintf(__('Move “%s” to the trash?', 'wp-evo-manager'), titleOf(item)),
      extraMessage,
      dirtyNote(app, item)
    ),
    okLabel: __('Move to trash', 'wp-evo-manager'),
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
    /* translators: %s: content title */
    app.toast(sprintf(__('“%s” was moved to the trash.', 'wp-evo-manager'), titleOf(item)), 'success', {
      action: { label: __('Undo', 'wp-evo-manager'), onClick: () => restore(app, item, { onRestored, message: __('Restored from the trash.', 'wp-evo-manager') }) },
    });
  }
  refresh(app, [item]);
  if (onTrashed) onTrashed();
  return true;
}

/**
 * 複数をゴミ箱へ移し、まとめて「元に戻す」付きで知らせる（一覧・ツリーの一括操作）。移した件数を返す。
 * options.extraMessage: 確認の文に足す文
 * options.onTrashed(done) / onRestored(done): 移したあと・元に戻したあとの画面ごとの後始末（done は移せたもの）
 */
export async function trashManyWithUndo(app, items, { extraMessage = '', onTrashed, onRestored } = {}) {
  const ok = await app.confirm({
    title: __('Move to trash', 'wp-evo-manager'),
    message: joinSentences(
      /* translators: %d: number of items */
      sprintf(_n('Move %d item to the trash?', 'Move %d items to the trash?', items.length, 'wp-evo-manager'), items.length),
      extraMessage,
      ...items.map((item) => dirtyNote(app, item))
    ),
    danger: true,
    okLabel: __('Move to trash', 'wp-evo-manager'),
  });
  if (!ok) return 0;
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
    /* translators: %d: number of items */
    app.toast(sprintf(_n('%d item was moved to the trash.', '%d items were moved to the trash.', done.length, 'wp-evo-manager'), done.length), 'success', {
      action: {
        label: __('Undo', 'wp-evo-manager'),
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
          else app.toast(sprintf(/* translators: %d: number of items */ _n('%d item was restored from the trash.', '%d items were restored from the trash.', done.length, 'wp-evo-manager'), done.length), 'info');
          if (onRestored) onRestored(done);
        },
      },
    });
  }
  if (errors.length) app.toast(errors.join(' / '), 'error');
  refresh(app, done);
  if (done.length && onTrashed) onTrashed(done);
  return done.length;
}

/** ゴミ箱から戻す（元の状態に戻る）。戻したら true。 */
export async function restore(app, item, { onRestored, message } = {}) {
  const defaultMessage = __('Restored.', 'wp-evo-manager');
  const text = message === undefined ? defaultMessage : message;
  try {
    await apiUntrash(item);
  } catch (e) {
    app.toast(errorMessage(e), 'error');
    return false;
  }
  app.toast(text, text === defaultMessage ? 'success' : 'info');
  refresh(app, [item]);
  if (onRestored) onRestored();
  return true;
}

/** 確認して完全に削除する。削除したら true。 */
export async function deletePermanently(app, item, { onDeleted } = {}) {
  const ok = await app.confirm({
    title: __('Delete permanently', 'wp-evo-manager'),
    /* translators: %s: content title */
    message: sprintf(__('“%s” will be permanently deleted. This action cannot be undone.', 'wp-evo-manager'), titleOf(item)),
    okLabel: __('Delete permanently', 'wp-evo-manager'),
    danger: true,
  });
  if (!ok) return false;
  try {
    await apiDeletePermanently(item);
  } catch (e) {
    app.toast(errorMessage(e), 'error');
    return false;
  }
  app.toast(__('Permanently deleted.', 'wp-evo-manager'), 'success');
  refresh(app, [item]);
  if (onDeleted) onDeleted();
  return true;
}
