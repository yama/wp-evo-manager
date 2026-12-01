/**
 * キー操作の受け口（Esc と Ctrl+S）。
 *
 * Esc: モーダル・右クリックメニュー・上部メニューなど「開いている層」が useEscapeLayer で登録し、
 *   いちばん後に開いた層だけが受ける（以前はそれぞれが document を見張り、1 回の Esc で複数が閉じたり、
 *   誰の Esc かを画面上の要素から推測したりしていた）。どの層も受けなかった Esc は onUnhandledEscape に回す。
 * Ctrl+S（Cmd+S）: 保存できる画面が useSaveShortcut で保存の処理を登録する。キー操作・本文エディタ（TinyMCE は
 *   別の iframe でキーを受けるため requestSave を呼ぶ）・クイック編集の「保存して閉じる」は、すべて requestSave を通る。
 */
const { useEffect, useRef } = window.wp.element;

const escapeLayers = []; // { run } の配列。後ろほど手前
const unhandledEscape = new Set();
const saveHandlers = []; // { run } の配列。後ろほど新しい（いま表示している画面）
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      const top = escapeLayers[escapeLayers.length - 1];
      if (top) {
        e.preventDefault();
        top.run(e);
        return;
      }
      unhandledEscape.forEach((fn) => fn(e));
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) {
      if (requestSave()) e.preventDefault();
    }
  });
}

/** 開いている間だけ、Esc をこの層で受ける（いちばん手前の層だけが受ける）。 */
export function useEscapeLayer(onEscape, active = true) {
  const ref = useRef(onEscape);
  ref.current = onEscape;
  useEffect(() => {
    if (!active) return undefined;
    install();
    const entry = { run: (e) => ref.current && ref.current(e) };
    escapeLayers.push(entry);
    return () => {
      const i = escapeLayers.indexOf(entry);
      if (i >= 0) escapeLayers.splice(i, 1);
    };
  }, [active]);
}

/** どの層も受けなかった Esc を受ける（クイック編集で、パネルを閉じる操作として公開ページへ知らせるなど）。 */
export function onUnhandledEscape(fn) {
  install();
  unhandledEscape.add(fn);
  return () => unhandledEscape.delete(fn);
}

/** この画面の保存の処理を登録する（Ctrl+S・本文エディタ・クイック編集の「保存して閉じる」から呼ばれる）。 */
export function useSaveShortcut(onSave, active = true) {
  const ref = useRef(onSave);
  ref.current = onSave;
  useEffect(() => {
    if (!active) return undefined;
    install();
    const entry = { run: () => ref.current && ref.current() };
    saveHandlers.push(entry);
    return () => {
      const i = saveHandlers.indexOf(entry);
      if (i >= 0) saveHandlers.splice(i, 1);
    };
  }, [active]);
}

/** 保存を求める。保存の処理が登録されていれば呼んで true、なければ false。 */
export function requestSave() {
  const top = saveHandlers[saveHandlers.length - 1];
  if (!top) return false;
  top.run();
  return true;
}
