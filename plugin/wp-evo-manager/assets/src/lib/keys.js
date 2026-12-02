/**
 * キー操作の受け口（Esc・Ctrl+S・画面全体のショートカット）。
 *
 * Esc: モーダル・右クリックメニュー・上部メニューなど「開いている層」が useEscapeLayer で登録し、
 *   いちばん後に開いた層だけが受ける（以前はそれぞれが document を見張り、1 回の Esc で複数が閉じたり、
 *   誰の Esc かを画面上の要素から推測したりしていた）。どの層も受けなかった Esc は onUnhandledEscape に回す。
 * Ctrl+S（Cmd+S）: 保存できる画面が useSaveShortcut で保存の処理を登録する。キー操作・本文エディタ（TinyMCE は
 *   別の iframe でキーを受けるため requestSave を呼ぶ）・クイック編集の「保存して閉じる」は、すべて requestSave を通る。
 * 画面全体のショートカット（SHORTCUTS）: 何をするかは、画面の側が useShortcut(名前, 処理) で登録する
 *   （登録がなければキーはブラウザに任せる）。
 *   - 「/」「?」は、文字の入力中（入力欄・選択欄・本文エディタ）には働かせない。
 *   - Alt+文字は物理的なキー（event.code）で見分ける（macOS の Option+文字は別の文字になるので event.key では見分けられない）。
 *     macOS では Option+文字が文字の入力そのものなので、入力欄にいる間は働かせない。
 *     AltGr（Ctrl+Alt）と、Shift 付き（TinyMCE の Alt+Shift+文字と重なる）は対象外。
 *   - モーダルを開いている間は、後ろの画面を動かさないよう、どれも働かせない。
 */
const { useEffect, useRef } = window.wp.element;

const escapeLayers = []; // { run } の配列。後ろほど手前
const unhandledEscape = new Set();
const saveHandlers = []; // { run } の配列。後ろほど新しい（いま表示している画面）
const shortcutHandlers = {}; // 名前 → { run } の配列。後ろほど新しい
let installed = false;

/** 画面全体のショートカット。keys は一覧（キーボード操作のヘルプ）に出す表記 */
export const SHORTCUTS = [
  { name: 'search', key: '/', keys: ['/'] },
  { name: 'help', key: '?', keys: ['?'] },
  { name: 'tree', code: 'KeyT', keys: ['Alt', 'T'] },
  { name: 'main', code: 'KeyM', keys: ['Alt', 'M'] },
  { name: 'new', code: 'KeyN', keys: ['Alt', 'N'] },
];

export const IS_MAC = /Mac|iPhone|iPad/.test((window.navigator && (window.navigator.platform || window.navigator.userAgent)) || '');
const NON_TEXT_INPUTS = ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'range', 'color'];

/** 文字を入力する場所か（入力欄・選択欄・contenteditable・CodeMirror）。TinyMCE は別の iframe なので、キーはそもそも届かない */
export function isTypingTarget(el) {
  if (!el || !el.tagName) return false;
  if (el.tagName === 'INPUT') return !NON_TEXT_INPUTS.includes(el.type);
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  return !!(el.closest && el.closest('.CodeMirror, [role="textbox"]'));
}

/** モーダル（確認・キーボード操作の一覧・WordPress のメディア選択）を開いているか */
function modalOpen() {
  return !!document.querySelector('.wpem-modal-backdrop, .media-modal:not([style*="display: none"])');
}

function matchShortcut(e) {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey) return null;
  if (e.getModifierState && e.getModifierState('AltGraph')) return null;
  const typing = isTypingTarget(e.target);
  if (e.altKey) {
    if (e.shiftKey || (typing && IS_MAC)) return null;
    return SHORTCUTS.find((s) => s.code && s.code === e.code) || null;
  }
  if (typing) return null;
  return SHORTCUTS.find((s) => s.key && s.key === e.key) || null;
}

/** 画面全体のショートカットのキーか（メニューなどが、ショートカットが動く前に後始末をするため） */
export function isShortcutKey(e) {
  return !!matchShortcut(e);
}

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
      return;
    }
    const shortcut = matchShortcut(e);
    if (shortcut && !modalOpen() && runShortcut(shortcut.name, e)) e.preventDefault();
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

/** 画面全体のショートカットの処理を登録する（名前は SHORTCUTS の name）。 */
export function useShortcut(name, fn, active = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return undefined;
    install();
    const entry = { run: (e) => ref.current && ref.current(e) };
    (shortcutHandlers[name] = shortcutHandlers[name] || []).push(entry);
    return () => {
      const list = shortcutHandlers[name];
      const i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
    };
  }, [name, active]);
}

/** ショートカットの処理を呼ぶ（メニューの項目からも呼べる）。登録がない・処理が false を返したら false。 */
export function runShortcut(name, e) {
  const list = shortcutHandlers[name] || [];
  const top = list[list.length - 1];
  if (!top) return false;
  return top.run(e) !== false;
}
