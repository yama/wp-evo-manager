/**
 * コンテンツの一括操作（ツリーの複数選択）: 状態の変更と、別の親への移動。どちらも「元に戻す」付き。
 * 1 件ずつ API を呼び、できなかったものは理由を付けて知らせる（できたものはそのまま残す）。
 * 一括のゴミ箱は lib/resource-actions.js の trashManyWithUndo を使う。
 *
 * item: { id, type, parent, title, status }
 */
import { api, typePath, errorMessage } from './api';

const { __, _n, sprintf } = window.wp.i18n;

const titleOf = (item) => item.title || __('(no title)', 'wp-evo-manager');

/** 「タイトル（理由）」を並べる */
const reasons = (failed) =>
  failed
    /* translators: 1: content title, 2: reason */
    .map((f) => sprintf(__('“%1$s” (%2$s)', 'wp-evo-manager'), titleOf(f.item), f.message))
    /* translators: used between list items, there is a space after the comma */
    .join(__(', ', 'wp-evo-manager'));

const refresh = (app, items) => {
  [...new Set(items.map((i) => i.type))].forEach((type) => app.refreshTree({ type }));
};

/** 1 件ずつ実行し、できたもの（run の戻り値）と、できなかったもの（理由付き）に分ける */
async function runEach(items, run) {
  const done = [];
  const failed = [];
  for (const item of items) {
    try {
      // eslint-disable-next-line no-await-in-loop
      done.push(await run(item));
    } catch (e) {
      failed.push({ item, message: errorMessage(e) });
    }
  }
  return { done, failed };
}

/**
 * 状態をまとめて変える（publish / draft）。すでにその状態のものは変えない。変えた件数を返す。
 * 「元に戻す」は、変えたものをそれぞれ元の状態へ戻す。
 * options.onChanged(items): 変えたあと・元に戻したあとの画面ごとの後始末
 */
export async function setStatusManyWithUndo(app, items, status, { onChanged } = {}) {
  const targets = items.filter((i) => i.status !== status);
  if (!targets.length) {
    app.toast(__('The selected items are already in that state.', 'wp-evo-manager'), 'info');
    return 0;
  }
  const setStatus = (item, to) => api({ path: `${typePath(item.type)}/${item.id}`, method: 'POST', data: { status: to } });
  const { done, failed } = await runEach(targets, async (item) => {
    await setStatus(item, status);
    return item;
  });
  if (done.length) {
    const message =
      status === 'publish'
        ? /* translators: %d: number of items */
          sprintf(_n('%d item was published.', '%d items were published.', done.length, 'wp-evo-manager'), done.length)
        : /* translators: %d: number of items */
          sprintf(_n('%d item was changed to draft.', '%d items were changed to draft.', done.length, 'wp-evo-manager'), done.length);
    app.toast(message, 'success', {
      action: {
        label: __('Undo', 'wp-evo-manager'),
        onClick: async () => {
          const back = await runEach(done, async (item) => {
            await setStatus(item, item.status);
            return item;
          });
          refresh(app, done);
          if (back.failed.length) {
            app.toast(
              sprintf(
                /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
                _n('%1$d of %2$d item could not be put back: %3$s', '%1$d of %2$d items could not be put back: %3$s', done.length, 'wp-evo-manager'),
                back.failed.length,
                done.length,
                reasons(back.failed)
              ),
              'error'
            );
          } else {
            /* translators: %d: number of items */
            app.toast(sprintf(_n('%d item was put back to its previous status.', '%d items were put back to their previous status.', done.length, 'wp-evo-manager'), done.length), 'info');
          }
          if (onChanged) onChanged(back.done);
        },
      },
    });
  }
  if (failed.length) {
    app.toast(
      sprintf(
        /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
        _n('%1$d of %2$d item could not be changed: %3$s', '%1$d of %2$d items could not be changed: %3$s', targets.length, 'wp-evo-manager'),
        failed.length,
        targets.length,
        reasons(failed)
      ),
      'error'
    );
  }
  refresh(app, done);
  if (done.length && onChanged) onChanged(done);
  return done.length;
}

/**
 * まとめて別の親（dest.id。0 ならルート直下）の末尾へ移す。items の順に移すので、その並びのまま末尾に付く。移した件数を返す。
 * 「元に戻す」は、サーバーが返す移動前の位置（class-rest-tree.php の position_of）へ、移したときと逆の順に戻す
 * （逆の順なら、同じ親にいたもの同士の並びも元どおりになる）。
 * options.onMoved(items, affectedIds): 移したあと・元に戻したあとの画面ごとの後始末。
 *   affectedIds は、移した項目のほかに並び順が変わった項目（兄弟ページ）の ID（サーバーの応答の changed）
 */
export async function moveManyWithUndo(app, items, dest, { onMoved } = {}) {
  // 移動で並び順が変わった項目の ID（移した項目の兄弟。編集画面で開いていれば並び順を取り込むため）
  const affected = new Set();
  const move = async (data) => {
    const r = await api({ path: '/wpem/v1/tree/move', method: 'POST', data });
    (r.changed || []).forEach((id) => affected.add(Number(id)));
    return r;
  };
  const { done, failed } = await runEach(items, async (item) => {
    const r = await move({ id: item.id, target: dest.id, position: 'inside' });
    return { item, undo: r.undo };
  });
  const moved = done.map((d) => d.item);
  if (done.length) {
    /* translators: %d: number of items */
    app.toast(sprintf(_n('%d item was moved.', '%d items were moved.', done.length, 'wp-evo-manager'), done.length), 'success', {
      action: {
        label: __('Undo', 'wp-evo-manager'),
        onClick: async () => {
          affected.clear();
          const steps = [...done].reverse();
          const back = await runEach(
            steps.map((d) => d.item),
            async (item) => {
              await move({ id: item.id, ...steps.find((d) => d.item === item).undo });
              return item;
            }
          );
          refresh(app, moved);
          if (back.failed.length) {
            app.toast(
              sprintf(
                /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
                _n('%1$d of %2$d item could not be put back: %3$s', '%1$d of %2$d items could not be put back: %3$s', done.length, 'wp-evo-manager'),
                back.failed.length,
                done.length,
                reasons(back.failed)
              ),
              'error'
            );
          } else {
            app.toast(__('The move was undone.', 'wp-evo-manager'), 'info');
          }
          if (onMoved) onMoved(back.done, [...affected]);
        },
      },
    });
  }
  if (failed.length) {
    app.toast(
      sprintf(
        /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
        _n('%1$d of %2$d item could not be moved: %3$s', '%1$d of %2$d items could not be moved: %3$s', items.length, 'wp-evo-manager'),
        failed.length,
        items.length,
        reasons(failed)
      ),
      'error'
    );
  }
  refresh(app, moved);
  if (done.length && onMoved) onMoved(moved, [...affected]);
  return done.length;
}
