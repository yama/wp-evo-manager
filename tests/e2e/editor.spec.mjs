// リソース編集画面: 新規作成・保存・HTML/リッチテキスト切替・親の選択・保存後の動作
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, treeNode, ensurePagesExpanded, unique, resourceIdFromUrl, getPage } from './helpers.mjs';
import { pageIdBySlug, holdRequests, wpPhp } from './helpers.mjs';

test.describe('リソース編集', () => {
  const created = [];
  // サンプルの「会社案内」を admin で開くテストがある。ほかのファイルのテストでほかのユーザーが開いたロックが残っていると、
  // 「編集中です」の確認が出て操作できないので、前もって外しておく（どのファイルのあとに流れても同じ前提にする）
  test.beforeEach(() => {
    wpPhp(`$p = get_page_by_path( 'about' ); if ( $p ) { delete_post_meta( $p->ID, '_edit_lock' ); }`);
  });
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('HTML 直接編集で作成した本文がそのまま保存される', async ({ page }) => {
    await openManager(page, 'new/page');
    const title = unique('HTML');
    await page.locator('#wpem-title').fill(title);
    await page.locator('.wpem-editor-switch label', { hasText: 'HTML 直接編集' }).click();
    const html = '<div class="box"><p>こんにちは</p><!-- keep --></div>';
    const cm = page.locator('.wpem-content-editor .CodeMirror');
    await expect(cm).toBeVisible();
    await cm.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText(html);
    // CDP の insertText（貼り付け相当）は CodeMirror への反映が遅れるため、反映を待つ
    await expect(cm).toContainText('こんにちは');
    await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = resourceIdFromUrl(page);
    created.push(id);
    const saved = await getPage(page, id);
    expect(saved.content.raw).toBe(html);
    expect(saved.status).toBe('draft');
    await ensurePagesExpanded(page);
    await expect(treeNode(page, title)).toHaveClass(/is-selected/);
  });

  test('リッチテキストと HTML を切り替えても内容が引き継がれる', async ({ page }) => {
    const p = await (async () => {
      await openManager(page);
      return createPage(page, unique('Rich'), { content: '<p>最初の本文</p>' });
    })();
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await page.locator('.wpem-editor-switch label', { hasText: 'リッチテキスト' }).click();
    const frame = page.frameLocator('.wpem-content-editor iframe');
    await expect(frame.locator('body')).toContainText('最初の本文');
    await frame.locator('body').click();
    await page.keyboard.press('End');
    await page.keyboard.type('追記');
    await page.locator('.wpem-editor-switch label', { hasText: 'HTML 直接編集' }).click();
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toContainText('最初の本文追記');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    const saved = await getPage(page, p.id);
    expect(saved.content.raw).toContain('最初の本文追記');
  });

  test('親リソースをツリーのクリックで選択できる（MODX 方式）', async ({ page }) => {
    await openManager(page);
    const parent = await createPage(page, unique('Parent'));
    const child = await createPage(page, unique('Child'));
    created.push(child.id, parent.id);
    await openManager(page, `resource/${child.id}`);
    await ensurePagesExpanded(page);
    // 親リソースは畳まれた「ページ属性」の中にある
    const attrs = page.locator('.wpem-collapsible__head', { hasText: 'ページ属性' });
    if ((await attrs.getAttribute('aria-expanded')) !== 'true') await attrs.click();
    await page.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await treeNode(page, parent.title.raw).locator('.wpem-node__label').click();
    await expect(page.locator('.wpem-parent-field__value')).toContainText(parent.title.raw);
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    expect((await getPage(page, child.id)).parent).toBe(parent.id);
  });

  test('公開設定・分類を保存できる（投稿）', async ({ page }) => {
    await openManager(page, 'new/post');
    const title = unique('Post');
    await page.locator('#wpem-title').fill(title);
    // 下書き（新規）のときは、見出しの帯の主ボタンが「公開」になる
    await expect(page.locator('.wpem-btn--primary', { hasText: '公開' })).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toBeVisible();
    await page.locator('.wpem-tab', { hasText: '分類' }).click();
    await page.locator('.wpem-check', { hasText: 'ニュース' }).locator('input').check();
    await page.locator('.wpem-tags__input').fill('E2Eタグ');
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-tag', { hasText: 'E2Eタグ' })).toBeVisible();
    await page.locator('.wpem-btn--primary', { hasText: '公開' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = resourceIdFromUrl(page);
    const saved = await rest(page, { path: `/wp/v2/posts/${id}?context=edit` });
    expect(saved.status).toBe('publish');
    expect(saved.categories.length).toBe(1);
    expect(saved.tags.length).toBe(1);
    await rest(page, { path: `/wp/v2/posts/${id}?force=true`, method: 'DELETE' });
  });

  test('保存後の動作「新規作成」で続けて作成画面になる', async ({ page }) => {
    await openManager(page, 'new/page');
    await page.locator('.wpem-after-save').selectOption('new');
    await page.locator('#wpem-title').fill(unique('After'));
    await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    await expect(page).toHaveURL(/#\/new\/page/);
    await expect(page.locator('#wpem-title')).toHaveValue('');
    await page.locator('.wpem-after-save').selectOption('stay');
    const list = await rest(page, { path: '/wp/v2/pages?status=draft&search=After-&context=edit' });
    created.push(...list.map((p) => p.id));
  });

  test('頻繁に変えない項目は畳まれ、要約が見え、開閉状態を覚える', async ({ page }) => {
    await openManager(page);
    const about = await pageIdBySlug(page, 'about');
    await page.evaluate(() => localStorage.removeItem('wpem.collapse.attributes'));
    await openManager(page, `resource/${about}`);
    const head = page.locator('.wpem-collapsible__head', { hasText: 'ページ属性' });
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(head.locator('.wpem-collapsible__summary')).toContainText('スラッグ: about');
    await expect(head.locator('.wpem-collapsible__summary')).toContainText('親: （ルート）');
    await expect(page.locator('#wpem-slug')).toBeHidden();
    await head.click();
    await expect(page.locator('#wpem-slug')).toBeVisible();
    // 開いた状態を覚えている
    await openManager(page, `resource/${about}`);
    await expect(page.locator('#wpem-slug')).toBeVisible();
    await page.evaluate(() => localStorage.removeItem('wpem.collapse.attributes'));
  });

  test('未保存の変更があるとき移動前に確認する', async ({ page }) => {
    await openManager(page);
    await openManager(page, `resource/${await pageIdBySlug(page, 'about')}`);
    await page.locator('#wpem-title').fill('会社案内（未保存）');
    page.once('dialog', (d) => d.dismiss());
    await page.locator('.wpem-brand').click();
    await expect(page.locator('#wpem-title')).toHaveValue('会社案内（未保存）');
  });

  test('読み込み中に Ctrl+S を押しても、例外にならない（保存はしない）', async ({ page }) => {
    await openManager(page);
    const title = unique('読み込み中の保存');
    const p = await createPage(page, title);
    created.push(p.id);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const saves = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/wp\/v2\/pages(\/|%2F)/.test(r.url())) saves.push(r.url());
    });
    // 編集画面の読み込み（ツリー上の位置の取得）を止めておき、その間に Ctrl+S を押す
    const held = await holdRequests(page, new RegExp(`tree(/|%2F)path(/|%2F)${p.id}`), { method: 'GET' });
    await page.evaluate((id) => {
      window.location.hash = `#/resource/${id}`;
    }, p.id);
    await held.posted;
    await page.locator('body').press('ControlOrMeta+s');
    held.release();
    await expect(page.locator('#wpem-title')).toHaveValue(title);
    await page.unrouteAll({ behavior: 'wait' });
    expect(errors).toEqual([]);
    expect(saves).toEqual([]);
  });
});

