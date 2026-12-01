// 指定した管理画面 URL を標準画面として直接開き、ステータス・エラー文言・失敗リクエストを出す（手動確認用）
//   node tests/compat/probe.mjs '/wp-admin/admin.php?page=elementor-system' ...
import { chromium } from '@playwright/test';
import { base, MANAGER, login, settle } from './lib.mjs';

const b = await chromium.launch();
const ctx = await b.newContext();
const page = await ctx.newPage();
await login(page);
for (const p of process.argv.slice(2)) {
  const bad = [];
  const h = (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url().replace(base, '').slice(0, 140)}`);
  page.on('response', h);
  // 標準画面として開くため、Evo 管理画面への振り替えを止める wpem_classic=1 を付ける（既存のクエリは保つ）
  const u = new URL(base + p);
  u.searchParams.set('wpem_classic', '1');
  const res = await page.goto(u.toString()).catch(() => null);
  await settle(page, 5000);
  const die = (await page.locator('.wp-die-message').allTextContents()).join(' ').replace(/\s+/g, ' ').slice(0, 300);
  console.log(`${p}\n  status=${res && res.status()} final=${page.url().replace(base, '')}\n  die=${die}\n  failed=${bad.join(' ; ')}`);
  page.off('response', h);
}
// Evo のメニューに含まれる URL のうち、形が怪しいもの
await page.goto(MANAGER);
const odd = await page.evaluate((origin) =>
  window.wpemBoot.menu.flatMap((m) => [m, ...m.children]).filter((c) => c.url.indexOf('http', 5) > 0 || !c.url.startsWith(origin)).map((c) => `${c.title} => ${c.url}`), base);
console.log('odd menu urls:', JSON.stringify(odd, null, 1));
await b.close();
