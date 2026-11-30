// その他の管理画面: 表示確認とエラーがないこと、代表的な操作
import { test, expect } from '@playwright/test';
import { openManager, rest, unique, pageIdBySlug } from './helpers.mjs';

const SCREENS = [
  ['', 'ホーム'],
  ['media', 'メディア'],
  ['users', 'ユーザー'],
  ['user/1', 'プロフィール'],
  ['terms/category', 'カテゴリー'],
  ['terms/item_cat', '製品カテゴリー'],
  ['plugins', 'プラグイン'],
  ['themes', 'テーマ'],
  ['settings/general', '一般'],
  ['settings/reading', '表示'],
  ['settings/permalink', 'パーマリンク'],
  ['settings/manager', 'Evo 管理画面'],
  ['list/item', '製品'],
];

test.describe('各管理画面', () => {
  for (const [route, text] of SCREENS) {
    test(`#/${route} を表示できる`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await openManager(page, route);
      await expect(page.locator('.wpem-main-pane')).toContainText(text);
      await expect(page.locator('.wpem-spinner')).toHaveCount(0, { timeout: 15000 });
      await expect(page.locator('.wpem-main-pane .wpem-notice--error')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }

  test('子リソースの一覧を表示できる', async ({ page }) => {
    await openManager(page);
    const service = await pageIdBySlug(page, 'service');
    await openManager(page, `list/page?parent=${service}`);
    await expect(page.locator('.wpem-screen-title')).toContainText('サービス の子リソース');
    await expect(page.locator('.wpem-table')).toContainText('Web制作');
  });

  test('設定を保存できる', async ({ page }) => {
    await openManager(page, 'settings/general');
    const input = page.locator('.wpem-field', { hasText: 'キャッチフレーズ' }).locator('input');
    const value = unique('tagline');
    await input.fill(value);
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    const s = await rest(page, { path: '/wpem/v1/settings' });
    expect(s.values.blogdescription).toBe(value);
  });

  test('カテゴリーを追加・削除できる', async ({ page }) => {
    await openManager(page, 'terms/category');
    const name = unique('cat');
    await page.locator('.wpem-split input').first().fill(name);
    await page.locator('.wpem-split .wpem-btn--primary').first().click();
    await expect(page.locator('.wpem-table')).toContainText(name);
    const terms = await rest(page, { path: `/wp/v2/categories?search=${name}` });
    expect(terms.length).toBe(1);
    await rest(page, { path: `/wp/v2/categories/${terms[0].id}?force=true`, method: 'DELETE' });
  });

  test('メディアをアップロードして削除できる', async ({ page }) => {
    await openManager(page, 'media');
    // 1x1 PNG
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const name = `${unique('e2e')}.png`;
    await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: png });
    await expect(page.locator('.wpem-toast').last()).toContainText(/アップロード/);
    const list = await rest(page, { path: `/wp/v2/media?search=${name.replace('.png', '')}` });
    expect(list.length).toBeGreaterThan(0);
    for (const m of list) {
      // eslint-disable-next-line no-await-in-loop
      await rest(page, { path: `/wp/v2/media/${m.id}?force=true`, method: 'DELETE' });
    }
  });
});
