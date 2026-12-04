// プラグインの一覧（screens/Plugins.jsx・includes/class-plugin-rows.php）: 各プラグインのリンク・「詳細を表示」・自動更新・一括操作。
// リンクと更新の情報は dev/mu-plugins/wpem-dev-plugin-rows.php が、クッキー wpem_e2e_plugin_rows があるときだけ Hello Dolly に足す
//（リンクのフィルターは、多くのプラグインと同じく管理画面の読み込みのときだけ登録する）。
import { test, expect } from '@playwright/test';
import { openManager, toast, wpPhp, holdRequests } from './helpers.mjs';

const COOKIE = 'wpem_e2e_plugin_rows';

/** 確かめ用のリンクと更新の情報を足させるクッキーを付ける */
async function withTestRows(page, baseURL) {
  await page.context().addCookies([{ name: COOKIE, value: '1', url: baseURL }]);
}

const helloRow = (page) => page.locator('.wpem-plugins-table tr[data-plugin="hello"]');

test.describe('プラグインの一覧', () => {
  test('管理画面でだけ登録される「設定」などのリンクと、作者・「詳細を表示」を、標準の画面と同じく出す', async ({ page, baseURL }) => {
    await withTestRows(page, baseURL);
    await openManager(page, 'plugins');
    const row = helloRow(page);
    const links = row.locator('.wpem-plugin-links');
    // menu_page_url() で作る URL も取れる（admin_menu を呼んでいる）
    await expect(links.locator('a', { hasText: 'E2E 設定' })).toHaveAttribute('href', /\/wp-admin\/options-general\.php\?page=wpem-e2e-plugin-rows$/);
    // 相対の URL は、標準の画面（plugins.php）から見た URL にする
    await expect(links.locator('a', { hasText: 'E2E 相対' })).toHaveAttribute('href', /\/wp-admin\/plugins\.php\?page=wpem-e2e-relative$/);
    // 使えない URL（javascript:）はリンクにせず、文字だけを出す
    await expect(links).toContainText('E2E スクリプト');
    await expect(links.locator('a', { hasText: 'E2E スクリプト' })).toHaveCount(0);

    const meta = row.locator('.wpem-plugin-meta');
    await expect(meta.locator('a', { hasText: 'Matt Mullenweg' })).toHaveAttribute('href', 'http://ma.tt/');
    await expect(meta).toContainText('E2E 文字だけ');
    await expect(meta.locator('a', { hasText: 'E2E 説明書' })).toHaveAttribute('href', 'https://example.com/docs');
    // 1 つの項目の中の複数のリンクは、それぞれのリンクにする
    await expect(meta.locator('a', { hasText: 'E2E よくある質問' })).toHaveAttribute('href', 'https://example.com/faq');
    await expect(meta.locator('a', { hasText: 'E2E サポート' })).toHaveAttribute('href', 'https://example.com/support');

    // 「詳細を表示」は、標準の画面と同じプラグインの情報のページをモーダルで開く。
    // WordPress.org の画像は返さずに止め、iframe の load が来ない間（CI で起きる）でも Esc が効くことを確かめる
    await page.route(/^https:\/\/([a-z0-9-]+\.)*(w|wordpress)\.org\//, () => {});
    await meta.locator('a', { hasText: '詳細を表示' }).click();
    const frame = page.locator('.wpem-modal .wpem-plugin-details__frame');
    await expect(frame).toHaveAttribute('src', /\/wp-admin\/plugin-install\.php\?tab=plugin-information&plugin=hello-dolly$/);
    // iframe の中にフォーカスがあっても、Esc で閉じる（本体のモーダルと同じ）
    const inner = page.frameLocator('.wpem-plugin-details__frame');
    await inner.locator('#plugin-information-tabs a').first().focus();
    await page.keyboard.press('Escape');
    await expect(frame).toHaveCount(0);
  });

  test('自動更新を切り替えると、標準の画面と同じオプションに保存する', async ({ page, baseURL }) => {
    await withTestRows(page, baseURL);
    const removeHello = () => wpPhp(`update_site_option( 'auto_update_plugins', array_values( array_diff( (array) get_site_option( 'auto_update_plugins', array() ), array( 'hello.php' ) ) ) );`);
    removeHello();
    try {
      await openManager(page, 'plugins');
      const cell = helloRow(page).locator('.wpem-plugin-auto-update');
      // 切り替えの処理中は、ほかの切り替えと一括操作を押せない（本体の処理は読んで書き戻すので、続けて送ると先の変更が消えることがある）
      const held = await holdRequests(page, '**/admin-ajax.php');
      await cell.getByRole('button', { name: '自動更新を有効化' }).click();
      await held.posted;
      await page.locator('.wpem-plugins-table tr[data-plugin="akismet/akismet"] input[type="checkbox"]').check();
      await expect(page.locator('.wpem-selection-dock').getByRole('button', { name: '自動更新を有効化' })).toBeDisabled();
      held.release();
      await expect(toast(page, '「Hello Dolly」の自動更新を有効にしました。', 'success')).toBeVisible();
      await page.unroute('**/admin-ajax.php');
      await page.locator('.wpem-selection-dock .wpem-link-btn').click();
      await expect(cell.getByRole('button', { name: '自動更新を無効化' })).toBeVisible();
      expect(JSON.parse(wpPhp(`echo wp_json_encode( array_values( (array) get_site_option( 'auto_update_plugins', array() ) ) );`))).toContain('hello.php');

      await cell.getByRole('button', { name: '自動更新を無効化' }).click();
      await expect(cell.getByRole('button', { name: '自動更新を有効化' })).toBeVisible();
      expect(JSON.parse(wpPhp(`echo wp_json_encode( array_values( (array) get_site_option( 'auto_update_plugins', array() ) ) );`))).not.toContain('hello.php');
    } finally {
      removeHello();
    }
  });

  test('一括操作は、選んだもののうち当てはまるものだけに行い、自分自身は選べない', async ({ page }) => {
    // 一覧と有効化・無効化は差し替える（サイトのプラグインを変えない）
    const list = [
      { plugin: 'wpem-e2e-on/wpem-e2e-on', name: 'E2E On', version: '1.0', author: '', description: { raw: '' }, status: 'active' },
      { plugin: 'wpem-e2e-off/wpem-e2e-off', name: 'E2E Off', version: '1.0', author: '', description: { raw: '' }, status: 'inactive' },
      { plugin: 'wp-evo-manager/wp-evo-manager', name: 'WP Evo Manager', version: '1.0', author: '', description: { raw: '' }, status: 'active' },
    ];
    const changes = [];
    await page.route(/\/wp\/v2\/plugins/, (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: list });
      const plugin = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/wp\/v2\/plugins\//, ''));
      changes.push([plugin, req.method() === 'DELETE' ? 'delete' : req.postDataJSON().status]);
      return route.fulfill({ json: list.find((p) => p.plugin === plugin) });
    });
    await openManager(page, 'plugins');
    const table = page.locator('.wpem-plugins-table');
    await expect(table.locator('tr[data-plugin="wp-evo-manager/wp-evo-manager"] input[type="checkbox"]')).toHaveCount(0);

    // 「すべて選択」は、選べるもの（自分自身を除く）だけを選ぶ
    await table.getByRole('checkbox', { name: 'すべて選択' }).check();
    const dock = page.locator('.wpem-selection-dock');
    await expect(dock).toContainText('2 件のプラグインを選択中');

    // 有効化は、無効のものだけに行う
    await dock.getByRole('button', { name: '有効化', exact: true }).click();
    await expect(toast(page, '1 件のプラグインを処理しました。', 'success')).toBeVisible();
    expect(changes).toEqual([['wpem-e2e-off/wpem-e2e-off', 'active']]);
    // 終わったら選択を外す
    await expect(dock).toHaveCount(0);

    // 無効化は、確認してから、有効のものだけに行う
    changes.length = 0;
    await table.getByRole('checkbox', { name: 'すべて選択' }).check();
    await dock.getByRole('button', { name: '無効化', exact: true }).click();
    await expect(page.locator('.wpem-modal')).toContainText('1 件のプラグインを無効化します');
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    // 1 回目と同じ文の通知がまだ残っていることがあるので、届いた変更で待つ
    await expect.poll(() => changes).toEqual([['wpem-e2e-on/wpem-e2e-on', 'inactive']]);
    await expect(dock).toHaveCount(0);
  });

  test('行のボタンの操作で一覧から消えたプラグインは、選択からも外れる', async ({ page }) => {
    // 一覧と有効化・無効化は差し替え、状態の変更を一覧に反映する（サイトのプラグインを変えない）
    const list = [
      { plugin: 'wpem-e2e-a/wpem-e2e-a', name: 'E2E A', version: '1.0', author: '', description: { raw: '' }, status: 'active' },
      { plugin: 'wpem-e2e-b/wpem-e2e-b', name: 'E2E B', version: '1.0', author: '', description: { raw: '' }, status: 'active' },
    ];
    await page.route(/\/wp\/v2\/plugins/, (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: list });
      const plugin = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/wp\/v2\/plugins\//, ''));
      const item = list.find((p) => p.plugin === plugin);
      item.status = req.postDataJSON().status;
      return route.fulfill({ json: item });
    });
    await openManager(page, 'plugins');
    await page.getByRole('tab', { name: /^有効/ }).click();
    const table = page.locator('.wpem-plugins-table');
    await table.getByRole('checkbox', { name: 'すべて選択' }).check();
    const dock = page.locator('.wpem-selection-dock');
    await expect(dock).toContainText('2 件のプラグインを選択中');

    // 選んだ行を、その行のボタンで無効化すると、「有効」の一覧から消え、選択からも外れる
    await table.locator('tr[data-plugin="wpem-e2e-a/wpem-e2e-a"]').getByRole('button', { name: '無効化', exact: true }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(table.locator('tr[data-plugin="wpem-e2e-a/wpem-e2e-a"]')).toHaveCount(0);
    await expect(dock).toContainText('1 件のプラグインを選択中');
  });
});
