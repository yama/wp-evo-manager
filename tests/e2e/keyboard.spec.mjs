// キーボード操作: ツリー（矢印キー・Home/End・文字の入力・Enter・Space・Shift+矢印・右クリックメニュー・Delete）、
// 画面全体のショートカット（/・Alt+T・Alt+M・Alt+N・?）、上部メニュー、ツリーから選ぶモード、スマホ幅
import { test, expect } from '@playwright/test';
import { MANAGER, openManager, rest, createPage, deletePages, ensurePagesExpanded, unique } from './helpers.mjs';

test.describe('キーボード操作', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  const item = (page, id) => page.locator(`.wpem-tree li[role=treeitem]:has(> .wpem-node[data-node-id="${id}"])`);
  const row = (page, id) => page.locator(`.wpem-tree .wpem-node[data-node-id="${id}"]`);
  const rootItem = (page, label) => page.locator('.wpem-tree > li.wpem-tree__root', { has: page.locator('> .wpem-node .wpem-node__title', { hasText: new RegExp(`^${label}$`) }) });
  const items = (page) => page.locator('.wpem-tree li[role=treeitem]');
  const tabStop = (page) => page.locator('.wpem-tree li[role=treeitem][tabindex="0"]');
  const bar = (page) => page.locator('.wpem-tree-bulk');
  const count = (page) => page.locator('.wpem-tree-bulk__count');
  const statusOf = async (page, id) => (await rest(page, { path: `/wp/v2/pages/${id}?context=edit&_fields=status` })).status;

  /**
   * ルート直下に P と Q、P の下に子 A・B・C を作る（タイトルは「Zk」で始まる。文字の入力で探せるように）。
   * 固定ページの見出しは開き、P は閉じた状態にする。戻り値: { p, q, kids: [a, b, c] }
   */
  async function setup(page) {
    await openManager(page);
    const p = await createPage(page, unique('Zkbd-P'), { menu_order: 90 });
    const q = await createPage(page, unique('Zkbd-Q'), { menu_order: 91 });
    created.push(p.id, q.id);
    const kids = [];
    for (const [i, name] of ['A', 'B', 'C'].entries()) {
      // eslint-disable-next-line no-await-in-loop
      const k = await createPage(page, unique(`Ykbd-${name}`), { parent: p.id, menu_order: i });
      kids.push(k);
      created.unshift(k.id);
    }
    await page.reload();
    await expect(page.locator('.wpem-tree .wpem-node--root').first()).toBeVisible();
    await ensurePagesExpanded(page);
    await expect(row(page, p.id)).toBeVisible();
    return { p, q, kids };
  }

  /** P を開いて、子が見える状態にする（キーボードで） */
  async function openP(page, p, kids) {
    await item(page, p.id).focus();
    await page.keyboard.press('ArrowRight');
    await expect(row(page, kids[2].id)).toBeVisible();
  }

  test('矢印キーで項目を移り、→ で開いて子を読み込み、← で閉じて親へ戻る', async ({ page }) => {
    const { p, q, kids } = await setup(page);
    const [a, b] = kids;
    // Tab で入れるのは 1 項目だけ（中のボタンは Tab の順路から外す）
    await expect(tabStop(page)).toHaveCount(1);
    await expect(page.locator('.wpem-tree .wpem-node__label:not([tabindex="-1"]), .wpem-tree .wpem-node__toggle:not(.is-leaf):not([tabindex="-1"])')).toHaveCount(0);

    await item(page, p.id).focus();
    await expect(tabStop(page)).toHaveCount(1);
    await expect(item(page, p.id)).toHaveAttribute('tabindex', '0');
    await expect(item(page, p.id)).toHaveAttribute('aria-level', '2');
    await expect(item(page, p.id)).toHaveAttribute('aria-expanded', 'false');

    // → : 開く（子は開いたときに読み込む）。フォーカスはそのまま
    await page.keyboard.press('ArrowRight');
    await expect(item(page, p.id)).toHaveAttribute('aria-expanded', 'true');
    await expect(row(page, a.id)).toBeVisible();
    await expect(item(page, p.id)).toBeFocused();
    // もう一度 → : 最初の子へ
    await page.keyboard.press('ArrowRight');
    await expect(item(page, a.id)).toBeFocused();
    await expect(item(page, a.id)).toHaveAttribute('aria-level', '3');
    await expect(item(page, a.id)).toHaveAttribute('aria-posinset', '1');
    await expect(item(page, a.id)).toHaveAttribute('aria-setsize', '3');
    // フォーカスの枠は行に出る（共通の 2px の枠）
    expect(await row(page, a.id).evaluate((e) => [getComputedStyle(e).outlineStyle, getComputedStyle(e).outlineWidth])).toEqual(['solid', '2px']);

    // ↓ ↑ : 前後の項目
    await page.keyboard.press('ArrowDown');
    await expect(item(page, b.id)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(item(page, a.id)).toBeFocused();
    // ↑ : 子の先頭から親へ / ↓ を 4 回: 子を通って次の兄弟（Q）へ
    await page.keyboard.press('ArrowUp');
    await expect(item(page, p.id)).toBeFocused();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await expect(item(page, q.id)).toBeFocused();

    // ← : 葉からは親へ。開いている親では閉じる（フォーカスはそのまま）
    await item(page, b.id).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(item(page, p.id)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(item(page, p.id)).toHaveAttribute('aria-expanded', 'false');
    await expect(item(page, p.id)).toBeFocused();
    await expect(row(page, a.id)).toBeHidden();
    // もう一度 ← : 見出し（固定ページ）へ
    await page.keyboard.press('ArrowLeft');
    await expect(rootItem(page, '固定ページ')).toBeFocused();
    await expect(tabStop(page)).toHaveCount(1);
  });

  test('Home・End で最初・最後の項目へ移り、見出しをまたいで移れる', async ({ page }) => {
    const { p } = await setup(page);
    await item(page, p.id).focus();
    await page.keyboard.press('Home');
    await expect(items(page).first()).toBeFocused();
    await page.keyboard.press('End');
    // 最後の見出し（閉じていれば見出しそのもの、開いていればその最後の項目）
    const last = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.wpem-tree li[role=treeitem]')].filter((li) => li.querySelector('.wpem-node').getBoundingClientRect().height > 0);
      return all[all.length - 1].dataset.key;
    });
    expect(await page.evaluate(() => document.activeElement.dataset.key)).toBe(last);
    // 最後の項目から ↑ を押していくと、別の種類の見出しを通って戻れる
    await page.keyboard.press('Home');
    const first = await page.evaluate(() => document.activeElement.dataset.key);
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement.dataset.key)).not.toBe(first);
    await page.keyboard.press('ArrowUp');
    expect(await page.evaluate(() => document.activeElement.dataset.key)).toBe(first);
  });

  test('文字を打つと、その文字で始まる項目へ移る', async ({ page }) => {
    const { p, q, kids } = await setup(page);
    await rootItem(page, '固定ページ').focus();
    // 続けて打った文字はひとまとまり
    await page.keyboard.type('zkbd-q');
    await expect(item(page, q.id)).toBeFocused();
    await page.waitForTimeout(900);
    // 同じ文字の連打は、その文字で始まる項目を順に巡る
    await page.keyboard.press('z');
    await expect(item(page, p.id)).toBeFocused();
    await page.keyboard.press('z');
    await expect(item(page, q.id)).toBeFocused();
    await page.waitForTimeout(900);
    // 閉じた枝の中の項目は対象にならない（見えている項目だけ）。開けば対象になる
    await page.keyboard.press('y');
    await expect(item(page, q.id)).toBeFocused();
    await page.waitForTimeout(900);
    await openP(page, p, kids);
    await page.keyboard.type('yk');
    await expect(item(page, kids[0].id)).toBeFocused();
  });

  test('Enter で編集画面を開く（クリックと同じ）', async ({ page }) => {
    const { p, q } = await setup(page);
    await item(page, p.id).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`#/resource/${p.id}$`));
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    await expect(item(page, p.id)).toHaveAttribute('aria-current', 'page');
    // マウスでクリックしたあとも、フォーカスは項目にあり、そのまま矢印キーで続けられる
    await row(page, q.id).locator('.wpem-node__label').click();
    await expect(page).toHaveURL(new RegExp(`#/resource/${q.id}$`));
    await expect(item(page, q.id)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(item(page, p.id)).toBeFocused();
    // 見出しで Enter: 一覧を開く
    await rootItem(page, '固定ページ').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/list\/page$/);
  });

  test('Space で選択を切り替え、Shift+↑↓ で範囲を広げると一括操作の帯が出る', async ({ page }) => {
    const { p, kids } = await setup(page);
    const [a, b, c] = kids;
    const url = page.url();
    await openP(page, p, kids);
    await page.keyboard.press('ArrowRight');
    await expect(item(page, a.id)).toBeFocused();
    await expect(bar(page)).toHaveCount(0);

    // Space: 開かずに選択へ足す（もう一度で外す）
    await page.keyboard.press('Space');
    await expect(count(page)).toHaveText('1 件を選択中');
    await expect(item(page, a.id)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Space');
    await expect(bar(page)).toHaveCount(0);

    // Shift+↓: いまの項目を起点に範囲を選ぶ。Shift+↑ で縮む
    await page.keyboard.press('Shift+ArrowDown');
    await expect(count(page)).toHaveText('2 件を選択中');
    await expect(item(page, b.id)).toBeFocused();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(count(page)).toHaveText('3 件を選択中');
    await expect(item(page, c.id)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Shift+ArrowUp');
    await expect(count(page)).toHaveText('2 件を選択中');
    await expect(item(page, c.id)).toHaveAttribute('aria-selected', 'false');
    await expect(item(page, a.id)).toHaveAttribute('aria-selected', 'true');
    expect(page.url()).toBe(url);

    // Esc で解除（フォーカスはツリーに残る）
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    await expect(item(page, b.id)).toBeFocused();
  });

  test('Shift+F10 で右クリックメニューを開き、キーボードで選べる。Esc で閉じるとノードへ戻る', async ({ page }) => {
    const { p } = await setup(page);
    const menu = page.locator('.wpem-ctx');
    await item(page, p.id).focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await expect(menu.locator('.wpem-ctx__header')).toContainText(p.title.raw);
    // 最初の項目にフォーカスが移る。↑↓・Home・End で項目を移る
    await expect(menu.locator('.wpem-ctx__item', { hasText: '編集' }).first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.locator('.wpem-ctx__item').nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(menu.locator('.wpem-ctx__item:not([disabled])').last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(menu.locator('.wpem-ctx__item').first()).toBeFocused();
    // Esc: 閉じて、ノードへ戻る
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(item(page, p.id)).toBeFocused();

    // 開いたまま「?」: メニューを閉じて一覧を開く。一覧を閉じるとノードへ戻る（消えた項目へは戻せないため）
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('?');
    const help = page.locator('.wpem-modal[aria-label="キーボード操作"]');
    await expect(help).toBeVisible();
    await expect(menu).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await expect(item(page, p.id)).toBeFocused();

    // 選ぶ: 「下書きへ」→ 状態が変わる
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    for (let i = 0; i < 12; i++) {
      // eslint-disable-next-line no-await-in-loop
      if (await page.evaluate(() => document.activeElement.textContent.includes('下書き'))) break;
      // eslint-disable-next-line no-await-in-loop
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect.poll(() => statusOf(page, p.id)).toBe('draft');
    await expect(row(page, p.id)).toHaveClass(/is-draft/);
    await expect(item(page, p.id)).toBeFocused();

    // メニューキーでも開ける（見出しは見出しのメニュー）
    await rootItem(page, '固定ページ').focus();
    await page.keyboard.press('ContextMenu');
    await expect(menu.locator('.wpem-ctx__header')).toHaveText('固定ページ');
    await page.keyboard.press('Escape');
    await expect(rootItem(page, '固定ページ')).toBeFocused();
  });

  test('Delete でゴミ箱へ移す（確認と「元に戻す」付き）。フォーカスは隣の項目へ移る', async ({ page }) => {
    const { p, kids } = await setup(page);
    const [a, b] = kids;
    const dialog = page.locator('.wpem-modal');
    await openP(page, p, kids);
    await item(page, a.id).focus();

    // 確認を Esc でやめると、何もせずノードへ戻る
    await page.keyboard.press('Delete');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.wpem-modal__footer .wpem-btn', { hasText: 'キャンセル' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(item(page, a.id)).toBeFocused();
    expect(await statusOf(page, a.id)).toBe('publish');

    // 確認して実行（Tab で「ゴミ箱へ移動」へ移って Enter）
    await page.keyboard.press('Delete');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(dialog.locator('.wpem-btn--danger')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-toast', { hasText: 'ゴミ箱へ移動しました' })).toBeVisible();
    expect(await statusOf(page, a.id)).toBe('trash');
    await expect(row(page, a.id)).toHaveCount(0);
    // なくなった項目の位置に来た項目へフォーカスが移る
    await expect(item(page, b.id)).toBeFocused();

    // 元に戻す
    await page.locator('.wpem-toast__action', { hasText: '元に戻す' }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => statusOf(page, a.id)).toBe('publish');
    await expect(row(page, a.id)).toBeVisible();
  });

  test('「/」でツリーの検索欄へ移る。入力欄で打った「/」「?」は文字として入る', async ({ page }) => {
    const { p } = await setup(page);
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    const search = page.locator('.wpem-tree-search input');

    // 入力欄では文字として入り、フォーカスは移らない
    await page.locator('#wpem-title').focus();
    await page.keyboard.press('End');
    await page.keyboard.type('/a?');
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw}/a?`);
    await expect(page.locator('#wpem-title')).toBeFocused();
    await expect(page.locator('.wpem-modal')).toHaveCount(0);
    await page.locator('#wpem-title').fill(p.title.raw);

    // 入力欄の外では検索欄へ
    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('/');
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('');
    // 検索結果も矢印キーで移れて、Enter で開ける
    await search.fill(p.title.raw);
    const result = page.locator('.wpem-tree--results li[role=treeitem]');
    await expect(result).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(result).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`#/resource/${p.id}$`));
  });

  test('Alt+T でツリーへ、Alt+M で右ペインの見出しへ、Alt+N で新規作成へ移る', async ({ page }) => {
    const { p } = await setup(page);
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    await page.locator('#wpem-title').focus();
    await page.keyboard.press('Alt+t');
    await expect(tabStop(page)).toBeFocused();
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);

    await page.keyboard.press('Alt+m');
    await expect(page.locator('#wpem-main .wpem-screen-title')).toBeFocused();

    // ツリー欄を隠していても、Alt+T で表示してフォーカスを移す
    await page.locator('.wpem-topbar__tree-toggle').click();
    await expect(page.locator('.wpem-shell')).toHaveClass(/is-tree-hidden/);
    await page.keyboard.press('Alt+t');
    await expect(page.locator('.wpem-shell')).not.toHaveClass(/is-tree-hidden/);
    await expect(tabStop(page)).toBeFocused();

    // Alt+N: ツリーの項目にフォーカスがあればその種類（ここでは投稿）
    await rootItem(page, 'ブログ').focus();
    await page.keyboard.press('Alt+n');
    await expect(page).toHaveURL(/#\/new\/post$/);
    // ツリーの外では「＋」ボタンと同じ種類
    await page.locator('#wpem-title').focus();
    await page.keyboard.press('Alt+m');
    await openManager(page, 'list/page');
    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('Alt+n');
    await expect(page).toHaveURL(/#\/new\/page$/);
  });

  test('「?」でキーボード操作の一覧を開き、Esc で閉じると元の場所へ戻る', async ({ page }) => {
    const { p } = await setup(page);
    const dialog = page.locator('.wpem-modal[aria-label="キーボード操作"]');
    await item(page, p.id).focus();
    await page.keyboard.press('?');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.wpem-keys__section')).toHaveCount(3);
    await expect(dialog.locator('kbd', { hasText: /^Alt$/ }).first()).toBeVisible();
    // 開いている間は、ほかのショートカットは働かない
    await page.keyboard.press('/');
    await expect(page.locator('.wpem-tree-search input')).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(item(page, p.id)).toBeFocused();
  });

  test('上部メニューはキーボードで開いて選べる。Esc で閉じると見出しへ戻る', async ({ page }) => {
    await openManager(page);
    const top = (text) => page.locator('.wpem-menu__bar > .wpem-menu__top', { has: page.locator('> button', { hasText: text }) });
    const site = top('サイト');
    const content = top('コンテンツ');
    await site.locator('> button').focus();
    // Enter: 開いて最初の項目へ
    await page.keyboard.press('Enter');
    await expect(site.locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(site.locator('.wpem-menu__drop a').nth(1)).toBeFocused();
    // Esc: 閉じて見出しへ戻る
    await page.keyboard.press('Escape');
    await expect(site.locator('.wpem-menu__drop')).toHaveCount(0);
    await expect(site.locator('> button')).toBeFocused();
    await expect(site.locator('> button')).toHaveAttribute('aria-expanded', 'false');

    // → で隣のメニューへ、↓ で開く。項目で → を押すと隣のメニューを開く
    await page.keyboard.press('ArrowRight');
    await expect(content.locator('> button')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(content.locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(site.locator('.wpem-menu__drop a').first()).toBeFocused();
    await expect(content.locator('.wpem-menu__drop')).toHaveCount(0);

    // ↑ で最後の項目（キーボード操作）へ回り、Enter で一覧を開く。閉じると見出しへ戻る
    await page.keyboard.press('ArrowUp');
    await expect(site.locator('.wpem-menu__drop a').last()).toBeFocused();
    await expect(site.locator('.wpem-menu__drop a').last()).toHaveText('キーボード操作');
    await page.keyboard.press('Enter');
    const dialog = page.locator('.wpem-modal[aria-label="キーボード操作"]');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(site.locator('> button')).toBeFocused();

    // メニューの項目で「?」を押すと、メニューを閉じて一覧を開く。閉じると見出しへ戻る（消えた項目へは戻せないため）
    await page.keyboard.press('Enter');
    await expect(site.locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('?');
    await expect(dialog).toBeVisible();
    await expect(site.locator('.wpem-menu__drop')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(site.locator('> button')).toBeFocused();

    // 項目を Enter で選ぶと画面を移る
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/list\//);
    await expect(content.locator('.wpem-menu__drop')).toHaveCount(0);
  });

  test('ツリーから選ぶモードでは、Enter で選び、Esc でやめる', async ({ page }) => {
    const { p, q } = await setup(page);
    await openManager(page, `resource/${q.id}`);
    await ensurePagesExpanded(page);
    await expect(page.locator('#wpem-title')).toHaveValue(q.title.raw);
    const attrs = page.locator('.wpem-collapsible__head', { hasText: 'ページ属性' });
    if ((await attrs.getAttribute('aria-expanded')) !== 'true') await attrs.click();
    const pickButton = page.locator('.wpem-btn', { hasText: 'ツリーから選択' });

    // 始めるとツリーへフォーカスが移る。Esc でやめると、ボタンへ戻る
    await pickButton.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await expect(tabStop(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);
    await expect(pickButton).toBeFocused();

    // Enter で選ぶ（画面は移らない）
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await item(page, p.id).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-tree-pick')).toHaveCount(0);
    await expect(page.locator('.wpem-parent-field__value')).toContainText(p.title.raw);
    await expect(page).toHaveURL(new RegExp(`#/resource/${q.id}$`));
    await expect(pickButton).toBeFocused();
  });

  test('一括移動の移動先も Enter で選べる', async ({ page }) => {
    const { p, q, kids } = await setup(page);
    const [a] = kids;
    await openP(page, p, kids);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await expect(count(page)).toHaveText('1 件を選択中');
    await bar(page).locator('.wpem-tree-bulk__btn', { hasText: '移動' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-tree-pick')).toBeVisible();
    await expect(tabStop(page)).toBeFocused();
    await item(page, q.id).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.wpem-toast', { hasText: '移動しました' })).toBeVisible();
    await expect.poll(async () => (await rest(page, { path: `/wp/v2/pages/${a.id}?context=edit&_fields=parent` })).parent).toBe(q.id);
  });

  test('スマホ幅の上部メニュー: ←→ は隠れたメニューへ移らず、メニューから開いた一覧を閉じると「メニュー」ボタンへ戻る', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // openManager はツリーが見えるのを待つが、スマホ幅のツリーは閉じた引き出しなので、画面の枠と上部メニューを待つ
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/`);
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await expect(page.locator('.wpem-topbar__menu-toggle')).toBeVisible();
    // 「メニュー」を閉じているとき、ユーザーのメニューで ←→ を押しても、隠れている主メニューへは移らない
    const user = page.locator('.wpem-usermenu');
    await user.locator('> button').focus();
    await page.keyboard.press('ArrowDown');
    await expect(user.locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(user.locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(user.locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(user.locator('> button')).toBeFocused();

    // 「メニュー」の「サイト」から「キーボード操作」を選ぶ。一覧を閉じると、見えている「メニュー」ボタンへ戻る
    const toggle = page.locator('.wpem-topbar__menu-toggle');
    await toggle.click();
    const site = page.locator('.wpem-menu__bar > .wpem-menu__top', { has: page.locator('> button', { hasText: 'サイト' }) });
    await site.locator('> button').click();
    await site.locator('.wpem-menu__drop a', { hasText: 'キーボード操作' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('.wpem-modal[aria-label="キーボード操作"]');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#wpem-main-menu')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  test('スマホ幅では Alt+T でツリーの引き出しを開いてフォーカスを移す', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/list/post`);
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    const tree = page.locator('.wpem-tree-pane');
    await expect(tree).toBeHidden();
    await page.keyboard.press('Alt+t');
    await expect(page.locator('.wpem-shell')).toHaveClass(/is-drawer-open/);
    await expect(tree).toBeVisible();
    await expect(tabStop(page)).toBeFocused();
    // Alt+M で本文へ戻ると、引き出しは閉じる
    await page.keyboard.press('Alt+m');
    await expect(page.locator('.wpem-shell')).not.toHaveClass(/is-drawer-open/);
    await expect(page.locator('#wpem-main .wpem-screen-title')).toBeFocused();
  });
});
