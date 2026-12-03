/**
 * コンテンツへの操作（ツリー・編集画面・一覧で共通）: ゴミ箱・復元・完全削除、状態の変更、移動。
 * 確認・API の呼び出し・「元に戻す」付きの通知・ツリーの再読み込み・開いている編集画面への通知をここで行い、
 * 画面ごとの後始末（一覧を読み直す・移動先の枝を開くなど）は呼び出し側が on〜 で渡す。
 *
 *   - 1 件: trashWithUndo / restore / deletePermanently / setStatus / moveWithUndo
 *   - 複数（一括操作）: trashManyWithUndo / setStatusManyWithUndo / moveManyWithUndo。
 *     1 件ずつ API を呼び、できなかったものは理由を付けて知らせる（できたものはそのまま残す）。骨組みは runWithUndo
 *
 * item: { id, type, parent, title, status }
 *
 * 編集ロック（includes/class-edit-lock.php）: ほかのユーザーが編集中のものは、ゴミ箱へ移さず、状態も変えない
 * （標準の一覧のゴミ箱・一括編集が、編集中のものを飛ばすのと同じ）。移動はサーバー（/tree/move）が断る。
 * 確かめるのは、確認ダイアログのあと・操作を送る直前（標準も同じく 1 回）。「元に戻す」も、戻す項目ごとに直前に確かめる
 * （状態の変更を戻す・移動を戻す。移動はサーバーが断る）。ゴミ箱から戻すときは確かめない（ゴミ箱の中のものはだれも編集できない）。
 * 確かめられなかったときは操作を止めない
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

/** できなかったもの（runEach の failed）を「タイトル（理由）」で並べる */
export const reasons = (failed) =>
  failed
    /* translators: 1: content title, 2: reason */
    .map((f) => sprintf(__('“%1$s” (%2$s)', 'wp-evo-manager'), titleOf(f.item), f.message))
    /* translators: used between list items, there is a space after the comma */
    .join(__(', ', 'wp-evo-manager'));

export const apiTrash = (item) => api({ path: `${typePath(item.type)}/${item.id}`, method: 'DELETE' });
export const apiUntrash = (item) => api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: item.id } });
export const apiDeletePermanently = (item) => api({ path: qs(`${typePath(item.type)}/${item.id}`, { force: true }), method: 'DELETE' });
const apiSetStatus = (item, status) => api({ path: `${typePath(item.type)}/${item.id}`, method: 'POST', data: { status } });
const apiMove = (data) => api({ path: '/wpem/v1/tree/move', method: 'POST', data });

/** ほかのユーザーが編集中のもの: Map（ID → 編集中のユーザーの表示名）。確かめられなければ空 */
async function lockedBy(items) {
  try {
    const r = await api(qs('/wpem/v1/locks', { ids: items.map((i) => i.id).join(',') }));
    return new Map(Object.entries(r.locks || {}).map(([id, user]) => [Number(id), user.name]));
  } catch (e) {
    return new Map();
  }
}

/** 1 件について、直前に確かめ、編集中なら例外にする（「元に戻す」の項目ごとの確認） */
async function assertNotLockedNow(item) {
  assertNotLocked(await lockedBy([item]), item);
}

/** 移動できなかったときの文。ほかのユーザーが編集中（サーバーの理由は「○○さんが編集中」だけ）なら、何ができなかったかを足す */
function moveErrorMessage(item, e) {
  return e && e.code === 'wpem_locked'
    ? /* translators: 1: content title, 2: reason (e.g. "Taro is currently editing it.") */
      sprintf(__('“%1$s” cannot be moved. %2$s', 'wp-evo-manager'), titleOf(item), e.message)
    : errorMessage(e);
}

/** 編集中のものなら、理由（「○○さんが編集中」）を付けた例外にする（一括操作では、できなかったものの理由になる） */
function assertNotLocked(locks, item) {
  if (!locks.has(item.id)) return;
  /* translators: %s: user display name */
  throw new Error(sprintf(__('%s is currently editing it.', 'wp-evo-manager'), locks.get(item.id)));
}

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
 * 操作の種類ごとの、開いている編集画面の追従のしかた（screens/ResourceEdit.jsx が受け取る）。
 *   fields … その操作が変えた項目。編集画面に未保存の変更がなければ画面ごと読み込み直し、あれば入力を残して、この項目だけを
 *            サーバーの値に合わせる（編集画面の保存はこれらの項目も送るので、古い値のままだと、次の保存で操作を黙って打ち消してしまう。
 *            操作が変えていない項目は取り込まない。未保存の状態の変更が、移動で消える、といったことがないように）
 *   reload … 未保存の変更があっても読み込み直す（確認の文で、未保存の変更が破棄されることを伝えている）
 *   gone   … もう開けないので、一覧へ移る
 */
