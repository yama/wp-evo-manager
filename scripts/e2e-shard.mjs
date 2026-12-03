// CI の E2E を分けて流すとき、どのジョブでどのファイルを流すかを決める（.github/workflows/ci.yml の e2e-shard）。
//   node scripts/e2e-shard.mjs <番号> <ジョブの数>     そのジョブで流すファイルを、Playwright に渡す形（1 行に 1 つ）で出す
//   node scripts/e2e-shard.mjs --plan <ジョブの数>     ジョブごとの割り当てと、かかる時間の見込みを表で出す
//   node scripts/e2e-shard.mjs --update <JSON のレポート>   かかった時間（tests/e2e/shard-durations.json）を測り直す
//
// Playwright の --shard は、ファイル名の順に「テストの件数」が等しくなるよう区切るため、1 件が長いファイル（edit-lock など）が
// 集まったジョブだけが長くなる。ここでは、ファイルごとにかかった時間（shard-durations.json）を使い、長いものから順に、
// その時点でいちばん短いジョブへ割り当てる。表にないファイル（新しく足したもの）は DEFAULT_SECONDS かかるものとして扱う。
// ファイルは tests/e2e/*.spec.mjs をその場で集めるので、表を直し忘れても、どのジョブでも流れないファイルはできない。
//
// 時間の測り直し（ずれが大きくなったら）: CI の blob のレポートを集めて JSON にし、--update に渡す。
//   gh run download <実行の ID> -p 'blob-report-*' -D ci-blobs
//   mkdir ci-all && cp ci-blobs/*/*.zip ci-all/
//   PLAYWRIGHT_JSON_OUTPUT_NAME=ci-report.json npx playwright merge-reports --reporter json ci-all
//   node scripts/e2e-shard.mjs --update ci-report.json
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'tests/e2e';
const DURATIONS = `${DIR}/shard-durations.json`;
// 別のジョブで流すもの（見た目の比較・マルチサイト・対象の下限での smoke。playwright.config.mjs の testIgnore と同じ）
const EXCLUDE = ['visual.spec.mjs', 'multisite.spec.mjs', 'smoke.spec.mjs'];
const DEFAULT_SECONDS = 60;

const specFiles = () =>
  fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.spec.mjs') && !EXCLUDE.includes(f))
    .sort();

const readDurations = () => JSON.parse(fs.readFileSync(DURATIONS, 'utf8'));

/** 長いものから順に、その時点でいちばん短いジョブへ割り当てる（同じなら番号の小さいジョブ。結果は毎回同じ） */
function plan(total) {
  const durations = readDurations();
  const files = specFiles().map((f) => ({ file: f, seconds: durations[f] ?? DEFAULT_SECONDS, known: f in durations }));
  if (files.length < total) {
    throw new Error(`ファイル（${files.length} 個）よりジョブ（${total} 個）が多いと、空のジョブができます`);
  }
  files.sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file));
  const shards = Array.from({ length: total }, () => ({ files: [], seconds: 0 }));
  for (const f of files) {
    const target = shards.reduce((min, s) => (s.seconds < min.seconds ? s : min), shards[0]);
    target.files.push(f);
    target.seconds += f.seconds;
  }
  for (const s of shards) s.files.sort((a, b) => a.file.localeCompare(b.file));
  return shards;
}

/** Playwright のファイルの絞り込み（正規表現）。ほかのファイル名の一部に一致しないよう、/ から末尾までを固定する */
const toFilter = (file) => `/${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

function update(reportFile) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const ms = {};
  const walk = (suite, file) => {
    file = suite.file || file;
    for (const spec of suite.specs || []) {
      for (const test of spec.tests) {
        // やり直し（retries）の分は数えない
        ms[path.basename(file)] = (ms[path.basename(file)] ?? 0) + (test.results[0]?.duration ?? 0);
      }
    }
    for (const child of suite.suites || []) walk(child, file);
  };
  for (const suite of report.suites) walk(suite);
  const out = {};
  for (const f of Object.keys(ms).sort()) {
    if (!EXCLUDE.includes(f)) out[f] = Math.max(1, Math.round(ms[f] / 1000));
  }
  fs.writeFileSync(DURATIONS, JSON.stringify(out, null, 2) + '\n');
  console.log(`${DURATIONS} を更新しました（${Object.keys(out).length} ファイル）`);
}

const [arg1, arg2] = process.argv.slice(2);
if (arg1 === '--update') {
  update(arg2);
} else if (arg1 === '--plan') {
  plan(Number(arg2)).forEach((s, i) => {
    console.log(`${i + 1}: 約 ${s.seconds} 秒`);
    for (const f of s.files) console.log(`    ${f.file}（${f.seconds} 秒${f.known ? '' : '。表になく仮の値'}）`);
  });
} else {
  const index = Number(arg1);
  const total = Number(arg2);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total) {
    console.error('使い方: node scripts/e2e-shard.mjs <番号> <ジョブの数>');
    process.exit(1);
  }
  for (const f of plan(total)[index - 1].files) console.log(toFilter(f.file));
}
