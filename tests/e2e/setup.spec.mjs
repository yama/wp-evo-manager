// 既存サイトへの導入: 導入前状態の記録・同意に基づく一括無効化・個別再有効化・復元
import { test, expect } from '@playwright/test';
import { openManager, rest, restError } from './helpers.mjs';

test.describe('導入・復元（セットアップ）', () => {
  test.afterAll(async ({ browser }) => {
    // 次回のために導入前の状態へ戻しておく
    const page = await browser.newPage({ storageState: 'test-results/.auth/admin.json' });
    await openManager(page);
    await rest(page, { path: '/wpem/v1/setup/restore', method: 'POST', data: { deactivate_added: true } });
    await page.close();
  });

  test('同意しないと無効化できず、同意すると一括無効化・個別再有効化・復元ができる', async ({ page }) => {
    await openManager(page, 'setup');
    await expect(page.locator('.wpem-setup')).toContainText('導入前の状態を記録済み');

    // 同意なしの API 呼び出しは拒否される
    const err = await restError(page, { path: '/wpem/v1/setup/deactivate', method: 'POST', data: { plugins: ['hello.php'], consent: false } });
    expect(err.code).toBe('wpem_consent_required');

    const button = page.locator('.wpem-btn--danger', { hasText: '件を無効化' });
    await expect(button).toBeDisabled();
    await page.locator('.wpem-check', { hasText: '同意します' }).locator('input').check();
    await button.click();
    await expect(page.locator('.wpem-toast', { hasText: '無効化しました' }).first()).toBeVisible();
    const row = page.locator('.wpem-table tr', { hasText: 'Hello Dolly' });
    await expect(row.locator('.wpem-badge--inactive')).toBeVisible();
    await expect(row).toContainText('セットアップで無効化');

    // 個別に再有効化
    await row.locator('.wpem-btn', { hasText: '有効化' }).click();
    await expect(row.locator('.wpem-badge--active').first()).toBeVisible();

    // 導入前の状態に戻す（Akismet も再有効化される）
    await page.locator('.wpem-btn', { hasText: '導入前の状態に戻す' }).click();
    await page.locator('.wpem-modal .wpem-btn--primary').click();
    await expect(page.locator('.wpem-toast', { hasText: '導入前の状態に戻しました' }).first()).toBeVisible();
    const plugins = await rest(page, { path: '/wp/v2/plugins' });
    const status = Object.fromEntries(plugins.map((p) => [p.plugin, p.status]));
    expect(status['akismet/akismet']).toBe('active');
    expect(status.hello).toBe('active');
  });

  test('プラグイン画面に導入前の状態を表示する', async ({ page }) => {
    await openManager(page, 'plugins');
    await expect(page.locator('tr', { hasText: 'Akismet' })).toContainText('導入前');
  });
});
