// ツリーの複数選択と一括操作: Ctrl/Shift+クリック・Esc・公開／下書き・ゴミ箱・移動（どれも「元に戻す」付き）・選択モード
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, treeNode, ensurePagesExpanded, unique, toast, failRequests, treeItem as item, treeRow as node, bulkBar as bar, bulkCount as count, pageStatus as statusOf } from './helpers.mjs';

test.describe('ツリーの複数選択と一括操作', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  const label = (page, id) => page.locator(`.wpem-tree .wpem-node[data-node-id="${id}"] .wpem-node__label`);
  const bulkButton = (page, text) => bar(page).locator('.wpem-tree-bulk__btn', { hasText: text });
  const parentOf = async (page, id) => (await rest(page, { path: `/wp/v2/pages/${id}?context=edit&_fields=parent` })).parent;
  const orderOf = async (page, parent) =>
    (await rest(page, { path: `/wp/v2/pages?parent=${parent}&orderby=menu_order&order=asc&per_page=20&status=publish,draft&context=edit&_fields=id` })).map((p) => p.id);

  /**
   * 親 P の下に子（names の順。statuses で状態を指定）、ルート直下に移動先 Q を作り、ツリーで P を開いた状態にする。
   * 戻り値: { p, q, kids: [...] }
   */
  async function setup(page, names = ['A', 'B', 'C'], statuses = {}) {
    await openManager(page);
    const p = await createPage(page, unique('Bulk-P'), { menu_order: 90 });
    const q = await createPage(page, unique('Bulk-Q'), { menu_order: 91 });
    created.push(p.id, q.id);
    const kids = [];
    for (const [i, name] of names.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const k = await createPage(page, unique(`Bulk-${name}`), { parent: p.id, menu_order: i, status: statuses[name] || 'publish' });
      kids.push(k);
      created.unshift(k.id);
    }
    await page.reload();
    await expect(page.locator('.wpem-tree .wpem-node--root').first()).toBeVisible();
    await ensurePagesExpanded(page);
    await treeNode(page, p.title.raw).locator('.wpem-node__toggle').click();
    await expect(label(page, kids[kids.length - 1].id)).toBeVisible();
    return { p, q, kids };
  }

  test('Ctrl+クリックで 1 件ずつ、Shift+クリックで範囲を選び、Esc で解除する', async ({ page }) => {
    const { kids } = await setup(page);
    const [a, b, c] = kids;
    const url = page.url();
    await expect(page.locator('.wpem-tree[role=tree]')).toHaveAttribute('aria-multiselectable', 'true');
    await expect(bar(page)).toHaveCount(0);

    // Ctrl+クリック: 開かずに選択へ足す（もう一度で外す）
    await label(page, a.id).click({ modifiers: ['Control'] });
    await expect(count(page)).toHaveText('1 件を選択中');
    await expect(item(page, a.id)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(`.wpem-node[data-node-id="${a.id}"]`)).toHaveClass(/is-checked/);
    await label(page, c.id).click({ modifiers: ['Control'] });
    await expect(count(page)).toHaveText('2 件を選択中');
    await expect(item(page, b.id)).toHaveAttribute('aria-selected', 'false');
    await label(page, c.id).click({ modifiers: ['Control'] });
    await expect(count(page)).toHaveText('1 件を選択中');
    expect(page.url()).toBe(url);

    // Esc で解除
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    await expect(item(page, a.id)).toHaveAttribute('aria-selected', 'false');

    // Shift+クリック: 起点（最後に Ctrl+クリックしたもの）から、見えている範囲を選ぶ
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, c.id).click({ modifiers: ['Shift'] });
    await expect(count(page)).toHaveText('3 件を選択中');
    for (const k of kids) await expect(item(page, k.id)).toHaveAttribute('aria-selected', 'true');
    // 起点は変わらないので、範囲を縮められる
    await label(page, b.id).click({ modifiers: ['Shift'] });
    await expect(count(page)).toHaveText('2 件を選択中');
    await expect(item(page, c.id)).toHaveAttribute('aria-selected', 'false');
    expect(page.url()).toBe(url);

    // 「選択解除」でも解除できる。解除後のクリックは、これまでどおり開く
    await bar(page).locator('.wpem-link-btn', { hasText: '選択解除' }).click();
    await expect(bar(page)).toHaveCount(0);
    await label(page, b.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${b.id}`));
  });

  test('一括で下書きへ・公開し、「元に戻す」で元の状態に戻す', async ({ page }) => {
    const { kids } = await setup(page, ['A', 'B', 'C'], { B: 'draft' });
    const [a, b, c] = kids;
    const selectAll = async () => {
      await label(page, a.id).click({ modifiers: ['Control'] });
      await label(page, c.id).click({ modifiers: ['Shift'] });
      await expect(count(page)).toHaveText('3 件を選択中');
    };

    // 下書きへ: すでに下書きの B は数えない。終わったら選択を解除する
    await selectAll();
    await bulkButton(page, '下書きへ').click();
    await expect(toast(page, '2 件を下書きにしました')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['draft', 'draft', 'draft']);
    await expect(page.locator(`.wpem-node[data-node-id="${a.id}"]`)).toHaveClass(/is-draft/);
    // 元に戻す: 変えた 2 件だけが公開に戻る
    await toast(page, '2 件を下書きにしました').locator('.wpem-toast__action').click();
    await expect(toast(page, '2 件を元の状態に戻しました')).toBeVisible();
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['publish', 'draft', 'publish']);
    await expect(page.locator(`.wpem-node[data-node-id="${a.id}"]`)).toHaveClass(/is-publish/);

    // 公開: 下書きの B だけが変わる
    await selectAll();
    await bulkButton(page, '公開').click();
    await expect(toast(page, '1 件を公開しました')).toBeVisible();
    expect(await statusOf(page, b.id)).toBe('publish');
    await toast(page, '1 件を公開しました').locator('.wpem-toast__action').click();
    await expect(toast(page, '1 件を元の状態に戻しました')).toBeVisible();
    expect(await statusOf(page, b.id)).toBe('draft');
  });

  test('一部ができなかったときは理由を付けて知らせ、できたものは残す', async ({ page }) => {
    const { kids } = await setup(page);
    const [a, b, c] = kids;
    // B の更新だけを権限エラーにする
    await failRequests(page, `**/wp/v2/pages/${b.id}**`, { status: 403, code: 'rest_cannot_edit', message: '編集する権限がありません' });
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, c.id).click({ modifiers: ['Shift'] });
    await bulkButton(page, '下書きへ').click();
    await expect(toast(page, '2 件を下書きにしました')).toBeVisible();
    const failed = toast(page, '3 件中 1 件を変更できませんでした');
    await expect(failed).toContainText(b.title.raw);
    await expect(failed).toContainText('編集する権限がありません');
    await page.unroute(`**/wp/v2/pages/${b.id}**`);
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['draft', 'publish', 'draft']);
  });

  test('一括でゴミ箱へ移し、「元に戻す」で戻す', async ({ page }) => {
    const { p, kids } = await setup(page, ['A', 'B', 'C'], { B: 'draft' });
    const [a, b, c] = kids;

    // 確認をキャンセルすれば、何も移さず選択は残る
    await label(page, p.id).click({ modifiers: ['Control'] });
    await label(page, a.id).click({ modifiers: ['Control'] });
    await expect(count(page)).toHaveText('2 件を選択中');
    await bulkButton(page, 'ゴミ箱へ').click();
    await expect(page.locator('.wpem-modal')).toContainText('2 件');
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-modal')).toHaveCount(0);
    await expect(count(page)).toHaveText('2 件を選択中');
    expect(await statusOf(page, p.id)).toBe('publish');
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);

    // A・B をゴミ箱へ
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, 'ゴミ箱へ').click();
    await expect(page.locator('.wpem-modal')).toContainText('2 件');
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(toast(page, '2 件をゴミ箱へ移動しました')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await expect(label(page, a.id)).toHaveCount(0);
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['trash', 'trash', 'publish']);

    // 元に戻す: ゴミ箱へ移す前の状態に戻る
    await toast(page, '2 件をゴミ箱へ移動しました').locator('.wpem-toast__action').click();
    await expect(label(page, a.id)).toBeVisible();
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['publish', 'draft', 'publish']);
    expect(await statusOf(page, c.id)).toBe('publish');
  });

  test('親と子の両方を選んでゴミ箱へ移すと両方を移し、「元に戻す」で両方が元の親子関係・並び順のまま戻る', async ({ page }) => {
    const { p, kids } = await setup(page, ['A', 'B', 'C'], { B: 'draft' });
    const [a, b, c] = kids;
    await label(page, p.id).click({ modifiers: ['Control'] });
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, 'ゴミ箱へ').click();
    // 確認の件数は選んだものすべて。選んでいない子は残ることも伝える
    await expect(page.locator('.wpem-modal')).toContainText('3 件');
    await expect(page.locator('.wpem-modal')).toContainText('選択していない子ページはそのまま残ります');
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(toast(page, '3 件をゴミ箱へ移動しました')).toBeVisible();
    await expect(label(page, p.id)).toHaveCount(0);
    expect(await statusOf(page, p.id)).toBe('trash');
    // 選んでいない子 C はそのまま
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['trash', 'trash', 'publish']);

    // 元に戻す: 親も子も、ゴミ箱へ移す前の状態・親・並び順に戻る
    await toast(page, '3 件をゴミ箱へ移動しました').locator('.wpem-toast__action').click();
    await expect(toast(page, '3 件をゴミ箱から戻しました')).toBeVisible();
    await expect(label(page, p.id)).toBeVisible();
    expect(await statusOf(page, p.id)).toBe('publish');
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['publish', 'draft', 'publish']);
    expect(await Promise.all([a, b].map((k) => parentOf(page, k.id)))).toEqual([p.id, p.id]);
    expect(await orderOf(page, p.id)).toEqual([a.id, b.id, c.id]);
  });

  test('親と子を選んでゴミ箱へ移すとき、移せない子があれば理由を知らせ、移せたものは残す', async ({ page }) => {
    const { p, kids } = await setup(page, ['A', 'B']);
    const [a, b] = kids;
    // A のゴミ箱への移動だけを権限エラーにする
    await failRequests(page, `**/wp/v2/pages/${a.id}**`, { status: 403, code: 'rest_cannot_delete', message: 'ゴミ箱へ移す権限がありません' });
    await label(page, p.id).click({ modifiers: ['Control'] });
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, 'ゴミ箱へ').click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(toast(page, '2 件をゴミ箱へ移動しました')).toBeVisible();
    const failed = toast(page, '3 件中 1 件をゴミ箱へ移動できませんでした');
    await expect(failed).toContainText(a.title.raw);
    await expect(failed).toContainText('ゴミ箱へ移す権限がありません');
    await page.unroute(`**/wp/v2/pages/${a.id}**`);
    expect(await statusOf(page, p.id)).toBe('trash');
    expect(await Promise.all(kids.map((k) => statusOf(page, k.id)))).toEqual(['publish', 'trash']);
  });

  test('一括で別の親へ移動し、「元に戻す」で元の親・並び順に戻す', async ({ page }) => {
    const { p, q, kids } = await setup(page, ['A', 'B', 'C', 'D']);
    const [a, b, c, d] = kids;
    // 下にあるものから選んでも、ツリーの上からの順（A → C）で移動先の末尾に付く
    await label(page, c.id).click({ modifiers: ['Control'] });
    await label(page, a.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await expect(page.locator('.wpem-tree-pick')).toContainText('移動先を選択');
    await label(page, q.id).click();
    await expect(toast(page, '2 件を移動しました')).toBeVisible();
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    expect(await orderOf(page, q.id)).toEqual([a.id, c.id]);
    expect(await orderOf(page, p.id)).toEqual([b.id, d.id]);
    // 移動先が開き、移したものが見える
    await expect(page.locator(`.wpem-tree__group .wpem-node[data-node-id="${a.id}"]`)).toBeVisible();
    await expect(item(page, q.id)).toHaveAttribute('aria-expanded', 'true');

    // 元に戻す: 1 回で 2 件とも元の親の元の位置へ
    await toast(page, '2 件を移動しました').locator('.wpem-toast__action').click();
    await expect(toast(page, '移動を取り消しました')).toBeVisible();
    expect(await orderOf(page, p.id)).toEqual([a.id, b.id, c.id, d.id]);
    expect(await orderOf(page, q.id)).toEqual([]);
  });

  test('見出しを移動先に選ぶとルート直下へ移り、自分の子孫の下へは移動できない', async ({ page }) => {
    const { p, kids } = await setup(page);
    const [a, b] = kids;

    // P を、自分の子 A の下へ移そうとする → 断って、移動先を選び直せる
    await label(page, p.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await label(page, a.id).click();
    await expect(toast(page, '自分自身または子孫の下には移動できません')).toBeVisible();
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    expect(await parentOf(page, p.id)).toBe(0);
    expect(await parentOf(page, a.id)).toBe(p.id);
    // Esc: まず移動先の選択をやめ、もう一度で選択を解除する
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);
    await expect(count(page)).toHaveText('1 件を選択中');
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);

    // B を、見出し（固定ページ）へ → ルート直下
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await page.locator('.wpem-tree__root .wpem-node--root', { hasText: '固定ページ' }).first().locator('.wpem-node__label').click();
    await expect(toast(page, '1 件を移動しました')).toBeVisible();
    expect(await parentOf(page, b.id)).toBe(0);
    await toast(page, '1 件を移動しました').locator('.wpem-toast__action').click();
    await expect(toast(page, '移動を取り消しました')).toBeVisible();
    expect(await parentOf(page, b.id)).toBe(p.id);
  });

  test('階層のない種類（ブログ）では「移動」を押せない', async ({ page }) => {
    await openManager(page);
    const blog = page.locator('.wpem-tree__root', { hasText: 'ブログ' }).first();
    if ((await blog.getAttribute('aria-expanded')) !== 'true') await blog.locator('.wpem-node--root .wpem-node__toggle').click();
    const first = blog.locator('.wpem-tree__group .wpem-node__label').first();
    await first.click({ modifiers: ['Control'] });
    await expect(count(page)).toHaveText('1 件を選択中');
    await expect(bulkButton(page, '移動')).toBeDisabled();
    await expect(bulkButton(page, 'ゴミ箱へ')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
  });

  test('スマホ幅: 右クリックメニューの「選択」で選択モードに入り、タップで選択を切り替える', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Bulk-P'), { menu_order: 90 });
    const a = await createPage(page, unique('Bulk-A'), { parent: p.id, menu_order: 0 });
    const b = await createPage(page, unique('Bulk-B'), { parent: p.id, menu_order: 1 });
    created.push(a.id, b.id, p.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const pane = page.locator('.wpem-tree-pane');
    await expect(page.locator('.wpem-topbar__tree-toggle')).toBeVisible();
    if (!(await pane.isVisible())) await page.locator('.wpem-topbar__tree-toggle').click();
    await expect(pane).toBeVisible();
    await ensurePagesExpanded(page);
    await treeNode(page, p.title.raw).locator('.wpem-node__toggle').click();
    await expect(label(page, b.id)).toBeVisible();

    // 長押し（右クリック）のメニューから選択モードへ
    await label(page, a.id).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: /^選択$/ }).click();
    await expect(count(page)).toHaveText('1 件を選択中');
    // 選択モードでは、タップは開かずに選択を切り替える（引き出しも閉じない）
    await label(page, b.id).click();
    await expect(count(page)).toHaveText('2 件を選択中');
    await label(page, a.id).click();
    await expect(count(page)).toHaveText('1 件を選択中');
    await expect(item(page, a.id)).toHaveAttribute('aria-selected', 'false');
    await expect(item(page, b.id)).toHaveAttribute('aria-selected', 'true');
    await expect(pane).toBeVisible();
    await expect(page).not.toHaveURL(/#\/resource\//);
    // 一括操作の帯が引き出しの幅に収まる
    expect(await bar(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);

    // 選択解除で選択モードを終える。その後のタップは、これまでどおり開く
    await bar(page).locator('.wpem-link-btn', { hasText: '選択解除' }).click();
    await expect(bar(page)).toHaveCount(0);
    await label(page, b.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${b.id}`));
  });

  test('未保存の変更がある編集中のページを一括で下書き・移動しても、その後の保存で打ち消さない', async ({ page }) => {
    const { q, kids } = await setup(page, ['A', 'B']);
    const [a, b] = kids;
    // A を編集画面で開き、タイトルを変える（未保存）
    await label(page, a.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${a.id}`));
    await expect(page.locator('#wpem-title')).toHaveValue(a.title.raw);
    await page.locator('#wpem-title').fill('一括操作の前に変えたタイトル');
    await expect(page.locator('.wpem-dirty')).toBeVisible();

    // 一括で下書きへ: 入力は残り、編集画面の状態だけが下書きに変わる（保存のボタンが「下書き保存」になる）
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '下書きへ').click();
    await expect(toast(page, '2 件を下書きにしました')).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue('一括操作の前に変えたタイトル');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toBeVisible();

    // 一括で Q の下へ移動: 編集画面の親も Q に変わる
    await label(page, a.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await label(page, q.id).click();
    await expect(toast(page, '1 件を移動しました')).toBeVisible();
    await expect(page.getByText(`${q.title.raw} (${q.id})`).first()).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue('一括操作の前に変えたタイトル');

    // 保存しても、一括操作の結果（下書き・Q の下）はそのまま。変えたタイトルは保存される
    await page.keyboard.press('Control+s');
    await expect(toast(page, '保存しました').first()).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    const saved = await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit&_fields=status,parent,title` });
    expect([saved.status, saved.parent, saved.title.raw]).toEqual(['draft', q.id, '一括操作の前に変えたタイトル']);
  });

  test('一括操作は、編集中のページの、その操作が変えた項目だけを取り込む（未保存の状態・親の変更は残る）', async ({ page }) => {
    const { p, q, kids } = await setup(page, ['A', 'B']);
    const [a, b] = kids;
    const generalTab = page.locator('.wpem-tab', { hasText: '一般' });
    const parentText = (x) => page.getByText(`${x.title.raw} (${x.id})`).first();

    // A: 状態を非公開に変える（未保存）。そのまま一括で Q の下へ移動する
    await label(page, a.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${a.id}`));
    await expect(page.locator('#wpem-title')).toHaveValue(a.title.raw);
    await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
    await page.locator('#wpem-status').selectOption('private');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await label(page, a.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await label(page, q.id).click();
    await expect(toast(page, '1 件を移動しました')).toBeVisible();
    // 親は移動先に変わり、未保存の状態の変更は残る（移動は状態を変えていない）
    await generalTab.click();
    await expect(parentText(q)).toBeVisible();
    await expect(page.locator('#wpem-status')).toHaveValue('private');
    expect(await statusOf(page, a.id)).toBe('publish');
    await page.keyboard.press('Control+s');
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    let saved = await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit&_fields=status,parent` });
    expect([saved.status, saved.parent]).toEqual(['private', q.id]);

    // B: 親を Q に選び直す（未保存）。そのまま一括で下書きへ
    // （A の保存でツリーは A の枝を開き、ほかの枝を閉じるので、B は開き直して、ツリーに見えるようにする）
    await openManager(page, `resource/${b.id}`);
    await expect(page.locator('#wpem-title')).toHaveValue(b.title.raw);
    await expect(label(page, b.id)).toBeVisible();
    await expect(label(page, q.id)).toBeVisible();
    const attrs = page.locator('.wpem-collapsible__head', { hasText: 'ページ属性' });
    if ((await attrs.getAttribute('aria-expanded')) !== 'true') await attrs.click();
    await page.locator('.wpem-btn', { hasText: 'ツリーから選択' }).click();
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await label(page, q.id).click();
    await expect(page.locator('.wpem-parent-field__value')).toContainText(q.title.raw);
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '下書きへ').click();
    await expect(toast(page, '1 件を下書きにしました')).toBeVisible();
    // 状態は下書きに変わり、未保存の親の選択は残る（下書きへの変更は親を変えていない）
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toBeVisible();
    await expect(page.locator('.wpem-parent-field__value')).toContainText(q.title.raw);
    expect(await parentOf(page, b.id)).toBe(p.id);
    await page.keyboard.press('Control+s');
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    saved = await rest(page, { path: `/wp/v2/pages/${b.id}?context=edit&_fields=status,parent` });
    expect([saved.status, saved.parent]).toEqual(['draft', q.id]);
  });

  test('一括移動で並び順だけが変わった兄弟ページを編集中でも、その後の保存で並び順を戻さない', async ({ page }) => {
    const { p, kids } = await setup(page, ['A', 'B', 'C', 'D']);
    const [a, b, c, d] = kids;
    // C を開いてタイトルを変える（未保存）
    await label(page, c.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${c.id}`));
    await expect(page.locator('#wpem-title')).toHaveValue(c.title.raw);
    await page.locator('#wpem-title').fill(`${c.title.raw} 改`);
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    // A と B を同じ親（P）の末尾へ移す: C と D の並び順が繰り上がる
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await label(page, p.id).click();
    await expect(toast(page, '2 件を移動しました')).toBeVisible();
    expect(await orderOf(page, p.id)).toEqual([c.id, d.id, a.id, b.id]);
    // C を保存しても、移動で決まった並び順のまま（古い並び順を送って戻さない）
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    expect(await orderOf(page, p.id)).toEqual([c.id, d.id, a.id, b.id]);
    expect((await rest(page, { path: `/wp/v2/pages/${c.id}?context=edit&_fields=title` })).title.raw).toBe(`${c.title.raw} 改`);
  });

  test('移動先を選んでいる間はほかの一括操作を押せず、選択から外れたものは移さない。選択がなくなれば移動先の選択もやめる', async ({ page }) => {
    const { p, q, kids } = await setup(page, ['A', 'B']);
    const [a, b] = kids;
    const trashFromMenu = async (id) => {
      await label(page, id).click({ button: 'right' });
      await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱へ移動' }).click();
      await page.locator('.wpem-modal .wpem-btn--danger').click();
      await expect(label(page, id)).toHaveCount(0);
    };
    await label(page, a.id).click({ modifiers: ['Control'] });
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await expect(page.locator('.wpem-tree-pick')).toContainText('移動先を選択');
    // 移動先を選んでいる間は、公開・下書き・ゴミ箱を押せない
    for (const text of ['公開', '下書きへ', 'ゴミ箱へ']) await expect(bulkButton(page, text)).toBeDisabled();

    // 選んでいる間に、右クリックメニューで A をゴミ箱へ移す（選択から外れる）。そのあと移動先を選ぶと、B だけが移る
    await trashFromMenu(a.id);
    await expect(count(page)).toHaveText('1 件を選択中');
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await label(page, q.id).click();
    await expect(toast(page, '1 件を移動しました')).toBeVisible();
    expect(await parentOf(page, b.id)).toBe(q.id);
    expect(await parentOf(page, a.id)).toBe(p.id);
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);

    // 選んでいたものがすべてなくなると、移動先の選択もやめる。次のクリックは、移動ではなくそのページを開く
    await label(page, b.id).click({ modifiers: ['Control'] });
    await bulkButton(page, '移動').click();
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await trashFromMenu(b.id);
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    await label(page, p.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${p.id}`));
    expect(await parentOf(page, b.id)).toBe(q.id);
  });

  // ---- 1 件の操作（ドラッグ＆ドロップ・右クリックメニュー）と、編集画面で開いているページ ----
  const parentText = (page, x) => page.getByText(`${x.title.raw} (${x.id})`).first();
  const menuItem = (page, text) => page.locator('.wpem-ctx__item', { hasText: text });
  /** ツリーからそのページを編集画面で開き、タイトルを変えて未保存にする */
  async function editTitle(page, x, title) {
    await label(page, x.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${x.id}`));
    await expect(page.locator('#wpem-title')).toHaveValue(x.title.raw);
    await page.locator('#wpem-title').fill(title);
    await expect(page.locator('.wpem-dirty')).toBeVisible();
  }
  async function save(page) {
    await page.keyboard.press('Control+s');
    await expect(toast(page, '保存しました').first()).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
  }

  test('未保存の変更がある編集中のページをドラッグ＆ドロップで移動しても（「元に戻す」も）、その後の保存で打ち消さない', async ({ page }) => {
    const { p, q, kids } = await setup(page, ['A', 'B']);
    const [a] = kids;
    await editTitle(page, a, '移動の前に変えたタイトル');

    // A を Q の中へドロップ: 入力は残り、編集画面の親だけが Q に変わる
    await node(page, a.id).dragTo(node(page, q.id));
    await expect(toast(page, '移動しました')).toBeVisible();
    await expect(parentText(page, q)).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue('移動の前に変えたタイトル');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    // 「元に戻す」: 編集画面の親も P に戻る
    await toast(page, '移動しました').locator('.wpem-toast__action').click();
    await expect(toast(page, '移動を取り消しました')).toBeVisible();
    await expect(parentText(page, p)).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue('移動の前に変えたタイトル');

    // もう一度 Q の中へ移して保存する: 移動の結果（Q の下）はそのまま。変えたタイトルは保存される
    await expect(page.locator('.wpem-tree__loading')).toHaveCount(0);
    await node(page, a.id).dragTo(node(page, q.id));
    await expect.poll(() => parentOf(page, a.id)).toBe(q.id);
    await expect(parentText(page, q)).toBeVisible();
    await save(page);
    const saved = await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit&_fields=parent,title` });
    expect([saved.parent, saved.title.raw]).toEqual([q.id, '移動の前に変えたタイトル']);
  });

  test('ドラッグ＆ドロップの並べ替えで並び順が振り直された兄弟ページを、未保存のまま保存しても、並び順を打ち消さない', async ({ page }) => {
    const { p, kids } = await setup(page, ['A', 'B', 'C']);
    const [a, b, c] = kids;
    // B（並び順 1）を編集画面で開いて、未保存にする
    await editTitle(page, b, '並べ替えの前に変えたタイトル');

    // C を A の前へ: C・A・B の順になり、動かしていない B の並び順も 1 から 2 に変わる
    await node(page, c.id).dragTo(node(page, a.id), { targetPosition: { x: 60, y: 2 } });
    await expect(toast(page, '移動しました')).toBeVisible();
    await expect.poll(() => orderOf(page, p.id)).toEqual([c.id, a.id, b.id]);
    // 編集画面は、入力を残したまま並び順だけを取り込む
    await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
    await expect(page.locator('#wpem-order')).toHaveValue('2');
    await expect(page.locator('.wpem-dirty')).toBeVisible();

    await save(page);
    const saved = await rest(page, { path: `/wp/v2/pages/${b.id}?context=edit&_fields=menu_order,parent,title` });
    expect([saved.menu_order, saved.parent, saved.title.raw]).toEqual([2, p.id, '並べ替えの前に変えたタイトル']);
    expect(await orderOf(page, p.id)).toEqual([c.id, a.id, b.id]);
  });

  test('未保存の変更がある編集中のページを右クリックメニューで下書きへ・公開しても、その後の保存で打ち消さない', async ({ page }) => {
    const { kids } = await setup(page, ['A', 'B']);
    const [a] = kids;
    await editTitle(page, a, '状態を変える前に変えたタイトル');

    // 公開を取り消す: 入力は残り、編集画面の状態だけが下書きに変わる（保存のボタンが「下書き保存」になる）
    await label(page, a.id).click({ button: 'right' });
    await menuItem(page, '公開を取り消す').click();
    await expect(toast(page, '非公開（下書き）にしました')).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue('状態を変える前に変えたタイトル');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await save(page);
    expect(await statusOf(page, a.id)).toBe('draft');

    // 公開する: 編集画面の状態も公開に変わり、保存しても公開のまま
    await page.locator('#wpem-title').fill('状態を変える前に変えたタイトル 2');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await expect(page.locator('.wpem-tree__loading')).toHaveCount(0);
    await label(page, a.id).click({ button: 'right' });
    await menuItem(page, /^公開する$/).click();
    await expect(toast(page, '公開しました')).toBeVisible();
    await expect(page.locator('.wpem-btn--primary', { hasText: '更新' })).toBeVisible();
    await save(page);
    const saved = await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit&_fields=status,title` });
    expect([saved.status, saved.title.raw]).toEqual(['publish', '状態を変える前に変えたタイトル 2']);
  });

  test('未保存の変更がない編集中のページは、右クリックメニューの状態の変更・ドラッグ＆ドロップの移動のあとに読み込み直す', async ({ page }) => {
    const { q, kids } = await setup(page, ['A', 'B']);
    const [a] = kids;
    await label(page, a.id).click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${a.id}`));
    await expect(page.locator('#wpem-title')).toHaveValue(a.title.raw);
    await expect(page.locator('.wpem-btn--primary', { hasText: '更新' })).toBeVisible();

    // 公開を取り消す: 編集画面は下書きの状態で読み込み直される
    await label(page, a.id).click({ button: 'right' });
    await menuItem(page, '公開を取り消す').click();
    await expect(toast(page, '非公開（下書き）にしました')).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: '下書き保存' })).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);

    // Q の中へドロップ: 編集画面の親が Q になる
    await expect(page.locator('.wpem-tree__loading')).toHaveCount(0);
    await node(page, a.id).dragTo(node(page, q.id));
    await expect(toast(page, '移動しました')).toBeVisible();
    await expect(parentText(page, q)).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    // そのまま保存しても（下書き保存）、状態も親も変わらない
    await page.locator('.wpem-btn', { hasText: '下書き保存' }).click();
    await expect(toast(page, '保存しました').first()).toBeVisible();
    const saved = await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit&_fields=status,parent` });
    expect([saved.status, saved.parent]).toEqual(['draft', q.id]);
  });
});
