// リソースツリー: 表示・状態の区別・ドラッグ＆ドロップ・右クリックメニュー
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, createPage, deletePages, treeNode, ensurePagesExpanded, unique, resourceIdFromUrl, getPage, saveSettings, holdRequests, toast, wpPhp, authFile, waitForNothingToHappen } from './helpers.mjs';

test.describe('リソースツリー', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('投稿タイプごとのルートと、固定ページの親子関係・状態を表示する', async ({ page }) => {
    await openManager(page);
    const roots = page.locator('.wpem-tree__root > .wpem-node--root .wpem-node__title');
    await expect(roots).toContainText(['固定ページ', 'ブログ', 'マニュアル', '製品']);
    await ensurePagesExpanded(page);
    // 状態ごとのクラス
    await expect(treeNode(page, '社内向け資料')).toHaveClass(/is-private/);
    await expect(treeNode(page, 'キャンペーン（予約）')).toHaveClass(/is-future/);
    // 子の展開（遅延読み込み）
    const about = treeNode(page, '会社案内');
    await about.locator('.wpem-node__toggle').click();
    await expect(treeNode(page, 'アクセス')).toHaveClass(/is-draft/);
    await expect(treeNode(page, '代表挨拶')).toBeVisible();
  });

  test('ブログ（仮想ノード）をクリックすると投稿一覧を表示する', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-node--root', { hasText: 'ブログ' }).locator('.wpem-node__label').click();
    await expect(page).toHaveURL(/#\/list\/post/);
    await expect(page.locator('.wpem-screen-title')).toContainText('ブログ 一覧');
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
  });

  test('非階層型のカスタム投稿タイプは展開で一覧、階層型はツリーで表示する', async ({ page }) => {
    await openManager(page);
    const product = page.locator('.wpem-tree__root', { hasText: '製品' }).first();
    if ((await product.getAttribute('aria-expanded')) !== 'true') await product.locator('.wpem-node--root .wpem-node__toggle').click();
    await expect(treeNode(page, 'ルーター A100')).toBeVisible();
    const manual = page.locator('.wpem-tree__root', { hasText: 'マニュアル' }).first();
    if ((await manual.getAttribute('aria-expanded')) !== 'true') await manual.locator('.wpem-node--root .wpem-node__toggle').click();
    await treeNode(page, 'はじめに').locator('.wpem-node__toggle').click();
    await expect(treeNode(page, 'インストール')).toBeVisible();
  });

  test('ドラッグ＆ドロップで親を変更し、前後に並び替えられる', async ({ page }) => {
    await openManager(page);
    const a = unique('DnD-A');
    const b = unique('DnD-B');
    const pa = await createPage(page, a, { menu_order: 90 });
    const pb = await createPage(page, b, { menu_order: 91 });
    created.push(pa.id, pb.id);
    await page.reload();
    await ensurePagesExpanded(page);

    // A を B の中央にドロップ → B の子になる
    await treeNode(page, a).dragTo(treeNode(page, b));
    await expect(toast(page, '移動しました').first()).toBeVisible();
    await expect.poll(async () => (await getPage(page, pa.id)).parent).toBe(pb.id);
    await expect(treeNode(page, b)).toHaveAttribute('data-node-id', String(pb.id));

    // ツリーの再読み込みが終わってから次の操作をする（A は B の子として表示される）
    await expect(page.locator('.wpem-tree__loading')).toHaveCount(0);
    await expect(page.locator(`.wpem-tree__group [data-node-id="${pa.id}"]`)).toBeVisible();
    // A を B の上端にドロップ → B の前（ルート直下）へ
    await treeNode(page, a).dragTo(treeNode(page, b), { targetPosition: { x: 60, y: 2 } });
    await expect.poll(async () => (await getPage(page, pa.id)).parent).toBe(0);
    const [ra, rb] = await Promise.all([getPage(page, pa.id), getPage(page, pb.id)]);
    expect(ra.menu_order).toBeLessThan(rb.menu_order);
  });

  test('自分の子孫の下には移動できない', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Cycle-P'));
    const c = await createPage(page, unique('Cycle-C'), { parent: p.id });
    created.push(c.id, p.id);
    const err = await restError(page, { path: '/wpem/v1/tree/move', method: 'POST', data: { id: p.id, target: c.id, position: 'inside' } });
    expect(err.code).toBe('wpem_cycle');
  });

  test('右クリックメニューから複製・ゴミ箱・復元・完全削除ができる', async ({ page }) => {
    await openManager(page);
    const title = unique('Ctx');
    const p = await createPage(page, title);
    created.push(p.id);
    await page.reload();
    await ensurePagesExpanded(page);

    // 複製
    await treeNode(page, title).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: /^複製$/ }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    await expect(page.locator('#wpem-title')).toHaveValue(`${title}（コピー）`);
    const copyId = resourceIdFromUrl(page);
    created.push(copyId);
    await expect(treeNode(page, `${title}（コピー）`)).toHaveClass(/is-draft/);

    // ゴミ箱へ
    await treeNode(page, title).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱へ移動' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(treeNode(page, title)).toHaveCount(0);

    // ゴミ箱を表示 → 取り消し線で表示
    await page.locator('.wpem-tree-btn[title="ゴミ箱の中身を表示"]').click();
    await expect(treeNode(page, title)).toHaveClass(/is-trash/);

    // 復元（元の状態＝公開に戻る）
    await treeNode(page, title).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱から復元' }).click();
    await expect(treeNode(page, title)).toHaveClass(/is-publish/);
    expect((await getPage(page, p.id)).status).toBe('publish');

    // 完全削除
    await rest(page, { path: `/wp/v2/pages/${copyId}`, method: 'DELETE' });
    await page.locator('.wpem-tree-btn[title="ツリーを再読み込み"]').click();
    await expect(treeNode(page, `${title}（コピー）`)).toHaveClass(/is-trash/);
    await treeNode(page, `${title}（コピー）`).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: '完全に削除' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(treeNode(page, `${title}（コピー）`)).toHaveCount(0);
  });

  test('検索ボックスでタイトル・ID からリソースを探せる', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-tree-search input').fill('沿革');
    await expect(page.locator('.wpem-tree--results .wpem-node__title')).toContainText(['沿革']);
    await page.locator('.wpem-tree--results .wpem-node__label').first().click();
    await expect(page.locator('#wpem-title')).toHaveValue('沿革');
  });

  test('検索ボックスはスラッグ（日本語のスラッグも）でも探し、本文の一致には重ねて出さない', async ({ page }) => {
    await openManager(page);
    const word = unique('Slug').toLowerCase();
    const ascii = await createPage(page, unique('SlugTitle'), { slug: `${word}-page`, content: `<p>${word}</p>` });
    const ja = await createPage(page, unique('JaSlug'), { slug: `${word}-日本語スラッグ` });
    created.push(ascii.id, ja.id);
    const input = page.locator('.wpem-tree-search input');
    const results = page.locator('.wpem-tree--results');
    await input.fill(word);
    await expect(page.locator('.wpem-tree-search__status')).toHaveText('タイトル・スラッグが一致: 2 件。');
    // 本文にも言葉があるものも、スラッグの一致として 1 回だけ出す
    await expect(results.locator('li[role=treeitem]')).toHaveCount(2);
    await expect(results.locator('.wpem-tree__match-heading')).toHaveCount(0);

    // 日本語のスラッグ（URL の形で保存されている）も、日本語のまま探せる
    await input.fill('日本語スラッグ');
    await expect(results.locator('li[role=treeitem] .wpem-node__title')).toContainText([ja.title.raw]);

    // 「-語」の除外（「,」「+」で区切ったものも、標準の検索と同じく除外）は、スラッグの一致でもすり抜けない
    const ng = unique('Ng').toLowerCase();
    const excluded = await createPage(page, unique('ExclSlug'), { slug: `${word}-${ng}`, content: `<p>${ng}</p>` });
    created.push(excluded.id);
    const ids = async (q) => (await rest(page, { path: `/wpem/v1/tree/search?q=${encodeURIComponent(q)}&scope=title` })).nodes.map((n) => n.id);
    expect(await ids(`${word}-${ng}`)).toContain(excluded.id);
    expect(await ids(`${word},-${ng}`)).not.toContain(excluded.id);
    expect(await ids(`${word}+-${ng}`)).not.toContain(excluded.id);
  });

  test('検索ボックスで ↓ を押すと先頭の項目へ移り、先頭の項目で ↑ を押すと検索ボックスへ戻る', async ({ page }) => {
    await openManager(page);
    const input = page.locator('.wpem-tree-search input');
    // 検索していないときは、ツリーの先頭の項目へ
    await input.focus();
    await input.press('ArrowDown');
    await expect(page.locator('.wpem-tree li[role=treeitem]').first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(input).toBeFocused();

    // 検索しているときは、検索結果の先頭の項目へ
    await input.fill('沿革');
    const first = page.locator('.wpem-tree--results li[role=treeitem]').first();
    await expect(first).toContainText('沿革');
    // 日本語の変換中の ↓ は変換の候補を選ぶキーなので、検索ボックスから移らない
    await input.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true });
    await expect(input).toBeFocused();
    await input.press('ArrowDown');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(input).toBeFocused();
  });

  test('検索は 30 件を超えると件数を知らせ、タイトルの一致の続き・本文の一致を出し、一覧の検索へつなぐ', async ({ page }) => {
    test.setTimeout(150_000);
    await openManager(page);
    const tok = unique('SearchMany');
    // タイトルが完全に一致するもの（いちばん古い）、タイトルに含むもの 31 件、本文にだけ含むもの 1 件
    const exact = await createPage(page, tok);
    created.push(exact.id);
    for (let i = 1; i <= 31; i++) {
      created.push((await createPage(page, `${tok} ${i}`)).id);
    }
    const body = await createPage(page, unique('BodyOnly'), { content: `<p>本文に ${tok} を含む</p>` });
    created.push(body.id);

    await page.locator('.wpem-tree-search input').fill(tok);
    const results = page.locator('.wpem-tree--results');
    const items = results.locator('li[role=treeitem]');
    const status = page.locator('.wpem-tree-search__status');
    await expect(status).toHaveText('タイトル・スラッグが一致: 32 件。');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(items).toHaveCount(30);
    // 完全一致が先頭（新しい順より優先）
    await expect(items.first().locator('.wpem-node__title')).toHaveText(tok);
    // 続きの件数が分からない間は aria-setsize="-1"
    await expect(items.first()).toHaveAttribute('aria-setsize', '-1');
    await expect(results.locator('.wpem-tree__match-heading')).toHaveCount(0);
    const more = results.locator('.wpem-tree__more');
    await expect(more).toHaveText('さらに表示（タイトルの一致 残り 2 件）');
    const listLink = results.locator('.wpem-tree__list-link');
    await expect(listLink).toHaveText(['一覧で固定ページを検索']);

    // 続き: タイトルの残り 2 件のあとに、本文にだけ一致するものを見出しの下に続ける
    await more.click();
    await expect(items).toHaveCount(33);
    await expect(results.locator('.wpem-tree__match-heading')).toHaveText('本文に一致');
    await expect(items.last().locator('.wpem-node__title')).toHaveText(body.title.raw);
    await expect(more).toHaveCount(0);
    await expect(items.first()).toHaveAttribute('aria-setsize', '33');
    await expect(status).toHaveText('タイトル・スラッグが一致: 32 件。');

    // キーボード: 検索欄から Tab で結果へ入り、End で最後（本文の一致）へ移り、Enter で開く
    await page.locator('.wpem-tree-search input').focus();
    await page.keyboard.press('Tab');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#wpem-title')).toHaveValue(body.title.raw);

    // 一覧の検索へ（条件を保つ）
    await page.locator('.wpem-tree-search input').fill('');
    await page.locator('.wpem-tree-search input').fill(tok);
    await expect(items).toHaveCount(30);
    await listLink.click();
    await expect(page).toHaveURL(/#\/list\/page\?.*s=SearchMany/);
    await expect(page.locator('.wpem-search input[type=search]')).toHaveValue(tok);
  });

  test('検索でタイトルに一致しないときは、本文の一致を出す。どこにもなければ該当なし', async ({ page }) => {
    await openManager(page);
    const tok = unique('BodyWord');
    const p = await createPage(page, unique('Plain'), { content: `<p>${tok}</p>` });
    created.push(p.id);
    const input = page.locator('.wpem-tree-search input');
    const results = page.locator('.wpem-tree--results');
    const status = page.locator('.wpem-tree-search__status');
    await input.fill(tok);
    await expect(results.locator('li[role=treeitem] .wpem-node__title')).toHaveText([p.title.raw]);
    await expect(results.locator('.wpem-tree__match-heading')).toHaveText('本文に一致');
    await expect(status).toHaveText('タイトル・スラッグが一致するものはありません。');
    await expect(results.locator('.wpem-tree__more')).toHaveCount(0);

    await input.fill(`${tok}-none`);
    await expect(results.locator('.wpem-tree__empty')).toHaveText('該当なし');
    await expect(status).toHaveText('該当なし。');
    await expect(results.locator('li[role=treeitem]')).toHaveCount(0);

    // ID で探す
    await input.fill(String(p.id));
    await expect(results.locator('li[role=treeitem] .wpem-node__title')).toHaveText([p.title.raw]);
    await expect(status).toHaveText('ID が一致しました。');

    // 検索をやめると、件数の領域は空になり（読み上げのために残す）、場所を取らない
    await input.fill('');
    await expect(results).toHaveCount(0);
    await expect(status).toHaveText('');
    expect((await status.boundingBox()).height).toBe(0);
  });

  test('検索の「-語」は、標準の検索と同じくタイトル・本文のどこにあっても除く', async ({ page }) => {
    await openManager(page);
    const tok = unique('Excl');
    const ng = unique('Ng').toLowerCase();
    // タイトルに語があり、本文に除外語がある → 標準の検索では除かれる
    const bodyNg = await createPage(page, `${tok} body-ng`, { content: `<p>${ng}</p>` });
    // タイトルに除外語がある → 除く
    const titleNg = await createPage(page, `${tok} ${ng}`);
    // タイトルに語があり、除外語はない → タイトルの一致
    const ok = await createPage(page, `${tok} ok`);
    // 本文にだけ語があり、除外語はない → 本文の一致
    const bodyOk = await createPage(page, unique('Plain'), { content: `<p>${tok}</p>` });
    created.push(bodyNg.id, titleNg.id, ok.id, bodyOk.id);

    const q = `${tok} -${ng}`;
    // REST: タイトルの一致の件数にも、本文の一致にも、除外したものは入らない
    const title = await rest(page, { path: `/wpem/v1/tree/search?q=${encodeURIComponent(q)}&scope=title` });
    expect(title.total).toBe(1);
    expect(title.nodes.map((n) => n.id)).toEqual([ok.id]);
    const body = await rest(page, { path: `/wpem/v1/tree/search?q=${encodeURIComponent(q)}&scope=body` });
    expect(body.nodes.map((n) => n.id)).toEqual([bodyOk.id]);
    // 標準の検索（コアの REST）と同じ集合
    const core = await rest(page, { path: `/wp/v2/pages?search=${encodeURIComponent(q)}&status=publish&per_page=20&_fields=id` });
    expect(core.map((x) => x.id).sort()).toEqual([ok.id, bodyOk.id].sort());

    // 画面
    await page.locator('.wpem-tree-search input').fill(q);
    const results = page.locator('.wpem-tree--results');
    await expect(results.locator('li[role=treeitem] .wpem-node__title')).toHaveText([ok.title.raw, bodyOk.title.raw]);
    await expect(page.locator('.wpem-tree-search__status')).toHaveText('タイトル・スラッグが一致: 1 件。');
  });
});

