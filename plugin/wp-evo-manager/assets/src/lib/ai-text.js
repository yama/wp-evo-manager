/**
 * AI アシスタントの返事（文字）の扱い。画面の状態を持たない関数だけを置く（tests/unit/ai-text.test.mjs）。
 *
 * 返事は HTML として描画しない。本文に入れるときだけ、文字をエスケープしてから段落の HTML にする。
 */

/** 会話の履歴として送る件数の上限（サーバーの Ai_Assistant::MAX_MESSAGES と同じ） */
export const AI_MAX_MESSAGES = 20;

/** 履歴の 1 件の文字数の上限（サーバーの Ai_Assistant::MAX_MESSAGE_CHARS と同じ） */
export const AI_MAX_MESSAGE_CHARS = 4000;

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * 返事の文字を、本文に入れる HTML にする。空行で区切った塊を 1 つの段落（<p>）にし、段落の中の改行は <br /> にする。
 * @param {string} text
 * @returns {string}
 */
export function textToHtml(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${block.split('\n').map((line) => escapeHtml(line.trim())).join('<br />')}</p>`)
    .join('\n');
}

/**
 * 「タイトル案」の返事を、案の一覧にする。1 行に 1 案。行頭の番号・箇条書きの記号と、全体を囲む引用符を外す。
 * @param {string} text
 * @returns {string[]}
 */
export function parseTitles(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        // 「1. 」「2）」などの番号を外す。番号の記号の直後が数字なら外さない（「1.5倍速で学ぶ」の「1.」は番号ではない）
        .replace(/^(?:[-*•・]|\d+[.)．、](?!\d)|[（(]\d+[)）])\s*/, '')
        .replace(/^["“「『](.*)["”」』]$/, '$1')
        .trim(),
    )
    .filter(Boolean);
}

/**
 * 送る会話の履歴。新しいものから上限の件数まで（サーバーが古い発言を受け取らないため）。
 * 1 件の文字数も上限に収める（AI の長い返事を履歴として送り返すと、サーバーの検証で断られ、以後の相談が続けられなくなるため）。
 * 利用者の新しい相談は、送る前に画面が上限を確かめる（ここで切り詰めるのは、過去の長い返事のため）。
 * 先頭が AI の返事になっても、サーバーが落とす（会話の最初は利用者の発言でなければならない）。
 * @param {{ role: 'user'|'assistant', text: string }[]} messages
 * @param {number} max 上限（定型の依頼はサーバーが 1 件足すので、その分を引いて渡す）
 */
export function recentMessages(messages, max = AI_MAX_MESSAGES) {
  return messages.slice(-max).map(({ role, text }) => ({ role, text: text.length > AI_MAX_MESSAGE_CHARS ? `${text.slice(0, AI_MAX_MESSAGE_CHARS - 1)}…` : text }));
}

/** 少しずつ出すときの、かたまりの文字数・待ち時間（ミリ秒）・出し切るまでの時間の上限 */
export const REVEAL = {
  minChunk: 4,
  maxChunk: 12,
  minDelay: 90,
  maxDelay: 200,
  // 文の終わり・改行のあとの息継ぎ（足す時間）
  sentencePause: [250, 450],
  // 読点などのあとの短い息継ぎ
  clausePause: [120, 220],
  maxTotalMs: 6000,
  // これより長い返事は、かたまりを大きくする（段の数を抑えて、細かすぎる間隔にしない）
  baseLength: 1200,
};

const SENTENCE_END = /[。．！？!?\n]/;
const CLAUSE_END = /[、，,；;：:）)」』]/;

/**
 * 返事を数文字ずつ出す段取り。ChatGPT などのストリーム出力のように、不規則な間隔で数文字ずつ進み、句読点のあとで息継ぎする。
 * かたまりは、範囲の中に句読点があればその直後で切る。合計の時間が上限を超えるときは、間隔を同じ割合で縮める。
 * @param {string} text
 * @param {() => number} random 0 以上 1 未満を返す関数（テストでは決まった値を返すものを渡す）
 * @returns {{ end: number, delay: number }[]} 各段で、先頭から end 文字目までを出す。delay はその段を出す前に待つ時間
 */
export function revealSteps(text, random = Math.random) {
  const len = text.length;
  const scale = Math.max(1, len / REVEAL.baseLength);
  const between = (min, max) => min + random() * (max - min);
  const steps = [];
  let pos = 0;
  let pause = 0;
  while (pos < len) {
    const size = Math.max(1, Math.floor(between(REVEAL.minChunk, REVEAL.maxChunk + 1) * scale));
    let end = Math.min(len, pos + size);
    // 範囲の中の最後の句読点の直後で切る（息継ぎの位置を句読点に合わせる）
    for (let i = end - 1; i > pos; i--) {
      if (SENTENCE_END.test(text[i]) || CLAUSE_END.test(text[i])) {
        end = i + 1;
        break;
      }
    }
    steps.push({ end, delay: between(REVEAL.minDelay, REVEAL.maxDelay) + pause });
    const last = text[end - 1];
    pause = SENTENCE_END.test(last) ? between(...REVEAL.sentencePause) : CLAUSE_END.test(last) ? between(...REVEAL.clausePause) : 0;
    pos = end;
  }
  const total = steps.reduce((sum, s) => sum + s.delay, 0);
  const shrink = total > REVEAL.maxTotalMs ? REVEAL.maxTotalMs / total : 1;
  return steps.map((s) => ({ end: s.end, delay: Math.round(s.delay * shrink) }));
}
