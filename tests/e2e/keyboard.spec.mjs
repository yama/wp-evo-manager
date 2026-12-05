// キーボード操作: ツリー（矢印キー・Home/End・文字の入力・Enter・Space・Shift+矢印・右クリックメニュー・Delete）、
// 画面全体のショートカット（/・g t・g m・g h・g s・g l・g n・g w・c・?）、上部メニュー、ツリーから選ぶモード、スマホ幅
import { test, expect } from '@playwright/test';
import { MANAGER, openManager, rest, createPage, deletePages, ensurePagesExpanded, unique, treeItem as item, treeRow as row, bulkBar as bar, bulkCount as count, pageStatus as statusOf, toast } from './helpers.mjs';

test.describe('キーボード操作', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  const rootItem = (page, label) => page.locator('.wpem-tree > li.wpem-tree__root', { has: page.locator('> .wpem-node .wpem-node__title', { hasText: new RegExp(`^${label}$`) }) });
  const items = (page) => page.locator('.wpem-tree li[role=treeitem]');
  const tabStop = (page) => page.locator('.wpem-tree li[role=treeitem][tabindex="0"]');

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
    // 続けて打った文字のまとまりは、少し間が空くと区切る（Tree.jsx の TYPE_AHEAD_MS）。間は時計を進めて作る
    await page.clock.install();
    const { p, q, kids } = await setup(page);
    await rootItem(page, '固定ページ').focus();
    // 続けて打った文字はひとまとまり
    await page.keyboard.type('zkbd-q');
    await expect(item(page, q.id)).toBeFocused();
    await page.clock.fastForward(900);
    // 同じ文字の連打は、その文字で始まる項目を順に巡る
    await page.keyboard.press('z');
    await expect(item(page, p.id)).toBeFocused();
    await page.keyboard.press('z');
    await expect(item(page, q.id)).toBeFocused();
    await page.clock.fastForward(900);
    // 閉じた枝の中の項目は対象にならない（見えている項目だけ）。開けば対象になる
    await page.keyboard.press('y');
    await expect(item(page, q.id)).toBeFocused();
    await page.clock.fastForward(900);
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
      if (await page.evaluate(() => document.activeElement.textContent.includes('下書き'))) break;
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
    await expect(toast(page, 'ゴミ箱へ移動しました')).toBeVisible();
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

  test('g t でツリーへ、g m で右ペインの見出しへ、c で新規作成へ移る。入力欄の中では文字として入る', async ({ page }) => {
    const { p } = await setup(page);
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    // 入力欄の中では文字として入り、フォーカスは移らない（編集中の内容を変えないよう、ツリーの検索欄で確かめる）
    const search = page.locator('.wpem-tree-search input');
    await search.focus();
    await page.keyboard.type('gtc');
    await expect(search).toHaveValue('gtc');
    await expect(search).toBeFocused();
    await search.fill('');

    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('g');
    await page.keyboard.press('t');
    await expect(tabStop(page)).toBeFocused();

    // ツリーの中でも「g」「c」はショートカット（文字で始まる項目へは移らない）
    await page.keyboard.press('g');
    await page.keyboard.press('m');
    await expect(page.locator('#wpem-main .wpem-screen-title')).toBeFocused();

    // ツリー欄を隠していても、g t で表示してフォーカスを移す
    await page.locator('.wpem-topbar__tree-toggle').click();
    await expect(page.locator('.wpem-shell')).toHaveClass(/is-tree-hidden/);
    await page.keyboard.press('g');
    await page.keyboard.press('t');
    await expect(page.locator('.wpem-shell')).not.toHaveClass(/is-tree-hidden/);
    await expect(tabStop(page)).toBeFocused();

    // c: ツリーの項目にフォーカスがあればその種類（ここでは投稿）
    await rootItem(page, 'ブログ').focus();
    await page.keyboard.press('c');
    await expect(page).toHaveURL(/#\/new\/post$/);
    // ツリーの外では「＋」ボタンと同じ種類
    await openManager(page, 'list/page');
    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('c');
    await expect(page).toHaveURL(/#\/new\/page$/);
  });

  test('g h でホーム、g s で設定へ移り、g l で種類を選んで一覧へ移る', async ({ page }) => {
    await openManager(page, 'list/post');
    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('g');
    await page.keyboard.press('s');
    await expect(page).toHaveURL(/#\/settings\/general$/);
    await page.keyboard.press('g');
    await page.keyboard.press('h');
    await expect(page).toHaveURL(/#\/$/);

    // g l: 種類の一覧が開き、最初の項目にフォーカスがある。↓ で移り、数字のキーで選ぶ
    await page.keyboard.press('g');
    await page.keyboard.press('l');
    const picker = page.locator('.wpem-modal[aria-label="一覧へ移る"]');
    await expect(picker).toBeVisible();
    const choices = picker.locator('.wpem-list-picker__item');
    await expect(choices.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(choices.nth(1)).toBeFocused();
    const second = await page.evaluate(() => window.wpemBoot.postTypes[1].name);
    await page.keyboard.press('2');
    await expect(picker).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#/list/${second}$`));
  });

  test('g n で上部メニューの最初の見出しへ、g w で「WordPress」メニューを開いて絞り込みの欄へ移る', async ({ page }) => {
    await openManager(page, 'list/post');
    const start = page.locator('.wpem-screen-header .wpem-btn').first();
    await start.focus();
    await page.keyboard.press('g');
    await page.keyboard.press('n');
    await expect(page.locator('.wpem-menu__bar > .wpem-menu__top > button').first()).toBeFocused();

    await start.focus();
    await page.keyboard.press('g');
    await page.keyboard.press('w');
    const filter = page.locator('.wpem-menu__top[data-menu="wp"] .wpem-menu__filter input');
    await expect(filter).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(filter).toHaveCount(0);

    // スマホ幅では見出しを隠しているので、g n は「メニュー」ボタンへ
    await page.setViewportSize({ width: 390, height: 844 });
    await start.focus();
    await page.keyboard.press('g');
    await page.keyboard.press('n');
    await expect(page.locator('.wpem-topbar__menu-toggle')).toBeFocused();
  });

  test('「g」のあとは次のキーを待つ間だけ案内を出し、時間がたつか Esc で待つのをやめる', async ({ page }) => {
    await page.clock.install();
    await openManager(page, 'list/post');
    const hint = page.locator('.wpem-shortcut-hint');
    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('g');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('ツリー');
    // 1.5 秒たつと待つのをやめ、そのあとの「t」は何もしない
    await page.clock.fastForward(1600);
    await expect(hint).toHaveCount(0);
    await page.keyboard.press('t');
    await expect(tabStop(page)).not.toBeFocused();
    // Esc でも待つのをやめる
    await page.keyboard.press('g');
    await expect(hint).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await page.keyboard.press('t');
    await expect(tabStop(page)).not.toBeFocused();
  });

  test('vim 風のキーは既定でオフで、「?」の一覧でオンにすると、ツリーで j・k・h・l・x・G・g g・o が効き、次に開いたときも続く', async ({ page }) => {
    const { p, kids } = await setup(page);
    const dialog = page.locator('.wpem-modal[aria-label="キーボード操作"]');
    const vimToggle = dialog.getByLabel('vim 風のキーを使う（このブラウザに保存）');
    await item(page, p.id).focus();
    await page.keyboard.press('?');
    await expect(vimToggle).not.toBeChecked();
    await vimToggle.check();
    await expect(dialog.locator('kbd', { hasText: /^j$/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(item(page, p.id)).toBeFocused();

    // l: 開く / l: 最初の子へ / j・k: 次・前の項目 / h: 親へ / h: 閉じる
    await page.keyboard.press('l');
    await expect(row(page, kids[0].id)).toBeVisible();
    await page.keyboard.press('l');
    await expect(item(page, kids[0].id)).toBeFocused();
    await page.keyboard.press('j');
    await expect(item(page, kids[1].id)).toBeFocused();
    await page.keyboard.press('k');
    await expect(item(page, kids[0].id)).toBeFocused();
    // x: 選択の切り替え
    await page.keyboard.press('x');
    await expect(item(page, kids[0].id)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('x');
    await expect(item(page, kids[0].id)).toHaveAttribute('aria-selected', 'false');
    await page.keyboard.press('h');
    await expect(item(page, p.id)).toBeFocused();
    await page.keyboard.press('h');
    await expect(row(page, kids[0].id)).toBeHidden();
    // G・g g: 最後・最初の項目
    await page.keyboard.press('G');
    const lastKey = await page.evaluate(() => document.activeElement.dataset.key);
    await page.keyboard.press('g');
    await page.keyboard.press('g');
    await expect(items(page).first()).toBeFocused();
    expect(lastKey).not.toBe(await page.evaluate(() => document.activeElement.dataset.key));
    // オンの間は、文字で項目へ移らない（P のタイトルは Z で始まる）
    await page.keyboard.press('z');
    await expect(items(page).first()).toBeFocused();
    // o: 開く
    await item(page, p.id).focus();
    await page.keyboard.press('o');
    await expect(page).toHaveURL(new RegExp(`#/resource/${p.id}$`));

    // ブラウザに覚え、開き直してもオンのまま
    await openManager(page);
    await page.keyboard.press('?');
    await expect(vimToggle).toBeChecked();
  });

  test('vim 風のキーがオンなら、一覧の行を j・k・G・g g で移り、x で選び、o で開く', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('wpem.keys.vim', '1'));
    await openManager(page, 'list/page');
    const rows = page.locator('#wpem-main table.wpem-table > tbody > tr');
    await expect(rows.nth(2)).toBeVisible();
    await page.locator('.wpem-screen-title').click();
    // 行にフォーカスがなければ、最初の行から
    await page.keyboard.press('j');
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press('j');
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('k');
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press('x');
    await expect(rows.first().locator('.wpem-col-check input')).toBeChecked();
    await page.keyboard.press('x');
    await expect(rows.first().locator('.wpem-col-check input')).not.toBeChecked();
    await page.keyboard.press('G');
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press('g');
    await page.keyboard.press('g');
    await expect(rows.first()).toBeFocused();
    const href = await rows.first().locator('a.wpem-title-link').getAttribute('href');
    // 文字を選んだままでも、キーでは開く（マウスのクリックは、選択中は開かない）
    await rows.first().locator('a.wpem-title-link').evaluate((a) => window.getSelection().selectAllChildren(a));
    await page.keyboard.press('o');
    await expect.poll(() => new URL(page.url()).hash).toBe(href);
  });

  test('vim 風のキーがオンなら、一覧のない画面では j・k で右ペインをスクロールし、メニューでは h・j・k・l が矢印キーとして動く', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('wpem.keys.vim', '1'));
    await page.setViewportSize({ width: 1280, height: 480 });
    await openManager(page, 'settings/general');
    const main = page.locator('#wpem-main');
    await expect(page.locator('.wpem-screen-title')).toBeVisible();
    await page.locator('.wpem-screen-title').click();
    const scrollTop = () => main.evaluate((el) => el.scrollTop);
    const SCROLL_A_LITTLE = 40; // j 1 回分。G はそれより下まで動く
    // どの部品も受けなければ、右ペインをスクロールする
    await page.keyboard.press('j');
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await page.keyboard.press('k');
    await expect.poll(scrollTop).toBe(0);
    // G・g g: いちばん下・上へ
    await page.keyboard.press('G');
    await expect.poll(scrollTop).toBeGreaterThan(SCROLL_A_LITTLE);
    await page.keyboard.press('g');
    await page.keyboard.press('g');
    await expect.poll(scrollTop).toBe(0);

    // 上部メニュー: j で開いて項目を移り、k で戻り、l で隣のメニューへ（メニューは閉じない）
    const top = (text) => page.locator('.wpem-menu__bar > .wpem-menu__top', { has: page.locator('> button', { hasText: text }) });
    await top('サイト').locator('> button').focus();
    await page.keyboard.press('j');
    await expect(top('サイト').locator('.wpem-menu__drop a').first()).toBeFocused();
    await page.keyboard.press('j');
    await expect(top('サイト').locator('.wpem-menu__drop a').nth(1)).toBeFocused();
    await page.keyboard.press('k');
    await expect(top('サイト').locator('.wpem-menu__drop a').first()).toBeFocused();
    // G・g g: 最後・最初の項目（「g」でメニューは閉じない）
    await page.keyboard.press('G');
    await expect(top('サイト').locator('.wpem-menu__drop a').last()).toBeFocused();
    await page.keyboard.press('g');
    await page.keyboard.press('g');
    await expect(top('サイト').locator('.wpem-menu__drop a').first()).toBeFocused();
    await expect(page.locator('.wpem-shortcut-hint')).toHaveCount(0);
    await page.keyboard.press('l');
    await expect(top('コンテンツ').locator('.wpem-menu__drop')).toBeVisible();
    await page.keyboard.press('h');
    await expect(top('サイト').locator('.wpem-menu__drop')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-menu__drop')).toHaveCount(0);

    // モーダルの中では、モーダルの本文をスクロールし、後ろの右ペインは動かさない
    await page.locator('.wpem-screen-title').click();
    await page.keyboard.press('?');
    const body = page.locator('.wpem-modal[aria-label="キーボード操作"] .wpem-modal__body');
    await expect(body).toBeVisible();
    await page.keyboard.press('j');
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await scrollTop()).toBe(0);
  });

  test('「?」でキーボード操作の一覧を開き、Esc で閉じると元の場所へ戻る', async ({ page }) => {
    const { p } = await setup(page);
    const dialog = page.locator('.wpem-modal[aria-label="キーボード操作"]');
    await item(page, p.id).focus();
    await page.keyboard.press('?');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.wpem-keys__section')).toHaveCount(4); // どこでも・ツリー・メニュー・vim 風のキー
    // 最初のフォーカスは「閉じる」（vim 風のキーのチェックボックスではない。開いてすぐ Enter で閉じられる）
    await expect(dialog.locator('.wpem-modal__footer .wpem-btn--primary')).toBeFocused();
    // 続けて押すキー（g t など）を並べ、Alt のショートカットはもうない
    await expect(dialog.locator('kbd', { hasText: /^g$/ }).first()).toBeVisible();
    await expect(dialog.locator('kbd', { hasText: /^(Alt|Option)$/ })).toHaveCount(0);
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
    await expect(toast(page, '移動しました')).toBeVisible();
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

  test('スマホ幅では g t でツリーの引き出しを開いてフォーカスを移す', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/list/post`);
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    const tree = page.locator('.wpem-tree-pane');
    await expect(tree).toBeHidden();
    await page.keyboard.press('g');
    await page.keyboard.press('t');
    await expect(page.locator('.wpem-shell')).toHaveClass(/is-drawer-open/);
    await expect(tree).toBeVisible();
    await expect(tabStop(page)).toBeFocused();
    // g m で本文へ戻ると、引き出しは閉じる
    await page.keyboard.press('g');
    await page.keyboard.press('m');
    await expect(page.locator('.wpem-shell')).not.toHaveClass(/is-drawer-open/);
    await expect(page.locator('#wpem-main .wpem-screen-title')).toBeFocused();
  });
});
