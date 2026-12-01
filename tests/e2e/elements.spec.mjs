// エレメント: ショートコード・パターン・フォームの一覧、使用箇所、本文への挿入
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, createPage, deletePages, unique } from './helpers.mjs';

test.describe('部品（エレメント）', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('ショートコードを提供元ごとに一覧する', async ({ page }) => {
    await openManager(page, 'elements/shortcodes');
    const core = page.locator('.wpem-elements__group', { hasText: 'WordPress 本体' });
    await expect(core).toBeVisible();
    await expect(page.locator('.wpem-elements__code', { hasText: '[gallery]' })).toBeVisible();
    // 絞り込み
    await page.locator('.wpem-elements__filter').fill('gallery');
    await expect(page.locator('.wpem-elements__code', { hasText: '[gallery]' })).toBeVisible();
    await expect(page.locator('.wpem-elements__code', { hasText: '[audio]' })).toHaveCount(0);
  });

  test('ショートコードの使用箇所を表示する', async ({ page }) => {
    await openManager(page);
    const title = unique('Ctx');
    const p = await createPage(page, title, { content: '<p>[gallery ids="1"]</p>' });
    created.push(p.id);
    await openManager(page, 'elements/shortcodes');
    await page.locator('.wpem-elements tr', { has: page.locator('.wpem-elements__code', { hasText: /^\[gallery\]$/ }) }).locator('.wpem-btn', { hasText: '使用箇所' }).click();
    await expect(page.locator('.wpem-usage')).toContainText(title);
  });

  test('本文エディタの「部品を挿入」でショートコードを差し込める', async ({ page }) => {
    await openManager(page, 'new/page');
    await page.locator('#wpem-title').fill(unique('HTML'));
    await page.locator('.wpem-editor-switch label', { hasText: 'HTML 直接編集' }).click();
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toBeVisible();
    await page.locator('.wpem-btn', { hasText: '部品を挿入' }).click();
    await page.locator('.wpem-modal .wpem-tab', { hasText: 'ショートコード' }).click();
    await page.locator('.wpem-picker__search input').fill('gallery');
    await page.locator('.wpem-picker__item', { hasText: 'gallery' }).first().click();
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toContainText('[gallery]');
    await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = parseInt(page.url().match(/resource\/(\d+)/)[1], 10);
    created.push(id);
    expect((await rest(page, { path: `/wp/v2/pages/${id}?context=edit` })).content.raw).toContain('[gallery]');
  });

  test('同期パターン（チャンク相当）と使用箇所を表示する', async ({ page }) => {
    await openManager(page);
    const pattern = await rest(page, { path: '/wp/v2/blocks', method: 'POST', data: { title: unique('Ctx'), status: 'publish', content: '<!-- wp:paragraph --><p>共通の文言</p><!-- /wp:paragraph -->' } });
    const title = unique('Ctx');
    const p = await createPage(page, title, { content: `<!-- wp:block {"ref":${pattern.id}} /-->` });
    created.push(p.id);
    try {
      await openManager(page, 'elements/patterns');
      const row = page.locator('.wpem-elements tr', { hasText: pattern.title.raw });
      await expect(row.locator('.wpem-badge')).toContainText('同期');
      await row.locator('.wpem-btn', { hasText: '使用箇所' }).click();
      await expect(page.locator('.wpem-usage')).toContainText(title);
    } finally {
      await rest(page, { path: `/wp/v2/blocks/${pattern.id}?force=true`, method: 'DELETE' });
    }
  });
});

