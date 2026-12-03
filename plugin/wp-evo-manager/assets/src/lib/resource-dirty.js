/**
 * 編集画面（screens/ResourceEdit.jsx）の「未保存」の印を、ブラウザのタブのタイトルに付ける・外す関数。状態を持たない。
 * window（document・wp.i18n）にも触れないので、node だけで確かめられる（tests/unit/resource-dirty.test.mjs）。
 * 使うのは screens/resource-edit/use-resource-dirty.js。
 */

/** タブのタイトルの先頭に付ける「未保存」の印 */
export const DIRTY_MARK = '● ';

/** タイトルの先頭の印を外す（印がなければそのまま） */
export const stripDirtyMark = (title) => (title.startsWith(DIRTY_MARK) ? title.slice(DIRTY_MARK.length) : title);

/** 未保存なら印を付けた、そうでなければ印のないタイトル。すでに印があっても 2 つは付けない */
export const titleWithDirtyMark = (title, dirty) => (dirty ? DIRTY_MARK : '') + stripDirtyMark(title);
