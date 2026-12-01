// 他プラグインとの互換性チェック（手動実行用）
//   node tests/compat/check.mjs > compat-report.json
// 1) 初回アクセスの着地先  2) Evo 管理画面の JS エラーと、他プラグインが読み込むアセット
// 3) ツリーの投稿タイプ  4) 上部メニュー「WordPress」の各画面を iframe で開いた結果
import { chromium } from '@playwright/test';

import { base, MANAGER, login, settle } from './lib.mjs';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const report = { landing: [], manager: {}, menu: [] };

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('dialog', (d) => d.dismiss());

// ログインと、その後の着地先（プラグインの有効化直後のリダイレクト確認のため 3 回アクセス）
// SiteGuard の「ログインページ変更」で wp-login.php が 404 になるため、ログイン URL は lib.mjs で解決する
report.loginUrl = (await login(page)).replace(base, '');
report.landing.push(page.url());
for (let i = 0; i < 2; i++) {
  await page.goto(`${base}/wp-admin/`);
  await settle(page);
  report.landing.push(page.url());
}

// Evo 管理画面
errors.length = 0;
await page.goto('about:blank');
await page.goto(`${MANAGER}#/`);
await page.waitForSelector('.wpem-tree .wpem-node--root', { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(2000);
report.manager.url = page.url();
report.manager.rendered = await page.locator('.wpem-shell').count();
report.manager.errors = [...errors];
report.manager.treeRoots = await page.locator('.wpem-tree__root > .wpem-node--root .wpem-node__title').allTextContents();
report.manager.thirdPartyAssets = await page.evaluate(() => {
  const own = /plugins\/wp-evo-manager\//;
  const urls = [...document.querySelectorAll('script[src], link[rel=stylesheet][href]')].map((el) => el.src || el.href);
  return urls.filter((u) => /\/wp-content\/plugins\//.test(u) && !own.test(u)).map((u) => u.replace(/^.*\/wp-content\/plugins\//, '').replace(/\?.*$/, ''));
});
report.manager.visibleOverlays = await page.evaluate(() =>
  [...document.body.children]
    .filter((el) => el.id !== 'wpwrap' && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0 && !['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(el.tagName))
    .map((el) => `${el.tagName.toLowerCase()}#${el.id}.${[...el.classList].join('.')}`)
);
const menu = await page.evaluate(() => window.wpemBoot.menu);

// 上部メニュー「WordPress」の各画面（サブメニューを含む）を iframe で開く
const items = [];
for (const m of menu) {
  const subs = m.children.length ? m.children : [{ title: m.title, url: m.url }];
  for (const c of subs) items.push({ group: m.title, title: c.title, url: c.url });
}
// 1 画面ごとに新しいタブで開く（前の画面の beforeunload やポーリングの影響を受けないように）
async function openItem(it) {
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && errs.push(`console: ${m.text()}`));
  p.on('dialog', (d) => d.dismiss().catch(() => {}));
  let result = { ...it, url: it.url.replace(base, '') };
  try {
    await p.goto(`${MANAGER}#/classic?url=${encodeURIComponent(it.url)}`, { timeout: 30000 });
    const frameEl = await p.waitForSelector('.wpem-classic__frame', { timeout: 15000 }).catch(() => null);
    if (!frameEl) {
      // iframe が出ない = Evo 側の画面に振り替えられた、または親ウィンドウごと遷移した
      result.status = 'no-frame';
      result.topUrl = p.url().replace(base, '');
    } else {
      const frame = await frameEl.contentFrame();
      await frame.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
      await p.waitForTimeout(800);
      const ev = (fn) => frame.evaluate(fn).catch(() => null);
      result = {
        ...result,
        finalUrl: frame.url().replace(base, ''),
        topUrl: p.url().replace(base, ''),
        embedded: await ev(() => document.documentElement.classList.contains('wpem-embedded')),
        heading: await ev(() => {
          const h = document.querySelector('.wrap h1, h1');
          return h ? h.textContent.trim().slice(0, 60) : document.title.slice(0, 60);
        }),
        wpDie: await ev(() => !!document.querySelector('.wp-die-message, body#error-page')),
        nested: await ev(() => !!document.querySelector('.wpem-shell')),
        // 埋め込み時に隠したはずの管理メニュー・管理バーが見えていないか
        chromeVisible: await ev(() => ['#adminmenumain', '#wpadminbar'].filter((s) => {
          const el = document.querySelector(s);
          return el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
        })),
      };
      result.status = result.wpDie ? 'error-page' : 'ok';
    }
  } catch (e) {
    result.status = 'exception';
    result.exception = String(e.message).split('\n')[0];
  }
  result.errors = errs.slice(0, 3);
  await p.close({ runBeforeUnload: false }).catch(() => {});
  return result;
}
for (const it of items) {
  const r = await openItem(it);
  process.stderr.write(`${r.status}\t${r.group} > ${r.title}\n`);
  report.menu.push(r);
}

console.log(JSON.stringify(report, null, 2));
await browser.close();
