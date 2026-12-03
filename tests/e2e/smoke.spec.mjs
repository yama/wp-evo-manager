// 対象の下限（WordPress 7.0・PHP 8.3）で、主な動きがこわれていないかを短く確かめる（CI の e2e-min-wp。E2E_SMOKE を付けて流す）。
// 細かな振る舞いは各機能のファイルで確かめるので、ここでは「起動する・主な画面が開く・ツリーが出る・固定ページを保存できる・
// ホームのカードが出る」だけを見る。互換性検証用のプラグインは入れない環境で流す（サンプルデータは入れる）
import { test, expect } from '@playwright/test';
import { openManager, deletePages, treeNode, ensurePagesExpanded, unique, resourceIdFromUrl, getPage } from './helpers.mjs';

const SCREENS = [
  ['', 'ホーム'],
  ['list/page', '固定ページ'],
  ['media', 'メディア'],
  ['users', 'ユーザー'],
  ['settings/general', '一般'],
  ['settings/manager', 'Evo 管理画面'],
];

test.describe('対象の下限での動作（smoke）', () => {
  test('主な画面を、エラーなく開ける', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    for (const [route, text] of SCREENS) {
      await openManager(page, route);
      await expect(page.locator('.wpem-main-pane')).toContainText(text);
      await expect(page.locator('.wpem-spinner')).toHaveCount(0, { timeout: 15000 });
      await expect(page.locator('.wpem-main-pane .wpem-notice--error')).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });

  test('ツリーに投稿タイプごとのルートと、固定ページの親子が出る', async ({ page }) => {
    await openManager(page);
    const roots = page.locator('.wpem-tree__root > .wpem-node--root .wpem-node__title');
    await expect(roots).toContainText(['固定ページ', 'ブログ']);
    await ensurePagesExpanded(page);
    const about = treeNode(page, '会社案内');
    await about.locator('.wpem-node__toggle').click();
    await expect(treeNode(page, '代表挨拶')).toBeVisible();
  });

  test('固定ページを作って保存でき、ツリーに出る', async ({ page }) => {
    const created = [];
    try {
      await openManager(page, 'new/page');
      const title = unique('Smoke');
      await page.locator('#wpem-title').fill(title);
      await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
      await expect(page).toHaveURL(/#\/resource\/\d+/);
      const id = resourceIdFromUrl(page);
      created.push(id);
      const saved = await getPage(page, id);
      expect(saved.title.raw).toBe(title);
      expect(saved.status).toBe('draft');
      await ensurePagesExpanded(page);
      await expect(treeNode(page, title)).toHaveClass(/is-selected/);
    } finally {
      await deletePages(page, created);
    }
  });

  test('ホームに組み込みのカードと、登録したカードが出る', async ({ page }) => {
    await openManager(page);
    await expect(page.locator('.wpem-widget[data-widget="recent"] .wpem-panel__title')).toHaveText(/最近編集したコンテンツ/);
    // dev/mu-plugins/wpem-dev-dashboard.php が登録するカード（登録の仕組みが動くこと）
    await expect(page.locator('.wpem-widget[data-widget="wpem-dev-sample"] .wpem-panel__title')).toHaveText(/サンプルのカード/);
  });
});
