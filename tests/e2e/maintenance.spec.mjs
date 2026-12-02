// サイトの停止（MODX の「サイトの状態: オフライン」）: 訪問者には 503、見られる人と管理画面はそのまま
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, pageIdBySlug, unique } from './helpers.mjs';

const BASE = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;
const DEFAULT_MESSAGE = 'ただいまメンテナンス中です。しばらくお待ちください。';
const ONLINE = { wpem_site_status: 'online', wpem_offline_mode: 'message', wpem_offline_page: 0, wpem_offline_message: '', wpem_offline_roles: [] };

const saveSettings = (page, data) => rest(page, { path: '/wpem/v1/settings', method: 'POST', data });

/** ログインしていない訪問者としての要求（転送は追わない） */
async function anon(playwright, path, options = {}) {
  const ctx = await playwright.request.newContext({ baseURL: BASE, storageState: { cookies: [], origins: [] } });
  try {
    const res = await ctx.get(path, { maxRedirects: 0, ...options });
    return { status: res.status(), headers: res.headers(), body: await res.text() };
  } finally {
    await ctx.dispose();
  }
}

/** 保存したログイン状態（編集者など）での要求 */
async function as(playwright, role, path) {
  const ctx = await playwright.request.newContext({ baseURL: BASE, storageState: `test-results/.auth/${role}.json` });
  try {
    const res = await ctx.get(path, { maxRedirects: 0 });
    return { status: res.status(), body: await res.text() };
  } finally {
    await ctx.dispose();
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('サイトの停止', () => {
  const created = [];

  // どのテストが失敗しても、サイトを公開中に戻す
  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await openManager(page);
    await saveSettings(page, ONLINE);
    await deletePages(page, created);
    await page.close();
  });

  test('設定で停止にすると、訪問者には 503 とメッセージ、上部に「サイト停止中」', async ({ page, playwright }) => {
    await openManager(page);
    await saveSettings(page, ONLINE);
    expect((await anon(playwright, '/')).status).toBe(200);

    await openManager(page, 'settings/manager');
    await expect(page.locator('.wpem-offline-badge')).toHaveCount(0);
    // 公開中は、停止中の項目を出さない
    await expect(page.locator('.wpem-field', { hasText: '訪問者に表示するもの' })).toHaveCount(0);
    await page.locator('.wpem-field', { hasText: 'サイトの状態' }).locator('label', { hasText: '停止中' }).click();
    await expect(page.locator('.wpem-field', { hasText: '訪問者に表示するもの' })).toBeVisible();
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();

    // 上部の表示（設定へのリンク）
    const badge = page.locator('.wpem-topbar a.wpem-offline-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(/サイト停止中/);
    await expect(badge).toHaveAttribute('href', '#/settings/manager');

    const res = await anon(playwright, '/');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('3600');
    expect(res.body).toContain(DEFAULT_MESSAGE);
    // 下層のページ・存在しない URL も同じ
    expect((await anon(playwright, '/contact/')).status).toBe(503);
    expect((await anon(playwright, `/${unique('no-such')}/`)).status).toBe(503);

    // 再読み込みしても表示が残る（起動データ）
    await openManager(page);
    await expect(page.locator('.wpem-offline-badge')).toBeVisible();
  });

  test('メッセージを変えられる（HTML は文字として出す）', async ({ page, playwright }) => {
    await openManager(page);
    await saveSettings(page, { wpem_site_status: 'offline', wpem_offline_mode: 'message', wpem_offline_message: '工事中です <b>12 時</b>まで' });
    const res = await anon(playwright, '/');
    expect(res.status).toBe(503);
    expect(res.body).toContain('工事中です');
    expect(res.body).not.toContain('<b>12 時</b>');
    expect(res.body).not.toContain(DEFAULT_MESSAGE);
  });

  test('固定ページを選ぶと、どの URL でもそのページをテーマで表示する（503）', async ({ page, playwright }) => {
    await openManager(page);
    const title = unique('メンテナンスのお知らせ');
    const p = await createPage(page, title, { content: '<p>復旧までお待ちください（本文）</p>' });
    created.push(p.id);
    const draft = await createPage(page, unique('下書き'), { status: 'draft' });
    created.push(draft.id);

    // 設定画面で選ぶ
    await openManager(page, 'settings/manager');
    await page.locator('.wpem-field', { hasText: '訪問者に表示するもの' }).locator('label', { hasText: '固定ページ' }).click();
    const select = page.locator('.wpem-field', { hasText: '表示するページ' }).locator('select');
    // 下書きは選べない
    await expect(select.locator(`option[value="${draft.id}"]`)).toHaveCount(0);
    await select.selectOption(String(p.id));
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();

    for (const path of ['/', '/contact/', `/${unique('no-such')}/`, '/?s=test']) {
      // eslint-disable-next-line no-await-in-loop
      const res = await anon(playwright, path);
      expect(res.status, path).toBe(503);
      expect(res.headers['retry-after'], path).toBe('3600');
      expect(res.body, path).toContain(title);
      expect(res.body, path).toContain('復旧までお待ちください（本文）');
      // テーマの中で描画している（メッセージだけの最小の HTML ではない）
      expect(res.body, path).toContain('wp-block-');
    }
    // そのページ自身の URL も 503（停止中のページとしてだけ見せる）
    expect((await anon(playwright, new URL(p.link).pathname)).status).toBe(503);

    // API は、下書きのページを受け付けない
    const r = await saveSettings(page, { wpem_offline_page: draft.id });
    expect(r.errors.wpem_offline_page).toBeTruthy();
    expect(r.values.wpem_offline_page).toBe(p.id);

    // 投稿ページ（WordPress が投稿の一覧として表示するページ）は選べない
    const blog = await createPage(page, unique('ブログ'));
    created.push(blog.id);
    const core = await rest(page, { path: '/wp/v2/settings' });
    try {
      await rest(page, { path: '/wp/v2/settings', method: 'POST', data: { show_on_front: 'page', page_on_front: core.page_on_front || p.id, page_for_posts: blog.id } });
      const s = await rest(page, { path: '/wpem/v1/settings' });
      expect(s.choices.publishedPages.map((c) => c.value)).not.toContain(blog.id);
      expect(s.choices.publishedPages.map((c) => c.value)).toContain(p.id);
      const rb = await saveSettings(page, { wpem_offline_page: blog.id });
      expect(rb.errors.wpem_offline_page).toBeTruthy();
      expect(rb.values.wpem_offline_page).toBe(p.id);
    } finally {
      await rest(page, { path: '/wp/v2/settings', method: 'POST', data: { show_on_front: core.show_on_front, page_on_front: core.page_on_front, page_for_posts: core.page_for_posts } });
    }

    // ページが公開されなくなったら、メッセージに切り替わる
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { status: 'draft' } });
    const fallback = await anon(playwright, '/');
    expect(fallback.status).toBe(503);
    expect(fallback.body).not.toContain(title);
    expect(fallback.body).toContain('工事中です');
    await saveSettings(page, { wpem_offline_mode: 'message', wpem_offline_page: 0, wpem_offline_message: '' });
  });

  test('管理画面・ログイン画面・robots.txt は止めず、フィード・サイトマップ・REST は 503', async ({ page, playwright }) => {
    await openManager(page);
    await saveSettings(page, { wpem_site_status: 'offline' });

    // wp-admin は（503 ではなく）ログイン画面へ送る。ログイン画面の URL は、SiteGuard などで
    // 名前が変わっていることがあるので、wp-admin の転送先を使う（tests/e2e/global-setup.mjs と同じ考え方）
    const admin = await anon(playwright, '/wp-admin/');
    expect(admin.status).toBe(302);
    const loginUrl = new URL(admin.headers.location);
    const login = await anon(playwright, loginUrl.pathname + loginUrl.search);
    expect(login.status).toBe(200);
    expect(login.body).toContain('user_login');
    expect((await anon(playwright, '/wp-admin/admin-ajax.php')).status).not.toBe(503);
    expect((await anon(playwright, '/wp-cron.php')).status).toBe(200);
    const robots = await anon(playwright, '/robots.txt');
    expect(robots.status).toBe(200);
    expect(robots.body).toContain('User-agent');

    const feed = await anon(playwright, '/feed/');
    expect(feed.status).toBe(503);
    expect(feed.headers['retry-after']).toBe('3600');
    // キャッシュの確認付きの要求（WordPress がふだん 304 を返すもの）も 503
    for (const headers of [{ 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' }, { 'If-None-Match': '"x"', 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' }]) {
      // eslint-disable-next-line no-await-in-loop
      const cond = await anon(playwright, '/feed/', { headers });
      expect(cond.status, JSON.stringify(headers)).toBe(503);
      expect(cond.headers['retry-after']).toBe('3600');
    }
    expect((await anon(playwright, '/?feed=rss2', { headers: { 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' } })).status).toBe(503);
    expect((await anon(playwright, '/wp-sitemap.xml')).status).toBe(503);

    // REST: 訪問者には 503（停止中に内容を読めないように）
    const api = await anon(playwright, '/wp-json/wp/v2/pages');
    expect(api.status).toBe(503);
    expect(api.headers['retry-after']).toBe('3600');
    expect(JSON.parse(api.body).code).toBe('wpem_site_offline');
    expect((await anon(playwright, '/?rest_route=/wp/v2/posts')).status).toBe(503);

    // ログイン中の管理者の REST（Evo 管理画面）はそのまま使える
    const pages = await rest(page, { path: '/wp/v2/pages?per_page=1' });
    expect(pages.length).toBe(1);
  });

  test('編集者はサイトをふだんどおり見られ、管理バーに「サイト停止中」が出る', async ({ browser, playwright }) => {
    expect((await as(playwright, 'editor', '/')).status).toBe(200);
    // 寄稿者も edit_posts を持つので見られる
    expect((await as(playwright, 'contributor', '/')).status).toBe(200);

    const ctx = await browser.newContext({ storageState: 'test-results/.auth/editor.json' });
    const page = await ctx.newPage();
    const res = await page.goto('/');
    expect(res.status()).toBe(200);
    const node = page.locator('#wp-admin-bar-wpem-site-offline');
    await expect(node).toBeVisible();
    await expect(node).toHaveText(/サイト停止中/);
    // 設定を変えられない人にはリンクにしない
    await expect(node.locator('a')).toHaveCount(0);
    // 編集者の Evo 管理画面も動く（REST が止まらない）。設定は開けないので、上部の表示はリンクにしない
    await openManager(page);
    await expect(page.locator('.wpem-topbar span.wpem-offline-badge')).toBeVisible();
    await expect(page.locator('.wpem-topbar a.wpem-offline-badge')).toHaveCount(0);
    await ctx.close();
  });

  test('管理者の管理バーの「サイト停止中」は設定へのリンク', async ({ page }) => {
    await page.goto('/');
    const link = page.locator('#wp-admin-bar-wpem-site-offline a');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', /page=wp-evo-manager#\/settings\/manager$/);
  });

  test('見られる権限グループを選ぶと、そのグループと管理者だけが見られる', async ({ page, browser, playwright }) => {
    await openManager(page, 'settings/manager');
    await page.locator('.wpem-field', { hasText: '停止中もサイトを見られる人' }).locator('label', { hasText: '投稿者' }).click();
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    const s = await rest(page, { path: '/wpem/v1/settings' });
    expect(s.values.wpem_offline_roles).toEqual(['author']);

    expect((await as(playwright, 'author', '/')).status).toBe(200);
    expect((await as(playwright, 'editor', '/')).status).toBe(503);
    expect((await as(playwright, 'contributor', '/')).status).toBe(503);
    expect((await as(playwright, 'admin', '/')).status).toBe(200);
    // 選んでいない編集者も、管理画面の作業（REST）は止めない。サイトの表示だけが 503
    const ctx = await browser.newContext({ storageState: 'test-results/.auth/editor.json' });
    try {
      const ed = await ctx.newPage();
      await openManager(ed);
      expect((await rest(ed, { path: '/wp/v2/pages?per_page=1' })).length).toBe(1);
      await expect(ed.locator('.wpem-tree .wpem-node').first()).toBeVisible();
    } finally {
      await ctx.close();
    }
    // ログインしていない REST は 503 のまま
    expect((await anon(playwright, '/wp-json/wp/v2/pages')).status).toBe(503);
    // 存在しない権限グループは保存しない
    const r = await saveSettings(page, { wpem_offline_roles: ['no-such-role', 'editor'] });
    expect(r.values.wpem_offline_roles).toEqual(['editor']);
    await saveSettings(page, { wpem_offline_roles: [] });
    expect((await as(playwright, 'editor', '/')).status).toBe(200);
  });

  test('公開中に戻すと、訪問者にも表示され、上部の表示が消える', async ({ page, playwright }) => {
    await openManager(page, 'settings/manager');
    await expect(page.locator('.wpem-offline-badge')).toBeVisible();
    await page.locator('.wpem-field', { hasText: 'サイトの状態' }).locator('label', { hasText: '公開中' }).click();
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    await expect(page.locator('.wpem-offline-badge')).toHaveCount(0);

    const res = await anon(playwright, '/');
    expect(res.status).toBe(200);
    expect(res.headers['retry-after']).toBeUndefined();
    expect((await anon(playwright, '/wp-json/wp/v2/pages?per_page=1')).status).toBe(200);
    expect((await anon(playwright, '/feed/')).status).toBe(200);

    await page.goto('/');
    await expect(page.locator('#wp-admin-bar-wpem-site-offline')).toHaveCount(0);
  });
});
