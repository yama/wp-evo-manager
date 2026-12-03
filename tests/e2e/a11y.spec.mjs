// アクセシビリティの自動点検（axe-core）。主な画面を WCAG 2.1 AA の規則で調べ、重大度 serious・critical の違反が
// ないことを確かめる。点検の方法・直したもの・対象外にしたものは docs/PLAN.md の「アクセシビリティの点検」の章。
// 自動の点検で分かるのは一部（名前・ラベル・コントラスト・ARIA の使い方など）だけで、スクリーンリーダーでの実機確認の代わりにはならない。
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { MANAGER, openManager, pageIdBySlug, ensurePagesExpanded, treeNode } from './helpers.mjs';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const BLOCKING = ['serious', 'critical'];

// 当プラグインが作っていない部分（点検しない）。理由はそれぞれのコメント
const EXCLUDE = [
  // 本文のリッチテキスト（WordPress 同梱の TinyMCE）のツールバー。ボタンの名前は外側の要素にあり、中の button に
  // role="presentation" と tabindex="-1" を付ける作りが「名前のないボタン」「入れ子の操作要素」と判定される
  '.mce-tinymce',
  // 標準の管理画面を出している iframe（WordPress コア・ほかのプラグインの画面）
  '.wpem-classic__frame',
];

// 誤検知として除く違反（規則と要素の組）。理由はそれぞれのコメント
const FALSE_POSITIVES = [
  // CodeMirror（WordPress 同梱）のスクロール領域。キーボードの入力は領域の外の隠しテキストエリアが受け、
  // 矢印キーなどでスクロールもできるが、axe は領域の中にフォーカスできるものがないと判定する
  { rule: 'scrollable-region-focusable', target: /\.CodeMirror-scroll/ },
  // ツリーの項目（li[role="treeitem"]）は、WAI-ARIA のツリービューの作りどおり子の一覧（role="group"）を中に持つ。
  // 読み上げ名は aria-label で項目のタイトルだけにしている（付けないと子孫のタイトルまで名前になる）が、
  // axe は子の一覧の文字まで「見えている文字」に数えて、名前に含まれていないと判定する
  { rule: 'label-content-name-mismatch', target: /^li\[/ },
];

async function blockingViolations(page) {
  const builder = new AxeBuilder({ page }).withTags(TAGS);
  for (const sel of EXCLUDE) builder.exclude(sel);
  const { violations } = await builder.analyze();
  return violations
    .filter((v) => BLOCKING.includes(v.impact))
    .map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.map((n) => n.target.join(' ')).filter((t) => !FALSE_POSITIVES.some((f) => f.rule === v.id && f.target.test(t))),
    }))
    .filter((v) => v.targets.length);
}

async function show(page, route, ready) {
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/${route}`);
  // 中身の要素は、画面によっては隠れたもの（畳まれた表など）が先に来るので、見えているものを待つ
  await expect(page.locator(ready).filter({ visible: true }).first()).toBeVisible();
}

const SCREENS = [
  // [名前, 画面の URL のハッシュ, 中身が出たことを確かめる要素]
  ['ホーム', '', '.wpem-widget[data-widget="system"] .wpem-dl'],
  ['固定ページの一覧', 'list/page', '.wpem-table tbody tr'],
  ['新規作成', 'new/page', '#wpem-title'],
  ['メディア', 'media', '.wpem-media-grid, .wpem-empty'],
  ['ユーザーの一覧', 'users', '.wpem-table tbody tr'],
  ['ユーザーの編集', 'user/1', '.wpem-form input[type="email"]'],
  ['カテゴリー', 'terms/category', '.wpem-table tbody tr'],
  ['一般設定', 'settings/general', '.wpem-form select'],
  ['表示設定', 'settings/reading', '.wpem-form input[type="number"]'],
  ['部品（パターン）', 'elements/patterns', '.wpem-elements .wpem-table, .wpem-elements .wpem-empty'],
  ['部品（カスタムフィールド）', 'elements/fields', '.wpem-elements .wpem-table, .wpem-elements .wpem-empty, .wpem-fields__group'],
  ['操作の記録', 'log', '.wpem-table, .wpem-empty'],
  ['はじめに', 'welcome', '.wpem-screen'],
];

test.describe('アクセシビリティ（axe-core・WCAG 2.1 AA）', () => {
  for (const [name, route, ready] of SCREENS) {
    test(`${name}に重大な違反がない`, async ({ page }) => {
      await show(page, route, ready);
      expect(await blockingViolations(page)).toEqual([]);
    });
  }

  test('編集画面と「部品を挿入」に重大な違反がない', async ({ page }) => {
    await openManager(page);
    const id = await pageIdBySlug(page, 'about');
    await show(page, `resource/${id}`, '.wpem-content-editor .CodeMirror, .wpem-content-editor .mce-tinymce');
    expect(await blockingViolations(page)).toEqual([]);
    await page.locator('.wpem-btn', { hasText: '部品を挿入' }).click();
    await expect(page.locator('.wpem-modal')).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
  });

  test('キーボード操作の一覧・ツリーの右クリックメニュー・上部メニューに重大な違反がない', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-screen-header').first().click();
    await page.keyboard.press('?');
    await expect(page.locator('.wpem-modal')).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-modal')).toHaveCount(0);

    await ensurePagesExpanded(page);
    await treeNode(page, '会社案内').click({ button: 'right' });
    await expect(page.locator('.wpem-ctx')).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.wpem-ctx')).toHaveCount(0);

    await page.locator('.wpem-menu__top > button', { hasText: 'コンテンツ' }).click();
    await expect(page.locator('.wpem-menu__drop').first()).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
  });

  test('スマホ幅の一覧・メニュー・ツリーの引き出しに重大な違反がない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // スマホ幅ではツリーが最初は隠れているため、openManager（ツリーの表示を待つ）は使わない
    await show(page, 'list/page', '.wpem-table tbody tr');
    expect(await blockingViolations(page)).toEqual([]);
    await page.locator('.wpem-topbar__menu-toggle').click();
    await page.locator('.wpem-menu__top > button', { hasText: 'コンテンツ' }).click();
    await expect(page.locator('.wpem-menu__drop').first()).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
    await page.locator('.wpem-topbar__menu-toggle').click();
    await page.locator('.wpem-topbar__tree-toggle').click();
    await expect(page.locator('.wpem-tree .wpem-node--root').first()).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
  });
});
