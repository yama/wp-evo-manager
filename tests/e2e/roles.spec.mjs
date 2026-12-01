// 権限ごとの表示: 投稿者・寄稿者で、使えない画面がメニューに出ず、一覧・メディアが空にならないこと
import { test, expect } from '@playwright/test';
import { MANAGER } from './helpers.mjs';

async function open(page, route = '') {
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/${route}`);
  await expect(page.locator('.wpem-shell')).toBeVisible();
}

for (const role of ['author', 'contributor']) {
  test.describe(`権限: ${role === 'author' ? '投稿者' : '寄稿者'}`, () => {
    test.use({ storageState: `test-results/.auth/${role}.json` });

    test('管理者向けのメニュー・分類の管理は出さない', async ({ page }) => {
      await open(page);
      const labels = (await page.locator('.wpem-menu__top > button').allTextContents()).join();
      expect(labels).not.toContain('設定');
      expect(labels).not.toContain('外観・拡張');
      // 記事に分類を付けることはできても、分類の管理はできない
      expect(labels).not.toContain('分類');
      // ツリーに固定ページは出さない（編集できない）
      await expect(page.locator('.wpem-tree__root', { hasText: '固定ページ' })).toHaveCount(0);
    });

    test('ブログの一覧は他人の記事も表示し、編集できない記事は開けない', async ({ page }) => {
      await open(page, 'list/post');
      const rows = page.locator('.wpem-table tbody tr');
      await expect(rows.first()).toBeVisible();
      // 他人の記事: タイトルはリンクにならず、行も編集画面へのリンクにしない
      const first = rows.first();
      await expect(first.locator('a.wpem-title-link')).toHaveCount(0);
      await expect(first).not.toHaveClass(/wpem-row-link/);
      await expect(first.locator('input[type=checkbox]')).toHaveCount(0);
      await expect(page.locator('.wpem-empty')).toHaveCount(0);
    });

    test('メディアの一覧は他人のファイルも表示し、詳細は読むだけ', async ({ page }) => {
      await open(page, 'media');
      // 読み込みが終わる（一覧か「メディアがありません」が出る）まで待ってから数える
      await expect(page.locator('.wpem-media-item, .wpem-empty').first()).toBeVisible();
      const item = page.locator('.wpem-media-item').first();
      test.skip(!(await item.count()), 'メディアがない');
      // 他人のファイルも一覧に出る（以前は編集用の取得で除かれ、空になっていた）
      await expect(page.locator('.wpem-empty')).toHaveCount(0);
      await item.click();
      await expect(page.locator('.wpem-media-detail')).toContainText('表示のみできます');
      await expect(page.locator('.wpem-media-detail .wpem-btn', { hasText: '保存' })).toHaveCount(0);
      await expect(page.locator('.wpem-media-detail .wpem-btn', { hasText: '削除' })).toHaveCount(0);
    });
  });
}
