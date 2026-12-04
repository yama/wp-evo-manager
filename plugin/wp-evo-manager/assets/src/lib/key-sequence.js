/**
 * 続けて押すキー（「g」のあと「t」など、GitHub・Gmail と同じ 2 ストローク）の判定。画面の状態を持たない関数。
 * キーを受けて待ち時間を数えるのは lib/keys.js。ここは「いま押したキーで、どのショートカットに決まるか・続きを待つか」だけを決める。
 */

/** 最初のキーのあと、次のキーを待つ時間（GitHub と同じくらい） */
export const SEQUENCE_TIMEOUT_MS = 1500;

const startsWith = (keys, prefix) => prefix.length <= keys.length && prefix.every((k, i) => keys[i] === k);

/**
 * キーを 1 つ進める。
 * 待っていたキーに続かないキーは、そのキーから数え直す（「g」「x」「g」「t」は「g t」になる）。
 * @param {{name: string, keys: string[]}[]} shortcuts ショートカット（keys は押す順の event.key）
 * @param {string[]} pending いままでに押して、続きを待っているキー
 * @param {string} key いま押したキー（event.key）
 * @returns {{pending: string[], match: object|null}} 次に待つキーと、決まったショートカット（決まったら pending は空）
 */
export function stepSequence(shortcuts, pending, key) {
  const from = (prefix) => {
    const seq = [...prefix, key];
    const match = shortcuts.find((s) => s.keys.length === seq.length && startsWith(s.keys, seq));
    if (match) return { pending: [], match };
    if (shortcuts.some((s) => startsWith(s.keys, seq))) return { pending: seq, match: null };
    return null;
  };
  return (pending.length && from(pending)) || from([]) || { pending: [], match: null };
}

/**
 * 待っているキーに続けて押せるショートカット（「g …」の案内に出す）。
 * @param {{name: string, keys: string[]}[]} shortcuts
 * @param {string[]} pending
 * @returns {{name: string, keys: string[]}[]}
 */
export function sequenceCandidates(shortcuts, pending) {
  if (!pending.length) return [];
  return shortcuts.filter((s) => s.keys.length > pending.length && startsWith(s.keys, pending));
}
