// AI アシスタントの返事の扱い（plugin/wp-evo-manager/assets/src/lib/ai-text.js）。
// ブラウザも WordPress も要らない（node だけで動く）: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textToHtml, parseTitles, recentMessages, revealSteps, REVEAL, AI_MAX_MESSAGE_CHARS } from '../../plugin/wp-evo-manager/assets/src/lib/ai-text.js';

test('返事を本文に入れるときは、空行で段落に分け、段落の中の改行は <br /> にする', () => {
  assert.equal(textToHtml('一つ目の段落。\n続きの行。\n\n二つ目の段落。'), '<p>一つ目の段落。<br />続きの行。</p>\n<p>二つ目の段落。</p>');
});

test('返事の中のタグや記号は、HTML として働かないようにエスケープする', () => {
  assert.equal(textToHtml('<script>alert(1)</script> & "引用"'), '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;引用&quot;</p>');
});

test('前後や途中の余分な空行・CRLF の改行は、段落の区切りとしてまとめる', () => {
  assert.equal(textToHtml('\r\n\r\nA\r\n\r\n\r\n  \r\nB\r\n'), '<p>A</p>\n<p>B</p>');
  assert.equal(textToHtml(''), '');
});

test('タイトル案は 1 行 1 案にし、番号・箇条書きの記号・囲みの引用符を外す', () => {
  assert.deepEqual(parseTitles('1. 一つ目\n2) 二つ目\n- 三つ目\n・四つ目\n「五つ目」\n\n“Six”'), ['一つ目', '二つ目', '三つ目', '四つ目', '五つ目', 'Six']);
});

test('番号の記号の直後が数字なら、小数として残す（「1.5倍速」の「1.」を番号とみなさない）', () => {
  assert.deepEqual(parseTitles('1.5倍速で学ぶ Web 制作\n2．全角の番号\n3、読点の番号'), ['1.5倍速で学ぶ Web 制作', '全角の番号', '読点の番号']);
});

test('タイトルの途中の記号や引用符は残す', () => {
  assert.deepEqual(parseTitles('2026年の「新しい」働き方 - 入門'), ['2026年の「新しい」働き方 - 入門']);
});

test('送る会話の履歴は新しいものから上限まで、role と text だけにする', () => {
  const messages = Array.from({ length: 5 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}`, task: 'chat', error: false }));
  assert.deepEqual(recentMessages(messages, 3), [
    { role: 'user', text: 'm2' },
    { role: 'assistant', text: 'm3' },
    { role: 'user', text: 'm4' },
  ]);
});

test('少しずつ出す段取りは、数文字ずつ進んで最後に全文に届き、範囲の中の句読点の直後で区切る', () => {
  const text = 'こんにちは。今日は、良い天気です。';
  // 大きめのかたまり（12 文字）でも、その中の最後の句読点「、」（10 文字目）の直後で切る
  assert.deepEqual(revealSteps(text, () => 0.99).map((s) => s.end), [10, 17]);
  const steps = revealSteps('句読点のない長めの文がここで続いていく', () => 0.5);
  assert.equal(steps.at(-1).end, 19);
  steps.reduce((prev, s) => {
    assert.ok(s.end > prev && s.end - prev <= REVEAL.maxChunk, `${prev} → ${s.end}`);
    return s.end;
  }, 0);
});

test('句読点のあとは息継ぎとして長めに待つ', () => {
  const steps = revealSteps('ああ。いい', () => 0);
  // 1 段目「ああ。」のあと、2 段目は文の終わりの息継ぎの分だけ長く待つ
  assert.deepEqual(steps.map((s) => s.end), [3, 5]);
  assert.equal(steps[0].delay, REVEAL.minDelay);
  assert.equal(steps[1].delay, REVEAL.minDelay + REVEAL.sentencePause[0]);
});

test('長い返事でも、出し切るまでの時間は上限を超えない', () => {
  const text = 'あいうえおかきくけこさしすせそたちつてと。'.repeat(300);
  const steps = revealSteps(text, () => 0.5);
  assert.equal(steps.at(-1).end, text.length);
  const total = steps.reduce((sum, s) => sum + s.delay, 0);
  assert.ok(total <= REVEAL.maxTotalMs + steps.length, `${total}ms`);
});

test('送る履歴の 1 件は、サーバーの上限の字数に収める（長い返事のあとも相談を続けられる）', () => {
  const long = 'あ'.repeat(AI_MAX_MESSAGE_CHARS + 500);
  const [sent] = recentMessages([{ role: 'assistant', text: long }]);
  assert.equal(sent.text.length, AI_MAX_MESSAGE_CHARS);
  assert.ok(sent.text.endsWith('…'));
  // 上限ちょうどまでは、そのまま送る
  const exact = 'い'.repeat(AI_MAX_MESSAGE_CHARS);
  assert.equal(recentMessages([{ role: 'user', text: exact }])[0].text, exact);
});
