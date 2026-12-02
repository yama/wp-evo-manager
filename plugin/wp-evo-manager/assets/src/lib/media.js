/**
 * WordPress 標準のメディアライブラリ（wp.media）から 1 つ選ぶ。
 *   - title … ダイアログの見出し / button … 決定ボタンの文言
 *   - image … true なら画像だけを表示する
 *   - onSelect(attachment) … 選ばれた添付ファイル（Backbone のモデルを toJSON() したもの。id・url・sizes など）
 * メディアライブラリが読み込まれていない画面では使えない（canPickMedia() で確かめて、ボタンを無効にするか出さない）。
 */
export function pickMedia({ title, button, image = false, onSelect }) {
  const frame = window.wp.media({ title, library: image ? { type: 'image' } : {}, multiple: false, button: { text: button } });
  frame.on('select', () => onSelect(frame.state().get('selection').first().toJSON()));
  frame.open();
}

/** メディアライブラリ（wp.media）を使えるか */
export const canPickMedia = () => !!window.wp.media;
