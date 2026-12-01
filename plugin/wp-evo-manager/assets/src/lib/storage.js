/**
 * ブラウザへの保存（localStorage）。画面の表示状態（ツリーの幅・開閉、畳んだ欄、エディタの種類など）だけを保存する。
 * プライベートモードなどで使えないときは、保存しない（既定値で動く）。
 *
 * キー（すべて wpem. で始める）
 *   wpem.treeWidth        ツリーの幅（px）
 *   wpem.treeHidden       PC 幅でツリー欄を隠しているか（'1' / '0'）
 *   wpem.tree.expanded    ツリーで開いている枝（["page:0", ...]）
 *   wpem.afterSave        編集画面の保存後の動作
 *   wpem.editor           本文エディタの種類（{ default: 'rich' | 'html', posts: { [投稿ID]: 種類 } }。投稿ごとの記録は上限付き）
 *   wpem.collapse.<id>    畳める欄の開閉（'1' / '0'）
 */

export function storageGet(key, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

export function storageSet(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch (e) {
    /* プライベートモード等では保存しない */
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
  storageSet(key, JSON.stringify(value));
}

// 本文エディタの種類: 既定と、投稿ごとの記録（最近の EDITOR_POSTS_LIMIT 件まで。以前は投稿ごとにキーが増え続けた）
const EDITOR_KEY = 'wpem.editor';
const EDITOR_POSTS_LIMIT = 200;

export function editorModeFor(postId) {
  const v = storageGetJSON(EDITOR_KEY, {});
  return (postId && v.posts && v.posts[postId]) || v.default || 'rich';
}

export function rememberEditorMode(postId, mode) {
  const v = storageGetJSON(EDITOR_KEY, {});
  const posts = { ...(v.posts || {}) };
  if (postId) {
    delete posts[postId]; // 最近使ったものを後ろへ
    posts[postId] = mode;
    const ids = Object.keys(posts);
    ids.slice(0, Math.max(0, ids.length - EDITOR_POSTS_LIMIT)).forEach((id) => delete posts[id]);
  }
  storageSetJSON(EDITOR_KEY, { default: mode, posts });
}