test.describe('移動の「元に戻す」と複製の整合性', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });
  const move = (page, data) => rest(page, { path: '/wpem/v1/tree/move', method: 'POST', data });
  const orderOf = async (page, parent) => (await rest(page, { path: `/wp/v2/pages?parent=${parent}&orderby=menu_order&order=asc&per_page=20&status=publish,draft&context=edit` })).map((p) => p.id);

  test('「元に戻す」は表示順ではなく保存順の元の位置に戻す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    const q = await createPage(page, unique('Parent'));
    created.push(p.id, q.id);
    // 保存順は A → B → C。タイトル順だと B（あ…）が先になる
    const a = await createPage(page, `${unique('DnD')} う`, { parent: p.id, menu_order: 0 });
    const b = await createPage(page, `${unique('DnD')} あ`, { parent: p.id, menu_order: 1 });
    const c = await createPage(page, `${unique('DnD')} い`, { parent: p.id, menu_order: 2 });
    created.push(a.id, b.id, c.id);
    const r = await move(page, { id: b.id, target: q.id, position: 'inside' });
    expect(r.undo).toEqual({ target: c.id, position: 'before', expect_parent: p.id });
    await move(page, { id: b.id, ...r.undo });
    expect(await orderOf(page, p.id)).toEqual([a.id, b.id, c.id]);
  });

  test('その後の操作で元の場所が変わっていたら、関係のない枝に動かさず断る', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    const q = await createPage(page, unique('Parent'));
    const rr = await createPage(page, unique('Parent'));
    created.push(p.id, q.id, rr.id);
    const a = await createPage(page, unique('DnD-A'), { parent: p.id, menu_order: 0 });
    const b = await createPage(page, unique('DnD-B'), { parent: p.id, menu_order: 1 });
    created.push(a.id, b.id);
    const first = await move(page, { id: a.id, target: q.id, position: 'inside' }); // 戻し先は「B の前」
    await move(page, { id: b.id, target: rr.id, position: 'inside' }); // B は別の親へ
    const err = await restError(page, { path: '/wpem/v1/tree/move', method: 'POST', data: { id: a.id, ...first.undo } });
    expect(err.code).toBe('wpem_conflict');
    // A は R へ移らず、Q に残る
    expect((await getPage(page, a.id)).parent).toBe(q.id);
  });

  // 並び順を間隔のある値で持つ設定（既定はオフ）をオンにして fn を実行し、オフに戻す
  const withSparse = async (page, fn) => {
    await saveSettings(page, { wpem_sparse_order: true });
    try {
      await fn();
    } finally {
      await saveSettings(page, { wpem_sparse_order: false });
    }
  };

  test('間隔のある値の設定では、動かしたものだけに前後の間の値を入れ、標準の画面で入れた値や同じ値の兄弟とも並びを崩さない', async ({ page }) => {
    await openManager(page);
    await withSparse(page, () => sparseTies(page));
  });

  const sparseTies = async (page) => {
    const p = await createPage(page, unique('Parent'));
    created.push(p.id);
    const base = unique('Ord');
    // 標準の画面の「順序」で入れたような値: 同じ値（タイトル順）と、まばらな値
    const a = await createPage(page, `${base} a`, { parent: p.id, menu_order: 0 });
    const b = await createPage(page, `${base} b`, { parent: p.id, menu_order: 0 });
    const c = await createPage(page, `${base} c`, { parent: p.id, menu_order: 7 });
    const d = await createPage(page, `${base} d`, { parent: p.id, menu_order: 100 });
    created.push(a.id, b.id, c.id, d.id);
    const orders = async () => Object.fromEntries((await rest(page, { path: `/wp/v2/pages?parent=${p.id}&per_page=20&status=publish,draft&context=edit&_fields=id,menu_order` })).map((x) => [x.id, x.menu_order]));

    // D を C の前へ: C（7）と D の間ではなく、B（0）と C（7）の間の値を D だけに入れる
    let r = await move(page, { id: d.id, target: c.id, position: 'before' });
    expect(r.changed).toEqual([d.id]);
    expect(await orderOf(page, p.id)).toEqual([a.id, b.id, d.id, c.id]);
    expect(await orders()).toEqual({ [a.id]: 0, [b.id]: 0, [d.id]: 3, [c.id]: 7 });

    // A を B の後ろへ: 同じ値（0）の兄弟の間なので、A に B と D の間の値を入れる
    r = await move(page, { id: a.id, target: b.id, position: 'after' });
    expect(r.changed).toEqual([a.id]);
    expect(await orderOf(page, p.id)).toEqual([b.id, a.id, d.id, c.id]);

    // 「元に戻す」で元の位置（B の前）へ
    await move(page, { id: a.id, ...r.undo });
    expect(await orderOf(page, p.id)).toEqual([a.id, b.id, d.id, c.id]);
  };

  test('既定（0,1,2… の並び順）では、移動で兄弟を振り直し、新規作成は 0・親の変更は値のまま・複製は元の値 + 1', async ({ page }) => {
    await openManager(page);
    await placement(page, false);
  });

  test('間隔のある値の設定では、新規作成（親を選んで保存）と親の変更は兄弟の末尾、複製は元のすぐ後ろに並ぶ', async ({ page }) => {
    await openManager(page);
    await withSparse(page, () => placement(page, true));
  });

  test('間隔のある値の設定で、兄弟に上限に近い値があっても、新規作成は兄弟を振り直して末尾に置く', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    created.push(p.id);
    const x = await createPage(page, unique('Max'), { parent: p.id, menu_order: 2147483647 });
    const y = await createPage(page, unique('Max'), { parent: p.id, menu_order: 5 });
    created.push(x.id, y.id);
    await withSparse(page, async () => {
      // 編集画面の新規作成と同じ要求（「順序」を送らず wpem_order=last）
      const n = await rest(page, { path: '/wp/v2/pages', method: 'POST', data: { title: unique('Max'), parent: p.id, status: 'draft', wpem_order: 'last' } });
      created.push(n.id);
      expect(n.menu_order).toBe(30);
      expect((await getPage(page, y.id)).menu_order).toBe(10);
      expect((await getPage(page, x.id)).menu_order).toBe(20);
      const nodes = (await rest(page, { path: `/wpem/v1/tree/children?post_type=page&parent=${p.id}` })).nodes.map((v) => v.id);
      expect(nodes).toEqual([y.id, x.id, n.id]);
    });
  });

  test('間隔のある値の設定で、複製を元の後ろに並べられなかったときは、複製を残して理由を返す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    created.push(p.id);
    // 0, 1 と詰まった並び順: 複製（元の値 + 1）を元の後ろに並べるには兄弟の振り直し（書き込み）が要る
    const a = await createPage(page, unique('DupFail'), { parent: p.id, menu_order: 0 });
    const b = await createPage(page, unique('DupFail'), { parent: p.id, menu_order: 1 });
    created.push(a.id, b.id);
    // 並び順のまとめての書き込みだけを失敗させて、REST の複製を呼ぶ
    const out = JSON.parse(
      wpPhp(`
        global $wpdb;
        $wpdb->hide_errors();
        update_option( 'wpem_sparse_order', 1 );
        wp_set_current_user( 1 );
        add_filter( 'query', function ( $q ) { return false !== strpos( $q, 'SET menu_order = CASE' ) ? 'SELECT wpem_e2e_fail FROM wpem_e2e_nowhere' : $q; } );
        $req = new WP_REST_Request( 'POST', '/wpem/v1/tree/duplicate' );
        $req->set_body_params( array( 'id' => ${a.id} ) );
        $r = rest_do_request( $req );
        update_option( 'wpem_sparse_order', 0 );
        echo wp_json_encode( array( 'status' => $r->get_status(), 'data' => $r->get_data() ) );
      `)
    );
    expect(out.status).toBe(200);
    expect(out.data.id).toBeGreaterThan(0);
    created.push(out.data.id);
    expect(out.data.partial).toBe(false);
    expect(out.data.order_error).toBeTruthy();
    // 複製は作られている（並び順は元の値 + 1 のまま）
    expect((await getPage(page, out.data.id)).menu_order).toBe(1);
  });

  test('間隔のある値の設定で、保存の応答を待つ間に入力しても、サーバーが決めた並び順を取り込む', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    const q = await createPage(page, unique('Parent'));
    created.push(p.id, q.id);
    const b = await createPage(page, unique('Late'), { parent: p.id, menu_order: 0 });
    const k = await createPage(page, unique('Late'), { parent: q.id, menu_order: 50 });
    created.push(b.id, k.id);
    await withSparse(page, async () => {
      await openManager(page, `resource/${b.id}`);
      await ensurePagesExpanded(page);
      const attrs = page.locator('.wpem-collapsible__head', { hasText: 'ページ属性' });
      if ((await attrs.getAttribute('aria-expanded')) !== 'true') await attrs.click();
      await page.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
      await treeNode(page, q.title.raw).locator('.wpem-node__label').click();
      // 保存の通信を止めておき、その間にタイトルを変える
      const hold = await holdRequests(page, `**/wp/v2/pages/${b.id}**`);
      await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
      await hold.posted;
      await page.locator('#wpem-title').fill(`${b.title.raw} B`);
      hold.release();
      await expect(toast(page, 'まだ保存されていません')).toBeVisible();
      await page.unroute(`**/wp/v2/pages/${b.id}**`);
      // 入力したタイトルは残し、並び順は保存後の値（新しい親の子の末尾）にする
      await expect(page.locator('#wpem-order')).toHaveValue('60');
      await expect(page.locator('#wpem-title')).toHaveValue(`${b.title.raw} B`);
      // もう一度保存しても、並び順を送り返して先頭へ戻さない
      await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
      await expect(page.locator('.wpem-dirty')).toHaveCount(0);
      await expect.poll(async () => (await getPage(page, b.id)).title.raw).toBe(`${b.title.raw} B`);
      const saved = await getPage(page, b.id);
      expect([saved.parent, saved.menu_order]).toEqual([q.id, 60]);
    });
  });

  const placement = async (page, sparse) => {
    // ツリーの並び（menu_order、同じならタイトル順。コアの REST の orderby=menu_order は同じ値の順を決めない）
    const treeOrder = async (parent) => (await rest(page, { path: `/wpem/v1/tree/children?post_type=page&parent=${parent}` })).nodes.map((x) => x.id);
    const p = await createPage(page, unique('Parent'));
    const q = await createPage(page, unique('Parent'));
    created.push(p.id, q.id);
    const base = unique('New');
    // 0, 1 と詰まった既存の並び順（タイトルは並びと逆）
    const a = await createPage(page, `${base} z`, { parent: p.id, menu_order: 0 });
    const b = await createPage(page, `${base} y`, { parent: p.id, menu_order: 1 });
    created.push(a.id, b.id);

    // 編集画面で、親を指定して新規作成する（「順序」は 0 のまま）
    await openManager(page, `new/page?parent=${p.id}`);
    const title = `${base} a`;
    await page.locator('#wpem-title').fill(title);
    await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
    await expect(page).toHaveURL(/#\/resource\/\d+/);
    const n = resourceIdFromUrl(page);
    created.push(n);
    // 既定は 0（同じ値の兄弟とはタイトル順）、間隔のある値では末尾（いちばん大きい値 + 10）
    expect((await getPage(page, n)).menu_order).toBe(sparse ? 11 : 0);
    expect(await treeOrder(p.id)).toEqual(sparse ? [a.id, b.id, n] : [n, a.id, b.id]);

    // 複製: 既定は元の値 + 1（次の兄弟と同じ値になり、タイトル順で後ろへ）。間隔のある値では元のすぐ後ろ
    const dup = await rest(page, { path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: a.id } });
    created.push(dup.id);
    expect((await getPage(page, dup.id)).menu_order).toBe(sparse ? 20 : 1);
    expect(await treeOrder(p.id)).toEqual(sparse ? [a.id, dup.id, b.id, n] : [n, a.id, b.id, dup.id]);

    if (!sparse) {
      // 移動では、兄弟を 0,1,2… に振り直す（B を先頭へ）
      const r = await move(page, { id: b.id, target: n, position: 'before' });
      expect(r.changed.length).toBe(4);
      expect(await treeOrder(p.id)).toEqual([b.id, n, a.id, dup.id]);
      const values = await rest(page, { path: `/wp/v2/pages?parent=${p.id}&orderby=menu_order&order=asc&per_page=20&status=publish,draft&context=edit&_fields=id,menu_order` });
      expect(values.map((x) => x.menu_order)).toEqual([0, 1, 2, 3]);
    }

    // 編集画面で親を変えて保存すると、新しい親の子の末尾へ
    const k = await createPage(page, unique('New'), { parent: q.id, menu_order: 50 });
    created.push(k.id);
    await openManager(page, `resource/${b.id}`);
    await ensurePagesExpanded(page);
    const attrs = page.locator('.wpem-collapsible__head', { hasText: 'ページ属性' });
    if ((await attrs.getAttribute('aria-expanded')) !== 'true') await attrs.click();
    await page.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
    await treeNode(page, q.title.raw).locator('.wpem-node__label').click();
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(toast(page, '保存しました').first()).toBeVisible();
    const moved = await getPage(page, b.id);
    // 既定は値のまま（ここでは 0）、間隔のある値では新しい親の子の末尾
    expect([moved.parent, moved.menu_order]).toEqual([q.id, sparse ? 60 : 0]);
  };

  test('子ページを含む複製は、一部だけ失敗したかどうかを返す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    const child = await createPage(page, unique('Child'), { parent: p.id });
    created.push(p.id, child.id);
    const r = await rest(page, { path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: p.id, children: true } });
    const copies = await rest(page, { path: `/wp/v2/pages?parent=${r.id}&status=draft&context=edit` });
    created.push(r.id, ...copies.map((x) => x.id));
    expect(r.partial).toBe(false);
    expect(r.failed).toEqual([]);
    expect(r.skipped_hidden).toBe(0);
    expect(copies).toHaveLength(1);
  });
});

