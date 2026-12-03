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

/** 通知（トースト）。text を含むもの（省くとすべて）。kind（'error' など）を渡すと、その種類のものだけ */
export function toast(page, text, kind) {
  return page.locator(kind ? `.wpem-toast--${kind}` : '.wpem-toast', text === undefined ? {} : { hasText: text });
}

/**
 * 「起きないこと」（要求を送らない・古い応答を画面に反映しない・表示しない）を確かめる前の待ち。
 * 起きないことは画面の状態では待てないので、例外としてこの関数でだけ時間で待つ（.claude/rules/e2e.md）。
 * 呼ぶ前に、起きるならそれまでに済んでいるはずの出来事（応答の到着・画面の表示）を状態で待っておく。
 */
export async function waitForNothingToHappen(page, ms = 500) {
  await page.waitForTimeout(ms);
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

/**
 * WP-CLI を実行し、標準出力を返す（失敗は例外）。例: wp('plugin', 'deactivate', 'advanced-custom-fields')。
 * 呼ぶたびに WP-CLI のコンテナを作るため 1 回に数秒かかる。PHP を実行して値を確かめるだけなら wpPhp を使う
 */
export function wp(...args) {
  composeContainer();
  return execFileSync('./bin/wp', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** WP-CLI を実行し、失敗しても止めない（WP-Cron の予定の実行など、先に済んでいて失敗することがあるもの） */
export function wpTry(...args) {
  try {
    wp(...args);
  } catch (e) {
    /* 失敗は無視する */
  }
}

// wpPhp が PHP に渡す前置き: WP-CLI の wp eval と同じく、リクエストの変数を補ってから WordPress を読み込み、標準入力のコードを実行する。
// 読み込みの途中の出力（通知など）は捨て、実行中のエラーは標準エラーへ出す（標準出力は、コードが echo したものだけにする）
// マルチサイトでは、ホスト名（ポートを含む）でサイトを見分けるので、ネットワークのドメイン（localhost:ポート）にする。
// 単一サイトは従来どおり localhost
const WP_PHP_HOST = process.env.E2E_MULTISITE ? new URL(process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`).host : 'localhost';
const WP_PHP_BOOT = [
  `$_SERVER += array( 'HTTP_HOST' => '${WP_PHP_HOST}', 'SERVER_NAME' => 'localhost', 'REQUEST_URI' => '/', 'REQUEST_METHOD' => 'GET', 'SERVER_PROTOCOL' => 'HTTP/1.1' );`,
  "ob_start(); require '/var/www/html/wp-load.php'; ob_end_clean();",
  "ini_set( 'display_errors', 'stderr' );",
  'eval( stream_get_contents( STDIN ) );',
].join(' ');
let wpContainer = '';

/**
 * docker compose の wordpress コンテナ（wp・wpPhp が使う）を返す。
 * そのコンテナが公開しているポートが、テストが開く URL（WP_PORT）のものと違えば止める。
 * COMPOSE_PROJECT_NAME を付け忘れると、WP_PORT で別に立てた環境を開きながら、
 * 既定のプロジェクト（8088 の共有の環境）のデータを書き換えてしまうため
 */
function composeContainer() {
  if (wpContainer) return wpContainer;
  // docker compose ps は COMPOSE_PROJECT_NAME（並べて立てた環境）に従う
  const id = execFileSync('docker', ['compose', 'ps', '-q', 'wordpress'], { encoding: 'utf8' }).trim();
  if (!id) throw new Error('wordpress のコンテナが動いていない（./bin/setup.sh で立てる）');
  const url = new URL(BASE_URL);
  if (['localhost', '127.0.0.1'].includes(url.hostname)) {
    const want = url.port || '80';
    const published = execFileSync('docker', ['port', id, '80/tcp'], { encoding: 'utf8' });
    const ports = [...published.matchAll(/:(\d+)\s*$/gm)].map((m) => m[1]);
    if (!ports.includes(want)) {
      throw new Error(
        `docker compose の wordpress コンテナはポート ${ports.join(', ') || '（なし）'} で動いているが、テストは ${want} を開く。` +
          ' 別のポートで立てた環境では COMPOSE_PROJECT_NAME と WP_PORT の両方を指定する',
      );
    }
  }
  wpContainer = id;
  return id;
}

/**
 * wordpress コンテナの中で PHP を実行し、出力を返す（REST では作れないデータを用意する・内部の状態を確かめるため）。
 * ./bin/wp eval は呼ぶたびに WP-CLI のコンテナを作るため 1 回に数秒かかる。こちらは動いているコンテナで実行する（1 秒ほど）。
 * WP-CLI としての動き（WP_CLI 定数・wp の各コマンド）が要る確認には、wp を使う
 */
export function wpPhp(code) {
  return execFileSync('docker', ['exec', '-i', '-u', 'www-data', composeContainer(), 'php', '-r', WP_PHP_BOOT], {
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

/** 固定ページを編集用の形（context=edit）で取得する */
export function getPage(page, id) {
  return rest(page, { path: `/wp/v2/pages/${id}?context=edit` });
}

/** 固定ページの状態（publish・draft・trash など） */
export async function pageStatus(page, id) {
  return (await rest(page, { path: `/wp/v2/pages/${id}?context=edit&_fields=status` })).status;
}

/** Evo 管理画面の設定（/wpem/v1/settings）を保存する */
export function saveSettings(page, data) {
  return rest(page, { path: '/wpem/v1/settings', method: 'POST', data });
}

/** 編集画面の URL（#/resource/ID）から ID を取り出す */
export function resourceIdFromUrl(page) {
  return parseInt(page.url().match(/resource\/(\d+)/)[1], 10);
}

/** ツリーの項目（li[role=treeitem]）。ID で選ぶ */
export function treeItem(page, id) {
  return page.locator(`.wpem-tree li[role=treeitem]:has(> .wpem-node[data-node-id="${id}"])`);
}

/** ツリーの行（.wpem-node）。ID で選ぶ */
export function treeRow(page, id) {
  return page.locator(`.wpem-tree .wpem-node[data-node-id="${id}"]`);
}

/** ツリーの一括操作の帯と、その「n 件を選択中」 */
export const bulkBar = (page) => page.locator('.wpem-tree-bulk');
export const bulkCount = (page) => page.locator('.wpem-tree-bulk__count');

/** 標準画面（iframe）の中身 */
export const classicFrame = (page) => page.frameLocator('.wpem-classic__frame');

/** テストの WordPress の URL（ログインしていない要求の送り先） */
export const BASE_URL = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;

/**
 * 保存したログイン状態（role: authFile の権限）で GET する（転送は追わない）。role が null ならログインしていない訪問者。
 * 戻り値: { status, location, headers, body, url }
 */
export async function getAsRole(playwright, role, path, options = {}) {
  const storageState = role ? authFile(role) : { cookies: [], origins: [] };
  const ctx = await playwright.request.newContext({ baseURL: BASE_URL, storageState });
  try {
    const res = await ctx.get(path, { maxRedirects: 0, ...options });
    return { status: res.status(), location: res.headers().location, headers: res.headers(), body: await res.text(), url: res.url() };
  } finally {
    await ctx.dispose();
  }
}

/** ログインしていない訪問者として GET する（getAsRole の role なし） */
export const anonGet = (playwright, path, options = {}) => getAsRole(playwright, null, path, options);

/** スラッグから固定ページの ID を引く（環境によって ID が変わるため） */
export async function pageIdBySlug(page, slug) {
  const list = await rest(page, { path: `/wp/v2/pages?slug=${encodeURIComponent(slug)}&context=edit&_fields=id` });
  if (!list.length) throw new Error(`固定ページが見つかりません: ${slug}`);
  return list[0].id;
}

/** ホームの組み込みのカードの ID（既定の並び。includes/class-dashboard.php・class-dashboard-cards.php） */
export const BUILTIN_WIDGETS = ['recent', 'my-recent', 'schedule', 'drafts', 'usual-folders', 'counts', 'system', 'error-log'];

/** ホームのカード（ID で探す） */
export const dashboardCard = (page, id) => page.locator(`.wpem-widget[data-widget="${id}"]`);

/** いまのユーザーに見せるホームのカードの ID（GET /wpem/v1/dashboard/widgets の並び） */
export const widgetIds = async (page) => (await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.map((w) => w.id);
