// その他の管理画面: 表示確認とエラーがないこと、代表的な操作
import { test, expect } from '@playwright/test';
import { openManager, rest, unique, pageIdBySlug, createPage, treeNode, ensurePagesExpanded, wpPhp, toast } from './helpers.mjs';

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
    await expect(toast(page, '設定を保存しました').first()).toBeVisible();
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
      await expect(toast(page, 'ページを選んでください')).toBeVisible();
      await treeNode(page, posts.title.raw).locator('.wpem-node__label').click();
      await expect(field.locator('.wpem-parent-field__value')).toHaveText(`${posts.title.raw} (${posts.id})`);
      await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
      await expect(toast(page, '設定を保存しました').first()).toBeVisible();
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
      await expect(toast(page, '設定を保存しました').first()).toBeVisible();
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
    await expect(toast(page, '設定を保存しました').first()).toBeVisible();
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
    await expect(toast(page).last()).toContainText(/アップロード/);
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
    await expect(toast(page).last()).toContainText(/アップロード/);
    const list = await rest(page, { path: `/wp/v2/media?search=${name.replace('.png', '')}` });
    expect(list.length).toBeGreaterThan(0);
    for (const m of list) {
      await rest(page, { path: `/wp/v2/media/${m.id}?force=true`, method: 'DELETE' });
    }
  });

  test('プラグインは名前を入れると WordPress.org の候補を一覧にし、選んで「インストール」を押すまでインストールしない', async ({ page }) => {
    // WordPress.org の検索・インストール・削除は差し替える（テストから外部へ問い合わせず、プラグインも増やさない）
    const SAMPLE = { plugin: 'wpem-e2e-sample/wpem-e2e-sample', name: 'E2E Sample', version: '1.2.3', author: '', description: { raw: '' }, status: 'inactive' };
    const searches = [];
    await page.route((url) => decodeURIComponent(url.href).includes('/wpem/v1/plugins/search'), (route) => {
      searches.push(new URL(route.request().url()).searchParams.get('search'));
      return route.fulfill({
        json: {
          plugins: [
            { slug: 'wpem-e2e-sample', name: 'E2E Sample', version: '1.2.3', author: 'E2E Author', short_description: 'サンプルの説明', icon: '', rating: 90, num_ratings: 10, active_installs: 5000, last_updated: '2026-11-01 1:00am GMT', requires: '7.0', tested: '7.1', requires_php: '8.3' },
            { slug: 'akismet', name: 'Akismet', version: '5.0', author: 'Automattic', short_description: '', icon: '', rating: 0, num_ratings: 0, active_installs: 0, last_updated: '', requires: '', tested: '', requires_php: '' },
          ],
        },
      });
    });
    // インストールしたことにしている間は、入っているプラグインの一覧にも足して返す
    let sampleInstalled = false;
    const installs = [];
    await page.route((url) => /\/wp\/v2\/plugins(\?|&|$)/.test(decodeURIComponent(url.href)), async (route) => {
      if (route.request().method() === 'POST') {
        installs.push(route.request().postDataJSON());
        sampleInstalled = true;
        return route.fulfill({ json: SAMPLE });
      }
      if (!sampleInstalled) return route.fallback();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: [...(await res.json()), SAMPLE] });
    });
    await page.route((url) => decodeURIComponent(url.href).includes('/wp/v2/plugins/wpem-e2e-sample/'), (route) => {
      sampleInstalled = false;
      return route.fulfill({ json: { deleted: true, previous: SAMPLE } });
    });

    await openManager(page, 'plugins');
    await page.locator('#wpem-plugin-search').pressSequentially('e2e sample');
    const sample = page.locator('.wpem-plugin-result[data-slug="wpem-e2e-sample"]');
    await expect(sample).toContainText('E2E Sample');
    await expect(sample).toContainText('作者: E2E Author');
    await expect(sample).toContainText('評価 4.5 / 5（10 件）');
    await expect(sample).toContainText('PHP 8.3 以上');
    await expect(sample.locator('a', { hasText: '詳細' })).toHaveAttribute('href', 'https://wordpress.org/plugins/wpem-e2e-sample/');
    // 入力が止まってから 1 回だけ検索し、まだインストールしない
    expect(searches).toEqual(['e2e sample']);
    expect(installs).toEqual([]);
    // 入っているもの（下の一覧にあるもの）は「インストール済み」で押せない
    await expect(page.locator('.wpem-plugin-result[data-slug="akismet"] .wpem-btn', { hasText: 'インストール済み' })).toBeDisabled();

    await sample.locator('.wpem-btn', { hasText: 'インストール' }).click();
    await expect(toast(page, '「E2E Sample」をインストールしました', 'success')).toBeVisible();
    expect(installs).toEqual([{ slug: 'wpem-e2e-sample', status: 'inactive' }]);
    await expect(sample.locator('.wpem-btn', { hasText: 'インストール済み' })).toBeDisabled();

    // 下の一覧から削除すると、検索結果もまたインストールできる状態に戻る
    await page.locator('.wpem-plugins-table tr', { hasText: 'E2E Sample' }).locator('.wpem-btn--danger').click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(sample.locator('.wpem-btn--primary', { hasText: 'インストール' })).toBeEnabled();
  });

  test('直下の hello.php の Hello Dolly は「インストール済み」と出し、検索に失敗したら前の言葉の候補を消す', async ({ page }) => {
    // 入っているプラグインの一覧に、直下のファイルの Hello Dolly（REST の識別子は "hello"）を足す
    const HELLO = { plugin: 'hello', name: 'Hello Dolly', version: '1.7.2', author: '', description: { raw: '' }, status: 'inactive' };
    await page.route((url) => /\/wp\/v2\/plugins(\?|&|$)/.test(decodeURIComponent(url.href)), async (route) => {
      const res = await route.fetch();
      return route.fulfill({ response: res, json: [...(await res.json()).filter((p) => p.plugin !== 'hello'), HELLO] });
    });
    await page.route((url) => decodeURIComponent(url.href).includes('/wpem/v1/plugins/search'), (route) => {
      const search = new URL(route.request().url()).searchParams.get('search');
      if (search !== 'hello') return route.fulfill({ status: 500, json: { code: 'wpem_plugin_search_failed', message: '検索できませんでした。' } });
      return route.fulfill({
        json: { plugins: [{ slug: 'hello-dolly', name: 'Hello Dolly', version: '1.7.2', author: 'Matt Mullenweg', short_description: '', icon: '', rating: 0, num_ratings: 0, active_installs: 0, last_updated: '', requires: '', tested: '', requires_php: '' }] },
      });
    });

    await openManager(page, 'plugins');
    const input = page.locator('#wpem-plugin-search');
    await input.pressSequentially('hello');
    const hello = page.locator('.wpem-plugin-result[data-slug="hello-dolly"]');
    await expect(hello.locator('.wpem-btn', { hasText: 'インストール済み' })).toBeDisabled();

    // 次の言葉の検索に失敗したら、エラーだけを出し、前の言葉（hello）の候補は出さない
    await input.fill('broken');
    await expect(page.locator('.wpem-plugin-install .wpem-notice', { hasText: '検索できませんでした。' })).toBeVisible();
    await expect(hello).toHaveCount(0);
  });
});