test.describe('自作のショートコード（HTML の断片）', () => {
  const created = [];
  const shortcodes = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
    for (const id of shortcodes.splice(0)) {
      // eslint-disable-next-line no-await-in-loop
      await rest(page, { path: `/wpem/v1/shortcodes/${id}`, method: 'DELETE' }).catch(() => {});
    }
  });
  const tagName = () => `e2e_${Math.random().toString(36).slice(2, 8)}`;

  test('画面から作成し、一覧の先頭に出て、編集・削除できる', async ({ page }) => {
    await openManager(page, 'elements/shortcodes');
    const tag = tagName();
    await page.locator('.wpem-btn', { hasText: 'ショートコードを作成' }).click();
    await page.locator('#wpem-sc-tag').fill(tag);
    await page.locator('#wpem-sc-desc').fill('E2E の確認');
    await page.locator('.wpem-shortcode-editor .CodeMirror textarea').focus();
    await page.keyboard.type('<span class="e2e">{label|既定}</span>');
    await expect(page.locator('.wpem-shortcode-editor .wpem-elements__code')).toHaveText(`[${tag} label="既定"]`);
    await page.locator('.wpem-modal .wpem-btn--primary', { hasText: '保存' }).click();
    const row = page.locator('.wpem-elements tr', { has: page.locator('.wpem-elements__code', { hasText: `[${tag} ` }) });
    await expect(row).toContainText('E2E の確認');
    const list = await rest(page, { path: '/wpem/v1/shortcodes' });
    shortcodes.push(list.find((x) => x.tag === tag).id);
    // 先頭のグループ
    await expect(page.locator('.wpem-elements__group').first()).toContainText('この管理画面で作成');
    // 編集
    await row.locator('.wpem-btn', { hasText: '編集' }).click();
    await page.locator('#wpem-sc-desc').fill('E2E の確認（改）');
    await page.locator('.wpem-modal .wpem-btn--primary', { hasText: '保存' }).click();
    await expect(row).toContainText('E2E の確認（改）');
    // 削除
    await row.locator('.wpem-btn', { hasText: '削除' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(row).toHaveCount(0);
  });

  test('公開ページで展開し、属性の値はエスケープして差し込む', async ({ page }) => {
    await openManager(page);
    const tag = tagName();
    const sc = await rest(page, { path: '/wpem/v1/shortcodes', method: 'POST', data: { tag, template: '<a class="e2e-sc" href="{url|/contact/}">{label|既定の文言}</a><div class="e2e-body">{content}</div>' } });
    shortcodes.push(sc.id);
    const p = await createPage(page, unique('HTML'), { content: `[${tag} label="<b>太字</b>&quot;" url="/x/"]囲んだ中身[/${tag}]<p>[${tag}]</p>` });
    created.push(p.id);
    await page.goto(p.link);
    const links = page.locator('a.e2e-sc');
    await expect(links).toHaveCount(2);
    await expect(links.first()).toHaveAttribute('href', '/x/');
    // HTML として解釈されず、文字としてそのまま出る
    await expect(links.first()).toHaveText('<b>太字</b>"');
    await expect(links.first().locator('b')).toHaveCount(0);
    await expect(page.locator('.e2e-body').first()).toHaveText('囲んだ中身');
    // 省略した属性は既定値
    await expect(links.nth(1)).toHaveText('既定の文言');
    await expect(links.nth(1)).toHaveAttribute('href', '/contact/');
  });

  test('URL の属性に javascript: などは差し込めない（管理者・投稿者のどちらの記事でも）', async ({ page, browser }) => {
    await openManager(page);
    const tag = tagName();
    const sc = await rest(page, { path: '/wpem/v1/shortcodes', method: 'POST', data: { tag, template: '<a class="e2e-sc" href="{url|/contact/}">{label|リンク}</a>' } });
    shortcodes.push(sc.id);
    const evil = `[${tag} url="javascript:alert(document.domain)" label="x"]`;
    // 管理者の記事: URL の属性は esc_url で検証される
    const p = await createPage(page, unique('HTML'), { content: evil });
    created.push(p.id);
    await page.goto(p.link);
    await expect(page.locator('a.e2e-sc')).toHaveCount(1);
    expect((await page.locator('a.e2e-sc').getAttribute('href')) || '').not.toMatch(/javascript:/i);

    // 投稿者（unfiltered_html なし）の記事: 展開結果も無害化される
    const ctx = await browser.newContext({ storageState: 'test-results/.auth/author.json' });
    const ap = await ctx.newPage();
    await ap.goto('/wp-admin/admin.php?page=wp-evo-manager#/');
    await ap.waitForFunction(() => window.wp && window.wp.apiFetch);
    const post = await ap.evaluate((content) => window.wp.apiFetch({ path: '/wp/v2/posts', method: 'POST', data: { title: 'Post-e2e-xss', status: 'publish', content } }), evil);
    try {
      await ap.goto(post.link);
      await expect(ap.locator('a.e2e-sc')).toHaveCount(1);
      expect((await ap.locator('a.e2e-sc').getAttribute('href')) || '').not.toMatch(/javascript:/i);
    } finally {
      await ap.goto('/wp-admin/admin.php?page=wp-evo-manager#/');
      await ap.waitForFunction(() => window.wp && window.wp.apiFetch);
      await ap.evaluate((id) => window.wp.apiFetch({ path: `/wp/v2/posts/${id}?force=true`, method: 'DELETE' }).catch(() => {}), post.id);
      await ctx.close();
    }
  });

  test('属性の中の {content} は文字列としてエスケープし、属性の外に出られない', async ({ page }) => {
    await openManager(page);
    const tag = tagName();
    const sc = await rest(page, { path: '/wpem/v1/shortcodes', method: 'POST', data: { tag, template: '<span class="e2e-sc" title="{content}">x</span>' } });
    shortcodes.push(sc.id);
    // 属性の中には HTML として差し込まず、タグを除いた文字列にする（以前はタグのまま入っていた）
    const p = await createPage(page, unique('HTML'), { content: `[${tag}]<b>太字</b>の説明[/${tag}]` });
    created.push(p.id);
    await page.goto(p.link);
    const el = page.locator('span.e2e-sc');
    await expect(el).toHaveCount(1);
    expect(await el.getAttribute('title')).toBe('太字の説明');
  });

  test('既存のショートコードと同じ名前・不正な名前は登録できない', async ({ page }) => {
    await openManager(page);
    const dup = await restError(page, { path: '/wpem/v1/shortcodes', method: 'POST', data: { tag: 'gallery', template: 'x' } });
    expect(dup.code).toBe('wpem_tag_exists');
    const bad = await restError(page, { path: '/wpem/v1/shortcodes', method: 'POST', data: { tag: 'Bad Name', template: 'x' } });
    expect(bad.code).toBe('wpem_invalid_tag');
  });
});
