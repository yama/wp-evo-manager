// 日本語の翻訳（languages/wp-evo-manager-ja.po）に漏れがないことを確かめる（CI の lint で実行）。
//   node scripts/check-translations.mjs
// 失敗にするもの:
//   - 未翻訳（msgstr が空）。プラグインのヘッダーのうち訳さない 3 つ（名前・URI・作者）は除く
//   - 要確認（fuzzy）の印が残っている
//   - ひな形（.pot）にあって .po にない文字列、.po にあって .pot にない文字列（./bin/i18n.sh の実行忘れ）
import fs from 'node:fs';

const DIR = 'plugin/wp-evo-manager/languages';
const PO = process.argv[2] || `${DIR}/wp-evo-manager-ja.po`;
const POT = process.argv[3] || `${DIR}/wp-evo-manager.pot`;
// 訳さない項目（.po の抽出コメント「#. ○○ of the plugin」で見分ける）
const UNTRANSLATED_OK = ['Plugin Name of the plugin', 'Plugin URI of the plugin', 'Author of the plugin'];

/** .po / .pot を項目の配列にする（複数行の文字列・複数形・文脈に対応。廃止された項目 #~ は読まない） */
function parse(file) {
  const entries = [];
  let cur = null;
  let field = null;
  const flush = () => {
    if (cur && cur.msgid !== undefined) entries.push(cur);
    cur = null;
    field = null;
  };
  // .po の文字列は C の書き方。JSON として読めるエスケープ（\" \\ \n \r \t）以外の \ はそのまま残す
  const unquote = (s) => JSON.parse(s.replace(/\\(.)/g, (all, c) => ('"\\nrt'.includes(c) ? all : `\\\\${c}`)));
  fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (!line) {
        flush();
        return;
      }
      if (line.startsWith('#~')) return;
      cur = cur || { line: i + 1, comments: [], flags: [], msgstr: {} };
      if (line.startsWith('#.')) {
        cur.comments.push(line.slice(2).trim());
        return;
      }
      if (line.startsWith('#,')) {
        cur.flags.push(...line.slice(2).split(',').map((f) => f.trim()));
        return;
      }
      if (line.startsWith('#')) return;
      const m = line.match(/^(msgctxt|msgid_plural|msgid|msgstr(?:\[(\d+)\])?)\s+(".*")$/);
      if (m) {
        if (m[1].startsWith('msgstr')) {
          field = ['msgstr', m[2] || '0'];
          cur.msgstr[field[1]] = unquote(m[3]);
        } else {
          field = [m[1]];
          cur[m[1]] = unquote(m[3]);
        }
        return;
      }
      if (line.startsWith('"') && field) {
        if (field[0] === 'msgstr') cur.msgstr[field[1]] += unquote(line);
        else cur[field[0]] += unquote(line);
        return;
      }
      throw new Error(`${file}:${i + 1}: 読み取れない行です: ${line}`);
    });
  flush();
  return entries.filter((e) => e.msgid !== ''); // 先頭のヘッダーを除く
}

const key = (e) => (e.msgctxt !== undefined ? `${e.msgctxt}\u0004${e.msgid}` : e.msgid);
const label = (e) => JSON.stringify(e.msgid.length > 70 ? `${e.msgid.slice(0, 70)}…` : e.msgid);

const po = parse(PO);
const pot = parse(POT);
const problems = [];
let skipped = 0;

for (const e of po) {
  if (e.flags.includes('fuzzy')) problems.push(`${PO}:${e.line}: 要確認（fuzzy）のままです: ${label(e)}`);
  const values = Object.values(e.msgstr);
  if (values.length && values.every((v) => v !== '')) continue;
  if (e.comments.some((c) => UNTRANSLATED_OK.includes(c))) {
    skipped++;
    continue;
  }
  problems.push(`${PO}:${e.line}: 未翻訳です: ${label(e)}`);
}

const poKeys = new Set(po.map(key));
const potKeys = new Set(pot.map(key));
for (const e of pot) {
  if (!poKeys.has(key(e))) problems.push(`${POT}:${e.line}: .po にありません（./bin/i18n.sh を実行してください）: ${label(e)}`);
}
for (const e of po) {
  if (!potKeys.has(key(e))) problems.push(`${PO}:${e.line}: ひな形（.pot）にありません（./bin/i18n.sh を実行してください）: ${label(e)}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n翻訳の確認: ${problems.length} 件の問題があります。`);
  process.exit(1);
}
console.log(`翻訳の確認 OK（${po.length} 件。訳さないプラグインのヘッダー ${skipped} 件を除き、すべて翻訳済み）`);
