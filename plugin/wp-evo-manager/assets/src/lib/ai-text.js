/**
 * AI アシスタントの返事（文字）の扱い。画面の状態を持たない関数だけを置く（tests/unit/ai-text.test.mjs）。
 *
 * 返事は HTML として描画しない。本文に入れるときだけ、文字をエスケープしてから段落の HTML にする。
 */

/** 会話の履歴として送る件数の上限（サーバーの Ai_Assistant::MAX_MESSAGES と同じ） */
export const AI_MAX_MESSAGES = 20;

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
        .replace(/^(?:[-*•・]|\d+[.)．、]|[（(]\d+[)）])\s*/, '')
        .replace(/^["“「『](.*)["”」』]$/, '$1')
        .trim(),
    )
    .filter(Boolean);
}

/**
 * 送る会話の履歴。新しいものから上限の件数まで（サーバーが古い発言を受け取らないため）。
 * 先頭が AI の返事になっても、サーバーが落とす（会話の最初は利用者の発言でなければならない）。
 * @param {{ role: 'user'|'assistant', text: string }[]} messages
 * @param {number} max 上限（定型の依頼はサーバーが 1 件足すので、その分を引いて渡す）
 */
export function recentMessages(messages, max = AI_MAX_MESSAGES) {
  return messages.slice(-max).map(({ role, text }) => ({ role, text }));
}
