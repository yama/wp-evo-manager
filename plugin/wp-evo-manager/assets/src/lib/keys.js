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
 *   - 修飾キーを使わない（GitHub・Gmail と同じ）。Ctrl・Alt の組み合わせは、ブラウザの拡張機能や
 *     ブラウザ自身（Firefox の Alt+T など）とぶつかりやすく、macOS では Option+文字が文字の入力になるため（docs/PLAN.md）。
 *   - 「g」のあとに文字、のように続けて押すものは、lib/key-sequence.js で判定する。待っている間は usePendingKeys で案内を出す。
 *   - 文字の入力中（入力欄・選択欄・本文エディタ）には働かせない。
 *   - モーダルを開いている間は、後ろの画面を動かさないよう、どれも働かせない。
 */
import { stepSequence, SEQUENCE_TIMEOUT_MS } from './key-sequence';
import { storageGet, storageSet } from './storage';

const { useEffect, useRef, useState } = window.wp.element;

const escapeLayers = []; // { run } の配列。後ろほど手前
const unhandledEscape = new Set();
const saveHandlers = []; // { run } の配列。後ろほど新しい（いま表示している画面）
const shortcutHandlers = {}; // 名前 → { run } の配列。後ろほど新しい
let installed = false;

/** 画面全体のショートカット。keys は押す順の event.key（キーボード操作の一覧にも、この表記で出す） */
export const SHORTCUTS = [
  { name: 'search', keys: ['/'] },
  { name: 'help', keys: ['?'] },
  { name: 'tree', keys: ['g', 't'] },
  { name: 'main', keys: ['g', 'm'] },
  { name: 'home', keys: ['g', 'h'] },
  { name: 'settings', keys: ['g', 's'] },
  { name: 'list', keys: ['g', 'l'] },
  { name: 'menu', keys: ['g', 'n'] },
  { name: 'wpMenu', keys: ['g', 'w'] },
  { name: 'new', keys: ['c'] },
  // vim 風のキー（設定でオンにしたときだけ登録する。既定はオフ）。ツリーは j・k・h・l・o・x・G を自分で受けるので、
  // ここで受けるのはツリーの外（一覧の行）と、続けて押す g g
  { name: 'first', keys: ['g', 'g'] },
  { name: 'last', keys: ['G'] },
  { name: 'rowDown', keys: ['j'] },
  { name: 'rowUp', keys: ['k'] },
  { name: 'rowOpen', keys: ['o'] },
  { name: 'rowToggle', keys: ['x'] },
];

// vim 風のキーを使うか（人ごと・ブラウザごと。lib/storage.js）
const VIM_MODE_KEY = 'wpem.keys.vim';
let vimMode = storageGet(VIM_MODE_KEY, '0') === '1';
const vimListeners = new Set();

/** vim 風のキーのオン・オフを変えて、ブラウザに覚える */
export function setVimMode(on) {
  vimMode = !!on;
  storageSet(VIM_MODE_KEY, vimMode ? '1' : '0');
  vimListeners.forEach((fn) => fn(vimMode));
}

/** vim 風のキーを使うか（変わったら描画し直す） */
export function useVimMode() {
  const [on, setOn] = useState(vimMode);
  useEffect(() => {
    vimListeners.add(setOn);
    setOn(vimMode);
    return () => vimListeners.delete(setOn);
  }, []);
  return on;
}

/** 続きを待つのをやめる（vim 風のキーの g g を、ツリー・一覧の外で受けたとき） */
export function cancelPendingKeys() {
  setPending([]);
}

/** 続きを待っているキーがあるか（ツリーが、g のあとのキーを vim 風のキーとして受けないため） */
export function hasPendingKeys() {
  return pendingKeys.length > 0;
}

// 押しただけでは何も起こらないキー（「?」の Shift など）。続きを待っている間に押しても、待つのをやめない
const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'];

let pendingKeys = []; // 「g」のあと、続きを待っているキー
let pendingTimer = 0;
const pendingListeners = new Set();

function setPending(keys) {
  window.clearTimeout(pendingTimer);
  if (keys.length) pendingTimer = window.setTimeout(() => setPending([]), SEQUENCE_TIMEOUT_MS);
  if (!keys.length && !pendingKeys.length) return;
  pendingKeys = keys;
  pendingListeners.forEach((fn) => fn(keys));
}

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

/** 処理が登録されているショートカット（登録のないものは、続きを待つ対象にもしない） */
const registeredShortcuts = () => SHORTCUTS.filter((s) => (shortcutHandlers[s.name] || []).length);

/** 押したキーで、ショートカットが決まるか・続きを待つか（lib/key-sequence.js）。ショートカットとして受けないキーなら null */
function stepShortcut(e) {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (MODIFIER_KEYS.includes(e.key) || isTypingTarget(e.target)) return null;
  return stepSequence(registeredShortcuts(), pendingKeys, e.key);
}

/**
 * 画面全体のショートカットのキーか（続きを待つ「g」も含む）。ツリーがそのキーを「文字で始まる項目へ移る」に使わないため。
 */
export function isShortcutKey(e) {
  const step = stepShortcut(e);
  return !!(step && (step.match || step.pending.length));
}

/**
 * このキーでショートカットが決まるか（続きを待つ「g」は含まない）。メニューが、ショートカットが動く前に閉じるため
 * （「g」だけで閉じると、メニューの中で g g などを使えない）。
 */
export function completesShortcut(e) {
  const step = stepShortcut(e);
  return !!(step && step.match);
}


function install() {
  if (installed) return;
  installed = true;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      // 「g」のあとの Esc は、続きを待つのをやめるだけ
      if (pendingKeys.length) {
        e.preventDefault();
        setPending([]);
        return;
      }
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
    if (MODIFIER_KEYS.includes(e.key)) return;
    const step = stepShortcut(e);
    if (!step || modalOpen()) {
      setPending([]);
      return;
    }
    setPending(step.pending);
    if (step.match && runShortcut(step.match.name, e)) e.preventDefault();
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

/**
 * ショートカットの処理を呼ぶ（メニューの項目からも呼べる）。新しく登録したものから順に呼び、false を返したら
 * その前に登録したものへ回す（g g を、フォーカスがツリーにあればツリー、なければ一覧が受けるように）。
 * どれも受けなければ false。
 */
export function runShortcut(name, e) {
  const list = shortcutHandlers[name] || [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].run(e) !== false) return true;
  }
  return false;
}

/** 続きを待っているキー（「g」を押したあとの案内に使う）。待っていなければ空の配列 */
export function usePendingKeys() {
  const [keys, setKeys] = useState(pendingKeys);
  useEffect(() => {
    install();
    pendingListeners.add(setKeys);
    return () => pendingListeners.delete(setKeys);
  }, []);
  return keys;
}

/** そのショートカットの処理が登録されているか（案内に、いまの画面で使えるものだけを出すため） */
export function hasShortcut(name) {
  return !!(shortcutHandlers[name] || []).length;
}
