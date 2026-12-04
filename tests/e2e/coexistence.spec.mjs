// WordPress 標準画面との共存: リダイレクト・標準画面への切替と復帰・iframe 表示・権限
import { test, expect } from '@playwright/test';
import { MANAGER, openManager, authFile, classicFrame } from './helpers.mjs';
import { pageIdBySlug, wpPhp, BASE_URL } from './helpers.mjs';

test.describe('標準管理画面との共存', () => {
  test('標準画面の URL を Evo 管理画面の対応画面へ振り替える', async ({ page }) => {
    await page.goto('/wp-admin/edit.php');
    await expect(page).toHaveURL(/page=wp-evo-manager#\/list\/post/);
    await openManager(page);
    const about = await pageIdBySlug(page, 'about');
    await page.goto(`/wp-admin/post.php?post=${about}&action=edit`);
    await expect(page).toHaveURL(new RegExp(`#/resource/${about}$`));
    await page.goto('/wp-admin/edit.php?post_type=page');
    await expect(page).toHaveURL(/#\/list\/page/);
    await page.goto('/wp-admin/upload.php');
    await expect(page).toHaveURL(/#\/media/);
    // 管理バーの「プロフィールを編集」（profile.php）・ユーザーの編集（user-edit.php）
    await page.goto('/wp-admin/profile.php');
    await expect(page).toHaveURL(/#\/user\/\d+$/);
    await expect(page.locator('.wpem-screen-title')).toBeVisible();
    await page.goto('/wp-admin/profile.php?updated=1');
    await expect(page.locator('#your-profile')).toBeVisible();
    // ?wpem_classic=1 はその画面だけ標準表示
    await page.goto('/wp-admin/edit.php?post_type=page&wpem_classic=1');
    await expect(page.locator('#wpadminbar')).toBeVisible();
    await expect(page.locator('.wp-list-table')).toBeVisible();
  });

  test('標準画面へ切り替え、管理バーから Evo 管理画面へ戻れる', async ({ page }) => {
    await page.goto('/wp-admin/?wpem=classic');
    await expect(page).toHaveURL(/wp-admin\/(index\.php)?$/);
    await expect(page.locator('#dashboard-widgets')).toBeVisible();
    await page.goto('/wp-admin/edit.php');
    await expect(page.locator('.wp-list-table')).toBeVisible();
    await page.locator('#wp-admin-bar-wpem-manager > a').click();
    await expect(page).toHaveURL(/page=wp-evo-manager/);
    await expect(page.locator('.wpem-shell')).toBeVisible();
  });

  test('上部メニュー「WordPress」から標準画面を右ペインの iframe で開ける', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-menu__top > button', { hasText: 'WordPress' }).click();
    await page.locator('.wpem-menu__drop a', { hasText: /^ツール$/ }).first().click();
    await expect(page).toHaveURL(/#\/classic\?url=/);
    const frame = classicFrame(page);
    await expect(frame.locator('#wpbody-content')).toBeVisible();
    // iframe 内では管理メニュー・管理バーを隠す
    await expect(frame.locator('#adminmenumain')).toBeHidden();
    await expect(frame.locator('#wpadminbar')).toBeHidden();
  });

  test('上部メニュー「WordPress」は、日本語の名前でも元の英語の名前でも絞り込める', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-menu__top > button', { hasText: 'WordPress' }).click();
    const drop = page.locator('.wpem-menu__top[data-menu="wp"] .wpem-menu__drop');
    const filter = drop.getByRole('searchbox', { name: 'WordPress のメニューを絞り込む' });
    // 開いたらすぐ入力できる
    await expect(filter).toBeFocused();

    // 親に当たらなければ、当たった子だけを親の下に出す
    await filter.fill('パーマリンク');
    await expect(drop.locator('a', { hasText: /^設定$/ })).toBeVisible();
    await expect(drop.locator('.wpem-menu__children a')).toHaveText(['パーマリンク']);

    // 元の英語の名前（Permalinks）でも探せる。件数のバッジの読み上げの文は名前に含めない（Comments で探せる）
    await filter.fill('perma');
    await expect(drop.locator('.wpem-menu__children a')).toHaveText(['パーマリンク']);
    await filter.fill('comments');
    await expect(drop.locator('a', { hasText: /^コメント$/ })).toBeVisible();

    await filter.fill('該当しない言葉');
    await expect(drop.locator('.wpem-menu__empty')).toHaveText('当てはまるメニューはありません。');

    // 開き直すと、絞り込みを消す
    await page.keyboard.press('Escape');
    await page.locator('.wpem-menu__top > button', { hasText: 'WordPress' }).click();
    await expect(filter).toHaveValue('');
  });

  test('「WordPress」メニューの絞り込みの欄で、↓ で項目へ移り、↑ で欄へ戻り、Enter で最初に当たった項目を開く', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-menu__top > button', { hasText: 'WordPress' }).click();
    const drop = page.locator('.wpem-menu__top[data-menu="wp"] .wpem-menu__drop');
    const filter = drop.getByRole('searchbox', { name: 'WordPress のメニューを絞り込む' });
    await filter.fill('ツール');
    // 日本語の変換中の ↓ は変換の候補を選ぶキーなので、欄から移らない
    await filter.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true });
    await expect(filter).toBeFocused();
    await filter.press('ArrowDown');
    await expect(drop.locator('a').first()).toBeFocused();
    // 先頭の項目から ↑ で欄へ戻り、欄で ↑ なら最後の項目へ、最後の項目から ↓ で欄へ戻る
    await page.keyboard.press('ArrowUp');
    await expect(filter).toBeFocused();
    await filter.press('ArrowUp');
    await expect(drop.locator('a').last()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(filter).toBeFocused();

    await filter.fill('パーマリンク');
    await filter.press('Enter');
    await expect(page).toHaveURL(/#\/classic\?url=.*options-permalink\.php/);
    await expect(drop).toHaveCount(0);
  });

  test('標準画面からの遷移で Evo 管理画面が iframe 内に入れ子にならない', async ({ page }) => {
    await openManager(page, `classic?url=${encodeURIComponent(`${BASE_URL}/wp-admin/admin.php?page=wp-evo-manager#/media`)}`);
    await expect(page).toHaveURL(/#\/media/);
  });

  test('wpem_classic なしで Evo 画面の直接表示ができる', async ({ page }) => {
    const res = await page.goto(MANAGER);
    expect(res.status()).toBe(200);
  });
});

test.describe('編集者の権限', () => {
  test.use({ storageState: authFile('editor') });

  // 編集者が開いた「会社案内」のロック（_edit_lock）は、ページを閉じただけでは外れず、しばらく残る。
  // 続けて流れるほかのファイルのテストが同じページを admin で開くと「編集中です」の確認が出て操作を妨げるので、外しておく
  test.afterEach(() => {
    wpPhp(`$p = get_page_by_path( 'about' ); if ( $p ) { delete_post_meta( $p->ID, '_edit_lock' ); }`);
  });

  test('編集者もツリーで編集でき、管理者向けメニューは表示しない', async ({ page }) => {
    await openManager(page);
    await openManager(page, `resource/${await pageIdBySlug(page, 'about')}`);
    await expect(page.locator('#wpem-title')).toHaveValue('会社案内');
    const labels = await page.locator('.wpem-menu__top > button').allTextContents();
    expect(labels.join()).not.toContain('設定');
    expect(labels.join()).not.toContain('外観・拡張');
    const status = await page.evaluate(() => window.wp.apiFetch({ path: '/wpem/v1/settings' }).then(() => 200, (e) => e.data && e.data.status));
    expect(status).toBe(403);
  });
});
