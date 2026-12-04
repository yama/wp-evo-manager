/**
 * ブラウザへの保存（localStorage）。画面の表示状態（ツリーの幅・開閉、畳んだ欄、エディタの種類など）だけを保存する。
 * プライベートモードなどで使えないときは、保存しない（既定値で動く）。
 *
 * キー（すべて wpem. で始める）
 *   wpem.treeWidth        ツリーの幅（px）
 *   wpem.treeHidden       PC 幅でツリー欄を隠しているか（'1' / '0'）
 *   wpem.tree.expanded    ツリーで開いている枝（["page:0", ...]）
 *   wpem.tree.autoCollapse ツリーの「自動開閉」（'1' / '0'。既定はオン）
 *   wpem.afterSave        編集画面の保存後の動作
 *   wpem.editor           本文エディタの種類（{ default: 'rich' | 'html', posts: { [投稿ID]: 種類 } }。投稿ごとの記録は上限付き）
 *   wpem.collapse.<id>    畳める欄の開閉（'1' / '0'）
 *   wpem.keys.vim         vim 風のキー（j・k など）を使うか（'1' / '0'。既定はオフ。lib/keys.js）
 */

export function storageGet(key, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

/** 保存できたら true（プライベートモードや容量の上限で保存できなければ false） */
export function storageSet(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
    return true;
  } catch (e) {
    return false;
  }
}

export function storageGetJSON(key, fallback) {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) || 'null');
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

export function storageSetJSON(key, value) {
  return storageSet(key, JSON.stringify(value));
}

// 本文エディタの種類: 既定と、投稿ごとの記録（最近使った EDITOR_POSTS_LIMIT 件まで。以前は投稿ごとにキーが増え続けた）。
// 投稿ごとの記録は [[投稿ID, 種類], ...] の配列で、後ろほど最近使ったもの
// （オブジェクトのキーにすると、数値の ID は使った順ではなく数値の順に並び、古いものから消せないため）
const EDITOR_KEY = 'wpem.editor';
const LEGACY_EDITOR_PREFIX = 'wpem.editor.'; // 以前の形式: wpem.editor.default / wpem.editor.<投稿ID>
const EDITOR_POSTS_LIMIT = 200;

/** 記録を読む。新しい形式がまだなければ、以前の形式の記録を引き継いで消す。 */
function readEditorRecord() {
  const v = storageGetJSON(EDITOR_KEY, null);
  if (v && Array.isArray(v.posts)) return v;
  const record = { default: 'rich', posts: [] };
  try {
    const legacy = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(LEGACY_EDITOR_PREFIX)) legacy.push(k);
    }
    legacy.forEach((k) => {
      const mode = window.localStorage.getItem(k);
      const id = k.slice(LEGACY_EDITOR_PREFIX.length);
      if (mode !== 'rich' && mode !== 'html') return;
      if (id === 'default') record.default = mode;
      else if (/^\d+$/.test(id)) record.posts.push([parseInt(id, 10), mode]);
    });
    // 新しい形式で保存できたときだけ、以前のキーを消す（容量の上限などで保存できなければ、以前の記録を残す）
    if (legacy.length) {
      record.posts = record.posts.slice(-EDITOR_POSTS_LIMIT);
      if (storageSetJSON(EDITOR_KEY, record)) legacy.forEach((k) => window.localStorage.removeItem(k));
    }
  } catch (e) {
    /* 使えないときは既定値 */
  }
  return record;
}

export function editorModeFor(postId) {
  const v = readEditorRecord();
  const hit = postId ? v.posts.find(([id]) => id === postId) : null;
  return (hit && hit[1]) || v.default || 'rich';
}

/**
 * エディタの種類を記録する。
 * asDefault: 利用者が明示的に切り替えたときだけ true（既定も変える）。保存のときは投稿ごとの記録だけを更新する
 * （ブロックの本文は自動で HTML 直接編集で開くため、保存で既定まで変えると、ほかの投稿も HTML で開いてしまう）。
 */
export function rememberEditorMode(postId, mode, { asDefault = false } = {}) {
  const v = readEditorRecord();
  let posts = v.posts.filter(([id]) => id !== postId);
  if (postId) posts.push([postId, mode]); // 最近使ったものを後ろへ
  posts = posts.slice(-EDITOR_POSTS_LIMIT); // 古いものから消す
  storageSetJSON(EDITOR_KEY, { default: asDefault ? mode : v.default, posts });
}
