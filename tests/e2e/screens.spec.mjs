// その他の管理画面: 表示確認とエラーがないこと、代表的な操作
import { test, expect } from '@playwright/test';
import { openManager, rest, unique, pageIdBySlug, createPage, treeNode, ensurePagesExpanded, wpPhp } from './helpers.mjs';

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

  test('子ページの一覧を表示できる', async ({ page }) => {
    await openManager(page);
    const service = await pageIdBySlug(page, 'service');
    await openManager(page, `list/page?parent=${service}`);
    await expect(page.locator('.wpem-screen-title')).toContainText('サービス の子ページ');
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

  test('フロントページ・投稿ページはツリーから選ぶ（選択肢を全件並べない）', async ({ page }) => {
    await openManager(page);
    const before = await rest(page, { path: '/wpem/v1/settings' });
    const posts = await createPage(page, unique('投稿ページ'));
    try {
      await openManager(page, 'settings/reading');
      await page.locator('.wpem-field', { hasText: 'ホームページの表示' }).locator('label', { hasText: '固定ページ' }).click();
      // いまの値はタイトルと ID で出る
      const front = page.locator('[data-setting="page_on_front"] .wpem-parent-field__value');
      await expect(front).toHaveText(`${before.page_titles[before.values.page_on_front]} (${before.values.page_on_front})`);
      const field = page.locator('[data-setting="page_for_posts"]');
      await field.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
      await ensurePagesExpanded(page);
      // 見出し（ルート）は選べない
      await page.locator('.wpem-node--root', { hasText: '固定ページ' }).locator('.wpem-node__label').click();
      await expect(page.locator('.wpem-toast', { hasText: 'ページを選んでください' })).toBeVisible();
      await treeNode(page, posts.title.raw).locator('.wpem-node__label').click();
      await expect(field.locator('.wpem-parent-field__value')).toHaveText(`${posts.title.raw} (${posts.id})`);
      await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
      await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
      let s = await rest(page, { path: '/wpem/v1/settings' });
      expect([s.values.show_on_front, s.values.page_for_posts]).toEqual(['page', posts.id]);
      expect(s.page_titles[posts.id]).toBe(posts.title.raw);

      // 選んだページがなくなったら ID と「見つからない」を出す。「解除」で未選択にする
      // （ゴミ箱へ移すとコアが設定を外すので、ゴミ箱の中のページを直接設定する）
      await rest(page, { path: `/wp/v2/pages/${posts.id}`, method: 'DELETE' });
      wpPhp(`update_option( 'page_for_posts', ${posts.id} );`);
      await openManager(page, 'settings/reading');
      await expect(field.locator('.wpem-parent-field__value')).toHaveText(`ページが見つかりません（ID ${posts.id}）`);
      await field.locator('.wpem-btn', { hasText: '解除' }).click();
      await expect(field.locator('.wpem-parent-field__value')).toHaveText(/未選択/);
      await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
      await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
      s = await rest(page, { path: '/wpem/v1/settings' });
      expect(s.values.page_for_posts).toBe(0);
    } finally {
      await rest(page, { path: '/wp/v2/settings', method: 'POST', data: { show_on_front: before.values.show_on_front, page_on_front: before.values.page_on_front, page_for_posts: before.values.page_for_posts } });
      await rest(page, { path: `/wp/v2/pages/${posts.id}?force=true`, method: 'DELETE' });
    }
  });

  test('ツリーからページを選んでいる途中で保存すると、選ぶモードを終える', async ({ page }) => {
    await openManager(page, 'settings/reading');
    const field = page.locator('[data-setting="page_on_front"]');
    await expect(field).toBeVisible();
    await field.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
    // 応答を待つ間にツリーで選んだ値が、保存の応答で消えないように
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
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

  test('メディアの検索を URL に残し、未保存の確認で移動を取り消しても検索は消えない', async ({ page }) => {
    await openManager(page, 'media');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const base = unique('e2e');
    await page.locator('input[type=file]').first().setInputFiles({ name: `${base}.png`, mimeType: 'image/png', buffer: png });
    await expect(page.locator('.wpem-toast').last()).toContainText(/アップロード/);
    try {
      // 検索すると URL に残る
      await page.locator('.wpem-main-pane input[type=search]').fill(base);
      await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(`search=${base}`);
      // 詳細を開いて編集し（未保存）、ツリーで別の画面へ移ろうとして取り消す
      await page.locator('.wpem-media-item').first().click();
      await page.locator('.wpem-media-detail fieldset.wpem-form input.wpem-input').first().fill(`${base} 変更`);
      let asked = false;
      page.once('dialog', (d) => {
        asked = true;
        d.dismiss();
      });
      // 別の画面への移動（URL のハッシュの変更。ツリー・メニューからの移動と同じ確認の経路を通る）
      await page.evaluate(() => {
        window.location.hash = '#/';
      });
      await expect.poll(() => asked).toBe(true);
      // 取り消したあとも、URL は検索を含んだまま（置き換える前の URL に戻らない）
      expect(await page.evaluate(() => window.location.hash)).toContain(`search=${base}`);
      await expect(page.locator('.wpem-main-pane input[type=search]')).toHaveValue(base);
    } finally {
      const list = await rest(page, { path: `/wp/v2/media?search=${base}` });
      for (const m of list) {
        // eslint-disable-next-line no-await-in-loop
        await rest(page, { path: `/wp/v2/media/${m.id}?force=true`, method: 'DELETE' });
      }
    }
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
