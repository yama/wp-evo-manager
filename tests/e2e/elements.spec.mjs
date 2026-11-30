// エレメント: ショートコード・パターン・フォームの一覧、使用箇所、本文への挿入
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, unique } from './helpers.mjs';

test.describe('エレメント', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('ショートコードを提供元ごとに一覧する', async ({ page }) => {
    await openManager(page, 'elements/shortcodes');
    const core = page.locator('.wpem-elements__group', { hasText: 'WordPress 本体' });
    await expect(core).toBeVisible();
    await expect(page.locator('.wpem-elements__code', { hasText: '[gallery]' })).toBeVisible();
    // 絞り込み
    await page.locator('.wpem-elements__filter').fill('gallery');
    await expect(page.locator('.wpem-elements__code', { hasText: '[gallery]' })).toBeVisible();
    await expect(page.locator('.wpem-elements__code', { hasText: '[audio]' })).toHaveCount(0);
  });

  test('ショートコードの使用箇所を表示する', async ({ page }) => {
    await openManager(page);
    const title = unique('Ctx');
    const p = await createPage(page, title, { content: '<p>[gallery ids="1"]</p>' });
    created.push(p.id);
    await openManager(page, 'elements/shortcodes');
    await page.locator('.wpem-elements tr', { has: page.locator('.wpem-elements__code', { hasText: /^\[gallery\]$/ }) }).locator('.wpem-btn', { hasText: '使用箇所' }).click();
    await expect(page.locator('.wpem-usage')).toContainText(title);
  });

  test('本文エディタの「エレメントを挿入」でショートコードを差し込める', async ({ page }) => {
    await openManager(page, 'new/page');
    await page.locator('#wpem-title').fill(unique('HTML'));
    await page.locator('.wpem-editor-switch label', { hasText: 'HTML 直接編集' }).click();
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toBeVisible();
    await page.locator('.wpem-btn', { hasText: 'エレメントを挿入' }).click();
    await page.locator('.wpem-modal .wpem-tab', { hasText: 'ショートコード' }).click();
    await page.locator('.wpem-picker__search input').fill('gallery');
    await page.locator('.wpem-picker__item', { hasText: 'gallery' }).first().click();
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toContainText('[gallery]');
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = parseInt(page.url().match(/resource\/(\d+)/)[1], 10);
    created.push(id);
    expect((await rest(page, { path: `/wp/v2/pages/${id}?context=edit` })).content.raw).toContain('[gallery]');
  });

  test('同期パターン（チャンク相当）と使用箇所を表示する', async ({ page }) => {
    await openManager(page);
    const pattern = await rest(page, { path: '/wp/v2/blocks', method: 'POST', data: { title: unique('Ctx'), status: 'publish', content: '<!-- wp:paragraph --><p>共通の文言</p><!-- /wp:paragraph -->' } });
    const title = unique('Ctx');
    const p = await createPage(page, title, { content: `<!-- wp:block {"ref":${pattern.id}} /-->` });
    created.push(p.id);
    try {
      await openManager(page, 'elements/patterns');
      const row = page.locator('.wpem-elements tr', { hasText: pattern.title.raw });
      await expect(row.locator('.wpem-badge')).toContainText('同期');
      await row.locator('.wpem-btn', { hasText: '使用箇所' }).click();
      await expect(page.locator('.wpem-usage')).toContainText(title);
    } finally {
      await rest(page, { path: `/wp/v2/blocks/${pattern.id}?force=true`, method: 'DELETE' });
    }
  });
});
