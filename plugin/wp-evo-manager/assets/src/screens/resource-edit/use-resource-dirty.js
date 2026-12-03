/**
 * 編集画面（screens/ResourceEdit.jsx）の「未保存」の状態。
 *
 * 未保存かどうかは、この画面の表示（ヘッダーの「未保存の変更があります」・ブラウザのタブのタイトルの印）と、
 * アプリ全体（app.setDirty。画面を移るときの確認・ツリーの操作のあとの追従が app.isDirty() で見る）の両方に伝える。
 * 入力の世代（editGenRef）もここで進める。保存の応答が返ったとき、送信後に入力があったかを見分けるためのもので、
 * 本体の項目の入力でだけ進む（カスタムフィールドの入力は部品の側で残すので進めない）。
 * タブのタイトルの印の付け外しは lib/resource-dirty.js の、状態を持たない関数。
 * 何を「変更」とみなすか（値が変わったときだけ。use-resource-load.js の patchRes）は ResourceEdit.jsx が、保存のあとに未保存を消すかどうかは use-resource-save.js が決める。
 */
import { stripDirtyMark, titleWithDirtyMark } from '../../lib/resource-dirty';

const { useState, useEffect, useRef } = window.wp.element;

/**
 * @param {object} deps
 * @param {object} deps.app useApp() の値（setDirty でアプリ全体へ未保存を伝える）
 * @returns {{
 *   dirty: boolean,
 *   markDirty: (dirty: boolean) => void,
 *   markFieldsDirty: () => void,
 *   editGenRef: { current: number },
 * }}
 *   dirty           … 未保存の変更があるか（この画面の表示用。ほかの画面や古い描画の関数からは app.isDirty() で見る）
 *   markDirty       … 本体の項目の未保存を付ける（true。入力の世代も進める）・消す（false。世代は進めない）
 *   markFieldsDirty … カスタムフィールドの入力で未保存を付ける（入力の世代は進めない）
 *   editGenRef      … 入力の世代。保存を送る前の値を覚えておき、応答のあとに比べる（読むだけ。進めるのは markDirty）
 */
export function useResourceDirty({ app }) {
  const [dirty, setDirtyState] = useState(false);
  // 入力の世代（編集のたびに進める）。保存の応答が返ったとき、送信後に入力があったかを判定する
  const editGenRef = useRef(0);
  const markDirty = (v) => {
    if (v) editGenRef.current += 1;
    setDirtyState(v);
    app.setDirty(v);
  };
  // 項目の入力は editGenRef を進めない（保存の応答を待つ間の入力は、部品の側で残す）
  const markFieldsDirty = () => {
    setDirtyState(true);
    app.setDirty(true);
  };

  // ブラウザのタブのタイトルにも未保存を表示
  useEffect(() => {
    document.title = titleWithDirtyMark(document.title, dirty);
    return () => {
      document.title = stripDirtyMark(document.title);
    };
  }, [dirty]);

  return { dirty, markDirty, markFieldsDirty, editGenRef };
}