test.describe('本文エディタの種類の記録', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });
  const activeMode = (page) => page.locator('.wpem-editor-switch label.is-active');
  const record = (page) => page.evaluate(() => JSON.parse(window.localStorage.getItem('wpem.editor') || 'null'));
  const setStorage = (page, items) =>
    page.evaluate((entries) => {
      window.localStorage.clear();
      Object.entries(entries).forEach(([k, v]) => window.localStorage.setItem(k, v));
    }, items);

  test('以前の形式の記録（wpem.editor.default など）を引き継ぐ', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('HTML'), { content: '<p>本文</p>' });
    created.push(p.id);
    await setStorage(page, { 'wpem.editor.default': 'html' });
    await openManager(page, `resource/${p.id}`);
    await expect(activeMode(page)).toContainText('HTML 直接編集');
    // 新しい形式に移し、以前のキーは消える
    expect((await record(page)).default).toBe('html');
    expect(await page.evaluate(() => window.localStorage.getItem('wpem.editor.default'))).toBeNull();
  });

  test('保存しても既定のエディタは変わらない（ブロックの本文を HTML で開いて保存しても）', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('HTML'), { content: '<!-- wp:paragraph -->\n<p>ブロック</p>\n<!-- /wp:paragraph -->' });
    created.push(p.id);
    await setStorage(page, {});
    await openManager(page, `resource/${p.id}`);
    await expect(activeMode(page)).toContainText('HTML 直接編集');
    await page.locator('#wpem-title').fill(`${p.title.raw} 改`);
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    expect((await record(page)).default).toBe('rich');
    await openManager(page, 'new/page');
    await expect(activeMode(page)).toContainText('リッチテキスト');
  });

  test('上限を超えたら、最近使ったものではなく最も古い記録から消す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('HTML'), { content: '<p>本文</p>' });
    const q = await createPage(page, unique('HTML'), { content: '<p>本文</p>' });
    created.push(p.id, q.id);
    // 200 件の記録。p は最近使ったもの（最後）で、ID は他より小さい
    const posts = [...Array.from({ length: 199 }, (_, i) => [900001 + i, 'rich']), [p.id, 'html']];
    await setStorage(page, { 'wpem.editor': JSON.stringify({ default: 'rich', posts }) });
    // q を保存して記録を 1 件増やす
    await openManager(page, `resource/${q.id}`);
    await page.locator('#wpem-title').fill(`${q.title.raw} 改`);
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    const ids = (await record(page)).posts.map(([id]) => id);
    expect(ids).toHaveLength(200);
    expect(ids).toContain(p.id);
    expect(ids).not.toContain(900001);
    await openManager(page, `resource/${p.id}`);
    await expect(activeMode(page)).toContainText('HTML 直接編集');
  });
});
