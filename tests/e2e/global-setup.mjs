// 管理者・編集者・投稿者・寄稿者でログインし、セッションを保存する。
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const baseURL = process.env.WP_BASE_URL || new URL(`http://localhost:${process.env.WP_PORT || 80}`).origin; // 80 番は :80 を省いた形（ブラウザの URL と比べるため）

async function loginOnce(browser, user, pass, file, path) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    // ログイン URL を変更するプラグイン（SiteGuard など）に対応するため、未ログインで /wp-admin/ を開いてリダイレクト先のログイン画面を使う
    await page.goto(`${baseURL}${path}`);
    await page.waitForSelector('#user_login');
    await page.fill('#user_login', user);
    await page.fill('#user_pass', pass);
    await page.click('#wp-submit');
    // 成否は管理画面の body で判定する。ログイン画面の URL にも redirect_to=…%2Fwp-admin%2F が含まれるため、URL では判定できない
    await page.waitForSelector('body.wp-admin, #login_error', { timeout: 20000 });
    if (!(await page.locator('body.wp-admin').count())) {
      const msg = (await page.locator('#login_error').textContent().catch(() => '')) || '';
      throw new Error(`${user} でログインできませんでした: ${msg.trim()}`);
    }
    await context.storageState({ path: file });
  } finally {
    await context.close();
  }
}

/** ログインしてセッションを保存する。一時的な失敗（ログイン制限・通信）に備えて、少し待ってやり直す */
async function login(browser, user, pass, file, path = '/wp-admin/') {
  for (let attempt = 1; ; attempt++) {
    try {
      await loginOnce(browser, user, pass, file, path);
      return;
    } catch (e) {
      if (attempt >= 3) throw e;
      console.warn(`${e.message}（${attempt} 回目。やり直します）`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

export default async function globalSetup() {
  fs.mkdirSync('test-results/.auth', { recursive: true });
  const browser = await chromium.launch();
  await login(browser, 'admin', 'admin', 'test-results/.auth/admin.json');
  if (process.env.E2E_MULTISITE) {
    // マルチサイト（./bin/setup-multisite.sh）: サイト 2 だけの管理者。ほかの権限のユーザーは使わない
    await login(browser, 'siteadmin', 'siteadmin', 'test-results/.auth/siteadmin.json', '/site2/wp-admin/');
    await browser.close();
    return;
  }
  await login(browser, 'editor', 'editor', 'test-results/.auth/editor.json');
  // 権限ごとの確認（roles.spec.mjs）。./bin/setup.sh で作るユーザー
  await login(browser, 'author', 'author', 'test-results/.auth/author.json');
  await login(browser, 'contributor', 'contributor', 'test-results/.auth/contributor.json');
  await browser.close();
}
