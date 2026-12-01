// クイック編集（MODX の QuickManager にあたる）: 公開ページの管理バーからパネルで編集する
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, unique } from './helpers.mjs';

test.describe('クイック編集', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await openManager(page);
    // 子ページの作成テストで作ったページも消す
    const extra = await rest(page, { path: `/wp/v2/pages?search=Child-&status=any&per_page=50&context=edit` });
    await deletePages(page, [...created.splice(0), ...extra.filter((p) => /^Child-/.test(p.title.raw)).map((p) => p.id)]);
  });

  async function setup(page) {
    await openManager(page);
    const p = await createPage(page, unique('Parent'), { content: '<p>クイック編集の確認</p>' });
    created.push(p.id);
    await page.goto(p.link);
    return p;
  }

  test('管理バーにこのページの操作が並び、パネルで編集画面だけを開く', async ({ page }) => {
    await setup(page);
    const items = page.locator('#wp-admin-bar-wpem-manager-default > li');
    await expect(items.nth(0)).toHaveText('この固定ページを編集');
    await expect(page.locator('#wp-admin-bar-wpem-quick-child')).toHaveCount(1);
    await expect(page.locator('#wp-admin-bar-wpem-quick-tree')).toHaveCount(1);

    await page.hover('#wp-admin-bar-wpem-manager');
    await page.locator('#wp-admin-bar-wpem-quick-edit a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    await expect(frame.locator('#wpem-title')).toBeVisible();
    // ツリー・上部メニュー・保存後の動作は出さない
    await expect(frame.locator('.wpem-tree-pane')).toHaveCount(0);
    await expect(frame.locator('.wpem-topbar')).toHaveCount(0);
    await expect(frame.locator('.wpem-after-save')).toHaveCount(0);
    // 閉じる（変更なしなら確認なし・再読み込みなし）
    await page.locator('.wpem-quick__close').click();
    await expect(page.locator('.wpem-quick')).toHaveCount(0);
  });

  test('「保存して閉じる」で保存し、ページを再読み込みして反映する', async ({ page }) => {
    const p = await setup(page);
    await page.hover('#wp-admin-bar-wpem-manager');
    await page.locator('#wp-admin-bar-wpem-quick-edit a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    const title = `${p.title.raw} 改`;
    await frame.locator('#wpem-title').fill(title);
    await expect(page.locator('.wpem-quick__status')).toContainText('未保存の変更があります');
    await page.locator('.wpem-quick__btn--primary', { hasText: '保存して閉じる' }).click();
    await expect(page.locator('.wpem-quick')).toHaveCount(0);
    await expect(page).toHaveTitle(new RegExp(title));
  });

  test('未保存の変更があるときは、閉じる前に確認する', async ({ page }) => {
    const p = await setup(page);
    await page.hover('#wp-admin-bar-wpem-manager');
    await page.locator('#wp-admin-bar-wpem-quick-edit a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    await frame.locator('#wpem-title').fill(`${p.title.raw} 未保存`);
    await expect(page.locator('.wpem-quick__status')).toContainText('未保存の変更があります');
    page.once('dialog', (d) => d.dismiss());
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-quick')).toHaveCount(1);
    page.once('dialog', (d) => d.accept());
    await page.locator('.wpem-quick__close').click();
    await expect(page.locator('.wpem-quick')).toHaveCount(0);
    expect((await page.title()).includes('未保存')).toBe(false);
  });

  test('「ここに子ページを作成」で親が決まった新規作成を開き、公開するとそのページへ移る', async ({ page }) => {
    const p = await setup(page);
    await page.hover('#wp-admin-bar-wpem-manager');
    await page.locator('#wp-admin-bar-wpem-quick-child a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    const title = unique('Child');
    await frame.locator('#wpem-title').fill(title);
    await frame.locator('.wpem-btn--primary', { hasText: '公開' }).click();
    await expect(page.locator('.wpem-quick__status')).toContainText('保存しました');
    await page.locator('.wpem-quick__close').click();
    await expect(page).toHaveTitle(new RegExp(title));
    expect(page.url()).toContain(p.slug);
  });

  test('管理バーにもともとある「固定ページを編集」（鉛筆）でもパネルが開く', async ({ page }) => {
    const p = await setup(page);
    await expect(page.locator('#wp-admin-bar-edit > a')).toHaveAttribute('href', /page=wp-evo-manager#\/resource\/\d+/);
    await page.locator('#wp-admin-bar-edit > a').click();
    await expect(page.frameLocator('.wpem-quick__frame').locator('#wpem-title')).toHaveValue(p.title.raw);
    expect(page.url()).toBe(p.link);
  });

  test('「＋ 新規」から、このページの子ページをパネルで作成できる', async ({ page }) => {
    const p = await setup(page);
    await page.hover('#wp-admin-bar-new-content');
    await page.locator('#wp-admin-bar-wpem-quick-new-child a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    await expect(frame.locator('#wpem-title')).toBeVisible();
    await expect(frame.locator('.wpem-collapsible', { hasText: 'ページ属性' })).toContainText(p.title.raw);
  });

  test('パネルの中でモーダルを開いているとき、Esc はモーダルだけを閉じる', async ({ page }) => {
    await setup(page);
    await page.locator('#wp-admin-bar-edit > a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    await expect(frame.locator('#wpem-title')).toBeVisible();
    await frame.locator('.wpem-btn', { hasText: '部品を挿入' }).click();
    await expect(frame.locator('.wpem-modal')).toBeVisible();
    // 1 回目: モーダルだけが閉じる（パネルは開いたまま）
    await frame.locator('.wpem-modal').press('Escape');
    await expect(frame.locator('.wpem-modal')).toHaveCount(0);
    await expect(page.locator('.wpem-quick')).toHaveCount(1);
    // 2 回目: 開いている層がないので、パネルを閉じる
    await frame.locator('#wpem-title').press('Escape');
    await expect(page.locator('.wpem-quick')).toHaveCount(0);
  });
});