test.describe('ツリーの開閉（既定は開きっぱなしにしない。「自動開閉」で切り替え）', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });
  const item = (page, title) => page.locator('.wpem-tree li[role=treeitem]', { has: page.locator('> .wpem-node .wpem-node__title', { hasText: new RegExp(`^${title}$`) }) }).first();

  test('別のノードを開くと、その祖先以外で開いていた枝を閉じる', async ({ page }) => {
    await openManager(page);
    await ensurePagesExpanded(page);
    await item(page, '会社案内').locator('> .wpem-node .wpem-node__toggle').click();
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'true');
    await item(page, 'サービス').locator('> .wpem-node .wpem-node__toggle').click();
    await expect(item(page, 'サービス')).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'false');
    // 祖先（固定ページの見出し）は開いたまま。閉じた枝の子はアニメーションのあと外れる
    await expect(page.locator('.wpem-tree__root', { hasText: '固定ページ' }).first()).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, '会社案内').locator('.wpem-tree__group')).toHaveCount(0);
  });

  test('標準の編集画面（商品など）の URL を直接開くと、ツリーでその投稿まで開いて選択する', async ({ page }) => {
    await openManager(page);
    const types = await page.evaluate(() => (window.wpemBoot || {}).postTypes || []);
    test.skip(!types.some((t) => t.name === 'product'), 'WooCommerce が入っていない');
    const r = await rest(page, { path: '/wpem/v1/tree/children?post_type=product&parent=0' });
    test.skip(!r.nodes.length, '商品がない');
    const id = r.nodes[r.nodes.length - 1].id;
    const url = encodeURIComponent(`${new URL(page.url()).origin}/wp-admin/post.php?post=${id}&action=edit`);
    await page.goto('about:blank');
    await page.goto(`/wp-admin/admin.php?page=wp-evo-manager#/classic?url=${url}&title=Product`);
    await expect(page.locator(`.wpem-tree [data-node-id="${id}"]`)).toHaveClass(/is-selected/);
    // ほかの枝は閉じている
    await expect(page.locator('.wpem-tree__root', { hasText: '固定ページ' }).first()).toHaveAttribute('aria-expanded', 'false');
  });

  test('標準の編集画面で開いている投稿をツリーでゴミ箱へ移す・完全に削除すると、画面も追従する', async ({ page }) => {
    await openManager(page); // createPage は管理画面の wp.apiFetch を使う
    const title = unique('Classic-sync');
    const p = await createPage(page, title);
    created.push(p.id);
    const node = page.locator(`.wpem-tree [data-node-id="${p.id}"]`);
    const openClassic = async () => {
      const url = encodeURIComponent(`${new URL(page.url()).origin}/wp-admin/post.php?post=${p.id}&action=edit`);
      await page.goto('about:blank');
      await page.goto(`/wp-admin/admin.php?page=wp-evo-manager#/classic?url=${url}&title=Page`);
      await expect(page.locator('.wpem-shell iframe')).toBeVisible();
    };
    await openManager(page);
    await openClassic();
    await expect(node).toHaveClass(/is-selected/);
    // ゴミ箱へ移すと、開き直す（標準の画面のまま古い内容を保存しないように）
    await node.click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱へ移動' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${p.id}$`));
    // 完全に削除すると、一覧へ移る
    await openClassic();
    await page.locator('.wpem-tree-btn[title="ゴミ箱の中身を表示"]').click();
    await expect(node).toHaveClass(/is-selected/);
    await node.click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: '完全に削除' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(page).toHaveURL(/#\/list\/page/);
  });

  test('見出しの右クリックメニューが使える（一覧を表示・新規作成）', async ({ page }) => {
    await openManager(page);
    const root = page.locator('.wpem-tree__root .wpem-node--root', { hasText: '固定ページ' }).first();
    await root.click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: '一覧を表示' }).click();
    await expect(page).toHaveURL(/#\/list\/page/);
    await root.click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: /^新規作成$/ }).click();
    await expect(page).toHaveURL(/#\/new\/page/);
  });

  test('「＋」は、ツリーで選んでいる種類の新規作成を開く', async ({ page }) => {
    await openManager(page);
    const plus = page.locator('.wpem-tree-toolbar .wpem-tree-btn').first();
    await expect(plus).toHaveAttribute('title', '固定ページを新規作成');
    // 見出し「マニュアル」を選ぶと、マニュアルの新規作成になる
    await page.locator('.wpem-tree__root .wpem-node--root', { hasText: 'マニュアル' }).locator('.wpem-node__label').click();
    await expect(page).toHaveURL(/#\/list\/manual/);
    await expect(plus).toHaveAttribute('title', 'マニュアルを新規作成');
    await plus.click();
    await expect(page).toHaveURL(/#\/new\/manual/);
    // 「すべて折りたたむ」は置かない（自動で閉じるため）
    await expect(page.locator('.wpem-tree-toolbar [title="すべて折りたたむ"]')).toHaveCount(0);
  });

  test('「自動開閉」をオフにすると、ノードを開いても右ペインで項目を開いても、ほかの枝を閉じない。再読み込みしても残る', async ({ page }) => {
    await openManager(page);
    const a = await createPage(page, unique('Parent'));
    const b = await createPage(page, unique('Child'), { parent: a.id });
    const c = await createPage(page, unique('Child'), { parent: b.id });
    created.push(c.id, b.id, a.id);
    const button = page.getByRole('button', { name: '自動開閉', exact: true });
    const branch = (id) => page.locator(`.wpem-tree li[role=treeitem]:has(> .wpem-node[data-node-id="${id}"])`);
    const target = page.locator(`.wpem-tree .wpem-node[data-node-id="${c.id}"]`);
    const open = async (title) => {
      await item(page, title).locator('> .wpem-node .wpem-node__toggle').click();
      await expect(item(page, title)).toHaveAttribute('aria-expanded', 'true');
    };

    await page.reload();
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await ensurePagesExpanded(page);
    // 既定はオン: 別の枝を開くと、ほかに開いていた枝は閉じる
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toHaveClass(/is-active/);
    await expect(button).toHaveAttribute('title', '自動開閉: オン（枝を開くと、ほかの枝を閉じる）');
    await open('会社案内');
    await open('サービス');
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'false');

    // オフにすると、別の枝を開いても、開いていた枝は開いたまま
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(button).not.toHaveClass(/is-active/);
    await expect(button).toHaveAttribute('title', '自動開閉: オフ（ほかの枝を閉じずに開いたままにする）');
    await open('会社案内');
    await expect(item(page, 'サービス')).toHaveAttribute('aria-expanded', 'true');
    // キーボードの → で開いても同じ（将来、開く経路が分かれたときに気づけるように）
    await branch(a.id).focus();
    await page.keyboard.press('ArrowRight');
    await expect(branch(a.id)).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, 'サービス')).toHaveAttribute('aria-expanded', 'true');

    // 右ペインで深い階層の項目を開くと、対象までの枝を開き、ほかに開いていた枝も残す
    await expect(target).toHaveCount(0);
    await page.evaluate((id) => {
      window.location.hash = `#/resource/${id}`;
    }, c.id);
    await expect(page.locator('.wpem-screen-title')).toBeVisible();
    await expect(branch(a.id)).toHaveAttribute('aria-expanded', 'true');
    await expect(branch(b.id)).toHaveAttribute('aria-expanded', 'true');
    await expect(target).toBeVisible();
    await expect(target).toHaveClass(/is-selected/);
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, 'サービス')).toHaveAttribute('aria-expanded', 'true');

    // 再読み込みしてもオフのまま（開いている枝も残る）
    // 編集画面は、ページの内容を読み込んだあとでツリーを項目まで開く（reveal）。その reveal がオンに戻したあとに届くと、
    // オンとして働いてほかの枝を閉じてしまう（CI で起きた）。reveal が終わったことを見分けられるよう、再読み込みの前に
    // 対象の親の枝を手で閉じておき（オフなので、ほかの枝は閉じない）、再読み込みのあとでその枝がまた開いて対象が見える
    // （reveal が終わった）のを待ってから進める
    await branch(b.id).locator('> .wpem-node .wpem-node__toggle').click();
    await expect(branch(b.id)).toHaveAttribute('aria-expanded', 'false');
    await expect(target).toHaveCount(0);
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'true');
    await page.reload();
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(branch(b.id)).toHaveAttribute('aria-expanded', 'true');
    await expect(target).toBeVisible();
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, 'サービス')).toHaveAttribute('aria-expanded', 'true');

    // オンに戻すと、また枝を開いたときにほかの枝を閉じる
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await item(page, '会社案内').locator('> .wpem-node .wpem-node__toggle').click();
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'false');
    await open('会社案内');
    await expect(item(page, 'サービス')).toHaveAttribute('aria-expanded', 'false');
    await expect(branch(a.id)).toHaveAttribute('aria-expanded', 'false');
  });

  test('「自動開閉」がオン（既定）なら、右ペインで項目を開くと、対象までの枝だけを開いてほかの枝を閉じる', async ({ page }) => {
    await openManager(page);
    const a = await createPage(page, unique('Parent'));
    const b = await createPage(page, unique('Child'), { parent: a.id });
    created.push(b.id, a.id);
    await page.reload();
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await ensurePagesExpanded(page);
    await item(page, '会社案内').locator('> .wpem-node .wpem-node__toggle').click();
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'true');
    await page.evaluate((id) => {
      window.location.hash = `#/resource/${id}`;
    }, b.id);
    await expect(page.locator(`.wpem-tree .wpem-node[data-node-id="${b.id}"]`)).toHaveClass(/is-selected/);
    await expect(page.locator(`.wpem-tree li[role=treeitem]:has(> .wpem-node[data-node-id="${a.id}"])`)).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, '会社案内')).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('ゴミ箱の帯（ゴミ箱を空にする）', () => {
  // テストの前からゴミ箱にあるもの（手元の環境のデータなど）は消さないよう、テストの間だけゴミ箱の外（仮の状態）へ退避する
  test.beforeEach(() => {
    wpPhp(`global $wpdb; $wpdb->query( "UPDATE {$wpdb->posts} SET post_status = 'wpem_e2e_parked' WHERE post_status = 'trash'" );`);
  });
  const created = [];
  test.afterEach(async ({ page }) => {
    // 消えずに残ったテストのデータを消してから、退避したものをゴミ箱へ戻す
    for (const id of created.splice(0)) {
      await rest(page, { path: `/wp/v2/posts/${id}?force=true`, method: 'DELETE' }).catch(() => {});
      await rest(page, { path: `/wp/v2/pages/${id}?force=true`, method: 'DELETE' }).catch(() => {});
    }
    wpPhp(`global $wpdb; $wpdb->query( "UPDATE {$wpdb->posts} SET post_status = 'trash' WHERE post_status = 'wpem_e2e_parked'" );`);
  });
  const trashToggle = (page) => page.locator('.wpem-tree-btn[title="ゴミ箱の中身を表示"]');
  const bar = (page) => page.locator('.wpem-tree-trash');
  const emptyButton = (page) => bar(page).getByRole('button', { name: 'ゴミ箱を空にする' });
  const trashPost = (page, kind, id) => rest(page, { path: `/wp/v2/${kind}/${id}`, method: 'DELETE' });

  test('ゴミ箱の表示中は、種類ごとの件数と「ゴミ箱を空にする」を出し、空にすると件数が 0 になる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    const post = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('Post'), status: 'publish' } });
    created.push(p.id, post.id);
    await trashPost(page, 'pages', p.id);
    await trashPost(page, 'posts', post.id);

    // ゴミ箱の中の固定ページを右ペインで開いておく（完全に削除したら一覧へ移る）
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('.wpem-notice--warning')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await trashToggle(page).click();
    await expect(bar(page).locator('li[data-type="page"]')).toHaveText('固定ページ: 1 件');
    await expect(bar(page).locator('li[data-type="post"]')).toContainText(': 1 件');
    // ゴミ箱が空の種類は出さない
    await expect(bar(page).locator('li[data-type="manual"]')).toHaveCount(0);

    await emptyButton(page).click();
    const modal = page.locator('.wpem-modal');
    await expect(modal).toContainText('元に戻せません');
    await expect(modal).toContainText('固定ページ: 1 件');
    await modal.locator('.wpem-btn--danger').click();
    await expect(toast(page, '2 件を削除しました。')).toBeVisible();
    await expect(page).toHaveURL(/#\/list\/page/);
    await expect(bar(page)).toContainText('ゴミ箱は空です。');
    await expect(emptyButton(page)).toBeDisabled();
    const gone = await restError(page, { path: `/wp/v2/pages/${p.id}?context=edit` });
    expect(gone.status).toBe(404);
  });

  test('古い要求の応答が後から届いても、ゴミ箱の件数を古い値で上書きしない', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Parent'));
    created.push(p.id);
    await page.reload();
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await trashToggle(page).click();
    await expect(bar(page)).toContainText('ゴミ箱は空です。');

    // 固定ページの見出しの直下の取得を 1 回だけ止めておく（応答はゴミ箱が空のときの内容）
    let release;
    const gate = new Promise((r) => (release = r));
    let held = false;
    let markHeld;
    const heldReady = new Promise((r) => (markHeld = r));
    const isPageRoot = (url) => /tree(\/|%2F)children/.test(url) && /post_type=page/.test(url) && /[?&]parent=0(&|$)/.test(url);
    await page.route((url) => isPageRoot(url.toString()), async (route) => {
      if (held) return route.continue();
      held = true;
      const response = await route.fetch();
      markHeld();
      await gate;
      return route.fulfill({ response });
    });
    const reload = page.locator('.wpem-tree-btn[title="ツリーを再読み込み"]');
    await reload.click();
    await heldReady;

    // その間にゴミ箱へ移し、読み込み直す（新しい応答で 1 件になる）
    await trashPost(page, 'pages', p.id);
    await reload.click();
    await expect(bar(page).locator('li[data-type="page"]')).toHaveText('固定ページ: 1 件');

    // 古い応答（0 件）を届けても、件数は 1 件のまま
    const oldDone = page.waitForResponse((r) => isPageRoot(r.url()));
    release();
    await oldDone;
    await waitForNothingToHappen(page, 300);
    await expect(bar(page).locator('li[data-type="page"]')).toHaveText('固定ページ: 1 件');
    await expect(emptyButton(page)).toBeEnabled();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('削除する権限がないものは残し、その件数を知らせる（投稿者）', async ({ page, browser }) => {
    await openManager(page);
    const authorId = parseInt(wpPhp("echo get_user_by( 'login', 'author' )->ID;"), 10);
    const own = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('Post'), status: 'publish', author: authorId } });
    const others = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('Post'), status: 'publish' } });
    created.push(own.id, others.id);
    await trashPost(page, 'posts', own.id);
    await trashPost(page, 'posts', others.id);

    const context = await browser.newContext({ storageState: authFile('author') });
    try {
      const ap = await context.newPage();
      await openManager(ap);
      await trashToggle(ap).click();
      await expect(bar(ap).locator('li[data-type="post"]')).toContainText(': 2 件');
      await emptyButton(ap).click();
      await ap.locator('.wpem-modal .wpem-btn--danger').click();
      await expect(toast(ap, '1 件を削除しました。 権限がないため 1 件は削除できませんでした。')).toBeVisible();
      await expect(bar(ap).locator('li[data-type="post"]')).toContainText(': 1 件');
    } finally {
      await context.close();
    }
    // ほかの人の投稿はゴミ箱に残り、自分の投稿は消えている
    expect((await rest(page, { path: `/wp/v2/posts/${others.id}?context=edit` })).status).toBe('trash');
    expect((await restError(page, { path: `/wp/v2/posts/${own.id}?context=edit` })).status).toBe(404);
  });
});

