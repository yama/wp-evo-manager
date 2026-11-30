// 他プラグインとの共存（./bin/install-plugins.sh で導入した場合のみ実行。未導入ならスキップ）
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { openManager, rest } from './helpers.mjs';

async function activePlugins(page) {
  const list = await rest(page, { path: '/wp/v2/plugins?_fields=plugin,status' });
  return new Set(list.filter((p) => p.status === 'active').map((p) => p.plugin.split('/')[0]));
}

test.describe('他プラグインとの共存', () => {
  test('WooCommerce の商品は標準（WooCommerce）の編集画面で開く', async ({ page }) => {
    await openManager(page);
    test.skip(!(await activePlugins(page)).has('woocommerce'), 'WooCommerce が有効でない');
    const products = await rest(page, { path: '/wp/v2/product?per_page=1&_fields=id' });
    test.skip(!products.length, '商品がない');
    const id = products[0].id;

    // 標準画面の URL は振り替えない
    await page.goto(`/wp-admin/post.php?post=${id}&action=edit`);
    await expect(page.locator('#woocommerce-product-data')).toBeVisible();

    // Evo 管理画面から開くと、右ペインに WooCommerce の編集画面を表示する
    await openManager(page, `resource/${id}`);
    await expect(page).toHaveURL(/#\/classic\?url=/);
    await expect(page.frameLocator('.wpem-classic__frame').locator('#woocommerce-product-data')).toBeVisible();
  });

  test('Elementor で作ったページは本文を編集させず、Elementor への導線を出す', async ({ page }) => {
    await openManager(page);
    test.skip(!(await activePlugins(page)).has('elementor'), 'Elementor が有効でない');
    const p = await rest(page, { path: '/wp/v2/pages', method: 'POST', data: { title: 'Ctx-elementor', status: 'draft', content: '<p>表示用</p>' } });
    try {
      // Elementor 管理のページにする（Elementor の判定に使うメタ）
      execFileSync('./bin/wp', ['post', 'meta', 'update', String(p.id), '_elementor_edit_mode', 'builder'], { stdio: 'ignore' });
      await openManager(page, `resource/${p.id}`);
      await expect(page.locator('.wpem-builder-notice')).toContainText('Elementor');
      await expect(page.locator('.wpem-builder-notice a', { hasText: 'Elementor で編集' })).toHaveAttribute('href', /action=elementor/);
      await expect(page.locator('.wpem-content-editor')).toHaveCount(0);
      // タイトルなどは保存でき、本文は変わらない
      await page.locator('#wpem-title').fill('Ctx-elementor 改');
      await page.locator('.wpem-btn--primary', { hasText: '保存' }).click();
      await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
      const saved = await rest(page, { path: `/wp/v2/pages/${p.id}?context=edit` });
      expect(saved.title.raw).toBe('Ctx-elementor 改');
      expect(saved.content.raw).toBe('<p>表示用</p>');
    } finally {
      await rest(page, { path: `/wp/v2/pages/${p.id}?force=true`, method: 'DELETE' });
    }
  });

  test('プラグインの管理メニューの URL が正しく、外部リンクは新しいタブで開く', async ({ page }) => {
    await openManager(page);
    const menu = await page.evaluate(() => window.wpemBoot.menu);
    const urls = menu.flatMap((m) => [m, ...m.children]);
    // 二重になった URL（http://.../wp-admin/http://...）がない
    expect(urls.filter((u) => /wp-admin\/https?:/.test(u.url))).toEqual([]);
    if ((await activePlugins(page)).has('redirection')) {
      const r = urls.find((u) => /redirection/.test(u.url));
      expect(r.url).toMatch(/tools\.php\?page=redirection\.php$/);
    }
    for (const u of urls.filter((x) => x.external)) {
      expect(new URL(u.url).host).not.toBe(new URL(page.url()).host);
    }
  });
});
