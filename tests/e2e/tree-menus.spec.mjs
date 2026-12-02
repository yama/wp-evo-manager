// ツリーからのメニュー・一覧（[wpem_menu]・[wpem_list]。MODX の Wayfinder・Ditto にあたる）と、項目ごとのメニューの設定
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { openManager, rest, createPage, deletePages, treeNode, unique, pageIdBySlug } from './helpers.mjs';

/** WP-CLI で PHP を実行する（フックを通さずにデータベースを直接書き換えて、キャッシュが使われていることを確かめるため） */
const wpEval = (code) => execFileSync('./bin/wp', ['eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

test.describe('ツリーからのメニュー・一覧', () => {
  const created = [];
  const shortcodes = [];
  let anon;

  test.beforeEach(async ({ page, browser }) => {
    await openManager(page);
    // 公開ページは、ログインしていない閲覧者として見る（非公開のものを読める人にはキャッシュを使わないため）
    anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  });
  test.afterEach(async ({ page }) => {
    await anon.close();
    await deletePages(page, created.splice(0).reverse());
    for (const id of shortcodes.splice(0)) {
      // eslint-disable-next-line no-await-in-loop
      await rest(page, { path: `/wpem/v1/shortcodes/${id}`, method: 'DELETE' }).catch(() => {});
    }
  });

  const make = async (page, title, extra = {}) => {
    const p = await createPage(page, title, extra);
    created.push(p.id);
    return p;
  };
  /**
   * 親 ─ 子A（─ 孫A1）・子B・子C と、ショートコードを置く「表示」ページを作る。
   * タイトルは、片付け（dev/cleanup-e2e.php）が拾える「Menu-英数字 ○○」の形にする
   */
  const makeTree = async (page, content) => {
    const base = unique('Menu');
    const root = await make(page, `${base} 親`);
    const a = await make(page, `${base} 子A`, { parent: root.id, menu_order: 0 });
    const b = await make(page, `${base} 子B`, { parent: root.id, menu_order: 1 });
    const c = await make(page, `${base} 子C`, { parent: root.id, menu_order: 2 });
    const a1 = await make(page, `${base} 孫A1`, { parent: a.id, menu_order: 0 });
    const host = await make(page, `${base} 表示`, { content: content(root.id) });
    return { base, root, a, b, c, a1, host };
  };
  const setMenu = (page, id, meta) => rest(page, { path: `/wp/v2/pages/${id}`, method: 'POST', data: { meta } });
  const view = async (url) => {
    const front = await anon.newPage();
    await front.goto(url);
    return front;
  };
  // テーマのヘッダーにも [wpem_menu] があるので、テストのメニューは class="e2e-menu" で区別する
  const texts = (locator) => locator.allTextContents().then((list) => list.map((s) => s.trim()));

  test('メニューはツリーの並び順と入れ子のとおりに出る', async ({ page }) => {
    const t = await makeTree(page, (id) => `[wpem_menu parent="${id}" depth="3" class="e2e-menu"]`);
    const front = await view(t.host.link);
    const menu = front.locator('ul.e2e-menu');
    expect(await texts(menu.locator('> li > a'))).toEqual([`${t.base} 子A`, `${t.base} 子B`, `${t.base} 子C`]);
    // 孫は、子A の中の入れ子の <ul>
    const first = menu.locator('> li').first();
    await expect(first).toHaveClass(/has-children/);
    await expect(first).toHaveClass(/level-1/);
    expect(await texts(first.locator('> ul.wpem-menu__sub > li.level-2 > a'))).toEqual([`${t.base} 孫A1`]);
    await expect(menu.locator('> li > a').first()).toHaveAttribute('href', t.a.link);
    await front.close();

    // depth="1" は子だけ。include_parent は親そのものを先頭に出す。exclude は ID で除く
    await rest(page, { path: `/wp/v2/pages/${t.host.id}`, method: 'POST', data: { content: `[wpem_menu parent="${t.root.id}" depth="1" include_parent="1" exclude="${t.c.id}" class="e2e-menu"]` } });
    const front2 = await view(t.host.link);
    expect(await texts(front2.locator('ul.e2e-menu > li > a'))).toEqual([`${t.base} 親`, `${t.base} 子A`, `${t.base} 子B`]);
    await expect(front2.locator('ul.e2e-menu ul')).toHaveCount(0);
    await front2.close();
  });

  test('「メニューに表示」を外した項目は子ごと出ず、メニューでの表示名を使う', async ({ page }) => {
    const t = await makeTree(page, (id) => `[wpem_menu parent="${id}" depth="3" class="e2e-menu"]`);
    await setMenu(page, t.a.id, { _wpem_hide_in_menu: true });
    await setMenu(page, t.b.id, { _wpem_menu_title: 'メニュー用の名前' });
    const front = await view(t.host.link);
    expect(await texts(front.locator('ul.e2e-menu a'))).toEqual(['メニュー用の名前', `${t.base} 子C`]);
    // 下書き・パスワード保護のものも出ない
    await rest(page, { path: `/wp/v2/pages/${t.c.id}`, method: 'POST', data: { password: 'secret' } });
    await rest(page, { path: `/wp/v2/pages/${t.b.id}`, method: 'POST', data: { status: 'draft' } });
    await front.reload();
    await expect(front.locator('ul.e2e-menu')).toHaveCount(0);
    await front.close();
  });

  test('include_parent の親も、「メニューに表示」を外すと出ない', async ({ page }) => {
    const t = await makeTree(page, (id) => `[wpem_menu parent="${id}" depth="1" include_parent="1" class="e2e-menu"]`);
    await setMenu(page, t.root.id, { _wpem_hide_in_menu: true });
    const front = await view(t.host.link);
    expect(await texts(front.locator('ul.e2e-menu > li > a'))).toEqual([`${t.base} 子A`, `${t.base} 子B`, `${t.base} 子C`]);
    await front.close();
  });

  test('一覧: 読めないパスワード保護のものは、件数・ページ送りの枠を使わない', async ({ page, browser }) => {
    const base = unique('Menu');
    const root = await make(page, `${base} 親`);
    await make(page, `${base} 記事1`, { parent: root.id });
    await make(page, `${base} 記事2`, { parent: root.id });
    // タイトルの降順で先頭になる項目を、パスワード保護にする（作成者は管理者なので、寄稿者は編集できない）
    const locked = await make(page, `${base} 記事3`, { parent: root.id });
    await rest(page, { path: `/wp/v2/pages/${locked.id}`, method: 'POST', data: { password: 'secret' } });
    const host = await make(page, `${base} 表示`, {
      content: `[wpem_list parent="${root.id}" limit="1" orderby="title" order="DESC" paginate="1" class="e2e-list"]`,
    });
    // 寄稿者は edit_posts を持つので、1 件ずつ権限を確かめる側（キャッシュを使わない）
    const ctx = await browser.newContext({ storageState: 'test-results/.auth/contributor.json' });
    try {
      const front = await ctx.newPage();
      await front.goto(host.link);
      expect(await texts(front.locator('ul.e2e-list a'))).toEqual([`${base} 記事2`]);
      await expect(front.locator('.wpem-pagination__status')).toHaveText('1 / 2 ページ');
    } finally {
      await ctx.close();
    }
    // 管理者には、パスワード保護のものも出る
    const own = await page.context().newPage();
    await own.goto(host.link);
    expect(await texts(own.locator('ul.e2e-list a'))).toEqual([`${base} 記事3`]);
    await expect(own.locator('.wpem-pagination__status')).toHaveText('1 / 3 ページ');
    await own.close();
  });

  test('表示中のページと祖先にクラスが付く', async ({ page }) => {
    const t = await makeTree(page, (id) => `[wpem_menu parent="${id}" depth="3" class="e2e-menu"]`);
    // 孫A1 のページ自身にメニューを置く
    await rest(page, { path: `/wp/v2/pages/${t.a1.id}`, method: 'POST', data: { content: `[wpem_menu parent="${t.root.id}" depth="3" class="e2e-menu"]<div class="e2e-custom">[wpem_menu parent="${t.root.id}" depth="3" current_class="here" ancestor_class="trail"]</div>` } });
    const front = await view(t.a1.link);
    const menu = front.locator('ul.e2e-menu').first();
    const current = menu.locator('li.is-current');
    await expect(current).toHaveCount(1);
    await expect(current.locator('> a')).toHaveText(`${t.base} 孫A1`);
    await expect(current.locator('> a')).toHaveAttribute('aria-current', 'page');
    const ancestor = menu.locator('li.is-ancestor');
    await expect(ancestor).toHaveCount(1);
    await expect(ancestor.locator('> a')).toHaveText(`${t.base} 子A`);
    // クラス名は属性で変えられる
    const custom = front.locator('.e2e-custom ul.wpem-menu');
    await expect(custom.locator('li.here > a')).toHaveText(`${t.base} 孫A1`);
    await expect(custom.locator('li.trail > a')).toHaveText(`${t.base} 子A`);
    await expect(custom.locator('li.is-current, li.is-ancestor')).toHaveCount(0);
    await front.close();
    // 別のページでは付かない
    const other = await view(t.host.link);
    await expect(other.locator('ul.e2e-menu li.is-current, ul.e2e-menu li.is-ancestor')).toHaveCount(0);
    await other.close();
  });

  test('キャッシュが使われ、ツリーの移動・保存で作り直される', async ({ page }) => {
    const t = await makeTree(page, (id) => `[wpem_menu parent="${id}" depth="1" class="e2e-menu"]`);
    const links = (front) => texts(front.locator('ul.e2e-menu > li > a'));
    const front = await view(t.host.link);
    expect(await links(front)).toEqual([`${t.base} 子A`, `${t.base} 子B`, `${t.base} 子C`]);

    // フックを通さずにデータベースを直接書き換えても、キャッシュがあるので表示は変わらない
    wpEval(`global $wpdb; $wpdb->update( $wpdb->posts, array( 'post_title' => '${t.base} 直接' ), array( 'ID' => ${t.c.id} ) );`);
    await front.reload();
    expect(await links(front)).toEqual([`${t.base} 子A`, `${t.base} 子B`, `${t.base} 子C`]);

    // ツリーで 子B を 子A の前へ移動すると、キャッシュが作り直される（直接書き換えたタイトルも反映される）
    await rest(page, { path: '/wpem/v1/tree/move', method: 'POST', data: { id: t.b.id, target: t.a.id, position: 'before' } });
    await front.reload();
    expect(await links(front)).toEqual([`${t.base} 子B`, `${t.base} 子A`, `${t.base} 直接`]);

    // 保存（タイトルの変更）
    await rest(page, { path: `/wp/v2/pages/${t.a.id}`, method: 'POST', data: { title: `${t.base} 改名` } });
    await front.reload();
    expect(await links(front)).toEqual([`${t.base} 子B`, `${t.base} 改名`, `${t.base} 直接`]);

    // メニューの設定（メタ）の変更
    await setMenu(page, t.b.id, { _wpem_hide_in_menu: true });
    await front.reload();
    expect(await links(front)).toEqual([`${t.base} 改名`, `${t.base} 直接`]);

    // ゴミ箱
    await rest(page, { path: `/wp/v2/pages/${t.a.id}`, method: 'DELETE' });
    await front.reload();
    expect(await links(front)).toEqual([`${t.base} 直接`]);
    await front.close();
  });

  test('一覧: 件数・並び順・ページ送り・項目がないときの文', async ({ page }) => {
    const base = unique('Menu');
    const root = await make(page, `${base} 親`);
    for (const n of [3, 1, 5, 2, 4]) {
      // eslint-disable-next-line no-await-in-loop
      await make(page, `${base} 記事${n}`, { parent: root.id, menu_order: n });
    }
    const empty = await make(page, `${base} 空`);
    const host = await make(page, `${base} 表示`, {
      content: `<div class="e2e-a">[wpem_list parent="${root.id}" limit="2" orderby="title" order="DESC" paginate="1" class="e2e-list"]</div><div class="e2e-b">[wpem_list parent="${root.id}" limit="3"]</div><div class="e2e-c">[wpem_list parent="${empty.id}" empty="項目はありません"]</div><div class="e2e-d">[wpem_list type="post" limit="3"]</div>`,
    });
    const front = await view(host.link);
    const list = front.locator('.e2e-a ul.wpem-list.e2e-list > li.wpem-list__item > a');
    // タイトルの降順で 2 件ずつ
    expect(await texts(list)).toEqual([`${base} 記事5`, `${base} 記事4`]);
    const nav = front.locator('.e2e-a nav.wpem-pagination');
    await expect(nav.locator('.wpem-pagination__status')).toHaveText('1 / 3 ページ');
    await expect(nav.locator('.wpem-pagination__prev')).toHaveCount(0);
    // 既定の並び順は、階層型なら並び順（menu_order）
    expect(await texts(front.locator('.e2e-b ul.wpem-list a'))).toEqual([`${base} 記事1`, `${base} 記事2`, `${base} 記事3`]);
    await expect(front.locator('.e2e-b nav.wpem-pagination')).toHaveCount(0);
    await expect(front.locator('.e2e-c .wpem-list__empty')).toHaveText('項目はありません');
    // 種類だけを指定すると、その種類の新しい順
    await expect(front.locator('.e2e-d ul.wpem-list > li')).toHaveCount(3);

    await nav.locator('.wpem-pagination__next', { hasText: '次へ' }).click();
    await expect(front).toHaveURL(/[?&]wpem_page=2/);
    expect(await texts(list)).toEqual([`${base} 記事3`, `${base} 記事2`]);
    await front.locator('.e2e-a .wpem-pagination__next').click();
    await expect(front).toHaveURL(/[?&]wpem_page=3/);
    expect(await texts(list)).toEqual([`${base} 記事1`]);
    await expect(front.locator('.e2e-a .wpem-pagination__next')).toHaveCount(0);
    await expect(front.locator('.e2e-a .wpem-pagination__status')).toHaveText('3 / 3 ページ');
    // 「前へ」で戻る（1 ページ目は wpem_page を付けない）
    await front.locator('.e2e-a .wpem-pagination__prev', { hasText: '前へ' }).click();
    await expect(front).toHaveURL(/[?&]wpem_page=2/);
    await front.locator('.e2e-a .wpem-pagination__prev').click();
    await expect(front).not.toHaveURL(/wpem_page/);
    expect(await texts(list)).toEqual([`${base} 記事5`, `${base} 記事4`]);
    // 存在しないページ番号は空（ページ送りを付けていない一覧は、ページ番号に左右されない）
    await front.goto(`${host.link}?wpem_page=99`);
    await expect(front.locator('.e2e-a ul.wpem-list')).toHaveCount(0);
    await expect(front.locator('.e2e-b ul.wpem-list > li')).toHaveCount(3);
    await front.close();
  });

  test('一覧: 子孫（depth）と分類での絞り込み', async ({ page }) => {
    const t = await makeTree(page, (id) => `<div class="e2e-1">[wpem_list parent="${id}"]</div><div class="e2e-2">[wpem_list parent="${id}" depth="2" orderby="title"]</div>`);
    const front = await view(t.host.link);
    expect(await texts(front.locator('.e2e-1 a'))).toEqual([`${t.base} 子A`, `${t.base} 子B`, `${t.base} 子C`]);
    expect(await texts(front.locator('.e2e-2 a'))).toEqual([`${t.base} 子A`, `${t.base} 子B`, `${t.base} 子C`, `${t.base} 孫A1`]);
    await front.close();

    // 分類: カテゴリーのスラッグで絞り込む
    const cat = await rest(page, { path: '/wp/v2/categories', method: 'POST', data: { name: `cat-${Date.now().toString(36)}` } });
    try {
      const post = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: `${t.base} 投稿`, status: 'publish', categories: [cat.id] } });
      try {
        await rest(page, { path: `/wp/v2/pages/${t.host.id}`, method: 'POST', data: { content: `<div class="e2e-3">[wpem_list type="post" taxonomy="category" terms="${cat.slug}"]</div><div class="e2e-4">[wpem_list type="post" taxonomy="category" terms="${cat.id}"]</div><div class="e2e-5">[wpem_list type="post" taxonomy="no_such_tax" terms="x" empty="なし"]</div>` } });
        const front2 = await view(t.host.link);
        expect(await texts(front2.locator('.e2e-3 a'))).toEqual([`${t.base} 投稿`]);
        expect(await texts(front2.locator('.e2e-4 a'))).toEqual([`${t.base} 投稿`]);
        await expect(front2.locator('.e2e-5 ul')).toHaveCount(0);
        await front2.close();
      } finally {
        await rest(page, { path: `/wp/v2/posts/${post.id}?force=true`, method: 'DELETE' });
      }
    } finally {
      await rest(page, { path: `/wp/v2/categories/${cat.id}?force=true`, method: 'DELETE' });
    }
  });

  test('自作のショートコードを項目のひな形にでき、タイトル・カスタムフィールドの値はエスケープされる', async ({ page }) => {
    const tag = `e2e_${Math.random().toString(36).slice(2, 8)}`;
    const wrapTag = `e2e_${Math.random().toString(36).slice(2, 8)}`;
    const sc = await rest(page, {
      path: '/wpem/v1/shortcodes',
      method: 'POST',
      data: { tag, template: '<li class="e2e-item {classes}" data-id="{id}" data-note="{field:e2e_note}" style="color: {field:e2e_note}"><a href="{field:e2e_link}" title="{title}">{title}</a><a class="e2e-url" href="{url}">→</a><span class="e2e-note">{field:e2e_note|メモなし}</span><span class="e2e-date">{date}</span><span class="e2e-secret">{field:_wp_page_template}{field:_edit_lock}</span>{children}</li>' },
    });
    shortcodes.push(sc.id);
    const wrap = await rest(page, { path: '/wpem/v1/shortcodes', method: 'POST', data: { tag: wrapTag, template: '<ol class="e2e-wrap {classes}" title="{items}">{items}</ol>' } });
    shortcodes.push(wrap.id);

    const t = await makeTree(page, (id) => `<div class="e2e-m">[wpem_menu parent="${id}" depth="3" item_tpl="${tag}"]</div><div class="e2e-l">[wpem_list parent="${id}" tpl="${tag}" wrap_tpl="${wrapTag}" class="e2e-extra"]</div><div class="e2e-n">[wpem_list parent="${id}" tpl="no_such_template"]</div>`);
    const note = '"><img src=x onerror="window.__wpemXss=2"><script>window.__wpemXss=5</script>';
    // タイトル・メニューでの表示名・カスタムフィールドに、HTML を壊そうとする値を入れる（管理者は HTML をそのまま保存できる）
    await rest(page, { path: `/wp/v2/pages/${t.a.id}`, method: 'POST', data: { title: `${t.base} <script>window.__wpemXss=1</script>"><b>太字</b>&amp;` } });
    await rest(page, { path: `/wpem/v1/fields/${t.a.id}`, method: 'POST', data: { custom: { add: [{ key: 'e2e_note', value: note }, { key: 'e2e_link', value: 'javascript:window.__wpemXss=3' }] } } });
    await setMenu(page, t.b.id, { _wpem_menu_title: '<script>window.__wpemXss=4</script>名前 & "引用" <b>' });

    const front = await view(t.host.link);
    // メニュー: 項目のひな形と、{children} の入れ子
    const items = front.locator('.e2e-m ul.wpem-menu > li.e2e-item');
    await expect(items).toHaveCount(3);
    const first = items.first();
    await expect(first).toHaveClass(/wpem-menu__item/);
    await expect(first).toHaveAttribute('data-id', String(t.a.id));
    expect(await texts(first.locator('> ul.wpem-menu__sub > li.e2e-item > a:first-child'))).toEqual([`${t.base} 孫A1`]);
    // タイトルのタグは取り除かれ、残りは文字として出る
    await expect(first.locator('> a').first()).toHaveText(`${t.base} ">太字&`);
    await expect(first.locator('> a').first()).toHaveAttribute('title', `${t.base} ">太字&`);
    // カスタムフィールド: 本文・属性のどちらでも文字のまま。URL の属性に javascript: は入らない
    await expect(first.locator('> .e2e-note')).toHaveText(note);
    await expect(first).toHaveAttribute('data-note', note);
    expect(await first.locator('> a').first().getAttribute('href')).toBe('');
    await expect(first.locator('> a.e2e-url')).toHaveAttribute('href', t.a.link);
    // style 属性の中では、CSS の区切りになる文字を除く
    expect(await first.getAttribute('style')).not.toMatch(/[;"'()<>]/);
    // 値のない項目は既定値。保護されたメタ（アンダースコア始まり）は出さない
    await expect(items.nth(1).locator('> .e2e-note')).toHaveText('メモなし');
    await expect(front.locator('.e2e-secret').first()).toHaveText('');
    await expect(first.locator('> .e2e-date')).toHaveText(/\d{4}年\d+月\d+日/);
    // メニューでの表示名（保存時にタグが除かれ、表示でエスケープされる）
    await expect(items.nth(1).locator('> a').first()).toHaveText('名前 & "引用"');
    // 一覧: 項目のひな形と外側のひな形（属性の中の {items} は HTML としては入らない）
    const wrapEl = front.locator('.e2e-l ol.e2e-wrap');
    await expect(wrapEl).toHaveClass(/wpem-list/);
    await expect(wrapEl).toHaveClass(/e2e-extra/);
    await expect(wrapEl.locator('> li.e2e-item.wpem-list__item')).toHaveCount(3);
    await expect(wrapEl.locator('> li.e2e-item > .e2e-note').first()).toHaveText(note);
    // 一覧はメニューでの表示名ではなくタイトルを使う
    await expect(wrapEl.locator('> li.e2e-item > a').nth(2)).toHaveText(`${t.base} 子B`);
    // 無いひな形の名前は、既定のひな形
    await expect(front.locator('.e2e-n ul.wpem-list > li > a')).toHaveCount(3);
    // 差し込んだ値からは、要素もスクリプトも作られない
    await expect(front.locator('.e2e-m img, .e2e-l img, .e2e-m b, .e2e-l b, .e2e-m script, .e2e-l script')).toHaveCount(0);
    expect(await front.evaluate(() => window.__wpemXss)).toBeUndefined();
    await front.close();
  });

  test('ひな形の引用符のない属性値・タグ名・属性名には、値を差し込まない', async ({ page }) => {
    const tag = `e2e_${Math.random().toString(36).slice(2, 8)}`;
    const sc = await rest(page, {
      path: '/wpem/v1/shortcodes',
      method: 'POST',
      data: {
        tag,
        template:
          '<li class=e2e-uq data-title={title} {title} {field:e2e_attr}="{title}" data-{field:e2e_attr}="{title}">' +
          '<a class=e2e-a href={url} title={no_such_value}>{title}</a><a class="e2e-q" href="{url}">q</a>' +
          '<{field:e2e_tag} class="e2e-dyn">{title}</{field:e2e_tag}></li>',
      },
    });
    shortcodes.push(sc.id);
    const base = unique('Menu');
    const root = await make(page, `${base} 親`);
    const evil = `${base} x onclick=window.__wpemXss=9 data-bad=1`;
    const child = await make(page, evil, { parent: root.id });
    // 属性名・タグ名をカスタムフィールドから差し込もうとする
    await rest(page, { path: `/wpem/v1/fields/${child.id}`, method: 'POST', data: { custom: { add: [{ key: 'e2e_attr', value: 'onclick' }, { key: 'e2e_tag', value: 'img src=x onerror=window.__wpemXss=10' }] } } });
    const host = await make(page, `${base} 表示`, { content: `<div class="e2e-u">[wpem_list parent="${root.id}" tpl="${tag}"]</div>` });

    const front = await view(host.link);
    const item = front.locator('.e2e-u li.e2e-uq');
    await expect(item).toHaveCount(1);
    // 引用符のない属性値は空。属性名・タグ名の位置にも何も入らず、onclick・onerror・data-bad の属性や img 要素はできない
    await expect(item).toHaveAttribute('data-title', '');
    await expect(front.locator('.e2e-u [onclick], .e2e-u [onerror], .e2e-u [data-bad], .e2e-u img')).toHaveCount(0);
    // 本文と、引用符で囲んだ URL の属性には入る（引用符のない URL の属性は空）
    const link = item.locator('a.e2e-a');
    await expect(link).toHaveText(evil);
    await expect(link).toHaveAttribute('href', '');
    await expect(link).toHaveAttribute('title', '');
    expect(await item.locator('a.e2e-q').getAttribute('href')).toMatch(/^http/);
    // 名前が差し込みで決まるタグの後ろは、構造を判定できないので値を入れない
    expect((await item.textContent()).split(evil)).toHaveLength(2);
    expect(await front.evaluate(() => window.__wpemXss)).toBeUndefined();
    await front.close();
  });

  test('<script>・<style> の中は、名前が長いだけの閉じタグ（</scripture>・</style2>）で抜けたことにしない', async ({ page }) => {
    const tag = `e2e_${Math.random().toString(36).slice(2, 8)}`;
    const sc = await rest(page, {
      path: '/wpem/v1/shortcodes',
      method: 'POST',
      data: {
        tag,
        template:
          '<li class="e2e-raw"><script>/* </scripture> */ window.__wpemRaw = [{field:e2e_code}];</script>' +
          '<style>/* </style2> */ .e2e-raw { color: {field:e2e_code}; }</style>' +
          '<script>window.__wpemOk = 1;</SCRIPT ><span class="e2e-after">{title}</span>' +
          // <!-- のあとの <script></script> は要素の終わりではない（ブラウザの「エスケープされたスクリプト」）。ここから後ろには何も差し込まない
          '<script><!--<script></script>\nwindow.__wpemDe = [{field:e2e_code}];\n--></script><span class="e2e-de">{title}</span></li>',
      },
    });
    shortcodes.push(sc.id);
    const base = unique('Menu');
    const root = await make(page, `${base} 親`);
    const child = await make(page, `${base} 子`, { parent: root.id });
    await rest(page, { path: `/wpem/v1/fields/${child.id}`, method: 'POST', data: { custom: { add: [{ key: 'e2e_code', value: 'window.__wpemXss=11' }] } } });
    const host = await make(page, `${base} 表示`, { content: `<div class="e2e-r">[wpem_list parent="${root.id}" tpl="${tag}"]</div>` });

    const front = await view(host.link);
    await expect(front.locator('.e2e-r li.e2e-raw')).toHaveCount(1);
    // <script> の中には値が入らない（ひな形のスクリプトだけが動く）
    expect(await front.evaluate(() => [window.__wpemXss, window.__wpemRaw, window.__wpemOk, window.__wpemDe])).toEqual([undefined, [], 1, []]);
    // <!-- を含むスクリプトの後ろは、構造が分からないので本文にも値を入れない
    await expect(front.locator('.e2e-r .e2e-de')).toHaveText('');
    expect(await front.locator('.e2e-r style').first().textContent()).not.toContain('__wpemXss');
    // 大文字・空白付きの閉じタグ（</SCRIPT >）のあとは本文なので、値が入る
    await expect(front.locator('.e2e-r .e2e-after')).toHaveText(`${base} 子`);
    await front.close();
  });

  test('ひな形のイベント属性の中には、引用符の組み合わせによらず値を差し込まない', async ({ page }) => {
    const tag = `e2e_${Math.random().toString(36).slice(2, 8)}`;
    // " で囲んだ中に '…'、' で囲んだ中に "…"、引用符なし。ふつうの属性（引用符あり）と本文には入る
    const sc = await rest(page, {
      path: '/wpem/v1/shortcodes',
      method: 'POST',
      data: { tag, template: `<li class="e2e-js" onclick="window.__wpemT=('{title}')" onmouseover='window.__wpemT=("{title}")' onfocus={title} tabindex="0" data-u="{title}"><span class="e2e-txt">{title}</span></li>` },
    });
    shortcodes.push(sc.id);
    const base = unique('Menu');
    const root = await make(page, `${base} 親`);
    const evil = `${base} ');window.__wpemXss=7;//" x=1 onblur=window.__wpemXss=8`;
    await make(page, evil, { parent: root.id });
    const host = await make(page, `${base} 表示`, { content: `<div class="e2e-j">[wpem_list parent="${root.id}" tpl="${tag}"]</div>` });

    const front = await view(host.link);
    const item = front.locator('.e2e-j li.e2e-js');
    await expect(item).toHaveCount(1);
    // イベント属性の中は空になる（ひな形に書かれた部分はそのまま）
    await expect(item).toHaveAttribute('onclick', "window.__wpemT=('')");
    await expect(item).toHaveAttribute('onmouseover', 'window.__wpemT=("")');
    await expect(item).toHaveAttribute('onfocus', '');
    await expect(front.locator('.e2e-j [onblur], .e2e-j [x]')).toHaveCount(0);
    // ふつうの属性・本文には、値が文字のまま入る
    await expect(item).toHaveAttribute('data-u', evil);
    await expect(item.locator('.e2e-txt')).toHaveText(evil);
    // 実際にイベントを起こしても、値のスクリプトは動かない
    await item.dispatchEvent('click');
    await item.hover();
    await item.focus();
    await front.locator('body').click({ position: { x: 1, y: 1 } });
    expect(await front.evaluate(() => [window.__wpemXss, window.__wpemT])).toEqual([undefined, '']);
    await front.close();
  });

  test('編集画面の「メニューに表示」「メニューでの表示名」を保存でき、ツリーに印が出る', async ({ page }) => {
    const t = await makeTree(page, (id) => `[wpem_menu parent="${id}" depth="1" class="e2e-menu"]`);
    await openManager(page, `resource/${t.a.id}`);
    await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
    const show = page.locator('#wpem-show-in-menu');
    await expect(show).toBeChecked();
    await expect(treeNode(page, `${t.base} 子A`).locator('.wpem-node__flag--nomenu')).toHaveCount(0);
    await show.uncheck();
    await page.locator('#wpem-menu-title').fill('短い名前');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    // 本体と同じ、コアの REST API（/wp/v2/pages/{id}）の meta で保存される
    const [request] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && new RegExp(`wp(/|%2F)v2(/|%2F)pages(/|%2F)${t.a.id}\\b`).test(r.url())),
      page.locator('.wpem-btn--primary', { hasText: '更新' }).click(),
    ]);
    expect(request.postDataJSON().meta).toEqual({ _wpem_hide_in_menu: true, _wpem_menu_title: '短い名前' });
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    const saved = await rest(page, { path: `/wp/v2/pages/${t.a.id}?context=edit` });
    expect(saved.meta._wpem_hide_in_menu).toBe(true);
    expect(saved.meta._wpem_menu_title).toBe('短い名前');
    // ツリーに「メニューに表示しない」の印
    const flag = treeNode(page, `${t.base} 子A`).locator('.wpem-node__flag--nomenu');
    await expect(flag).toHaveCount(1);
    await expect(flag).toHaveAttribute('title', 'メニューに表示しない');
    await expect(treeNode(page, `${t.base} 子B`).locator('.wpem-node__flag--nomenu')).toHaveCount(0);
    // 公開ページのメニューから消える
    const front = await view(t.host.link);
    expect(await texts(front.locator('ul.e2e-menu a'))).toEqual([`${t.base} 子B`, `${t.base} 子C`]);

    // 開き直しても残っている。戻すと印が消え、メニューでの表示名で出る
    await openManager(page, `resource/${t.a.id}`);
    await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
    await expect(page.locator('#wpem-show-in-menu')).not.toBeChecked();
    await expect(page.locator('#wpem-menu-title')).toHaveValue('短い名前');
    await page.locator('#wpem-show-in-menu').check();
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    await expect(treeNode(page, `${t.base} 子A`).locator('.wpem-node__flag--nomenu')).toHaveCount(0);
    await front.reload();
    expect(await texts(front.locator('ul.e2e-menu a'))).toEqual(['短い名前', `${t.base} 子B`, `${t.base} 子C`]);
    await front.close();
  });

  test('メニューの設定は編集できる人だけが変えられ、custom-fields に対応しない投稿タイプでも保存できる', async ({ page, browser }) => {
    const base = unique('Menu');
    const p = await make(page, `${base} 親`);
    // 寄稿者は、他人のページのメタを変えられない
    const ctx = await browser.newContext({ storageState: 'test-results/.auth/contributor.json' });
    try {
      const other = await ctx.newPage();
      await other.goto('/wp-admin/admin.php?page=wp-evo-manager');
      await expect(other.locator('.wpem-shell')).toBeVisible();
      const error = await other.evaluate((id) => window.wp.apiFetch({ path: `/wp/v2/pages/${id}`, method: 'POST', data: { meta: { _wpem_hide_in_menu: true } } }).then(() => null, (e) => e.code), p.id);
      expect(error).toBeTruthy();
    } finally {
      await ctx.close();
    }
    expect((await rest(page, { path: `/wp/v2/pages/${p.id}?context=edit` })).meta._wpem_hide_in_menu).toBe(false);

    // マニュアル（階層型のカスタム投稿タイプ。custom-fields に対応しない）: meta の代わりに wpem_menu の項目で読み書きする
    const list = await rest(page, { path: '/wp/v2/manual?slug=settings&context=edit' });
    expect(list.length).toBe(1);
    const manual = list[0];
    expect(manual.meta).toBeUndefined();
    expect(manual.wpem_menu).toEqual({ hide: false, title: '' });
    try {
      await openManager(page, `resource/${manual.id}`);
      await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
      await page.locator('#wpem-show-in-menu').uncheck();
      await page.locator('#wpem-menu-title').fill('設定');
      await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
      await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
      expect((await rest(page, { path: `/wp/v2/manual/${manual.id}?context=edit` })).wpem_menu).toEqual({ hide: true, title: '設定' });
      await expect(treeNode(page, manual.title.raw).locator('.wpem-node__flag--nomenu')).toHaveCount(1);
    } finally {
      await rest(page, { path: `/wp/v2/manual/${manual.id}`, method: 'POST', data: { wpem_menu: { hide: false, title: '' } } });
    }
    expect((await rest(page, { path: `/wp/v2/manual/${manual.id}?context=edit` })).wpem_menu).toEqual({ hide: false, title: '' });
  });

  test('部品の一覧に使い方が出て、本文エディタからは属性を選んで挿入できる', async ({ page }) => {
    await openManager(page, 'elements/shortcodes');
    const group = page.locator('.wpem-elements__group', { hasText: 'ツリーからのメニュー・一覧' });
    await expect(group).toBeVisible();
    const row = page.locator('.wpem-elements tr', { has: page.locator('.wpem-elements__code', { hasText: /^\[wpem_menu\]$/ }) });
    await expect(row).toContainText('Wayfinder');
    await row.locator('.wpem-btn', { hasText: '使い方' }).click();
    const docs = page.locator('.wpem-elements__docs');
    await expect(docs.locator('.wpem-elements__attrs tbody tr', { hasText: 'include_parent' })).toBeVisible();
    await expect(docs.locator('.wpem-elements__examples li')).toHaveCount(3);
    await expect(docs.locator('.wpem-elements__examples code').nth(1)).toHaveText('[wpem_menu parent="current" depth="1"]');
    await expect(docs.locator('.wpem-elements__examples .wpem-btn', { hasText: 'コピー' })).toHaveCount(3);
    await expect(page.locator('.wpem-elements__code', { hasText: /^\[wpem_list\]$/ })).toBeVisible();

    // 本文エディタ: 「部品を挿入」→ [wpem_menu] → 起点をツリーから選び、深さを指定して挿入
    const aboutId = await pageIdBySlug(page, 'about');
    await openManager(page, 'new/page');
    await page.locator('#wpem-title').fill(unique('Menu'));
    await page.locator('.wpem-editor-switch label', { hasText: 'HTML 直接編集' }).click();
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toBeVisible();
    await page.locator('.wpem-btn', { hasText: '部品を挿入' }).click();
    await page.locator('.wpem-modal .wpem-tab', { hasText: 'ショートコード' }).click();
    await page.locator('.wpem-picker__item', { hasText: '[wpem_menu]' }).click();
    const form = page.locator('.wpem-picker-form');
    await expect(form.locator('.wpem-picker-form__code')).toHaveText('[wpem_menu]');
    await form.locator('#wpem-ts-depth').fill('3');
    await form.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
    // 選んでいる間は、ツリーを押せるようにフォームが隠れる
    await expect(page.locator('.wpem-modal')).toHaveCount(0);
    await treeNode(page, '会社案内').locator('.wpem-node__label').click();
    await expect(form.locator('#wpem-ts-parent')).toHaveValue(String(aboutId));
    await expect(form.locator('.wpem-picker-form__code')).toHaveText(`[wpem_menu parent="${aboutId}" depth="3"]`);
    await form.locator('.wpem-btn--primary', { hasText: '挿入' }).click();
    await expect(page.locator('.wpem-modal')).toHaveCount(0);
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toContainText(`[wpem_menu parent="${aboutId}" depth="3"]`);

    // [wpem_list]: 種類と件数
    await page.locator('.wpem-btn', { hasText: '部品を挿入' }).click();
    await page.locator('.wpem-modal .wpem-tab', { hasText: 'ショートコード' }).click();
    await page.locator('.wpem-picker__item', { hasText: '[wpem_list]' }).click();
    await expect(form.locator('.wpem-picker-form__code')).toHaveText('[wpem_list type="post" limit="5"]');
    await form.locator('#wpem-ts-type').selectOption('page');
    await form.locator('#wpem-ts-parent').selectOption('current');
    await form.locator('#wpem-ts-limit').fill('8');
    await expect(form.locator('.wpem-picker-form__code')).toHaveText('[wpem_list type="page" parent="current" limit="8"]');
    await form.locator('.wpem-btn', { hasText: '戻る' }).click();
    await expect(page.locator('.wpem-picker__list')).toBeVisible();
  });
});