const CHANGES = {
  status: { fields: ['status'] },
  // 移したもの
  move: { fields: ['parent', 'menu_order'] },
  // 移していないが、移動で並び順が振り直された兄弟
  reorder: { fields: ['menu_order'] },
  trash: { reload: true },
  restore: { reload: true },
  delete: { gone: true },
};

/**
 * 編集画面の外からコンテンツを変えたことを、開いている編集画面へ知らせる（古い内容のまま保存されないように）。
 * このファイルの操作はどれもここを通る。受け取るのは screens/ResourceEdit.jsx と、標準の編集画面を表示している screens/Classic.jsx。
 * @param {string} op CHANGES のキー
 * @param {number[]} ids 変えたコンテンツの ID
 * @param {string} [type] 投稿タイプ（完全に削除したとき、移る先の一覧。標準の編集画面は投稿タイプを知らないため）
 */
export function contentChanged(app, op, ids, type) {
  if (!ids.length) return;
  app.treeBus.emit({ kind: 'content-changed', op, ids: ids.map(Number), type, ...CHANGES[op] });
}

const idsOf = (items) => items.map((i) => i.id);

/** 移動を知らせる。changed は、サーバーが返す「並び順か親が変わったもの」の ID（移したもの自身を含むことがある） */
function movedChanged(app, movedIds, changed) {
  contentChanged(app, 'move', movedIds);
  contentChanged(
    app,
    'reorder',
    [...new Set((changed || []).map(Number))].filter((id) => !movedIds.includes(id))
  );
}

