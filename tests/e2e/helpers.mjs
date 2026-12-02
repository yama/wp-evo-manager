// テスト用ヘルパー
import { expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';

export const MANAGER = '/wp-admin/admin.php?page=wp-evo-manager';

/** Evo 管理画面を開いてアプリの起動を待つ */
export async function openManager(page, route = '') {
  // ハッシュだけが違う URL への goto は再読み込みにならないため、一度ページを離れる
  if (page.url().includes('page=wp-evo-manager')) await page.goto('about:blank');
  await page.goto(`${MANAGER}#/${route}`);
  await expect(page.locator('.wpem-shell')).toBeVisible();
  await expect(page.locator('.wpem-tree .wpem-node--root').first()).toBeVisible();
}

/** 画面内の wp.apiFetch（ノンス付き）で REST API を呼ぶ */
export function rest(page, options) {
  return page.evaluate((o) => window.wp.apiFetch(o), options);
}

/** 失敗が期待される REST 呼び出し。エラーオブジェクト（code など）を返す */
export function restError(page, options) {
  return page.evaluate((o) => window.wp.apiFetch(o).then(() => null, (e) => ({ code: e.code, message: e.message, status: e.data && e.data.status })), options);
}

/** テスト用の固定ページを作る */
export async function createPage(page, title, extra = {}) {
  return rest(page, { path: '/wp/v2/pages', method: 'POST', data: { title, status: 'publish', ...extra } });
}

export async function deletePages(page, ids) {
  for (const id of ids) {
    // eslint-disable-next-line no-await-in-loop
    await rest(page, { path: `/wp/v2/pages/${id}?force=true`, method: 'DELETE' }).catch(() => {});
  }
}

export function treeNode(page, title) {
  return page.locator('.wpem-tree .wpem-node', { has: page.locator('.wpem-node__title', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
}

/** ツリーで固定ページのルートを展開しておく */
export async function ensurePagesExpanded(page) {
  const root = page.locator('.wpem-tree__root', { hasText: '固定ページ' }).first();
  if ((await root.getAttribute('aria-expanded')) !== 'true') {
    await root.locator('.wpem-node--root .wpem-node__toggle').click();
  }
}

let uniqueSeq = 0;
/**
 * テストごとに重ならない名前（「接頭辞-英数字」。時刻の 36 進表記 8 文字 + 通し番号 2 文字以上）。
 * 同じミリ秒に続けて呼んでも重ならない。接頭辞を足すときは、dev/cleanup-e2e.php の正規表現にも足す
 */
export const unique = (prefix) => `${prefix}-${Date.now().toString(36)}${(uniqueSeq++).toString(36).padStart(2, '0')}`;

/** 通知（トースト）。text を含むもの */
export function toast(page, text) {
  return page.locator('.wpem-toast', { hasText: text });
}

/** ログイン済みのセッション（global-setup.mjs が保存する）のファイル。role: admin / editor / author / contributor */
export const authFile = (role) => `test-results/.auth/${role}.json`;

/**
 * 別の権限のユーザーで Evo 管理画面を開き、fn(page) を実行する（page は wp.apiFetch が使える状態）。
 * 終わったら（失敗しても）そのユーザーのコンテキストを閉じる。戻り値は fn の戻り値
 */
export async function asRole(browser, role, fn) {
  const context = await browser.newContext({ storageState: authFile(role) });
  try {
    const page = await context.newPage();
    await page.goto(MANAGER);
    await page.waitForFunction(() => window.wp && window.wp.apiFetch);
    return await fn(page);
  } finally {
    await context.close().catch(() => {});
  }
}

/** WP-CLI を実行する（出力は捨てる。失敗は例外）。例: wp('plugin', 'deactivate', 'advanced-custom-fields') */
export function wp(...args) {
  execFileSync('./bin/wp', args, { stdio: 'ignore' });
}

/** WP-CLI で PHP を実行し、出力を返す（REST では作れないデータを用意する・内部の状態を確かめるため） */
export function wpEval(code) {
  return execFileSync('./bin/wp', ['eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

// wpPhp が PHP に渡す前置き: WP-CLI の wp eval と同じく、リクエストの変数を補ってから WordPress を読み込み、標準入力のコードを実行する。
// 読み込みの途中の出力（通知など）は捨て、実行中のエラーは標準エラーへ出す（標準出力は、コードが echo したものだけにする）
const WP_PHP_BOOT = [
  "$_SERVER += array( 'HTTP_HOST' => 'localhost', 'SERVER_NAME' => 'localhost', 'REQUEST_URI' => '/', 'REQUEST_METHOD' => 'GET', 'SERVER_PROTOCOL' => 'HTTP/1.1' );",
  "ob_start(); require '/var/www/html/wp-load.php'; ob_end_clean();",
  "ini_set( 'display_errors', 'stderr' );",
  'eval( stream_get_contents( STDIN ) );',
].join(' ');
let wpContainer = '';

/**
 * wordpress コンテナの中で PHP を実行し、出力を返す（wpEval と同じ用途で、速い版）。
 * wpEval（./bin/wp）は呼ぶたびに WP-CLI のコンテナを作るため 1 回に数秒かかる。こちらは動いているコンテナで実行する（1 秒ほど）。
 * WP-CLI としての動き（WP_CLI 定数・wp の各コマンド）が要る確認には、wpEval・wp を使う
 */
export function wpPhp(code) {
  if (!wpContainer) {
    // docker compose ps は COMPOSE_PROJECT_NAME（並べて立てた環境）に従う
    wpContainer = execFileSync('docker', ['compose', 'ps', '-q', 'wordpress'], { encoding: 'utf8' }).trim();
    if (!wpContainer) throw new Error('wordpress のコンテナが動いていない（./bin/setup.sh で立てる）');
  }
  return execFileSync('docker', ['exec', '-i', '-u', 'www-data', wpContainer, 'php', '-r', WP_PHP_BOOT], {
    input: code,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
  }).trim();
}

/**
 * url（glob または正規表現）への要求のうち、method のものを止めておく（応答を待つ間の操作を確かめるため）。
 * 戻り値: { posted: 最初の要求が送られたら解決する Promise, release: 止めていた要求を通す }。
 * 後始末は page.unroute(url) か page.unrouteAll({ behavior: 'wait' })
 */
export async function holdRequests(page, url, { method = 'POST' } = {}) {
  let release;
  const gate = new Promise((r) => (release = r));
  let markPosted;
  const posted = new Promise((r) => (markPosted = r));
  await page.route(url, async (route) => {
    if (route.request().method() === method) {
      markPosted();
      await gate;
    }
    await route.continue();
  });
  return { posted, release };
}

/**
 * url（glob または正規表現）への要求のうち、method のものを、REST API のエラーにする。
 * when を渡すと、それが true を返す間だけエラーにする（途中で成功に切り替えるため）
 */
export async function failRequests(page, url, { status = 500, code = 'e2e_fail', message = 'E2E の失敗', method = 'POST', when = () => true } = {}) {
  await page.route(url, (route) => {
    if (route.request().method() !== method || !when()) return route.continue();
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code, message, data: { status } }) });
  });
}

/** スラッグから固定ページの ID を引く（環境によって ID が変わるため） */
export async function pageIdBySlug(page, slug) {
  const list = await rest(page, { path: `/wp/v2/pages?slug=${encodeURIComponent(slug)}&context=edit&_fields=id` });
  if (!list.length) throw new Error(`固定ページが見つかりません: ${slug}`);
  return list[0].id;
}
