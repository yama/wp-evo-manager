// リンクだけのページ（MODX のウェブリンク）: 作成・転送・メニュー向けの URL・ツリーの表示・検証・解除
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, createPage, deletePages, treeNode, ensurePagesExpanded, pageIdBySlug, unique } from './helpers.mjs';
import { execFileSync } from 'node:child_process';

/** WP-CLI で PHP を実行し、出力を返す（フィルターで投稿をリンクにできる種類に足した状態を確かめるため） */
const wpEval = (code) => execFileSync('./bin/wp', ['eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const BASE = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;

/** ログインしていない訪問者としての要求（転送は追わない） */
async function anon(playwright, url, options = {}) {
  const ctx = await playwright.request.newContext({ baseURL: BASE, storageState: { cookies: [], origins: [] } });
  try {
    const res = await ctx.get(url, { maxRedirects: 0, ...options });
    return { status: res.status(), location: res.headers().location, body: await res.text(), url: res.url() };
  } finally {
    await ctx.dispose();
  }
}

const getPage = (page, id) => rest(page, { path: `/wp/v2/pages/${id}?context=edit` });
const setLink = (page, id, link) => rest(page, { path: `/wp/v2/pages/${id}`, method: 'POST', data: { wpem_link: link } });
const saved = (page) => expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();

test.describe('リンクだけのページ', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('ツリーの「リンクを新規作成」で作ると、ページの URL はリンク先へ転送され、パーマリンクもリンク先になる', async ({ page, playwright }) => {
    await openManager(page);
    await page.locator('.wpem-tree-toolbar .wpem-tree-btn--link').click();
    await expect(page).toHaveURL(/#\/new\/page\?link=1/);
    await expect(page.locator('.wpem-screen-header, .wpem-screen').first()).toContainText('リンクを新規作成');
    // リンクが有効な状態で開き、本文の欄は出さない
    await expect(page.locator('#wpem-link-enabled')).toBeChecked();
    await expect(page.locator('.wpem-content-panel')).toBeHidden();
    await expect(page.locator('.wpem-link-note')).toContainText('本文はサイトに表示されません');

    const title = unique('外部リンク');
    const target = 'https://example.com/landing/?from=evo&x=1';
    await page.locator('#wpem-title').fill(title);
    await page.locator('#wpem-link-url').fill(target);
    await page.locator('.wpem-save-group .wpem-btn--primary', { hasText: '公開' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const id = parseInt(page.url().match(/resource\/(\d+)/)[1], 10);
    created.push(id);

    const p = await getPage(page, id);
    expect(p.status).toBe('publish');
    expect(p.wpem_link.enabled).toBe(true);
    expect(p.wpem_link.status).toBe(302);
    // get_permalink()（REST の link）はリンク先。メニューや wp_list_pages もこの URL を使う
    expect(p.link).toBe(target);
    expect(p.wpem_link.target).toBe(target);
    // ページ自身の URL は別に分かる
    expect(p.wpem_link.permalink).toContain(BASE);
    expect(p.wpem_link.permalink).not.toBe(target);

    // ページ自身の URL への要求は 302 でリンク先へ
    const res = await anon(playwright, p.wpem_link.permalink);
    expect(res.status).toBe(302);
    expect(res.location).toBe(target);

    // ツリー: リンクのアイコンと、リンク先のツールチップ。クリックは編集画面
    await ensurePagesExpanded(page);
    const node = treeNode(page, title);
    await expect(node.locator('.wpem-node__icon')).toHaveClass(/dashicons-admin-links/);
    await expect(node).toHaveAttribute('title', new RegExp(`リンク先: ${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    await openManager(page);
    await ensurePagesExpanded(page);
    await treeNode(page, title).locator('.wpem-node__label').click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${id}`));
    await expect(page.locator('#wpem-link-url')).toHaveValue(target);
    await expect(page.locator('.wpem-badge--link')).toBeVisible();

    // 転送の種類を 301 にする
    await page.locator('#wpem-link-status').selectOption('301');
    await page.locator('.wpem-save-group .wpem-btn--primary', { hasText: '更新' }).click();
    await saved(page);
    const res301 = await anon(playwright, p.wpem_link.permalink);
    expect(res301.status).toBe(301);
    expect(res301.location).toBe(target);
  });

  test('サイト内のページをツリーから選んでリンク先にできる', async ({ page, playwright }) => {
    await openManager(page);
    const contactId = await pageIdBySlug(page, 'contact');
    const contact = await getPage(page, contactId);
    const p = await createPage(page, unique('内部リンク'), { content: '<p>元の本文</p>' });
    created.push(p.id);

    await openManager(page, `resource/${p.id}`);
    // 通常のページでは本文の欄が出ている
    await expect(page.locator('.wpem-content-panel')).toBeVisible();
    await page.locator('#wpem-link-enabled').check();
    await expect(page.locator('.wpem-content-panel')).toBeHidden();
    await page.locator('.wpem-link-field__mode label', { hasText: 'サイト内のページ' }).click();
    await expect(page.locator('.wpem-link-field__target')).toContainText('未選択');
    await page.locator('.wpem-link-field .wpem-btn', { hasText: 'ツリーから選択' }).click();
    await expect(page.locator('.wpem-tree-pick')).toContainText('リンク先にするページ');
    await ensurePagesExpanded(page);
    await treeNode(page, 'お問い合わせ').locator('.wpem-node__label').click();
    await expect(page.locator('.wpem-link-field__target')).toContainText(`お問い合わせ (${contactId})`);
    await page.locator('.wpem-save-group .wpem-btn--primary', { hasText: '更新' }).click();
    await saved(page);

    const after = await getPage(page, p.id);
    expect(after.wpem_link.post_id).toBe(contactId);
    expect(after.link).toBe(contact.link);
    // 本文はデータベースに残る
    expect(after.content.raw).toBe('<p>元の本文</p>');
    const res = await anon(playwright, after.wpem_link.permalink);
    expect(res.status).toBe(302);
    expect(res.location).toBe(contact.link);

    // 読み込み直しても、選んだページが出る
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('.wpem-link-field__target')).toContainText(`お問い合わせ (${contactId})`);
  });

  test('サイト内のパス（/ で始まる）も指定できる', async ({ page, playwright }) => {
    await openManager(page);
    const p = await createPage(page, unique('パスのリンク'));
    created.push(p.id);
    const r = await setLink(page, p.id, { enabled: true, url: '/contact/?ref=link', post_id: 0, status: 302 });
    expect(r.link).toBe(`${BASE}/contact/?ref=link`);
    const res = await anon(playwright, r.wpem_link.permalink);
    expect(res.status).toBe(302);
    expect(res.location).toBe(`${BASE}/contact/?ref=link`);
  });

  test('不正な URL は保存できない（javascript: など）', async ({ page, playwright }) => {
    await openManager(page);
    const p = await createPage(page, unique('検証'));
    created.push(p.id);
    for (const url of ['javascript:alert(1)', '//evil.example/x', 'ftp://example.com/', 'example.com', 'data:text/html,x', 'https://', '']) {
      // eslint-disable-next-line no-await-in-loop
      const e = await restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { title: '書き換えない', wpem_link: { enabled: true, url, post_id: 0, status: 302 } } });
      expect(e, url).not.toBeNull();
      expect(e.code, url).toBe('wpem_invalid_link');
    }
    // 自分自身へのリンク・存在しないページへのリンクも受け付けない
    expect((await restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { wpem_link: { enabled: true, url: '', post_id: p.id } } })).code).toBe('wpem_invalid_link');
    expect((await restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { wpem_link: { enabled: true, url: p.link, post_id: 0 } } })).code).toBe('wpem_invalid_link');
    // クエリ文字列・フラグメント付き、?page_id= の形でも、同じページに着くなら自分自身（転送を繰り返すため）
    const path = new URL(p.link).pathname;
    for (const url of [`${p.link}?ref=link`, `${path}?ref=link`, `${p.link}#top`, `/?page_id=${p.id}`]) {
      // eslint-disable-next-line no-await-in-loop
      expect((await restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { wpem_link: { enabled: true, url, post_id: 0 } } })).code, url).toBe('wpem_invalid_link');
    }
    expect((await restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { wpem_link: { enabled: true, url: '', post_id: 99999999 } } })).code).toBe('wpem_invalid_link');
    // 301・302 以外の転送は受け付けない
    expect(await restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { wpem_link: { enabled: true, url: 'https://example.com/', status: 307 } } })).not.toBeNull();
    // 拒否された保存では、ページ本体も書き換えない・リンクにもならない
    const after = await getPage(page, p.id);
    expect(after.title.raw).toBe(p.title.raw);
    expect(after.wpem_link.enabled).toBe(false);
    expect(after.link).toBe(p.link);
    expect((await anon(playwright, p.link)).status).toBe(200);

    // 新規作成でも、不正なリンクならページを作らない
    const title = unique('作らない');
    const e = await restError(page, { path: '/wp/v2/pages', method: 'POST', data: { title, status: 'publish', wpem_link: { enabled: true, url: 'javascript:alert(1)' } } });
    expect(e.code).toBe('wpem_invalid_link');
    expect(await rest(page, { path: `/wp/v2/pages?search=${encodeURIComponent(title)}&status=any&context=edit` })).toHaveLength(0);

    // 画面でも、エラーを出して保存しない
    await openManager(page, `resource/${p.id}`);
    await page.locator('#wpem-link-enabled').check();
    await page.locator('#wpem-link-url').fill('javascript:alert(1)');
    await page.locator('.wpem-save-group .wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-toast', { hasText: 'リンク先の URL は' }).first()).toBeVisible();
    expect((await getPage(page, p.id)).wpem_link.enabled).toBe(false);
  });

  test('リンクをやめると、通常のページに戻る（本文は残っている）', async ({ page, playwright }) => {
    await openManager(page);
    const title = unique('解除');
    const p = await createPage(page, title, { content: '<p>解除後に見える本文</p>' });
    created.push(p.id);
    const linked = await setLink(page, p.id, { enabled: true, url: 'https://example.org/', post_id: 0, status: 302 });
    expect(linked.link).toBe('https://example.org/');
    expect((await anon(playwright, p.link)).status).toBe(302);

    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('#wpem-link-enabled')).toBeChecked();
    await page.locator('#wpem-link-enabled').uncheck();
    // 本文の欄が戻り、元の本文が入っている
    await expect(page.locator('.wpem-content-panel')).toBeVisible();
    await expect(page.locator('.wpem-link-note')).toHaveCount(0);
    await page.locator('.wpem-save-group .wpem-btn--primary', { hasText: '更新' }).click();
    await saved(page);

    const after = await getPage(page, p.id);
    expect(after.wpem_link.enabled).toBe(false);
    expect(after.link).toBe(p.link);
    expect(after.content.raw).toContain('解除後に見える本文');
    const res = await anon(playwright, p.link);
    expect(res.status).toBe(200);
    expect(res.body).toContain('解除後に見える本文');
    // ツリーのアイコンも戻る
    await ensurePagesExpanded(page);
    await expect(treeNode(page, title).locator('.wpem-node__icon')).not.toHaveClass(/dashicons-admin-links/);
    await expect(page.locator('.wpem-badge--link')).toHaveCount(0);
  });

  test('右クリックメニューの「ここにリンクを作成」は、子のリンクの新規作成を開く', async ({ page }) => {
    await openManager(page);
    const parent = await createPage(page, unique('リンクの親'));
    created.push(parent.id);
    await openManager(page);
    await ensurePagesExpanded(page);
    await treeNode(page, parent.title.raw).locator('.wpem-node__label').click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ここにリンクを作成' }).click();
    await expect(page).toHaveURL(new RegExp(`#/new/page\\?parent=${parent.id}&link=1`));
    await expect(page.locator('#wpem-link-enabled')).toBeChecked();
    // 見出しのメニューにもある
    await page.locator('.wpem-tree__root .wpem-node--root', { hasText: '固定ページ' }).locator('.wpem-node__label').click({ button: 'right' });
    await expect(page.locator('.wpem-ctx__item', { hasText: 'リンクを新規作成' })).toBeVisible();
  });

  test('リンク先の下書きのページのタイトルは、訪問者の REST には出さない', async ({ page, playwright }) => {
    await openManager(page);
    const title = unique('下書きの先');
    const draft = await createPage(page, title, { status: 'draft' });
    const p = await createPage(page, unique('下書きへのリンク'));
    created.push(draft.id, p.id);
    await setLink(page, p.id, { enabled: true, url: '', post_id: draft.id, status: 302 });
    // 編集する人には出る
    expect((await getPage(page, p.id)).wpem_link.post_title).toBe(title);
    // 訪問者には出さない（リンクをやめた後も）
    const view = await anon(playwright, `/?rest_route=/wp/v2/pages/${p.id}`);
    expect(view.status).toBe(200);
    expect(JSON.parse(view.body).wpem_link.post_title).toBe('');
    expect(view.body).not.toContain(title);
    await setLink(page, p.id, { enabled: false });
    expect(JSON.parse((await anon(playwright, `/?rest_route=/wp/v2/pages/${p.id}`)).body).wpem_link.post_title).toBe('');
  });

  test('投稿ページ（ブログの一覧）に割り当てたページをリンクにしても、転送する', async ({ page, playwright }) => {
    await openManager(page);
    const blog = await createPage(page, unique('一覧のリンク'));
    created.push(blog.id);
    const core = await rest(page, { path: '/wp/v2/settings' });
    try {
      await rest(page, { path: '/wp/v2/settings', method: 'POST', data: { show_on_front: 'page', page_on_front: core.page_on_front || (await pageIdBySlug(page, 'contact')), page_for_posts: blog.id } });
      // リンクにする前は、投稿の一覧として表示される
      expect((await anon(playwright, blog.link)).status).toBe(200);
      const r = await setLink(page, blog.id, { enabled: true, url: 'https://example.com/blog', post_id: 0, status: 302 });
      expect(r.link).toBe('https://example.com/blog');
      // パーマリンクと同じく、ページの URL への要求もリンク先へ転送する
      const res = await anon(playwright, r.wpem_link.permalink);
      expect(res.status).toBe(302);
      expect(res.location).toBe('https://example.com/blog');
    } finally {
      await rest(page, { path: '/wp/v2/settings', method: 'POST', data: { show_on_front: core.show_on_front, page_on_front: core.page_on_front, page_for_posts: core.page_for_posts } });
    }
  });

  test('投稿をリンクにできる種類に足しても、パーマリンクはリンク先になり、互いを指しても転送が終わる', async ({ page }) => {
    await openManager(page);
    const a = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('Post'), status: 'publish' } });
    const b = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('Post'), status: 'publish' } });
    try {
      // 投稿のパーマリンクは post_link を通る。A → B → A と互いを指すリンクにして、転送をたどる（5 回で終わらなければ循環）
      const [hops, linked] = wpEval(
        `add_filter("wpem_link_post_types", function () { return array("page", "post"); });
        foreach (array(array(${a.id}, ${b.id}), array(${b.id}, ${a.id})) as $p) { update_post_meta($p[0], "_wpem_link", "1"); update_post_meta($p[0], "_wpem_link_post", $p[1]); }
        $id = ${a.id}; $hops = 0;
        while ("" !== ($t = WpEvoManager\\Weblink::target_url($id)) && $hops < 5) { $id = url_to_postid($t); $hops++; }
        $ok = 1;
        foreach (array(${a.id}, ${b.id}) as $x) { $t = WpEvoManager\\Weblink::target_url($x); if ("" !== $t && get_permalink($x) !== $t) { $ok = 0; } }
        echo $hops, "|", $ok;`
      ).split('|');
      expect(parseInt(hops, 10)).toBeLessThan(5);
      // リンクになっている投稿のパーマリンクは、リンク先の URL
      expect(linked).toBe('1');
    } finally {
      for (const id of [a.id, b.id]) {
        // eslint-disable-next-line no-await-in-loop
        await rest(page, { path: `/wp/v2/posts/${id}?force=true`, method: 'DELETE' }).catch(() => {});
      }
    }
  });

  test('互いを指すリンクでも、転送が終わらなくなることはない', async ({ page, playwright }) => {
    await openManager(page);
    const a = await createPage(page, unique('輪A'));
    const b = await createPage(page, unique('輪B'));
    created.push(a.id, b.id);
    await setLink(page, a.id, { enabled: true, url: '', post_id: b.id, status: 302 });
    await setLink(page, b.id, { enabled: true, url: '', post_id: a.id, status: 302 });
    for (const url of [a.link, b.link]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await anon(playwright, url, { maxRedirects: 5 });
      expect(res.status, url).toBe(200);
    }
  });

  test('URL（サイト内のパス）で互いを指すリンクでも、転送が終わらなくなることはない', async ({ page, playwright }) => {
    await openManager(page);
    const a = await createPage(page, unique('輪URL-A'));
    const b = await createPage(page, unique('輪URL-B'));
    const c = await createPage(page, unique('輪URL-C'));
    created.push(a.id, b.id, c.id);
    const path = (p) => new URL(p.link).pathname;
    await setLink(page, a.id, { enabled: true, url: path(b), post_id: 0, status: 302 });
    await setLink(page, b.id, { enabled: true, url: path(c), post_id: 0, status: 302 });
    await setLink(page, c.id, { enabled: true, url: path(a), post_id: 0, status: 302 });
    for (const url of [a.link, b.link, c.link]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await anon(playwright, url, { maxRedirects: 5 });
      expect(res.status, url).toBe(200);
    }
  });

  test('URL でリンクのページを指すと、その先へ直接転送する', async ({ page, playwright }) => {
    await openManager(page);
    const a = await createPage(page, unique('経由A'));
    const b = await createPage(page, unique('経由B'));
    created.push(a.id, b.id);
    await setLink(page, b.id, { enabled: true, url: 'https://example.com/via', post_id: 0, status: 302 });
    const r = await setLink(page, a.id, { enabled: true, url: new URL(b.link).pathname, post_id: 0, status: 302 });
    expect(r.link).toBe('https://example.com/via');
    const res = await anon(playwright, r.wpem_link.permalink);
    expect(res.status).toBe(302);
    expect(res.location).toBe('https://example.com/via');
  });
});