/** 1 件ずつ実行し、できたもの（run の戻り値）と、できなかったもの（{ item, message }。理由付き）に分ける */
export async function runEach(items, run) {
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
 * 一括操作の骨組み: items を 1 件ずつ run し、できたものを「元に戻す」付きで知らせ、できなかったものは理由を付けて知らせる。
 * できた件数を返す。
 * @param spec.run(item) 実行する。戻り値は undo に渡る
 * @param spec.undo(item, result) 元に戻す
 * @param spec.reverse 元に戻すとき、実行したときと逆の順に戻す
 * @param spec.messages.done(n) できたときの文、failed(n, total, list) できなかったものがあるときの文、undone(n) 元に戻したときの文
 * @param spec.onDone(items) / onUndone(items) 実行できたもの・元に戻せたものへの後始末
 */
export async function runWithUndo(app, items, { run, undo, reverse = false, messages, onDone, onUndone }) {
  const { done, failed } = await runEach(items, async (item) => ({ item, result: await run(item) }));
  const doneItems = done.map((d) => d.item);
  if (done.length) {
    app.toast(messages.done(done.length), 'success', {
      action: {
        label: __('Undo', 'wp-evo-manager'),
        onClick: async () => {
          const back = await runEach(reverse ? [...done].reverse() : done, async (d) => {
            await undo(d.item, d.result);
            return d.item;
          });
          refresh(app, doneItems);
          if (back.failed.length) {
            app.toast(
              sprintf(
                /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
                _n('%1$d of %2$d item could not be put back: %3$s', '%1$d of %2$d items could not be put back: %3$s', done.length, 'wp-evo-manager'),
                back.failed.length,
                done.length,
                reasons(back.failed.map((f) => ({ item: f.item.item, message: f.message })))
              ),
              'error'
            );
          } else {
            app.toast(messages.undone(done.length), 'info');
          }
          if (onUndone) onUndone(back.done);
        },
      },
    });
  }
  if (failed.length) app.toast(messages.failed(failed.length, items.length, reasons(failed)), 'error');
  refresh(app, doneItems);
  if (done.length && onDone) onDone(doneItems);
  return done.length;
}

/**
 * 確認してゴミ箱へ移し、「元に戻す」付きで知らせる。移したら true。
 * options.extraMessage: 確認の文に足す文（「子ページはそのまま残ります」など）
 * options.undo: false なら「元に戻す」を付けない（クイック編集など、通知が見えない場合）
 * options.onTrashed / onRestored: 移したあと・元に戻したあとの画面ごとの後始末
 * options.notify: false なら、開いている編集画面へ知らせない（編集画面が自分で行う操作。後始末は on〜 で行う）
 */
export async function trashWithUndo(app, item, { extraMessage = '', undo = true, onTrashed, onRestored, notify = true } = {}) {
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
  // 編集中かは、確認ダイアログのあと（送る直前）に確かめる（ダイアログを出している間に、ほかのユーザーが開くことがある）
  const locks = await lockedBy([item]);
  if (locks.has(item.id)) {
    /* translators: 1: content title, 2: user display name */
    app.toast(sprintf(__('“%1$s” cannot be moved to the trash. %2$s is currently editing it.', 'wp-evo-manager'), titleOf(item), locks.get(item.id)), 'error');
    return false;
  }
  try {
    await apiTrash(item);
  } catch (e) {
    app.toast(errorMessage(e), 'error');
    return false;
  }
  if (undo) {
    /* translators: %s: title of the item (content, field group…) */
    app.toast(sprintf(__('“%s” was moved to the trash.', 'wp-evo-manager'), titleOf(item)), 'success', {
      action: { label: __('Undo', 'wp-evo-manager'), onClick: () => restore(app, item, { onRestored, notify, message: __('Restored from the trash.', 'wp-evo-manager') }) },
    });
  }
  refresh(app, [item]);
  if (notify) contentChanged(app, 'trash', [item.id]);
  if (onTrashed) onTrashed();
  return true;
}

/**
 * 複数をゴミ箱へ移し、まとめて「元に戻す」付きで知らせる（一覧・ツリーの一括操作）。移した件数を返す。
 * items の順に移し、「元に戻す」は逆の順に戻す（ツリーは子 → 親の順で渡すので、戻すのは親 → 子。components/Tree.jsx の bulkTrash）。
 * options.extraMessage: 確認の文に足す文
 * options.onTrashed(done) / onRestored(done): 移したあと・元に戻したあとの画面ごとの後始末（done は移せたもの・戻せたもの）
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
  const locks = await lockedBy(items);
  return runWithUndo(app, items, {
    run: (item) => {
      assertNotLocked(locks, item);
      return apiTrash(item);
    },
    undo: apiUntrash,
    reverse: true,
    messages: {
      done: (n) =>
        /* translators: %d: number of items */
        sprintf(_n('%d item was moved to the trash.', '%d items were moved to the trash.', n, 'wp-evo-manager'), n),
      failed: (n, total, list) =>
        /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
        sprintf(_n('%1$d of %2$d item could not be moved to the trash: %3$s', '%1$d of %2$d items could not be moved to the trash: %3$s', total, 'wp-evo-manager'), n, total, list),
      undone: (n) =>
        /* translators: %d: number of items */
        sprintf(_n('%d item was restored from the trash.', '%d items were restored from the trash.', n, 'wp-evo-manager'), n),
    },
    onDone: (done) => {
      contentChanged(app, 'trash', idsOf(done));
      if (onTrashed) onTrashed(done);
    },
    onUndone: (done) => {
      contentChanged(app, 'restore', idsOf(done));
      if (onRestored) onRestored(done);
    },
  });
}

/**
 * ゴミ箱から戻す（元の状態に戻る）。戻したら true。
 * options.notify: false なら、開いている編集画面へ知らせない（trashWithUndo と同じ）
 */
export async function restore(app, item, { onRestored, message, notify = true } = {}) {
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
  if (notify) contentChanged(app, 'restore', [item.id]);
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
  contentChanged(app, 'delete', [item.id], item.type);
  if (onDeleted) onDeleted();
  return true;
}

