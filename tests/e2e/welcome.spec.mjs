// 導入時の案内と、起動できないときの逃げ道
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { MANAGER, openManager, rest } from './helpers.mjs';

test.describe('はじめに・困ったとき', () => {
  test('「はじめに」はメニューからいつでも開け、戻し方を案内する', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-menu__top > button', { hasText: 'サイト' }).click();
    await page.locator('.wpem-menu__drop a', { hasText: 'はじめに・困ったとき' }).click();
    await expect(page.locator('.wpem-welcome')).toContainText('困ったときの戻し方');
    await expect(page.locator('.wpem-recovery')).toContainText('?wpem=classic');
    await expect(page.locator('.wpem-recovery')).toContainText('wp-content/plugins/wp-evo-manager');
  });

  test('有効化直後の通知で戻し方を案内し、閉じられる', async ({ page }) => {
    await openManager(page);
    // 一度無効化して有効化し直す（有効化フックで通知を出す）
    await rest(page, { path: '/wp/v2/plugins/wp-evo-manager/wp-evo-manager', method: 'POST', data: { status: 'inactive' } });
    await page.goto('/wp-admin/plugins.php');
    await page.locator('tr[data-slug="wp-evo-manager"] .activate a').click();
    const notice = page.locator('.notice', { hasText: 'WP Evo Manager を有効化しました' });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('?wpem=classic');
    await expect(notice).toContainText('wp-content/plugins/wp-evo-manager');
    await notice.locator('a', { hasText: 'この通知を閉じる' }).click();
    await expect(page.locator('.notice', { hasText: 'WP Evo Manager を有効化しました' })).toHaveCount(0);
  });
});

test.describe('初回の表示（編集者）', () => {
  test.use({ storageState: 'test-results/.auth/editor.json' });

  test('初回は自動で「はじめに」を開き、「はじめる」で以後は開かない', async ({ page }) => {
    // 編集者を初回の状態に戻す
    try {
      execFileSync('./bin/wp', ['user', 'meta', 'delete', 'editor', 'wpem_welcome_done'], { stdio: 'ignore' });
    } catch (e) {
      /* まだ「はじめる」を押していない（メタがない）場合は WP-CLI がエラーを返すが問題ない */
    }
    await page.goto(MANAGER);
    await expect(page).toHaveURL(/#\/welcome/);
    await page.locator('.wpem-screen-header .wpem-btn--primary', { hasText: 'はじめる' }).click();
    await expect(page).toHaveURL(/#\/$/);
    await page.goto('about:blank');
    await page.goto(MANAGER);
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await expect(page).not.toHaveURL(/#\/welcome/);
  });
});

test.describe('起動の見張り', () => {
  test('アプリの JS を読み込めないとき、標準画面へ戻るリンクを表示する', async ({ page }) => {
    await page.route('**/wp-evo-manager/assets/build/app.js*', (route) => route.abort());
    await page.goto(MANAGER);
    const fallback = page.locator('#wpem-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback).toContainText('Evo 管理画面を表示できませんでした');
    await expect(fallback.locator('a', { hasText: '標準の管理画面に切り替える' })).toHaveAttribute('href', /wpem=classic/);
    // 「今回だけ標準画面で開く」で実際に標準画面が開く
    await fallback.locator('a', { hasText: '今回だけ標準画面で開く' }).click();
    await expect(page.locator('#dashboard-widgets')).toBeVisible();
  });

  test('他プラグインの JS が起動を妨げたとき、エラー内容とともに表示する', async ({ page }) => {
    // wp.element を壊すスクリプトを注入（他プラグインによる破壊を模擬）
    await page.route('**/wp-evo-manager/assets/build/app.js*', async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      await route.fulfill({ response: res, body: `window.wp.element = undefined;\n${body}` });
    });
    await page.goto(MANAGER);
    await expect(page.locator('#wpem-fallback')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#wpem-fallback-detail')).toBeVisible();
  });

  test('正常に起動したときは表示しない', async ({ page }) => {
    await openManager(page);
    await page.waitForTimeout(500);
    await expect(page.locator('#wpem-fallback')).toBeHidden();
    expect(await page.evaluate(() => window.wpemMounted)).toBe(true);
  });
});