test.describe('見出しの右クリックメニューの「公開ページを表示」', () => {
  const rootRow = (page, label) => page.locator('.wpem-tree > li.wpem-tree__root > .wpem-node--root', { has: page.locator('.wpem-node__title', { hasText: new RegExp(`^${label}$`) }) });
  const menu = (page) => page.locator('.wpem-ctx');
  const viewItem = (page) => menu(page).locator('.wpem-ctx__item', { hasText: '公開ページを表示' });
  const openMenu = async (page, label) => {
    await rootRow(page, label).click({ button: 'right' });
    await expect(menu(page).locator('.wpem-ctx__header')).toHaveText(label);
  };
  const closeMenu = async (page) => {
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
  };
  /** 項目を選び、新しいタブで開いた URL を返す（タブは閉じる） */
  const openedUrl = async (page, choose) => {
    const [popup] = await Promise.all([page.context().waitForEvent('page'), choose()]);
    await popup.waitForURL(/^http/);
    const url = popup.url();
    await popup.close();
    return url;
  };

  // 表示の設定を変えるため、終わったら元に戻す
  let reading;
  test.beforeAll(() => {
    reading = JSON.parse(wpPhp(`echo wp_json_encode( array( get_option( 'show_on_front' ), (int) get_option( 'page_for_posts' ) ) );`));
  });
  test.afterAll(() => {
    wpPhp(`update_option( 'show_on_front', '${reading[0]}' ); update_option( 'page_for_posts', ${reading[1]} );`);
  });
  /** サンプルの「お知らせ」（news）を投稿ページにする。その ID を返す */
  const usePostsPage = () => Number(wpPhp(`$p = get_page_by_path( 'news' ); update_option( 'show_on_front', 'page' ); update_option( 'page_for_posts', $p->ID ); echo $p->ID;`));

  test('ブログは投稿ページを、アーカイブのあるカスタム投稿タイプはアーカイブを新しいタブで開く。固定ページ・アーカイブのない種類には出さない', async ({ page }) => {
    const postsPage = usePostsPage();
    const blogUrl = wpPhp(`echo get_permalink( ${postsPage} );`);
    const itemUrl = wpPhp(`echo get_post_type_archive_link( 'item' );`);
    expect(blogUrl).toMatch(/\/news\/$/);
    expect(itemUrl).toMatch(/^http/);
    await openManager(page);

    await openMenu(page, 'ブログ');
    expect(await openedUrl(page, () => viewItem(page).click())).toBe(blogUrl);
    await expect(menu(page)).toHaveCount(0);
    // Evo の画面は移らない
    await expect(page).toHaveURL(/page=wp-evo-manager/);

    await openMenu(page, '製品');
    expect(await openedUrl(page, () => viewItem(page).click())).toBe(itemUrl);

    for (const label of ['固定ページ', 'マニュアル']) {
      await openMenu(page, label);
      await expect(menu(page).locator('.wpem-ctx__item', { hasText: '一覧を表示' })).toBeVisible();
      await expect(viewItem(page)).toHaveCount(0);
      await closeMenu(page);
    }

    // キーボード（Shift+F10）で開いたメニューでも選べる
    await rootRow(page, 'ブログ').locator('..').focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu(page).locator('.wpem-ctx__header')).toHaveText('ブログ');
    for (let i = 0; i < 8; i++) {
      if (await page.evaluate(() => document.activeElement.textContent.includes('公開ページを表示'))) break;
      await page.keyboard.press('ArrowDown');
    }
    await expect(viewItem(page)).toBeFocused();
    expect(await openedUrl(page, () => page.keyboard.press('Enter'))).toBe(blogUrl);
  });

  test('ブログ: ホームに最新の投稿を表示する設定ならホーム、投稿ページが未指定なら出さない。設定が変わったら取り直す', async ({ page }) => {
    wpPhp(`update_option( 'show_on_front', 'posts' );`);
    const home = wpPhp(`echo home_url( '/' );`);
    await openManager(page);
    await openMenu(page, 'ブログ');
    expect(await openedUrl(page, () => viewItem(page).click())).toBe(home);

    // 画面を開いたまま、ホームに固定ページを表示し投稿ページを指定しない設定にする（標準の管理画面で変えた場合）。
    // メニューを開くと取り直し、次に開いたときに反映する
    wpPhp(`update_option( 'show_on_front', 'page' ); update_option( 'page_for_posts', 0 );`);
    await openMenu(page, 'ブログ');
    await closeMenu(page);
    await expect(async () => {
      await openMenu(page, 'ブログ');
      try {
        await expect(viewItem(page)).toHaveCount(0, { timeout: 500 });
      } finally {
        await closeMenu(page);
      }
    }).toPass();

    // 見出しの「再読み込み」でも取り直す
    const blogUrl = wpPhp(`echo get_permalink( ${usePostsPage()} );`);
    await openMenu(page, 'ブログ');
    await menu(page).locator('.wpem-ctx__item', { hasText: '再読み込み' }).click();
    await expect(async () => {
      await openMenu(page, 'ブログ');
      try {
        await expect(viewItem(page)).toBeVisible({ timeout: 500 });
      } catch (e) {
        await closeMenu(page);
        throw e;
      }
    }).toPass();
    expect(await openedUrl(page, () => viewItem(page).click())).toBe(blogUrl);
  });

  test('ブログ: 表示の設定を Evo の画面で保存すると、ページを読み込み直さなくても反映する', async ({ page }) => {
    // ホームに固定ページを表示し、投稿ページを指定しない（項目は出ない）
    const postsPage = usePostsPage();
    const blogUrl = wpPhp(`echo get_permalink( ${postsPage} );`);
    wpPhp(`update_option( 'page_for_posts', 0 );`);
    await openManager(page, 'settings/reading');
    const onOpen = page.waitForResponse((r) => r.url().includes('archive-links'));
    await openMenu(page, 'ブログ');
    await expect(viewItem(page)).toHaveCount(0);
    await closeMenu(page);
    // メニューを開いたときの取り直しは、保存より前に済ませておく
    await onOpen;
    // 投稿ページをツリーから選んで保存する
    const postsTitle = wpPhp(`echo get_the_title( ${postsPage} );`);
    const field = page.locator('[data-setting="page_for_posts"]');
    await field.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
    await ensurePagesExpanded(page);
    await treeNode(page, postsTitle).first().locator('.wpem-node__label').click();
    await expect(field.locator('.wpem-parent-field__value')).toHaveText(`${postsTitle} (${postsPage})`);
    // 保存のあと（ツリーの再読み込みと一緒に）取り直すので、最初に開いたメニューから出る
    const refetched = page.waitForResponse((r) => r.url().includes('archive-links'));
    await page.locator('.wpem-btn', { hasText: /^保存$/ }).first().click();
    await expect(toast(page, '設定を保存しました')).toBeVisible();
    await refetched;
    await openMenu(page, 'ブログ');
    expect(await openedUrl(page, () => viewItem(page).click())).toBe(blogUrl);
  });
});
