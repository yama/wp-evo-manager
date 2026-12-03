// Plugin Check（wp plugin check … --format=json）の結果をまとめ、エラーがあれば失敗にする（CI の plugin-check で実行）。
//   ./bin/wp plugin check wp-evo-manager --format=json > plugin-check.txt
//   node scripts/plugin-check-report.mjs plugin-check.txt
// 警告は一覧に出すだけで失敗にしない（残っている警告は docs/development.md の「WordPress.org 向けの確認」を参照）。
// wp plugin check の終了コードは結果を表さないため、出力の種類（type）で判定する。
// 出力は「FILE: ファイル名」の行と、その指摘の JSON 配列の行の繰り返し。
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('使い方: node scripts/plugin-check-report.mjs <wp plugin check --format=json の出力>');
  process.exit(2);
}

const items = [];
let current = '';
let recognized = false;
for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  const line = raw.trim();
  if (line.startsWith('FILE: ')) {
    current = line.slice(6);
    recognized = true;
  } else if (line.startsWith('[')) {
    for (const item of JSON.parse(line)) items.push({ file: current, ...item });
    recognized = true;
  } else if (/^Success:/.test(line)) {
    recognized = true;
  }
}
// 何も読み取れないのは、確認そのものが動いていない（プラグインが見つからない・出力の形式が変わった）
if (!recognized) {
  console.error(`Plugin Check の結果を読み取れませんでした（${file}）。出力の形式が変わっていないか確かめてください。`);
  process.exit(2);
}

const errors = items.filter((i) => i.type === 'ERROR');
const warnings = items.filter((i) => i.type !== 'ERROR');
const text = (i) => `${i.file}:${i.line} [${i.code}] ${i.message}`;

for (const i of warnings) console.log(`WARNING ${text(i)}`);
for (const i of errors) {
  console.log(`ERROR   ${text(i)}`);
  // GitHub Actions では、該当の行に注釈を付ける
  if (process.env.GITHUB_ACTIONS) {
    const message = `[${i.code}] ${i.message}`.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    console.log(`::error file=plugin/wp-evo-manager/${i.file},line=${i.line || 1}::${message}`);
  }
}
console.log(`\nPlugin Check: エラー ${errors.length} 件、警告 ${warnings.length} 件`);

if (process.env.GITHUB_STEP_SUMMARY) {
  // 表のセル: 先に \ をエスケープしてから | をエスケープする（逆だと、元の \| の \ が | のエスケープを打ち消して表が崩れる）
  const cell = (s) => String(s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const rows = [...errors, ...warnings].map((i) => `| ${i.type} | \`${cell(i.file)}:${i.line}\` | \`${cell(i.code)}\` | ${cell(i.message)} |`);
  const summary = [
    '## Plugin Check',
    '',
    `エラー ${errors.length} 件、警告 ${warnings.length} 件（エラーがあると失敗。警告は失敗にしません）`,
    '',
    ...(rows.length ? ['| 種類 | 場所 | コード | 内容 |', '| --- | --- | --- | --- |', ...rows] : []),
    '',
  ];
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n'));
}

process.exit(errors.length ? 1 : 0);
