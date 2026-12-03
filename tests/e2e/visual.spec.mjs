// 見た目の比較（スクリーンショット）。CSS の整理などで見た目が変わっていないことを確かめる。
// 基準の画像は tests/e2e/visual.spec.mjs-snapshots/ にあり、CI の環境（互換性検証用のプラグインを入れた状態）で作る。
// 意図して見た目を変えたときは、CI を update_snapshots 付きで手動実行し、成果物 visual-snapshots を取り込む:
//   gh workflow run ci.yml --ref <ブランチ> -f update_snapshots=true
//   gh run download <実行の ID> -n visual-snapshots -D tests/e2e/visual.spec.mjs-snapshots
// 差分を目で確かめてからコミットする。CI では一致しなければジョブを失敗にする。
// ツリーや表の中身は開発環境のサンプルデータ（./bin/setup.sh）なので比べる。テストを流すたびに変わる部分
// （日付・件数・リビジョン数・最近の編集など）だけを隠して比べる。隠す部分の数字は撮る前に 0 にそろえ、
// 表の列の幅がその文字列で変わらないようにする（freezeVolatileText）。
import { test, expect } from '@playwright/test';
import { MANAGER, pageIdBySlug, openManager, wp } from './helpers.mjs';

const OPTIONS = { maxDiffPixelRatio: 0.002, animations: 'disabled' };

// 固定ページの一覧は、ID の新しい順で開く。
// 既定の並び（日付の新しい順）では、同じ秒に作られたページ（WooCommerce が有効にしたときに作る 5 件や、
// サンプルデータの bin/setup.sh で続けて作るページ）の順番が決まらず、実行ごとに行が入れ替わるため。
// ID は重ならず、サンプルデータを入れる順番で決まる（PC 幅の一覧では ID の列をそのまま比べている）
const PAGE_LIST = 'list/page?orderby=id&order=desc';

