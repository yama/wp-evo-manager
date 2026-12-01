// ユーザビリティレビューで見つかった問題の回帰テスト
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, unique } from './helpers.mjs';

test.describe('ユーザビリティの改善', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('リッチテキストでも「メディアを挿入」が使える', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Rich'));
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await page.locator('.wpem-editor-switch label', { hasText: 'リッチテキスト' }).click();
    await expect(page.frameLocator('.wpem-content-editor iframe').locator('body')).toBeVisible();
    await expect(page.locator('.wpem-editor-switch .wpem-btn', { hasText: 'メディアを挿入' })).toBeVisible();
    await page.locator('.wpem-editor-switch .wpem-btn', { hasText: 'メディアを挿入' }).click();
    await expect(page.locator('.media-modal')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('本文（リッチテキスト）の入力中に Ctrl+S で保存できる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Rich'), { content: '<p>本文</p>' });
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await page.locator('.wpem-editor-switch label', { hasText: 'リッチテキスト' }).click();
    const body = page.frameLocator('.wpem-content-editor iframe').locator('body');
    await body.click();
    await page.keyboard.press('End');
    await page.keyboard.type('追記');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    expect((await rest(page, { path: `/wp/v2/pages/${p.id}?context=edit` })).content.raw).toContain('追記');
  });

  test('タイトルが空のまま保存しようとすると確認する', async ({ page }) => {
    await openManager(page, 'new/page');
    await page.locator('.wpem-btn--primary', { hasText: /保存|公開/ }).first().click();
    await expect(page.locator('.wpem-modal', { hasText: 'タイトルが空です' })).toBeVisible();
    await page.locator('.wpem-modal .wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(page.locator('#wpem-title')).toBeFocused();
    await expect(page).toHaveURL(/#\/new\/page/);
  });

  test('削除されたリソースを開くと「見つかりません」と表示する', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Ctx'));
    await rest(page, { path: `/wp/v2/pages/${p.id}?force=true`, method: 'DELETE' });
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('.wpem-empty')).toContainText('見つかりません');
    await expect(page.locator('.wpem-empty a', { hasText: '一覧へ戻る' })).toBeVisible();
  });

  test('編集中のリソースをツリーからゴミ箱へ移すと、編集画面がゴミ箱の状態になる', async ({ page }) => {
    await openManager(page);
    const title = unique('Ctx');
    const p = await createPage(page, title);
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    const node = page.locator(`.wpem-tree .wpem-node[data-node-id="${p.id}"]`);
    await node.click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱へ移動' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(page.locator('.wpem-notice--warning', { hasText: 'ゴミ箱にあります' })).toBeVisible();
    await expect(page.locator('.wpem-btn--primary', { hasText: /保存|公開|更新/ }).first()).toBeDisabled();
  });

  test('ログアウトの URL が正しい（&amp; になっていない）', async ({ page }) => {
    await openManager(page);
    const url = await page.evaluate(() => window.wpemBoot.urls.logout);
    expect(url).toContain('action=logout&');
    expect(url).not.toContain('&amp;');
  });

  test('プラグインの無効化は確認してから行う', async ({ page }) => {
    await openManager(page, 'plugins');
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    const row = page.locator('tr', { hasText: 'Hello Dolly' });
    test.skip(!(await row.count()), 'Hello Dolly がない');
    await row.locator('.wpem-btn', { hasText: '無効化' }).click();
    await expect(page.locator('.wpem-modal', { hasText: '公開サイトでも止まります' })).toBeVisible();
    await page.locator('.wpem-modal .wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(row.locator('.wpem-badge--active')).toBeVisible();
  });
});