/** 1 件の状態を変える（publish / draft。ツリーの右クリックメニュー）。通知とツリーの読み直しは呼び出し側。失敗は例外 */
export async function setStatus(app, item, status) {
  const locks = await lockedBy([item]);
  if (locks.has(item.id)) {
    /* translators: 1: content title, 2: user display name */
    throw new Error(sprintf(__('“%1$s” cannot be changed. %2$s is currently editing it.', 'wp-evo-manager'), titleOf(item), locks.get(item.id)));
  }
  await apiSetStatus(item, status);
  contentChanged(app, 'status', [item.id]);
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
  const changed = (done) => {
    contentChanged(app, 'status', idsOf(done));
    if (onChanged) onChanged(done);
  };
  const locks = await lockedBy(targets);
  return runWithUndo(app, targets, {
    run: (item) => {
      assertNotLocked(locks, item);
      return apiSetStatus(item, status);
    },
    undo: async (item) => {
      await assertNotLockedNow(item);
      return apiSetStatus(item, item.status);
    },
    messages: {
      done: (n) =>
        status === 'publish'
          ? /* translators: %d: number of items */
            sprintf(_n('%d item was published.', '%d items were published.', n, 'wp-evo-manager'), n)
          : /* translators: %d: number of items */
            sprintf(_n('%d item was changed to draft.', '%d items were changed to draft.', n, 'wp-evo-manager'), n),
      failed: (n, total, list) =>
        /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
        sprintf(_n('%1$d of %2$d item could not be changed: %3$s', '%1$d of %2$d items could not be changed: %3$s', total, 'wp-evo-manager'), n, total, list),
      undone: (n) =>
        /* translators: %d: number of items */
        sprintf(_n('%d item was put back to its previous status.', '%d items were put back to their previous status.', n, 'wp-evo-manager'), n),
    },
    onDone: changed,
    onUndone: changed,
  });
}

/**
 * 1 件を移す・並べ替える（ツリーのドラッグ＆ドロップ）。position: before / after（target の前後）・inside（target の子の末尾）。移したら true。
 * 「元に戻す」の戻し先はサーバーが返す（表示の並び順ではなく保存されている順序で求め、元の親も確かめる）。
 * options.onMoved(): 移したあと・元に戻したあとの画面ごとの後始末（ツリーの枝の読み直しはここで行う。どの枝かは呼び出し側が知っている）
 */
export async function moveWithUndo(app, item, { target, position }, { onMoved } = {}) {
  const move = async (data) => {
    const r = await apiMove(data);
    movedChanged(app, [item.id], r.changed);
    if (onMoved) onMoved();
    return r;
  };
  let moved;
  try {
    moved = await move({ id: item.id, target, position });
  } catch (e) {
    app.toast(moveErrorMessage(item, e), 'error');
    return false;
  }
  /* translators: %s: content title */
  app.toast(sprintf(__('“%s” was moved.', 'wp-evo-manager'), item.title), 'success', {
    action: {
      label: __('Undo', 'wp-evo-manager'),
      onClick: async () => {
        try {
          await move({ id: item.id, ...moved.undo });
          app.toast(__('The move was undone.', 'wp-evo-manager'), 'info');
        } catch (e) {
          // 戻す間にほかのユーザーが編集を始めていたら、サーバー（/tree/move）が断る
          app.toast(moveErrorMessage(item, e), 'error');
        }
      },
    },
  });
  return true;
}

/**
 * まとめて別の親（dest.id。0 ならルート直下）の末尾へ移す。items の順に移すので、その並びのまま末尾に付く。移した件数を返す。
 * 「元に戻す」は、サーバーが返す移動前の位置（class-rest-tree.php の position_of）へ、移したときと逆の順に戻す
 * （逆の順なら、同じ親にいたもの同士の並びも元どおりになる）。
 * options.onMoved(items): 移したあと・元に戻したあとの画面ごとの後始末
 */
export async function moveManyWithUndo(app, items, dest, { onMoved } = {}) {
  // 移動で並び順が変わったものの ID（移したものの兄弟も含む。サーバーの応答の changed）
  const changed = new Set();
  const move = async (data) => {
    const r = await apiMove(data);
    (r.changed || []).forEach((id) => changed.add(Number(id)));
    return r;
  };
  const after = (moved) => {
    movedChanged(app, idsOf(moved), [...changed]);
    changed.clear();
    if (onMoved) onMoved(moved);
  };
  return runWithUndo(app, items, {
    run: async (item) => (await move({ id: item.id, target: dest.id, position: 'inside' })).undo,
    undo: (item, back) => move({ id: item.id, ...back }),
    reverse: true,
    messages: {
      done: (n) =>
        /* translators: %d: number of items */
        sprintf(_n('%d item was moved.', '%d items were moved.', n, 'wp-evo-manager'), n),
      failed: (n, total, list) =>
        /* translators: 1: number of items that failed, 2: number of items in total, 3: list of items with reasons */
        sprintf(_n('%1$d of %2$d item could not be moved: %3$s', '%1$d of %2$d items could not be moved: %3$s', total, 'wp-evo-manager'), n, total, list),
      undone: () => __('The move was undone.', 'wp-evo-manager'),
    },
    onDone: after,
    onUndone: after,
  });
}
