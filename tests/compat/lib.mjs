// 互換性チェック共通: ログイン URL の解決（SiteGuard のログインページ変更に対応）とログイン
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const base = process.env.WP_BASE_URL || new URL(`http://localhost:${process.env.WP_PORT || 80}`).origin; // 80 番は :80 を省いた形（ブラウザの URL と比べるため）
export const MANAGER = `${base}/wp-admin/admin.php?page=wp-evo-manager`;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function wp(...args) {
  return execFileSync(path.join(root, 'bin/wp'), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

// ログイン URL の候補: 環境変数 → SiteGuard の設定（WP-CLI）→ 標準の wp-login.php
export function loginCandidates() {
  const list = [];
  if (process.env.WP_LOGIN_URL) list.push(process.env.WP_LOGIN_URL);
  try {
    const cfg = JSON.parse(wp('option', 'get', 'siteguard_config', '--format=json'));
    if (cfg && String(cfg.renamelogin_enable) === '1' && cfg.renamelogin_path) {
      // renamelogin_stub=1 のときは <path>.php のスタブファイル、それ以外はリライト
      list.push(`${base}/${cfg.renamelogin_path}.php`, `${base}/${cfg.renamelogin_path}`);
    }
  } catch { /* SiteGuard なし */ }
  list.push(`${base}/wp-login.php`);
  return list;
}

export async function login(page, user = 'admin', pass = 'admin') {
  // まず /wp-admin/ にアクセスし、リダイレクト先にログインフォームがあればそれを使う
  await page.goto(`${base}/wp-admin/`).catch(() => {});
  if (!(await page.locator('#user_login').count())) {
    for (const url of loginCandidates()) {
      const res = await page.goto(url).catch(() => null);
      if (res && res.ok() && (await page.locator('#user_login').count())) break;
    }
  }
  if (!(await page.locator('#user_login').count())) throw new Error(`ログインフォームが見つかりません: ${page.url()}`);
  const loginUrl = page.url();
  if (await page.locator('#siteguard_captcha').count()) {
    throw new Error('SiteGuard の画像認証がログインフォームにあります。`./bin/wp option patch update siteguard_config captcha_login 0` で一時的に無効化してください');
  }
  await page.fill('#user_login', user);
  await page.fill('#user_pass', pass);
  await page.click('#wp-submit');
  await settle(page);
  if (await page.locator('#login_error').count()) {
    throw new Error(`ログイン失敗: ${(await page.locator('#login_error').innerText()).trim()}`);
  }
  return loginUrl;
}

// 常時通信するプラグインがあると networkidle にならないため、上限つきで待つ
export async function settle(page, ms = 8000) {
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {});
}
