// 操作の流れの改善（段階 2）: 公開ボタン・未保存の表示・元に戻す・一覧のページ保持・リビジョン比較
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, ensurePagesExpanded, treeNode, unique } from './helpers.mjs';

test.describe('操作の流れ', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('下書きは「公開」と「下書き保存」を出し、「公開」で公開される', async ({ page }) => {
    await openManager(page, 'new/page');
    await page.locator('#wpem-title').fill(unique('HTML'));
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toBeVisible();
    await page.locator('.wpem-btn--primary', { hasText: '公開' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = parseInt(page.url().match(/resource\/(\d+)/)[1], 10);
    created.push(id);
    expect((await rest(page, { path: `/wp/v2/pages/${id}?context=edit` })).status).toBe('publish');
    // 公開済みは「更新」になり、「下書き保存」は出ない
    await expect(page.locator('.wpem-btn--primary', { hasText: '更新' })).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toHaveCount(0);
  });

  test('編集すると「未保存の変更があります」を表示し、保存すると消える', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Rich'));
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    await page.locator('#wpem-title').fill(`${p.title.raw} 改`);
    await expect(page.locator('.wpem-dirty')).toContainText('未保存の変更があります');
    await expect.poll(() => page.title()).toMatch(/^● /);
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    await expect.poll(() => page.title()).not.toMatch(/^● /);
  });

  test('編集中にツリーで同じ項目を押し直しても、確認なしに入力は消えない', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Rich'));
    created.push(p.id);
    await page.reload();
    await ensurePagesExpanded(page);
    await treeNode(page, p.title.raw).locator('.wpem-node__label').click();
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    await page.locator('#wpem-title').fill(`${p.title.raw} 編集中`);
    // 同じ項目を押し直す → 確認が出る。キャンセルすれば入力は残る
    page.once('dialog', (d) => d.dismiss());
    await treeNode(page, p.title.raw).locator('.wpem-node__label').click();
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} 編集中`);
    await expect(page.locator('.wpem-dirty')).toBeVisible();
  });

  test('保存の応答を待つ間に入力した内容は、応答で消えず未保存のまま残る', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Rich'));
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    // 保存の通信を止めておき、その間に入力する
    let release;
    const gate = new Promise((r) => (release = r));
    await page.route(`**/wp/v2/pages/${p.id}**`, async (route) => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    });
    await page.locator('#wpem-title').fill(`${p.title.raw} A`);
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await page.locator('#wpem-title').fill(`${p.title.raw} B`);
    release();
    await expect(page.locator('.wpem-toast', { hasText: 'まだ保存されていません' })).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} B`);
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await page.unroute(`**/wp/v2/pages/${p.id}**`);
    expect((await rest(page, { path: `/wp/v2/pages/${p.id}?context=edit` })).title.raw).toBe(`${p.title.raw} A`);
  });

  test('標準画面（iframe）で入力したあとに画面を移るときは確認する', async ({ page }) => {
    await openManager(page, 'settings/general');
    await page.locator('.wpem-btn', { hasText: '標準画面で開く' }).click();
    const frame = page.frameLocator('.wpem-classic__frame');
    await frame.locator('#blogdescription').fill('E2E の入力（保存しない）');
    let asked = false;
    page.once('dialog', (d) => {
      asked = true;
      d.dismiss();
    });
    await page.locator('.wpem-tree .wpem-node--root .wpem-node__label').first().click();
    await expect.poll(() => asked).toBe(true);
    await expect(page.locator('.wpem-classic__frame')).toBeVisible();
  });

  test('標準画面の読み込みが終わる前に入力し始めても、画面を移るときは確認する', async ({ page }) => {
    await openManager(page, 'settings/general');
    // 標準画面のスクリプトを遅らせて、読み込み完了（load）の前に入力する状況を作る
    let delayed = 0;
    await page.route(/\/wp-admin\/load-scripts\.php|\/wp-includes\/js\/.+\.js/, async (route) => {
      delayed++;
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.locator('.wpem-btn', { hasText: '標準画面で開く' }).click();
    const frame = page.frameLocator('.wpem-classic__frame');
    await frame.locator('#blogdescription').fill('E2E の入力（保存しない）');
    // 入力した時点では、まだ読み込み中（load の前）
    expect(await page.evaluate(() => document.querySelector('.wpem-classic__frame').contentDocument.readyState)).not.toBe('complete');
    expect(delayed).toBeGreaterThan(0);
    // 埋め込まれたページの head のスクリプトが入力を記録している（見張りを付ける前の入力の取りこぼし防止）
    expect(await page.evaluate(() => document.querySelector('.wpem-classic__frame').contentWindow.wpemEmbedDirty)).toBe(true);
    // 読み込みが終わる前に、ツリーで別の画面へ移ろうとする
    let asked = false;
    page.once('dialog', (d) => {
      asked = true;
      d.dismiss();
    });
    await page.locator('.wpem-tree .wpem-node--root .wpem-node__label').first().click();
    await expect.poll(() => asked).toBe(true);
    await expect(page.locator('.wpem-classic__frame')).toBeVisible();
    // 読み込みが終わったあとも、入力は未保存のまま（読み込み完了の処理で消さない）
    await page.unrouteAll({ behavior: 'wait' });
    await expect
      .poll(() => page.evaluate(() => document.querySelector('.wpem-classic__frame').contentDocument.readyState), { timeout: 20000 })
      .toBe('complete');
    await expect(page.locator('.wpem-classic__bar')).not.toContainText('読み込み中');
    let askedAgain = false;
    page.once('dialog', (d) => {
      askedAgain = true;
      d.dismiss();
    });
    await page.locator('.wpem-tree .wpem-node--root .wpem-node__label').first().click();
    await expect.poll(() => askedAgain).toBe(true);
    await expect(page.locator('.wpem-classic__frame')).toBeVisible();
  });

  test('ドラッグ＆ドロップの移動を「元に戻す」で取り消せる', async ({ page }) => {
    await openManager(page);
    const a = await createPage(page, unique('DnD-A'), { menu_order: 90 });
    const b = await createPage(page, unique('DnD-B'), { menu_order: 91 });
    created.push(a.id, b.id);
    await page.reload();
    await ensurePagesExpanded(page);
    await treeNode(page, a.title.raw).dragTo(treeNode(page, b.title.raw));
    const toast = page.locator('.wpem-toast', { hasText: '移動しました' });
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit` })).parent).toBe(b.id);
    await toast.locator('.wpem-toast__action', { hasText: '元に戻す' }).click();
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit` })).parent).toBe(0);
  });

  test('一覧の一括ゴミ箱も「元に戻す」で取り消せる', async ({ page }) => {
    await openManager(page);
    const tag = unique('Ctx');
    const a = await createPage(page, `${tag} A`);
    const b = await createPage(page, `${tag} B`);
    created.push(a.id, b.id);
    await openManager(page, `list/page?s=${encodeURIComponent(tag)}`);
    const rows = page.locator('.wpem-table tbody tr');
    await expect(rows).toHaveCount(2);
    await page.locator('.wpem-table thead input[type=checkbox]').check();
    await page.locator('.wpem-selection-dock .wpem-btn', { hasText: 'ゴミ箱へ' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit` })).status).toBe('trash');
    await page.locator('.wpem-toast', { hasText: '2 件をゴミ箱へ移動しました' }).locator('.wpem-toast__action').click();
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit` })).status).toBe('publish');
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${b.id}?context=edit` })).status).toBe('publish');
  });

  test('子ページを一括でゴミ箱へ移すと、ツリーの見出しのゴミ箱の件数も更新される', async ({ page }) => {
    await openManager(page);
    const parent = await createPage(page, unique('Parent'));
    const child = await createPage(page, unique('Child'), { parent: parent.id });
    created.push(parent.id, child.id);
    await openManager(page, `list/page?parent=${parent.id}`);
    const root = page.locator('.wpem-tree__root .wpem-node--root', { hasText: '固定ページ' }).first();
    const trashedCount = async () => {
      await root.click({ button: 'right' });
      const text = await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱を空にする' }).textContent();
      await page.keyboard.press('Escape');
      const m = text.match(/（(\d+)）/);
      return m ? parseInt(m[1], 10) : 0;
    };
    const before = await trashedCount();
    await expect(page.locator('.wpem-table tbody tr')).toHaveCount(1);
    await page.locator('.wpem-table thead input[type=checkbox]').check();
    await page.locator('.wpem-selection-dock .wpem-btn', { hasText: 'ゴミ箱へ' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(page.locator('.wpem-toast', { hasText: '1 件をゴミ箱へ移動しました' })).toBeVisible();
    await expect.poll(trashedCount).toBe(before + 1);
  });

  test('ゴミ箱への移動を「元に戻す」で取り消せる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Ctx'));
    created.push(p.id);
    await page.reload();
    await ensurePagesExpanded(page);
    await treeNode(page, p.title.raw).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱へ移動' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${p.id}?context=edit` })).status).toBe('trash');
    await page.locator('.wpem-toast', { hasText: 'ゴミ箱へ移動しました' }).locator('.wpem-toast__action').click();
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${p.id}?context=edit` })).status).toBe('publish');
    await expect(treeNode(page, p.title.raw)).toBeVisible();
  });

  test('一覧はページ番号で移動でき、編集から戻っても同じページを表示する', async ({ page }) => {
    await openManager(page, 'list/post');
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    const pager = page.locator('.wpem-pagination').last();
    test.skip(!(await pager.locator('.wpem-pagination__num').count()), '投稿が 1 ページに収まる（./bin/setup.sh で過去の投稿を投入してください）');
    await pager.locator('.wpem-pagination__num', { hasText: /^2$/ }).click();
    await expect(page).toHaveURL(/#\/list\/post\?page=2/);
    await expect(pager.locator('.wpem-pagination__num.is-current')).toHaveText('2');
    const first = page.locator('.wpem-table tbody tr').first().locator('.wpem-title-link');
    const title = await first.textContent();
    await first.click();
    await expect(page.locator('#wpem-title')).toHaveValue(title.trim());
    await page.goBack();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.locator('.wpem-pagination').last().locator('.wpem-pagination__num.is-current')).toHaveText('2');
  });

  test('一覧は行のどこをクリックしても編集画面を開き、チェックボックスの列は選択の切り替えになる', async ({ page }) => {
    await openManager(page, 'list/manual');
    const row = page.locator('.wpem-table tbody tr').first();
    await expect(row).toBeVisible();
    const title = (await row.locator('.wpem-title-link').textContent()).trim();
    // チェックボックスの列（チェックボックスの外側）は選択の切り替え
    await row.locator('.wpem-col-check').click({ position: { x: 2, y: 2 } });
    await expect(row).toHaveClass(/is-selected/);
    await row.locator('.wpem-col-check').click({ position: { x: 2, y: 2 } });
    await expect(row).not.toHaveClass(/is-selected/);
    // 状態の列（リンクではない部分）をクリックで編集画面へ
    await row.locator('td').nth(3).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    await expect(page.locator('#wpem-title')).toHaveValue(title);
  });

  test('列名のクリックで並べ替え（日付は新しい順から）、「並び順を戻す」で初期状態に戻る', async ({ page }) => {
    await openManager(page, 'list/post');
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    const dates = () => page.locator('.wpem-table tbody tr td:last-child').evaluateAll((tds) => tds.slice(0, 2).map((td) => td.childNodes[0].textContent.trim()));
    const initial = await dates();
    await expect(page.locator('.wpem-sort-reset')).toHaveCount(0);
    // タイトルで並べ替え → URL に残り、「並び順を戻す」が出る
    await page.locator('th.wpem-sortable button', { hasText: 'タイトル' }).click();
    await expect(page).toHaveURL(/orderby=title&order=asc/);
    await expect(page.locator('th.wpem-sortable.is-sorted')).toContainText('タイトル');
    // 日付を初めてクリックしたときは新しい順
    await page.locator('th.wpem-sortable button', { hasText: '日付' }).click();
    await expect(page.locator('th.wpem-sortable.is-sorted')).toHaveAttribute('aria-sort', 'descending');
    await expect.poll(dates).toEqual(initial);
    // もう一度で古い順
    await page.locator('th.wpem-sortable button', { hasText: '日付' }).click();
    await expect(page.locator('th.wpem-sortable.is-sorted')).toHaveAttribute('aria-sort', 'ascending');
    await expect.poll(dates).not.toEqual(initial);
    // 初期状態に戻す
    await page.locator('.wpem-sort-reset').click();
    await expect(page.locator('.wpem-sort-reset')).toHaveCount(0);
    await expect.poll(dates).toEqual(initial);
    expect(page.url()).not.toContain('orderby=');
    // ページ送りは画面の下部に固定
    expect(await page.locator('.wpem-pagination').last().evaluate((e) => getComputedStyle(e).position)).toBe('sticky');
  });

  test('リビジョンの「比較」は現在の内容との差分を開く', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Rich'), { content: '<p>a</p>' });
    created.push(p.id);
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>b</p>' } });
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>c</p>' } });
    const r = await rest(page, { path: `/wpem/v1/revisions?post=${p.id}` });
    const current = r.revisions.find((x) => x.current);
    const older = r.revisions.find((x) => !x.current && !x.autosave);
    expect(older.compare_url).toContain(`from=${older.id}`);
    expect(older.compare_url).toContain(`to=${current.id}`);
  });
});
