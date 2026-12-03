// ホームのカードの設定（設定 → Evo 管理画面 → ダッシュボード。includes/class-dashboard.php・components/dashboard/DashboardSettings.jsx）:
// カードの表示・非表示と並び（あとから登録したカードの位置・登録されていない ID の扱い）、権限、設定で書くお知らせ（期限・相手・リンク先）。
// 設定はサイトのオプション（wpem_dashboard_layout・wpem_dashboard_notices）なので、テストのたびに消して元に戻す
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, wpPhp, asRole } from './helpers.mjs';

const card = (page, id) => page.locator(`.wpem-widget[data-widget="${id}"]`);
const row = (page, id) => page.locator(`.wpem-dash-layout [data-card="${id}"]`);
const BUILTIN = ['recent', 'my-recent', 'schedule', 'drafts', 'usual-folders', 'counts', 'system', 'error-log'];

function resetOptions() {
  wpPhp(`delete_option( 'wpem_dashboard_layout' ); delete_option( 'wpem_dashboard_notices' );`);
}

const saveDash = (page, data) => rest(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data });
const widgetIds = async (page) => (await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.map((w) => w.id);
const noticeTitles = async (page) => (await rest(page, { path: '/wpem/v1/dashboard/notices' })).notices.map((n) => n.title);

/** 設定画面（Evo 管理画面の節）を開き、ダッシュボードの節が読み込まれるのを待つ */
async function openDashSettings(page) {
  await openManager(page, 'settings/manager');
  await expect(page.locator('.wpem-dash-layout [data-card]').first()).toBeVisible();
}

/** ヘッダーの「保存」を押し、ダッシュボードの設定の保存を待つ */
async function clickSave(page) {
  const saved = page.waitForResponse((r) => /dashboard(%2F|\/)settings/.test(r.url()) && r.request().method() === 'POST');
  await page.locator('.wpem-screen-header').getByRole('button', { name: '保存' }).click();
  const res = await saved;
  return res;
}

test.describe('ホームのカードの設定', () => {
  test.beforeEach(() => resetOptions());
  test.afterEach(() => resetOptions());

  test('設定画面でカードを隠し、並べ替えると、ホームと一覧に反映される（キーボードで操作できる）', async ({ page }) => {
    await openDashSettings(page);
    // 登録されているカードがすべて、登録の順に並ぶ（列と見せる相手つき）
    const ids = await page.locator('.wpem-dash-layout [data-card]').evaluateAll((els) => els.map((e) => e.dataset.card));
    expect(ids.slice(0, BUILTIN.length)).toEqual(BUILTIN);
    await expect(row(page, 'recent').locator('.wpem-badge')).toHaveText('2 列ぶん');
    await expect(row(page, 'schedule').locator('.wpem-badge')).toHaveText('右の列');
    await expect(row(page, 'wpem-dev-sample')).toContainText('編集者');
    await expect(row(page, 'wpem-dev-sample')).not.toContainText('投稿者');

    // 隠す: システム情報
    await row(page, 'system').getByRole('checkbox').uncheck();
    await expect(row(page, 'system')).toHaveClass(/is-hidden/);
    // 並べ替え: 下書き（4 番目）を上へ 2 回。キーボード（Enter）で押し、フォーカスは動かしたカードのボタンに残る
    const up = row(page, 'drafts').locator('[data-move="up"]');
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(row(page, 'drafts').locator('[data-move="up"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(row(page, 'drafts').locator('[data-move="up"]')).toBeFocused();
    await expect(page.locator('.wpem-dash-layout [data-card]').nth(1)).toHaveAttribute('data-card', 'drafts');
    await expect(page.getByRole('status').filter({ hasText: '番目に移しました' })).toHaveText(/「.+」を \d+ 件中の 2 番目に移しました。/);
    // 先頭まで動かすと「上へ」は押せなくなり、フォーカスは「下へ」に移る
    await row(page, 'drafts').locator('[data-move="up"]').press('Enter');
    await expect(row(page, 'drafts').locator('[data-move="up"]')).toBeDisabled();
    await expect(row(page, 'drafts').locator('[data-move="down"]')).toBeFocused();
    await row(page, 'drafts').locator('[data-move="down"]').press('Enter');

    const res = await clickSave(page);
    expect(res.status()).toBe(200);
    const stored = JSON.parse(wpPhp(`echo wp_json_encode( get_option( 'wpem_dashboard_layout' ) );`));
    expect(stored.order.slice(0, 8)).toEqual(['recent', 'drafts', 'my-recent', 'schedule', 'usual-folders', 'counts', 'system', 'error-log']);
    expect(stored.hidden).toEqual(['system']);

    // 一覧の API: 隠したものは除き、並びを当てる
    const list = await widgetIds(page);
    expect(list).not.toContain('system');
    expect(list.slice(0, 6)).toEqual(['recent', 'drafts', 'my-recent', 'schedule', 'usual-folders', 'counts']);

    // ホーム: 左の列で、下書きが自分の最近の編集より上に来る。システム情報は出ない
    await openManager(page);
    const main = page.locator('.wpem-dash-col--main > .wpem-widget');
    await expect(main.first()).toHaveAttribute('data-widget', 'drafts');
    await expect(main.nth(1)).toHaveAttribute('data-widget', 'my-recent');
    await expect(card(page, 'recent')).toBeVisible();
    await expect(card(page, 'system')).toHaveCount(0);

    // 隠したカードのデータも返さない（サイトのコードが登録したカード）
    await saveDash(page, { layout: { order: [], hidden: ['wpem-dev-sample'] } });
    const err = await restError(page, { path: '/wpem/v1/dashboard/widgets/wpem-dev-sample' });
    expect(err.status).toBe(404);
    expect(err.code).toBe('wpem_widget_hidden');
    await openManager(page);
    await expect(card(page, 'recent')).toBeVisible();
    await expect(card(page, 'wpem-dev-sample')).toHaveCount(0);
  });

  test('あとから登録されたカードは priority の位置に入り、登録されていない ID は捨てる', async ({ page, context, baseURL }) => {
    await openManager(page);
    // 組み込みのカードの並びを入れ替えて保存する（あとから登録するカードはまだない）
    const order = ['system', 'recent', 'my-recent', 'schedule', 'drafts', 'usual-folders', 'counts', 'error-log', 'wpem-dev-sample'];
    const saved = await saveDash(page, { layout: { order: ['nope', ...order, 'system'], hidden: ['nope', 5, 'counts', 'counts'] } });
    expect(saved.widgets.map((w) => w.id)).toEqual(order);
    const stored = JSON.parse(wpPhp(`echo wp_json_encode( get_option( 'wpem_dashboard_layout' ) );`));
    expect(stored).toEqual({ order, hidden: ['counts'] });

    // priority 25 のカードを登録させる → priority の順で 1 つ前（my-recent・20）のすぐ後ろに入る
    await context.addCookies([{ name: 'wpem_e2e_dashboard_late', value: '1', url: baseURL }]);
    expect(await widgetIds(page)).toEqual(['system', 'recent', 'my-recent', 'wpem-e2e-late', 'schedule', 'drafts', 'usual-folders', 'error-log', 'wpem-dev-sample']);
    await openDashSettings(page);
    await expect(page.locator('.wpem-dash-layout [data-card]').nth(3)).toHaveAttribute('data-card', 'wpem-e2e-late');
    await openManager(page);
    await expect(card(page, 'wpem-e2e-late').locator('.wpem-widget-list__item')).toHaveText('あとから');

    // 保存された ID の中に、もう登録されていないものがあっても無視する
    wpPhp(`update_option( 'wpem_dashboard_layout', array( 'order' => array( 'gone', 'counts', 'recent' ), 'hidden' => array( 'gone' ) ) );`);
    const ids = await widgetIds(page);
    // 保存されていないものは、priority の順で 1 つ前のカードのすぐ後ろに入る（system・error-log・サンプルは counts の後ろ、ほかは recent の後ろ）
    expect(ids).toEqual(['counts', 'system', 'error-log', 'wpem-dev-sample', 'recent', 'my-recent', 'wpem-e2e-late', 'schedule', 'drafts', 'usual-folders']);
  });

  test('管理者でないユーザーは、設定を読むことも保存することもできない', async ({ browser }) => {
    await asRole(browser, 'editor', async (page) => {
      expect((await restError(page, { path: '/wpem/v1/dashboard/settings' })).status).toBe(403);
      expect((await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { layout: { order: [], hidden: ['recent'] } } })).status).toBe(403);
    });
    expect(wpPhp(`var_export( get_option( 'wpem_dashboard_layout', 'none' ) );`)).toBe("'none'");
  });

  test('お知らせ: 期限を過ぎたもの・管理者だけのものは、相手にしか出さない（期限はサイトのタイムゾーン）', async ({ page, browser }) => {
    await openManager(page);
    // サイトのタイムゾーンで 1 時間前・1 時間後
    const [past, future] = wpPhp(`$t = current_datetime(); echo $t->modify( '-1 hour' )->format( 'Y-m-d H:i' ) . '|' . $t->modify( '+1 hour' )->format( 'Y-m-d\\TH:i' );`).split('|');
    const saved = await saveDash(page, {
      notices: [
        { title: 'E2E: 期限切れ', text: '出ない', level: 'warn', expires: past },
        { title: 'E2E: 期限内', text: '1 行目\n2 行目', level: 'urgent', expires: future, href: '#/log' },
        { title: 'E2E: 管理者だけ', text: '<b>タグ</b>は除く', audience: 'admins', href: 'https://example.com/a' },
      ],
    });
    expect(saved.notices.map((n) => n.expired)).toEqual([true, false, false]);
    expect(saved.notices[1].expires).toBe(future.replace('T', ' '));
    expect(saved.notices[2].text).toBe('タグは除く');

    const notices = (await rest(page, { path: '/wpem/v1/dashboard/notices' })).notices;
    // 設定のお知らせが先、サイトのコード（wpem_dashboard_notices）のものが後
    expect(notices.map((n) => n.title)).toEqual(['E2E: 期限内', 'E2E: 管理者だけ', 'サンプルのお知らせ']);
    expect(notices[0]).toEqual({ level: 'urgent', title: 'E2E: 期限内', text: '1 行目\n2 行目', href: '#/log' });

    await openManager(page);
    const banner = page.locator('.wpem-dash-notice', { hasText: 'E2E: 期限内' });
    await expect(banner).toHaveClass(/is-urgent/);
    await expect(banner.locator('a')).toHaveAttribute('href', '#/log');
    await expect(page.locator('.wpem-dash-notice', { hasText: 'E2E: 期限切れ' })).toHaveCount(0);

    // 編集者には、管理者だけのものを出さない
    await asRole(browser, 'editor', async (p) => {
      expect(await noticeTitles(p)).toEqual(['E2E: 期限内', 'サンプルのお知らせ']);
    });

    // 設定画面: 期限切れの印
    await openDashSettings(page);
    await expect(page.locator('[data-notice="0"] legend')).toContainText('期限切れ');
    await expect(page.locator('[data-notice="1"] legend')).not.toContainText('期限切れ');
  });

  test('お知らせのリンク先は http(s) と #/ だけ（保存では断り、直接書かれた値も表示では捨てる）', async ({ page }) => {
    await openManager(page);
    for (const href of ['javascript:alert(1)', '/wp-admin/', '#foo', 'data:text/html,x']) {
      const err = await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { notices: [{ title: 'E2E: リンク', href }] } });
      expect(err.status, href).toBe(400);
      expect(err.code, href).toBe('wpem_notice_link');
    }
    // 空のお知らせ・期限の形の誤り・数の上限
    expect((await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { notices: [{ title: ' ', text: '<b></b>' }] } })).code).toBe('wpem_notice_empty');
    expect((await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { notices: [{ title: 'x', expires: '2026-13-40 25:00' }] } })).code).toBe('wpem_notice_expires');
    const eleven = Array.from({ length: 11 }, (_, i) => ({ title: `n${i}` }));
    expect((await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { notices: eleven } })).code).toBe('wpem_notice_limit');
    expect(wpPhp(`var_export( get_option( 'wpem_dashboard_notices', 'none' ) );`)).toBe("'none'");

    // オプションに直接書かれた javascript: や相対のパスのリンクは、保存のときと同じ判定で、表示の前に捨てる
    wpPhp(`update_option( 'wpem_dashboard_notices', array(
      array( 'title' => 'E2E: 直接', 'href' => 'javascript:alert(1)', 'level' => 'bogus' ),
      array( 'title' => 'E2E: 相対', 'href' => '/wp-admin/' ),
      array( 'title' => 'E2E: 通す', 'href' => 'https://example.com/x' ),
    ) );`);
    const notices = (await rest(page, { path: '/wpem/v1/dashboard/notices' })).notices;
    expect(notices[0]).toEqual({ level: 'info', title: 'E2E: 直接', text: '', href: '' });
    expect(notices.slice(1, 3).map((n) => n.href)).toEqual(['', 'https://example.com/x']);
    const settings = await rest(page, { path: '/wpem/v1/dashboard/settings' });
    expect(settings.notices.map((n) => n.href)).toEqual(['', '', 'https://example.com/x']);
  });

  test('形の崩れたお知らせを送ると、お知らせも並びも保存しない（空の配列での全削除はできる）', async ({ page }) => {
    await openManager(page);
    await saveDash(page, { notices: [{ title: 'E2E: 残す' }] });
    for (const notices of [[null], ['x'], [{ title: 'E2E: 正しい' }, 5]]) {
      const err = await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { layout: { order: [], hidden: ['recent'] }, notices } });
      expect(err.status, JSON.stringify(notices)).toBe(400);
      expect(err.code).toBe('wpem_notice_invalid');
    }
    expect((await restError(page, { path: '/wpem/v1/dashboard/settings', method: 'POST', data: { layout: 'x' } })).status).toBe(400);
    expect(await noticeTitles(page)).toContain('E2E: 残す');
    expect(wpPhp(`var_export( get_option( 'wpem_dashboard_layout', 'none' ) );`)).toBe("'none'");
    expect(await widgetIds(page)).toContain('recent');

    // 空の配列は、意図した全削除として受け付ける
    expect((await saveDash(page, { notices: [] })).notices).toEqual([]);
    expect(await noticeTitles(page)).not.toContain('E2E: 残す');
  });

  test('タイトルのないお知らせは、本文をリンクにする（タイトルがあればタイトルだけ）', async ({ page }) => {
    await openManager(page);
    await saveDash(page, {
      notices: [
        { text: 'E2E: 本文だけ', href: '#/log' },
        { title: 'E2E: タイトルつき', text: 'E2E: 本文はリンクにしない', href: 'https://example.com/t' },
      ],
    });
    await openManager(page);
    const only = page.locator('.wpem-dash-notice', { hasText: 'E2E: 本文だけ' });
    await expect(only.locator('.wpem-dash-notice__text a')).toHaveAttribute('href', '#/log');
    const titled = page.locator('.wpem-dash-notice', { hasText: 'E2E: タイトルつき' });
    await expect(titled.locator('.wpem-dash-notice__title a')).toHaveAttribute('href', 'https://example.com/t');
    await expect(titled.locator('.wpem-dash-notice__title a')).toHaveAttribute('target', '_blank');
    await expect(titled.locator('.wpem-dash-notice__text a')).toHaveCount(0);
    await only.locator('a').click();
    await expect(page).toHaveURL(/#\/log$/);
  });

  test('数字だけの ID のカードも、隠す・並べ替えられる（ID は文字列で扱う）', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'wpem_e2e_dashboard_numeric', value: '1', url: baseURL }]);
    await openManager(page);
    const before = (await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.find((w) => w.title === 'E2E: 数字だけの ID');
    expect(before.id).toBe('2025');
    await expect(card(page, '2025').locator('.wpem-widget-list__item')).toHaveText('数字の ID');

    const saved = await saveDash(page, { layout: { order: ['2025', 'recent'], hidden: ['2025'] } });
    expect(saved.widgets.slice(0, 2).map((w) => [w.id, w.hidden])).toEqual([
      ['2025', true],
      ['recent', false],
    ]);
    expect(JSON.parse(wpPhp(`echo wp_json_encode( get_option( 'wpem_dashboard_layout' ) );`)).hidden).toEqual(['2025']);
    expect(await widgetIds(page)).not.toContain('2025');
    expect((await restError(page, { path: '/wpem/v1/dashboard/widgets/2025' })).code).toBe('wpem_widget_hidden');

    // 設定画面のチェックボックスで表示に戻す
    await openDashSettings(page);
    await expect(page.locator('.wpem-dash-layout [data-card]').first()).toHaveAttribute('data-card', '2025');
    await row(page, '2025').getByRole('checkbox').check();
    expect((await clickSave(page)).status()).toBe(200);
    expect(await widgetIds(page)).toContain('2025');
  });

  test('お知らせを設定画面で書くと、ホームにバナーが出る', async ({ page }) => {
    await openDashSettings(page);
    await page.getByRole('button', { name: 'お知らせを追加' }).click();
    const n = page.locator('[data-notice="0"]');
    await n.getByLabel('タイトル').fill('E2E: 画面で書いたお知らせ');
    await n.getByLabel('メッセージ').fill('点検のため停止します');
    await n.getByLabel('重要度').selectOption('warn');
    await n.getByLabel('リンク').fill('javascript:alert(1)');
    // 直せないリンク先は保存しない（エラーを出し、入力は残す）
    let res = await clickSave(page);
    expect(res.status()).toBe(400);
    await expect(page.locator('.wpem-toast', { hasText: 'リンク先は' })).toBeVisible();
    await n.getByLabel('リンク').fill('#/log');
    res = await clickSave(page);
    expect(res.status()).toBe(200);
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました。' })).toBeVisible();

    await openManager(page);
    const banner = page.locator('.wpem-dash-notice', { hasText: 'E2E: 画面で書いたお知らせ' });
    await expect(banner).toHaveClass(/is-warn/);
    await expect(banner.locator('.wpem-dash-notice__text')).toHaveText('点検のため停止します');
  });
});
