// リビジョン: 一覧・比較（WordPress 標準の比較画面）・このリビジョンに戻す
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, unique, getPage } from './helpers.mjs';

test.describe('リビジョン', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('保存の履歴を一覧し、比較画面を開き、以前の内容に戻せる', async ({ page }) => {
    await openManager(page);
    const title = unique('Rich');
    // WordPress は新規作成時ではなく更新のたびに、その時点の内容をリビジョンとして残す
    const p = await createPage(page, title, { content: '<p>下書き</p>' });
    created.push(p.id);
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>最初の本文</p>' } });
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>2 回目の本文です。少し長くしました。</p>' } });
    // 比較の URL は、そのリビジョンから現在の内容への差分（from=そのリビジョン、to=現在）
    const r = await rest(page, { path: `/wpem/v1/revisions?post=${p.id}` });
    const current = r.revisions.find((x) => x.current);
    const older = r.revisions.find((x) => !x.current && !x.autosave);
    expect(older.compare_url).toContain(`from=${older.id}`);
    expect(older.compare_url).toContain(`to=${current.id}`);

    await openManager(page, `resource/${p.id}`);
    await page.locator('.wpem-tab', { hasText: 'リビジョン' }).click();
    const rows = page.locator('.wpem-revisions tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.first().locator('.wpem-badge')).toHaveText('現在の内容');
    await expect(page.locator('.wpem-tab', { hasText: 'リビジョン' }).locator('.wpem-tab__badge')).toHaveText('2');

    // 比較は WordPress 標準の比較画面をモーダルで表示（管理メニューは隠れる）
    await rows.nth(1).locator('.wpem-btn', { hasText: '比較' }).click();
    const frame = page.frameLocator('.wpem-revisions__frame');
    await expect(frame.locator('.revisions')).toBeVisible();
    await expect(frame.locator('#adminmenumain')).toBeHidden();
    await page.locator('.wpem-modal__header .wpem-btn').click();

    // 以前の内容に戻す
    await rows.nth(1).locator('.wpem-btn', { hasText: 'このリビジョンに戻す' }).click();
    await page.locator('.wpem-modal .wpem-btn--primary', { hasText: '戻す' }).click();
    await expect(page.locator('.wpem-toast', { hasText: 'リビジョンの内容に戻しました' }).first()).toBeVisible();
    const saved = await getPage(page, p.id);
    expect(saved.content.raw).toBe('<p>最初の本文</p>');
    // 戻したこと自体も新しいリビジョンとして残り、画面は読み込み直される
    await expect(page).toHaveURL(/tab=revisions/);
    await expect(page.locator('.wpem-revisions tbody tr')).toHaveCount(3);
  });

  test('新規作成の画面にはリビジョンタブを出さない', async ({ page }) => {
    await openManager(page, 'new/page');
    await expect(page.locator('#wpem-title')).toBeVisible();
    await expect(page.locator('.wpem-tab', { hasText: 'リビジョン' })).toHaveCount(0);
  });
});