async function show(page, route, ready) {
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/${route}`);
  await expect(page.locator(ready).first()).toBeVisible();
  // フォントと画像の読み込みを待つ（遅延読み込みの画像は、読み込みが始まるとは限らないので除く）。
  // 描画が落ち着くまでの待ちは、toHaveScreenshot が続けて撮った 2 枚が一致するまで撮り直すことに任せる
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((img) => img.complete || img.loading === 'lazy'));
}

// 流すたびに変わる部分（CSS セレクター）
const VOLATILE = [
  '.wpem-node__count', // ツリーの件数
  '.wpem-table:not(.wpem-table--compact) tbody td:last-child', // 一覧の日付
  '.wpem-table tbody td.wpem-col-num', // 並び順（ツリーの移動のテストで振り直される。前後関係は変わらない）
  '.wpem-collapsible__summary', // 編集画面の「ページ属性」の要約（並び順を含む）
  '.wpem-table--compact', // ホームの最近の編集など
  '.wpem-screen-sub', // 見出しの件数
  '.wpem-pagination', // 件数
  '.wpem-media-grid', // アップロードされたファイル
  '.wpem-tab .wpem-badge, .wpem-tab__badge', // リビジョン数
  '.wpem-edit-meta', // 最終更新日時
  '.wpem-elements .wpem-table td > strong + .wpem-muted', // 部品のパターンの ID（サンプルを入れ直すたびに変わる）
  '.wpem-elements .wpem-table td.wpem-nowrap', // 部品のパターンの更新日時
];

const volatile = (page) => [
  ...VOLATILE.map((sel) => page.locator(sel)),
  // 本文の HTML のうち、画像の行（アップロード先の年月 /uploads/YYYY/MM/ と添付ファイルの ID を含む）。
  // サンプルを入れた月で変わるため。行の長さは変わらないので、折り返しの位置はそろう
  page.locator('.wpem-content-editor .CodeMirror-line', { hasText: '/wp-content/uploads/' }),
];

// 隠す部分の文字列の数字を、すべて 0 にそろえる。
// 表は列の幅を中身に合わせて決めるため、隠した列（日付・並び順など）の文字列が実行ごとに違うと、
// 列の幅の配分が小数点以下で変わり、隠していない列（作成者など）が 1px ずれることがある。
// 日本語のページでは数字がプロポーショナルなフォントで描かれることもあり、同じ桁数でも幅が変わる。
// 書式（桁数・区切り）はそのままなので、隠していない部分の見た目は変わらない
async function freezeVolatileText(page) {
  await page.evaluate((selectors) => {
    for (const el of document.querySelectorAll(selectors.join(','))) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        n.nodeValue = n.nodeValue.replace(/\d/g, '0');
      }
    }
  }, VOLATILE);
}

async function snap(page, name) {
  await freezeVolatileText(page);
  await expect(page).toHaveScreenshot(name, { ...OPTIONS, mask: volatile(page) });
}

test.describe('見た目の比較', () => {
  test.beforeAll(() => {
    // ほかのテストが途中で失敗して残ったデータを消し、ツリーと一覧の中身をそろえる
    wp('eval-file', '/dev-scripts/cleanup-e2e.php');
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // ツリーの開閉状態などをそろえる
    await page.goto(`${MANAGER}#/`);
    await page.evaluate(() => {
      try {
        window.localStorage.clear();
      } catch (e) {
        /* noop */
      }
    });
  });

  test('ホーム', async ({ page }) => {
    // 「自分が最近編集したもの」は、ほかのテストの操作（管理者の編集）で件数が変わり、下のカードの位置がずれる。
    // 空の応答に差し替えて高さをそろえる（apiFetch は /wp-json/… と ?rest_route=… のどちらも使う）
    await page.route(
      (url) => decodeURIComponent(url.href).includes('/wpem/v1/log/recent'),
      (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: [], enabled: true }) })
    );
    // 「いつものフォルダ」（操作の記録）と「エラーの記録」（サーバーのエラーログ）も、ほかのテストの操作や環境で中身が変わり、
    // 出たり出なかったりする。決まった中身に差し替えて、いつも同じ大きさで出す（表の中身は VOLATILE で隠す）
    const fixedCard = (id, columns, rows) => (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id, blocks: [{ type: 'table', columns, rows }], cached: false, time: '2026-01-01T00:00:00Z' }) });
    const link = (text, href) => ({ text, href, state: '' });
    await page.route(
      (url) => decodeURIComponent(url.href).includes('/wpem/v1/dashboard/widgets/usual-folders'),
      fixedCard('usual-folders', ['フォルダ', '種類', '編集した件数', '', ''], [
        [link('会社案内', '#/list/page?parent=1'), '固定ページ', 5, link('新規作成', '#/new/page?parent=1'), link('一覧', '#/list/page?parent=1')],
        [link('投稿', '#/list/post'), '投稿', 3, link('新規作成', '#/new/post'), link('一覧', '#/list/post')],
      ])
    );
    await page.route(
      (url) => decodeURIComponent(url.href).includes('/wpem/v1/dashboard/widgets/error-log'),
      fixedCard('error-log', ['メッセージ', '件数', '最後に起きた日時'], [
        [{ text: 'PHP Warning: Undefined array key 1 in wp-content/plugins/sample/sample.php on line 1', href: '', state: 'warn' }, 2, '2026-01-01 00:00'],
      ])
    );
    // 見出しはデータの取得より先に出るため、取得後に描かれる本体を待つ
    await show(page, '', '.wpem-dash-grid');
    await expect(page.locator('.wpem-my-recent .wpem-muted').first()).toBeVisible();
    // 部品はカードごとに読み込むので、組み込みの部品（GET /wpem/v1/dashboard）と、サンプルの部品・バナー（dev/mu-plugins/wpem-dev-dashboard.php）を待つ
    await expect(page.locator('.wpem-widget[data-widget="system"] .wpem-dl')).toBeVisible();
    await expect(page.locator('.wpem-widget[data-widget="wpem-dev-sample"] .wpem-bars')).toBeVisible();
    await expect(page.locator('.wpem-widget[data-widget="usual-folders"] table')).toBeVisible();
    await expect(page.locator('.wpem-widget[data-widget="error-log"] table')).toBeVisible();
    await expect(page.locator('.wpem-dash-notice')).toBeVisible();
    await snap(page, 'home.png');
  });

  test('固定ページの一覧', async ({ page }) => {
    await show(page, PAGE_LIST, '.wpem-table tbody tr');
    await snap(page, 'list-page.png');
  });

  test('編集画面', async ({ page }) => {
    await openManager(page);
    const id = await pageIdBySlug(page, 'about');
    await show(page, `resource/${id}`, '#wpem-title');
    await expect(page.locator('.wpem-content-editor .CodeMirror')).toBeVisible();
    await snap(page, 'edit.png');
  });

  test('部品', async ({ page }) => {
    await show(page, 'elements/patterns', '.wpem-elements .wpem-table, .wpem-elements .wpem-empty');
    await snap(page, 'elements.png');
  });

  test('設定', async ({ page }) => {
    await show(page, 'settings/reading', '.wpem-form');
    await snap(page, 'settings.png');
  });

  test('メディア', async ({ page }) => {
    // 一覧は取得後に描かれる（メディアがなければ「ありません」の案内）
    await show(page, 'media', '.wpem-media-grid, .wpem-empty');
    await snap(page, 'media.png');
  });

  test('スマホ幅: 一覧とメニュー', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await show(page, PAGE_LIST, '.wpem-table tbody tr');
    await snap(page, 'mobile-list.png');
    await page.locator('.wpem-topbar__menu-toggle').click();
    await page.locator('.wpem-menu__top > button', { hasText: 'コンテンツ' }).click();
    await snap(page, 'mobile-menu.png');
  });
});
