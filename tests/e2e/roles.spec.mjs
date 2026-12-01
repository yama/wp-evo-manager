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

    test('ユーザー一覧を見る権限がなければ、一覧を取得しにいかない', async ({ page }) => {
      // 一覧の取得（/wp/v2/users?…）の要求を、送った時点で記録する（応答の成否ではなく、送ったかどうかを確かめる）。
      // ユーザー 1 人の取得（/wp/v2/users/ID）は区別する。apiFetch は ?rest_route= の形も使うため両方を見る
      const listRequests = [];
      page.on('request', (r) => {
        const u = decodeURIComponent(r.url());
        if (/\/wp\/v2\/users(\?|&|$)/.test(u)) listRequests.push(u);
      });
      await open(page, 'users');
      await expect(page.locator('.wpem-notice', { hasText: '権限がありません' })).toBeVisible();
      await page.waitForTimeout(800);
      expect(listRequests).toEqual([]);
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

    test('自分のメディアは編集でき、保存しても元の文（raw）を上書きしない', async ({ page }) => {
      test.skip(role !== 'author', '寄稿者はアップロードできない');
      await open(page, 'media');
      await page.waitForFunction(() => window.wp && window.wp.apiFetch);
      // 1x1 の PNG をアップロードし、改行を含むキャプション（表示用には <p> が付く）を入れる
      const media = await page.evaluate(async () => {
        const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const fd = new FormData();
        fd.append('file', new Blob([bin], { type: 'image/png' }), 'e2e-author.png');
        fd.append('caption', '一行目\n\n二行目');
        return window.wp.apiFetch({ path: '/wp/v2/media?context=edit', method: 'POST', body: fd });
      });
      try {
        await open(page, 'media');
        // 一覧は新しい順なので、いまアップロードしたものが先頭
        await page.locator('.wpem-media-item').first().click();
        const detail = page.locator('.wpem-media-detail');
        await expect(detail.locator('.wpem-btn', { hasText: '保存' })).toBeEnabled();
        await detail.locator('.wpem-field', { hasText: '代替テキスト' }).locator('input').fill('代替テキスト');
        await detail.locator('.wpem-btn', { hasText: '保存' }).click();
        await expect(page.locator('.wpem-toast', { hasText: '保存しました' })).toBeVisible();
        const after = await page.evaluate((id) => window.wp.apiFetch({ path: `/wp/v2/media/${id}?context=edit` }), media.id);
        // 元の文（アップロード時のもの。フォームの送信で改行は \r\n になる）がそのまま残る
        expect(after.caption.raw).toBe(media.caption.raw);
        expect(after.caption.raw).not.toContain('<p>');
        expect(after.alt_text).toBe('代替テキスト');
      } finally {
        await page.evaluate((id) => window.wp.apiFetch({ path: `/wp/v2/media/${id}?force=true`, method: 'DELETE' }).catch(() => {}), media.id);
      }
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
