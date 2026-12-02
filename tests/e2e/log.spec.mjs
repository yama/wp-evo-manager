// 操作の記録: 記録（画面からの操作・標準の REST からの操作）、まとめ、絞り込み、ホームのカード、権限、設定での停止
import { test, expect } from '@playwright/test';
import { MANAGER, openManager, rest, createPage, deletePages, unique } from './helpers.mjs';

/** 1 つのコンテンツの記録（古い順の操作名） */
async function actionsOf(page, id) {
  const r = await rest(page, { path: `/wpem/v1/log?object=${id}&per_page=100` });
  return r.items.map((i) => i.action).reverse();
}

/** 記録の一覧の行（操作の名前の列） */
const rowLabels = (page) => page.locator('.wpem-log-table tbody tr .wpem-log-action');

test.describe('操作の記録', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });
  test.afterAll(async ({ browser }) => {
    // 途中で失敗しても、記録の設定は元（記録する）に戻す
    const context = await browser.newContext({ storageState: 'test-results/.auth/admin.json' });
    const page = await context.newPage();
    await page.goto(`${MANAGER}#/`);
    await page.waitForFunction(() => window.wp && window.wp.apiFetch);
    await rest(page, { path: '/wpem/v1/settings', method: 'POST', data: { wpem_log_enabled: true } });
    await context.close();
  });

  test('画面での下書き保存・公開・更新・ゴミ箱・復元が、順に正しい名前で記録される', async ({ page }) => {
    const title = unique('Log');
    await openManager(page, 'new/page');
    await page.locator('#wpem-title').fill(title);
    await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = parseInt(page.url().match(/resource\/(\d+)/)[1], 10);
    created.push(id);
    const status = async () => (await rest(page, { path: `/wp/v2/pages/${id}?context=edit` })).status;

    await page.locator('.wpem-btn--primary', { hasText: '公開' }).click();
    await expect.poll(status).toBe('publish');
    await expect(page.locator('.wpem-btn--primary', { hasText: '更新' })).toBeVisible();

    await page.locator('#wpem-title').fill(`${title} 改`);
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${id}?context=edit` })).title.raw).toBe(`${title} 改`);

    await page.locator('.wpem-screen-header .wpem-btn--danger-ghost').click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect.poll(status).toBe('trash');
    await page.locator('.wpem-toast', { hasText: 'ゴミ箱へ移動しました' }).locator('.wpem-toast__action').click();
    await expect.poll(status).toBe('publish');

    expect(await actionsOf(page, id)).toEqual(['created', 'published', 'updated', 'trashed', 'restored']);

    // 編集画面の「履歴」から、そのコンテンツの記録だけを新しい順に表示する
    await expect(page).toHaveURL(new RegExp(`#/resource/${id}`));
    await page.locator('.wpem-edit-history').click();
    await expect(page).toHaveURL(new RegExp(`#/log\\?object=${id}`));
    await expect(rowLabels(page)).toHaveText(['復元しました', 'ゴミ箱へ移動しました', '更新しました', '公開しました', '作成しました']);
    await expect(page.locator('.wpem-log__object')).toContainText(`${title} 改`);
    // 時刻は相対表示で、正確な日時はツールチップ
    const time = page.locator('.wpem-log-table tbody tr time').first();
    await expect(time).toHaveText(/たった今|分前/);
    await expect(time).toHaveAttribute('title', /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
    // タイトルは編集画面へのリンク。記録した時点のタイトルを表示する（作成時は変更前のタイトル）
    const rows = page.locator('.wpem-log-table tbody tr');
    await expect(rows.first().locator('a.wpem-title-link')).toHaveAttribute('href', `#/resource/${id}`);
    await expect(rows.last().locator('.wpem-log-title')).toContainText(title);
    await expect(rows.last().locator('.wpem-log-title')).not.toContainText('改');
    await expect(rows.first().locator('.wpem-badge')).toHaveText('固定ページ');
    // 「すべての操作を表示」で絞り込みを外す
    await page.locator('.wpem-log__object button').click();
    await expect(page).not.toHaveURL(/object=/);
    await expect(page.locator('.wpem-log__object')).toHaveCount(0);
  });

  test('標準の REST API からの操作も記録され、続けての更新は 1 件にまとまる', async ({ page }) => {
    await openManager(page);
    const title = unique('Log');
    const p = await createPage(page, title);
    created.push(p.id);
    // 作成と同時に公開
    expect(await actionsOf(page, p.id)).toEqual(['created', 'published']);

    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>1 回目</p>' } });
    const first = (await rest(page, { path: `/wpem/v1/log?object=${p.id}` })).items[0];
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>2 回目</p>', title: `${title} 改` } });
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>3 回目</p>' } });
    const log = await rest(page, { path: `/wpem/v1/log?object=${p.id}` });
    expect(log.items.map((i) => i.action).reverse()).toEqual(['created', 'published', 'updated']);
    // 同じ行の時刻とタイトルの控えを書き換える
    expect(log.items[0].id).toBe(first.id);
    expect(log.items[0].object.title).toBe(`${title} 改`);
    expect(log.total).toBe(3);

    // 状態の変化をはさむと、次の更新は新しい行になる
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { status: 'draft' } });
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>4 回目</p>' } });
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { status: 'private' } });
    expect(await actionsOf(page, p.id)).toEqual(['created', 'published', 'updated', 'unpublished', 'updated', 'privatized']);
  });

  test('ツリーでの移動は、動かした 1 件だけを記録する', async ({ page }) => {
    await openManager(page);
    const base = unique('Log');
    const a = await createPage(page, `${base} A`);
    const b = await createPage(page, `${base} B`);
    created.push(a.id, b.id);
    await rest(page, { path: '/wpem/v1/tree/move', method: 'POST', data: { id: b.id, target: a.id, position: 'inside' } });
    const log = await rest(page, { path: `/wpem/v1/log?object=${b.id}` });
    expect(log.items.map((i) => i.action).reverse()).toEqual(['created', 'published', 'moved']);
    expect(log.items[0].details).toMatchObject({ old_parent: 0, new_parent: a.id, new_parent_title: `${base} A` });
    expect(await actionsOf(page, a.id)).toEqual(['created', 'published']);
    // 標準の REST で親を変えたときも「移動」になる
    await rest(page, { path: `/wp/v2/pages/${b.id}`, method: 'POST', data: { parent: 0 } });
    expect(await actionsOf(page, b.id)).toEqual(['created', 'published', 'moved', 'moved']);
  });

  test('完全に削除したコンテンツは、控えのタイトルをリンクなしで表示する', async ({ page }) => {
    await openManager(page);
    const title = unique('Log');
    const p = await createPage(page, title);
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'DELETE' });
    await rest(page, { path: `/wp/v2/pages/${p.id}?force=true`, method: 'DELETE' });
    const log = await rest(page, { path: `/wpem/v1/log?object=${p.id}` });
    expect(log.items.map((i) => i.action).reverse()).toEqual(['created', 'published', 'trashed', 'deleted']);
    expect(log.items[0].object).toMatchObject({ title, exists: false, can_edit: false, editUrlRoute: '' });

    await openManager(page, `log?object=${p.id}`);
    const rows = page.locator('.wpem-log-table tbody tr');
    await expect(rowLabels(page)).toHaveText(['完全に削除しました', 'ゴミ箱へ移動しました', '公開しました', '作成しました']);
    await expect(rows.first().locator('.wpem-log-title')).toContainText(title);
    await expect(rows.first().locator('.wpem-log-title')).toContainText('削除済み');
    await expect(rows.first().locator('a.wpem-title-link')).toHaveCount(0);
    await expect(rows.first()).not.toHaveClass(/wpem-row-link/);
  });

  test('操作・種類・検索で絞り込め、条件は URL に残る', async ({ page }) => {
    await openManager(page);
    const title = unique('Log');
    const p = await createPage(page, title);
    created.push(p.id);
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>更新</p>' } });

    await openManager(page, 'log');
    const rows = page.locator('.wpem-log-table tbody tr');
    await expect(rows.first()).toBeVisible();
    await page.locator('select[aria-label="操作で絞り込み"]').selectOption('published');
    await expect(page).toHaveURL(/#\/log\?action=published/);
    await expect(rows.first()).toHaveAttribute('data-action', 'published');
    expect(await rows.evaluateAll((els) => els.every((el) => el.dataset.action === 'published'))).toBe(true);

    await page.locator('input[aria-label="操作の記録を検索"]').fill(title);
    await expect(page).toHaveURL(new RegExp(`search=${title}`));
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.wpem-log-title')).toContainText(title);

    await page.locator('select[aria-label="種類で絞り込み"]').selectOption('post');
    await expect(page).toHaveURL(/type=post/);
    await expect(page.locator('.wpem-empty')).toContainText('条件に合う操作の記録はありません');
    await page.locator('select[aria-label="種類で絞り込み"]').selectOption('page');
    await expect(rows).toHaveCount(1);

    // 再読み込みしても同じ条件で表示する
    await page.reload();
    await expect(page.locator('select[aria-label="操作で絞り込み"]')).toHaveValue('published');
    await expect(page.locator('select[aria-label="種類で絞り込み"]')).toHaveValue('page');
    await expect(page.locator('input[aria-label="操作の記録を検索"]')).toHaveValue(title);
    await expect(rows).toHaveCount(1);

    // ユーザーでの絞り込み（管理者）
    const me = await page.evaluate(() => window.wpemBoot.user.id);
    await page.locator('select[aria-label="操作で絞り込み"]').selectOption('');
    await page.locator('select[aria-label="ユーザーで絞り込み"]').selectOption(String(me));
    await expect(page).toHaveURL(new RegExp(`user=${me}`));
    await expect(rowLabels(page)).toHaveText(['更新しました', '公開しました', '作成しました']);
    // 上部メニュー「サイト」から開ける
    await page.locator('.wpem-menu__top > button', { hasText: 'サイト' }).click();
    await expect(page.locator('.wpem-menu__drop a', { hasText: '操作の記録' })).toHaveAttribute('href', '#/log');
  });

  test('2 ページ目以降から項目の履歴を開くと、その履歴を 1 ページ目から表示する', async ({ page }) => {
    await openManager(page);
    // 記録を 2 ページ（1 ページ 30 件）以上にする（作成と公開で 1 件につき 2 件）
    for (let i = 0; i < 16; i++) {
      // eslint-disable-next-line no-await-in-loop
      const p = await createPage(page, unique('Log'));
      created.push(p.id);
    }
    await openManager(page, 'log?page=2');
    const rows = page.locator('.wpem-log-table tbody tr');
    await expect(rows.first()).toBeVisible();
    const link = rows.locator('.wpem-log-history').first();
    const target = await link.getAttribute('href');
    await link.click();
    // 履歴へ移ると、ページ番号は URL から消え、その項目の記録が表示される
    await expect(page).toHaveURL(new RegExp(`${target.replace('?', '\\?')}$`));
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('.wpem-empty')).toHaveCount(0);
  });

  test('ホームに「自分が最近編集したもの」を表示する', async ({ page }) => {
    await openManager(page);
    const title = unique('Log');
    const p = await createPage(page, title);
    created.push(p.id);
    await openManager(page);
    const card = page.locator('.wpem-my-recent');
    const first = card.locator('tbody tr').first();
    await expect(first.locator('a.wpem-title-link')).toContainText(title);
    await expect(first.locator('a.wpem-title-link')).toHaveAttribute('href', `#/resource/${p.id}`);
    await expect(first.locator('time')).toHaveText(/たった今|分前/);
    expect(await card.locator('tbody tr').count()).toBeLessThanOrEqual(10);
    // 同じものは 1 件にまとめる
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>更新</p>' } });
    const recent = await rest(page, { path: '/wpem/v1/log/recent' });
    expect(recent.items.filter((i) => i.id === p.id)).toHaveLength(1);
    expect(recent.items[0].id).toBe(p.id);
    // ゴミ箱へ移すと出さない
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'DELETE' });
    expect((await rest(page, { path: '/wpem/v1/log/recent' })).items.map((i) => i.id)).not.toContain(p.id);

    await card.locator('a', { hasText: 'すべての操作を見る' }).click();
    await expect(page).toHaveURL(/#\/log$/);
    await expect(page.locator('.wpem-screen-title, .wpem-screen-header h1').first()).toContainText('操作の記録');
  });

  test('寄稿者には、自分の操作と自分が編集できるコンテンツの記録だけを見せる', async ({ page, browser }) => {
    await openManager(page);
    const base = unique('Log');
    const adminPage = await createPage(page, `${base} 管理者`);
    created.push(adminPage.id);

    const context = await browser.newContext({ storageState: 'test-results/.auth/contributor.json' });
    const cPage = await context.newPage();
    let postId = 0;
    try {
      await cPage.goto(`${MANAGER}#/log`);
      await expect(cPage.locator('.wpem-shell')).toBeVisible();
      const me = await cPage.evaluate(() => window.wpemBoot.user.id);
      const post = await rest(cPage, { path: '/wp/v2/posts', method: 'POST', data: { title: `${base} 寄稿者`, status: 'draft' } });
      postId = post.id;
      // 管理者が寄稿者の下書きを更新する（寄稿者が編集できるコンテンツへの、他人の操作）
      await rest(page, { path: `/wp/v2/posts/${postId}`, method: 'POST', data: { content: '<p>管理者が追記</p>' } });

      const log = await rest(cPage, { path: '/wpem/v1/log?per_page=100' });
      expect(log.items.length).toBeGreaterThan(0);
      // 見えるのは、自分の操作か、自分が編集できるコンテンツの記録だけ
      expect(log.items.every((i) => i.object.type === 'post' && (i.user.id === me || i.object.can_edit))).toBe(true);
      const titles = log.items.map((i) => i.object.title);
      expect(titles).toContain(`${base} 寄稿者`);
      expect(titles).not.toContain(`${base} 管理者`);
      expect(log.items.filter((i) => i.object.id === postId).map((i) => i.action).reverse()).toEqual(['created', 'updated']);
      // 件数も見える分だけ
      expect((await rest(cPage, { path: `/wpem/v1/log?search=${encodeURIComponent(base)}` })).total).toBe(2);
      expect((await rest(cPage, { path: `/wpem/v1/log?object=${adminPage.id}` })).total).toBe(0);
      // ログインの記録は管理者だけ
      expect((await rest(cPage, { path: '/wpem/v1/log?action=login' })).total).toBe(0);
      const logins = await rest(page, { path: '/wpem/v1/log?action=login' });
      expect(logins.total).toBeGreaterThan(0);
      expect(logins.items[0].object.type).toBe('user');
      // 管理者には両方が見える
      expect((await rest(page, { path: `/wpem/v1/log?search=${encodeURIComponent(base)}` })).total).toBe(4);

      // 画面: ユーザーでの絞り込みは出さず、自分の記録が並ぶ
      await cPage.reload();
      await expect(cPage.locator('.wpem-log-table tbody tr').first()).toBeVisible();
      await expect(cPage.locator('select[aria-label="ユーザーで絞り込み"]')).toHaveCount(0);
      await expect(cPage.locator('select[aria-label="操作で絞り込み"] option[value="login"]')).toHaveCount(0);
      await expect(cPage.locator('.wpem-log-table')).toContainText(`${base} 寄稿者`);
      await expect(cPage.locator('.wpem-log-table')).not.toContainText(`${base} 管理者`);
    } finally {
      await context.close();
      if (postId) await rest(page, { path: `/wp/v2/posts/${postId}?force=true`, method: 'DELETE' }).catch(() => {});
    }
  });

  test('設定で記録を止めると新しい操作は記録されず、戻すとまた記録される', async ({ page }) => {
    await openManager(page, 'settings/manager');
    const check = page.locator('.wpem-check', { hasText: '操作を記録する' }).locator('input');
    await expect(check).toBeChecked();
    await check.uncheck();
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    try {
      expect((await rest(page, { path: '/wpem/v1/settings' })).values.wpem_log_enabled).toBe(false);
      const before = (await rest(page, { path: '/wpem/v1/log' })).total;
      const p = await createPage(page, unique('Log'));
      created.push(p.id);
      await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>更新</p>' } });
      expect((await rest(page, { path: `/wpem/v1/log?object=${p.id}` })).total).toBe(0);
      // これまでの記録は残る
      expect((await rest(page, { path: '/wpem/v1/log' })).total).toBe(before);
      await openManager(page, 'log');
      await expect(page.locator('.wpem-notice--warning')).toContainText('記録を止めている');

      // 設定を戻すと、また記録される
      await openManager(page, 'settings/manager');
      await expect(check).not.toBeChecked();
      await check.check();
      await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
      await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
      await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>再開後</p>' } });
      expect(await actionsOf(page, p.id)).toEqual(['updated']);
    } finally {
      await rest(page, { path: '/wpem/v1/settings', method: 'POST', data: { wpem_log_enabled: true } });
    }
  });
});
