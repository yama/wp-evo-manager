// ホームの部品（includes/class-dashboard.php・screens/Dashboard.jsx）: 登録した部品の表示、権限、空の部品、キャッシュ、
// 失敗した部品、型ごとの表示と検証、バナー、組み込みの部品の並び、予定へのスクロール、
// 最初から入れるカード（いつものフォルダ・エラーの記録。includes/class-dashboard-cards.php）。
// 確かめ用の部品は dev/mu-plugins/wpem-dev-dashboard.php が、クッキー wpem_e2e_dashboard があるときだけ登録する
import { test, expect } from '@playwright/test';
import { MANAGER, openManager, rest, restError, authFile, wpPhp, asRole, unique } from './helpers.mjs';

const COOKIE = 'wpem_e2e_dashboard';
const card = (page, id) => page.locator(`.wpem-widget[data-widget="${id}"]`);

/** 確かめ用の部品を登録させるクッキーを付ける */
async function withTestWidgets(context, baseURL) {
  await context.addCookies([{ name: COOKIE, value: '1', url: baseURL }]);
}

/** 別の権限のユーザーで、確かめ用の部品を付けてホームを開く */
async function asRoleWithTestWidgets(browser, baseURL, role, fn) {
  const context = await browser.newContext({ storageState: authFile(role) });
  try {
    await withTestWidgets(context, baseURL);
    const page = await context.newPage();
    await page.goto(`${MANAGER}#/`);
    await page.waitForFunction(() => window.wp && window.wp.apiFetch);
    return await fn(page);
  } finally {
    await context.close().catch(() => {});
  }
}

test.describe('ホームの部品', () => {
  test('サンプルのカードとバナーが、ショートカット → バナー → 部品の順に出る', async ({ page }) => {
    await openManager(page);
    const sample = card(page, 'wpem-dev-sample');
    await expect(sample.locator('.wpem-panel__title')).toHaveText(/サンプルのカード/);
    await expect(sample.locator('.wpem-widget__note')).toHaveText('編集者以上・この 30 日');
    // 大きな数字（状態の印つき）と棒の一覧
    const kpis = sample.locator('.wpem-kpi');
    await expect(kpis).toHaveCount(3);
    await expect(kpis.nth(0).locator('.wpem-kpi__value')).toHaveText('128件');
    await expect(kpis.nth(1)).toHaveClass(/is-warn/);
    await expect(kpis.nth(2)).toHaveClass(/is-ng/);
    await expect(sample.locator('.wpem-widget-block__title')).toHaveText('よく見られているページ');
    await expect(sample.locator('.wpem-bars__row')).toHaveCount(3);
    await expect(sample.locator('.wpem-bars__value').first()).toHaveText('1,520');
    // 右の列（side）に積まれる
    await expect(page.locator('.wpem-dash-col--side [data-widget="wpem-dev-sample"]')).toBeVisible();

    const notice = page.locator('.wpem-dash-notice', { hasText: 'サンプルのお知らせ' });
    await expect(notice).toHaveClass(/is-info/);
    // 並び: ショートカット → バナー → 部品のグリッド
    const order = await page.evaluate(() => {
      const els = ['.wpem-shortcuts', '.wpem-dash-notices', '.wpem-dash-grid'].map((s) => document.querySelector(s));
      return els.every((el, i) => i === 0 || (els[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    });
    expect(order).toBe(true);
  });

  test('組み込みの部品も一覧に並び、これまでの位置（最近の編集は 2 列ぶん、予定と件数は右の列）に出る', async ({ page }) => {
    await openManager(page);
    const list = await rest(page, { path: '/wpem/v1/dashboard/widgets' });
    const ids = list.widgets.map((w) => w.id);
    expect(ids.slice(0, 8)).toEqual(['recent', 'my-recent', 'schedule', 'drafts', 'usual-folders', 'counts', 'system', 'error-log']);
    // 一覧は見出しなどだけで、データは含めない
    expect(Object.keys(list.widgets[0]).sort()).toEqual(['client', 'column', 'icon', 'id', 'note', 'title']);

    await expect(page.locator('.wpem-dash-wide [data-widget="recent"] .wpem-panel__title')).toHaveText(/最近編集したコンテンツ/);
    await expect(page.locator('.wpem-dash-col--main [data-widget="my-recent"]')).toHaveClass(/wpem-my-recent/);
    await expect(page.locator('.wpem-dash-col--side [data-widget="schedule"] .wpem-panel__title')).toHaveText(/サイトスケジュール/);
    await expect(page.locator('.wpem-dash-col--main [data-widget="drafts"]')).toBeVisible();
    await expect(page.locator('.wpem-dash-col--side [data-widget="counts"] table')).toBeVisible();
    await expect(page.locator('.wpem-dash-col--main [data-widget="system"] .wpem-dl')).toContainText('WordPress');

    // 列ごとに縦に積む（左の 2 つ目は、右の 1 つ目の高さに引きずられず、左の 1 つ目のすぐ下に来る）
    const myRecent = await card(page, 'my-recent').boundingBox();
    const drafts = await card(page, 'drafts').boundingBox();
    expect(Math.abs(drafts.y - (myRecent.y + myRecent.height + 16))).toBeLessThan(2);

    // 960px 未満では 1 列（右の列は左の列の下に続く）
    await page.setViewportSize({ width: 900, height: 900 });
    await expect
      .poll(async () => {
        const a = await card(page, 'my-recent').boundingBox();
        const b = await card(page, 'schedule').boundingBox();
        return Math.abs(a.x - b.x) < 2 && b.y > a.y;
      })
      .toBe(true);
  });

  test('?focus=schedule では、予定の部品までスクロールする', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 500 });
    await openManager(page, '?focus=schedule');
    await expect(card(page, 'schedule').locator('.wpem-panel__title')).toBeInViewport();
  });

  test('権限のないユーザー（投稿者）には、部品を出さない', async ({ browser, baseURL }) => {
    await asRoleWithTestWidgets(browser, baseURL, 'author', async (page) => {
      const ids = (await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.map((w) => w.id);
      expect(ids).toContain('recent');
      expect(ids).not.toContain('wpem-dev-sample'); // edit_others_posts
      expect(ids).not.toContain('wpem-e2e-admin'); // 関数で決める権限
      expect((await restError(page, { path: '/wpem/v1/dashboard/widgets/wpem-dev-sample' })).status).toBe(403);
      await expect(card(page, 'recent')).toBeVisible();
      await expect(card(page, 'wpem-e2e-cache').locator('.wpem-kpi')).toBeVisible();
      await expect(card(page, 'wpem-dev-sample')).toHaveCount(0);
    });
    // 編集者には出す（関数で決める部品は管理者だけ）
    await asRoleWithTestWidgets(browser, baseURL, 'editor', async (page) => {
      const ids = (await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.map((w) => w.id);
      expect(ids).toContain('wpem-dev-sample');
      expect(ids).not.toContain('wpem-e2e-admin');
    });
  });

  test.describe('確かめ用の部品', () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await withTestWidgets(context, baseURL);
    });

    test('null を返す部品は出さない', async ({ page }) => {
      await openManager(page);
      expect((await rest(page, { path: '/wpem/v1/dashboard/widgets/wpem-e2e-null' })).blocks).toEqual([]);
      // 一覧に載っていても、中身がないとわかったらカードを消す
      expect((await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.map((w) => w.id)).toContain('wpem-e2e-null');
      await expect(card(page, 'wpem-e2e-cache').locator('.wpem-kpi')).toBeVisible();
      await expect(card(page, 'wpem-e2e-null')).toHaveCount(0);
      await expect(card(page, 'wpem-e2e-admin').locator('.wpem-widget-list__item')).toHaveText('管理者だけ');
    });

    test('キャッシュを指定した部品は、作り直すまで同じ値を返す', async ({ page }) => {
      await openManager(page);
      const fresh = await rest(page, { path: '/wpem/v1/dashboard/widgets/wpem-e2e-cache?refresh=1' });
      expect(fresh.cached).toBe(false);
      const value = fresh.blocks[0].items[0].value;
      const again = await rest(page, { path: '/wpem/v1/dashboard/widgets/wpem-e2e-cache' });
      expect(again.cached).toBe(true);
      expect(again.blocks[0].items[0].value).toBe(value);
      // 画面もキャッシュの値を出す
      await openManager(page);
      await expect(card(page, 'wpem-e2e-cache').locator('.wpem-kpi__value')).toHaveText(String(value));
      // 作り直すと値が変わる
      const next = await rest(page, { path: '/wpem/v1/dashboard/widgets/wpem-e2e-cache?refresh=1' });
      expect(next.blocks[0].items[0].value).toBe(value + 1);
    });

    test('例外を投げる部品は、そのカードだけにエラーを出し、ほかの部品は表示する', async ({ page }) => {
      await openManager(page);
      const err = await restError(page, { path: '/wpem/v1/dashboard/widgets/wpem-e2e-fail' });
      expect(err.status).toBe(500);
      expect(err.code).toBe('wpem_widget_failed');
      const fail = card(page, 'wpem-e2e-fail');
      await expect(fail.locator('.wpem-notice--error')).toContainText('このカードを読み込めませんでした。');
      // 管理者には例外の内容も見せる
      await expect(fail.locator('.wpem-notice--error')).toContainText('E2E の失敗');
      await expect(card(page, 'wpem-dev-sample').locator('.wpem-kpi')).toHaveCount(3);
      await expect(card(page, 'schedule').locator('.wpem-spinner')).toHaveCount(0);
      await expect(card(page, 'recent').locator('table, .wpem-muted').first()).toBeVisible();
    });

    test('型ごとの表示: 表・一覧・HTML（タグ・リンク先・スクリプトは検証する）と 2 列ぶんの幅', async ({ page }) => {
      await openManager(page);
      const types = page.locator('.wpem-dash-wide [data-widget="wpem-e2e-types"]');
      await expect(types.locator('.wpem-widget__note')).toHaveText('右の注記');
      const table = types.locator('table.wpem-widget-table');
      await expect(table.locator('thead th')).toHaveText(['名前', '件数']);
      await expect(table.locator('tbody tr').nth(0).locator('a')).toHaveAttribute('href', '#/');
      await expect(table.locator('tbody tr').nth(1).locator('td').first()).toHaveText('タグは消す');
      // 数だけの列は右に寄せる
      await expect(table.locator('tbody tr').nth(0).locator('td').nth(1)).toHaveClass(/wpem-col-num/);
      // javascript: のリンクは捨てる（リンクにしない）
      const item = types.locator('.wpem-widget-list__item');
      await expect(item.locator('.wpem-widget-list__title')).toHaveText('一覧の項目');
      await expect(item.locator('a')).toHaveCount(0);
      await expect(item.locator('.wpem-badge--warn')).toHaveText('注意');
      await expect(item.locator('.wpem-widget-list__meta')).toHaveText('補足');
      // HTML は wp_kses_post を通す（script は消える）
      await expect(types.locator('.wpem-e2e-html strong')).toHaveText('断片');
      await expect(types.locator('.wpem-widget-html script')).toHaveCount(0);
      expect(await page.evaluate(() => window.wpemE2eXss)).toBeUndefined();
    });

    test('バナー: 重要度とリンク', async ({ page }) => {
      await openManager(page);
      const urgent = page.locator('.wpem-dash-notice.is-urgent');
      await expect(urgent).toHaveAttribute('role', 'alert');
      await expect(urgent.locator('.wpem-dash-notice__text')).toHaveText('リンクの付いたバナー');
      await urgent.locator('a', { hasText: 'E2E: 至急' }).click();
      await expect(page).toHaveURL(/#\/log$/);
    });

    test('登録されていない部品は 404', async ({ page }) => {
      await openManager(page);
      expect((await restError(page, { path: '/wpem/v1/dashboard/widgets/wpem-e2e-none' })).status).toBe(404);
      // 組み込みの部品のデータは、画面が GET /wpem/v1/dashboard から読む
      expect((await restError(page, { path: '/wpem/v1/dashboard/widgets/recent' })).code).toBe('wpem_widget_client');
    });
  });

  test.describe('サーバーの処理（PHP で直接確かめる）', () => {
    // 確かめ用の部品を登録させたうえで、ユーザーと表示の言語を指定して部品のデータを求め、「状態:キャッシュを使ったか」を返す
    const PRELUDE = `
      $_COOKIE['wpem_e2e_dashboard'] = '1';
      $editor = get_user_by( 'login', 'editor' )->ID;
      $get = function ( $id, $user, $locale ) {
        wp_set_current_user( $user );
        $f = function () use ( $locale ) { return $locale; };
        add_filter( 'determine_locale', $f, 999 );
        $r = rest_do_request( new WP_REST_Request( 'GET', '/wpem/v1/dashboard/widgets/' . $id ) );
        remove_filter( 'determine_locale', $f, 999 );
        $d = $r->get_data();
        return $r->get_status() . ':' . ( empty( $d['cached'] ) ? 'miss' : 'hit' );
      };
    `;

    test('型のキーは、返した順に並べる（小見出しは最初のブロックに付ける）', () => {
      const out = JSON.parse(
        wpPhp(`echo wp_json_encode( WpEvoManager\\Dashboard::normalize( array(
          'html'  => '<p>説明</p>',
          'title' => '小見出し',
          'kpis'  => array( array( 'label' => '件数', 'value' => 1 ) ),
          'list'  => array( array( 'title' => '項目' ) ),
        ) ) );`)
      );
      expect(out.map((b) => b.type)).toEqual(['html', 'kpis', 'list']);
      expect(out[0].title).toBe('小見出し');
      expect(out[1].title).toBeUndefined();
    });

    test('キャッシュを消すと、すべての表示の言語の分が作り直される', () => {
      const out = wpPhp(`${PRELUDE}
        $id = 'wpem-e2e-cache';
        $get( $id, 1, 'ja' ); $get( $id, 1, 'en_US' ); // 2 つの言語でキャッシュを作る
        $before = array( $get( $id, 1, 'ja' ), $get( $id, 1, 'en_US' ) );
        wp_set_current_user( 0 ); // WP-Cron などの、ログインしていない要求から消す
        switch_to_locale( 'en_US' );
        wpem_flush_dashboard_widget_cache( $id );
        restore_previous_locale();
        echo wp_json_encode( array( $before, array( $get( $id, 1, 'ja' ), $get( $id, 1, 'en_US' ) ) ) );`);
      expect(JSON.parse(out)).toEqual([
        ['200:hit', '200:hit'],
        ['200:miss', '200:miss'],
      ]);
    });

    test('ユーザーごとのキャッシュ: ユーザーを省くと全員の分、指定するとその人の分だけを（すべての言語で）消す', () => {
      const out = wpPhp(`${PRELUDE}
        $id = 'wpem-e2e-cache-user';
        $warm = function () use ( $get, $id, $editor ) { $get( $id, 1, 'ja' ); $get( $id, 1, 'en_US' ); $get( $id, $editor, 'ja' ); };
        $state = function () use ( $get, $id, $editor ) { return array( $get( $id, 1, 'ja' ), $get( $id, 1, 'en_US' ), $get( $id, $editor, 'ja' ) ); };
        $warm();
        wp_set_current_user( 0 );
        wpem_flush_dashboard_widget_cache( $id, 1 ); // 管理者の分だけ
        $one = $state();
        $warm();
        wp_set_current_user( 0 );
        wpem_flush_dashboard_widget_cache( $id ); // 全員の分
        echo wp_json_encode( array( $one, $state() ) );`);
      expect(JSON.parse(out)).toEqual([
        ['200:miss', '200:miss', '200:hit'],
        ['200:miss', '200:miss', '200:miss'],
      ]);
    });
  });

  test.describe('いつものフォルダ', () => {
    // ほかのテストの操作の記録に左右されないよう、このテストだけのユーザー（投稿者）を作り、ログインのクッキーを PHP で作る
    // （ログイン画面を通さない。ログインの URL を変えるプラグインがあっても使える）
    // 作るコンテンツのタイトルの頭（wpPhp が途中で落ちて ID が返らなくても、後片付けでタイトルから探して消す）
    const tag = unique('wpemfold');
    let user = null;

    test.beforeAll(() => {
      user = JSON.parse(
        wpPhp(`
          require_once ABSPATH . 'wp-admin/includes/user.php';
          $login = 'wpem-e2e-folders';
          $old = get_user_by( 'login', $login );
          if ( $old ) { wp_delete_user( $old->ID ); }
          $id = wp_insert_user( array( 'user_login' => $login, 'user_pass' => wp_generate_password(), 'role' => 'author', 'user_email' => 'wpem-e2e-folders@example.com' ) );
          $exp = time() + DAY_IN_SECONDS;
          $token = WP_Session_Tokens::get_instance( $id )->create( $exp );
          echo wp_json_encode( array( 'id' => $id, 'cookies' => array(
            array( 'name' => AUTH_COOKIE, 'value' => wp_generate_auth_cookie( $id, $exp, 'auth', $token ) ),
            array( 'name' => LOGGED_IN_COOKIE, 'value' => wp_generate_auth_cookie( $id, $exp, 'logged_in', $token ) ),
          ) ) );`)
      );
    });

    test.afterAll(() => {
      // マニュアルは作成者を持たない種類なので、ユーザーを消しても残る。作ったものを消してから、ユーザーを消す
      wpPhp(`
        require_once ABSPATH . 'wp-admin/includes/user.php';
        global $wpdb;
        $ids = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_title LIKE %s", $wpdb->esc_like( '${tag}' ) . '%' ) );
        foreach ( $ids as $id ) { wp_delete_post( (int) $id, true ); }
        ${user ? `wp_delete_user( ${Number(user.id)} );` : ''}
        update_option( 'wpem_log_enabled', 1 );`);
    });

    test('編集した投稿を親ごとに数え、「新規作成」で親が入った新規作成の画面を開く（編集できない親は出さない）', async ({ browser, baseURL }) => {
      const mine = `${tag} mine`;
      const other = `${tag} other`;
      // 操作の記録を作る: 自分のマニュアルの下に 2 件、管理者のマニュアル（投稿者は編集できない）の下に 1 件
      const ids = JSON.parse(
        wpPhp(`
          wp_set_current_user( 1 );
          $other = wp_insert_post( array( 'post_type' => 'manual', 'post_title' => '${other}', 'post_status' => 'publish' ) );
          wp_set_current_user( ${Number(user.id)} );
          $mine = wp_insert_post( array( 'post_type' => 'manual', 'post_title' => '${mine}', 'post_status' => 'publish' ) );
          $all = array( $other, $mine );
          foreach ( array( 1, 2 ) as $i ) {
            $all[] = wp_insert_post( array( 'post_type' => 'manual', 'post_title' => '${mine} child ' . $i, 'post_status' => 'draft', 'post_parent' => $mine ) );
          }
          $all[] = wp_insert_post( array( 'post_type' => 'manual', 'post_title' => '${other} child', 'post_status' => 'draft', 'post_parent' => $other ) );
          echo wp_json_encode( array( 'mine' => $mine, 'other' => $other, 'all' => $all ) );`)
      );

      // 設定の既定のログイン（管理者）を引き継がない
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        await context.addCookies(user.cookies.map((c) => ({ ...c, url: baseURL })));
        const page = await context.newPage();
        await openManager(page);
        const data = await rest(page, { path: '/wpem/v1/dashboard/widgets/usual-folders?refresh=1' });
        const rows = data.blocks[0].rows;
        const row = rows.find((r) => r[0].text === mine);
        expect(row).toEqual([
          { text: mine, href: `#/list/manual?parent=${ids.mine}`, state: '' },
          'マニュアル',
          2,
          { text: '新規作成', href: `#/new/manual?parent=${ids.mine}`, state: '' },
          { text: '一覧', href: `#/list/manual?parent=${ids.mine}`, state: '' },
        ]);
        // トップ（親 0）は parent を付けない（ツリーの種類の見出しと同じ）
        expect(rows.find((r) => r[0].href === '#/list/manual')).toEqual([
          { text: '（ルート）', href: '#/list/manual', state: '' },
          'マニュアル',
          1,
          { text: '新規作成', href: '#/new/manual', state: '' },
          { text: '一覧', href: '#/list/manual', state: '' },
        ]);
        // 編集できない親は出さない
        expect(rows.some((r) => r[0].text === other)).toBe(false);

        // 数える操作を記録すると、そのユーザーのキャッシュが消える（refresh を付けなくても、すぐに数が増える）
        wpPhp(`
          wp_set_current_user( ${Number(user.id)} );
          wp_insert_post( array( 'post_type' => 'manual', 'post_title' => '${mine} child 3', 'post_status' => 'draft', 'post_parent' => ${Number(ids.mine)} ) );`);
        const again = await rest(page, { path: '/wpem/v1/dashboard/widgets/usual-folders' });
        expect(again.cached).toBe(false);
        expect(again.blocks[0].rows.find((r) => r[0].text === mine)[2]).toBe(3);

        // 画面: 「新規作成」で、親が入った新規作成の画面が開く
        await openManager(page);
        const tr = card(page, 'usual-folders').locator('tbody tr', { hasText: mine });
        await expect(tr.locator('td').nth(2)).toHaveText('3');
        await expect(card(page, 'usual-folders')).not.toContainText(other);
        await tr.getByRole('link', { name: '新規作成' }).click();
        await expect(page).toHaveURL(new RegExp(`#/new/manual\\?parent=${ids.mine}$`));
        await expect(page.locator('.wpem-parent-field__value')).toContainText(mine);

        // 記録を止めていると出さない
        wpPhp(`update_option( 'wpem_log_enabled', 0 );`);
        expect((await rest(page, { path: '/wpem/v1/dashboard/widgets/usual-folders?refresh=1' })).blocks).toEqual([]);
      } finally {
        wpPhp(`update_option( 'wpem_log_enabled', 1 );`);
        await context.close().catch(() => {});
      }
    });
  });

  test.describe('エラーの記録', () => {
    // 環境のログの中身に左右されないよう、まとめ方は一時ファイルに対して Dashboard_Cards::error_groups() を呼んで確かめる
    test('ログのまとめ方: パスの相対化・2MB で切った最初の行・続きの行・タイムゾーン・UTF-8・< を含む文面・同名ファイル', () => {
      const out = JSON.parse(
        wpPhp(`
          $d = function ( $ago, $tz = 'UTC' ) {
            return '[' . ( new DateTimeImmutable( '@' . ( time() - $ago ) ) )->setTimezone( new DateTimeZone( $tz ) )->format( 'd-M-Y H:i:s' ) . ' ' . $tz . '] ';
          };
          $win = implode( chr( 92 ), array( 'C:', 'inetpub', 'wwwroot', 'x', 'b.php' ) );
          $lines = array(
            $d( 60 ) . 'PHP Warning:  outside in /home/someone/secret/lib/a.php on line 3',
            $d( 50 ) . 'PHP Warning:  outside in /srv/other/a.php on line 4',
            $d( 60 ) . 'PHP Warning:  win in ' . $win . ' on line 4',
            $d( 60 ) . "PHP Warning:  include(): Failed opening 'x.php' for inclusion (include_path='.:/usr/share/php')",
            $d( 60 ) . 'PHP Fatal error:  Uncaught Exception: boom in ' . ABSPATH . 'wp-content/plugins/wpem-e2e/y.php:5',
            'Stack trace:',
            '#0 ' . ABSPATH . 'wp-content/plugins/wpem-e2e/y.php(10): stacktoken()',
            '  thrown in ' . ABSPATH . 'wp-content/plugins/wpem-e2e/y.php on line 5',
            $d( 60, 'America/Argentina/Buenos_Aires' ) . 'PHP Notice:  longtz',
            $d( 60 ) . 'PHP Warning:  bad ' . chr( 255 ) . chr( 254 ) . ' utf8 あ',
            $d( 60 ) . "PHP Warning:  sql WHERE a<'2026-12-01' AND b>3 x < y %E3%81%82",
            $d( 60 ) . 'PHP Warning:  same in ' . ABSPATH . 'wp-content/plugins/alpha/index.php on line 1',
            $d( 40 ) . 'PHP Warning:  same in ' . ABSPATH . 'wp-content/plugins/alpha/index.php on line 22',
            $d( 60 ) . 'PHP Warning:  same in ' . ABSPATH . 'wp-content/plugins/beta/index.php on line 1',
            $d( 8 * DAY_IN_SECONDS ) . 'PHP Warning:  tooold',
          );
          $tail = implode( "\\n", $lines ) . "\\n";
          // 末尾 2MB の始まりが、日時のある行の途中（その行の [ の位置）に来るようにする
          $cut = str_repeat( 'x', 100 ) . $d( 60 ) . 'PHP Warning:  cuttoken' . "\\n";
          $fill = WpEvoManager\\Dashboard_Cards::ERROR_LOG_BYTES + 100 - strlen( $cut ) - strlen( $tail );
          $file = tempnam( sys_get_temp_dir(), 'wpem-e2e-log' );
          try {
            file_put_contents( $file, $cut . str_repeat( '-', $fill - 1 ) . "\\n" . $tail );
            $groups = WpEvoManager\\Dashboard_Cards::error_groups( $file, time() - 7 * DAY_IN_SECONDS );
          } finally {
            unlink( $file );
          }
          // タグを除かない印は、組み込みのカードのデータ（normalize() の 2 つめが true）でだけ受け付ける。
          // ほか（サイトのコードのカード）で渡されたら、印のない文字と同じくタグを除く
          $sql = "a<'2026-12-01' AND b>3 x < y %E3%81%82";
          $raw = array( 'table' => array( 'rows' => array( array(
            array( 'text' => new WpEvoManager\\Dashboard_Plain_Text( $sql . chr( 7 ) . "\\u{202E}\\u{0085}" ) ),
            array( 'text' => $sql ),
          ) ) ) );
          $builtin = WpEvoManager\\Dashboard::normalize( $raw, true );
          $site    = WpEvoManager\\Dashboard::normalize( $raw );
          echo wp_json_encode( array( 'groups' => $groups, 'cells' => $builtin[0]['rows'][0], 'site' => $site[0]['rows'][0], 'size' => WpEvoManager\\Dashboard_Cards::ERROR_LOG_BYTES ) );`)
      );
      const texts = out.groups.map((g) => g.text);
      const find = (s) => out.groups.filter((g) => g.text.includes(s));
      // サイトの外のパスはファイルの名前だけ。フォルダが違っても、名前が同じなら 1 つにまとめる（新しいほうを出す）
      expect(find('outside')).toEqual([expect.objectContaining({ text: 'PHP Warning:  outside in …/a.php on line 4', count: 2 })]);
      // Windows のパス・: の直後のパス
      expect(find('win in')[0].text).toBe('PHP Warning:  win in …/b.php on line 4');
      expect(find('include_path')[0].text).toContain("include_path='.:…/'");
      // サイトの中は相対に。スタックトレースの続きの行は数えない
      expect(find('Uncaught')).toEqual([expect.objectContaining({ text: 'PHP Fatal error:  Uncaught Exception: boom in wp-content/plugins/wpem-e2e/y.php:5', count: 1, state: 'ng' })]);
      expect(texts.some((t) => t.includes('stacktoken') || t.includes('thrown in'))).toBe(false);
      // 長いタイムゾーン名・正しくない UTF-8（そのバイトだけを除くか、WordPress の版によっては U+FFFD に置き換える。行は消えない）
      expect(find('longtz')).toHaveLength(1);
      expect(find('utf8')[0].text).toMatch(/^PHP Warning: {2}bad \uFFFD* utf8 あ$/u);
      // < > や %xx を含む文面は、そのまま
      expect(find('sql WHERE')[0].text).toBe("PHP Warning:  sql WHERE a<'2026-12-01' AND b>3 x < y %E3%81%82");
      // 同じ名前のファイルでもフォルダが違えば別に数える（行の番号の違いはまとめる）
      expect(find('same in').map((g) => [g.text, g.count])).toEqual([
        ['PHP Warning:  same in wp-content/plugins/alpha/index.php on line 22', 2],
        ['PHP Warning:  same in wp-content/plugins/beta/index.php on line 1', 1],
      ]);
      // 2MB で切ったときの最初の（途中から始まる）行と、8 日前の行は数えない
      expect(texts.some((t) => t.includes('cuttoken') || t.includes('tooold'))).toBe(false);
      // 表のセル: 組み込みのカードの印のあるものはタグを除かず、制御文字（C0・C1）と双方向の制御文字だけを除く。印のないものはこれまでどおり
      expect(out.cells[0].text).toBe("a<'2026-12-01' AND b>3 x < y %E3%81%82");
      expect(out.cells[1].text).not.toContain('<');
      // サイトのコードのカードで印を渡しても、タグを除く
      expect(out.site[0].text).not.toContain('<');
    });

    // 伏せ方の決まり（docs/dashboard.md の「エラーの記録」）を、入力 → 期待する出力の表で確かめる。
    // サイトのパスは、この環境の ABSPATH・WP_CONTENT_DIR と、Windows の空白を含むサイト・シンボリックリンクの実際のパスに見立てたもの
    test('パスの伏せ方（入力 → 期待する出力の表）', () => {
      const out = JSON.parse(
        wpPhp(`
          $bs  = chr( 92 );
          $w   = function ( $s ) use ( $bs ) { return str_replace( '|', $bs, $s ); }; // | を \\ に（JS・PHP の二重のエスケープを避ける）
          $win = $w( 'C:|Users|Taro Yamada|Local Sites|site|app|public|' );
          $r   = ABSPATH;
          $c   = trailingslashit( WP_CONTENT_DIR );
          $dirs = array( WP_CONTENT_DIR => 'wp-content/', ABSPATH => '', $win => '', '/srv/real/site' => '' );
          $table = array(
            // サイトの中 → サイトのルートからの相対
            array( 'in ' . $r . 'wp-content/plugins/x/y.php on line 3', 'in wp-content/plugins/x/y.php on line 3' ),
            array( 'Uncaught Exception: boom in ' . $r . 'wp-content/plugins/wpem-e2e/y.php:5', 'Uncaught Exception: boom in wp-content/plugins/wpem-e2e/y.php:5' ),
            array( '#0 ' . $r . 'wp-includes/a.php(10): f()', '#0 wp-includes/a.php(10): f()' ),
            array( "Failed opening '" . $r . "index.php'", "Failed opening 'index.php'" ),
            array( $c . 'plugins/a.php', 'wp-content/plugins/a.php' ),
            array( 'x ' . $r . 'a.php and /home/x/b.php', 'x a.php and …/b.php' ),
            array( '/srv/real/site/wp-content/a.php', 'wp-content/a.php' ),
            // 区切りを見る: ほかのパスの途中にサイトのパスがあっても、相対にしない（外のパスとして伏せる）
            array( '/backup' . $r . 'q.php', '…/q.php' ),
            // サイトの外: ファイルは名前だけ、フォルダは …/ だけ
            array( 'outside in /home/someone/secret/lib/a.php on line 3', 'outside in …/a.php on line 3' ),
            array( "include(): Failed opening 'x.php' for inclusion (include_path='.:/usr/share/php')", "include(): Failed opening 'x.php' for inclusion (include_path='.:…/')" ),
            array( 'opendir(/home/taro): failed', 'opendir(…/): failed' ),
            array( 'PATH=/home/taro/:/tmp', 'PATH=…/:/tmp' ),
            array( 'see /home/taro/', 'see …/' ),
            array( 'in /home/taro/a.php.', 'in …/a.php.' ),
            array( 'file_get_contents(/home/taro/x.json): Failed', 'file_get_contents(…/x.json): Failed' ),
            // phar:// と file:// はスキームを外してパスとして
            array( 'phar:///home/taro/x.phar/y.php on line 1', '…/y.php on line 1' ),
            array( 'file:///home/taro/a/b.php', '…/b.php' ),
            array( 'file:///C:/Users/taro/a.php', '…/a.php' ),
            array( 'phar://' . $r . 'wp-content/x.phar/y.php', 'wp-content/x.phar/y.php' ),
            // Windows: サイトのパス（空白を含む・小文字・区切りが混ざったもの）と、サイトの外
            array( 'in ' . $win . $w( 'wp-content|plugins|x.php on line 2' ), 'in wp-content/plugins/x.php on line 2' ),
            array( strtolower( $win ) . $w( 'wp-includes|a.php' ), 'wp-includes/a.php' ),
            array( $w( 'C:|Users|Taro Yamada|Local Sites|site|app|public/wp-content/x.php' ), 'wp-content/x.php' ),
            array( 'in ' . $w( 'C:|Users|Hanako Sato|AppData|x.php on line 1' ), 'in …/x.php on line 1' ),
            array( 'win in ' . $w( 'C:|inetpub|wwwroot|x|b.php on line 4' ), 'win in …/b.php on line 4' ),
            // 変えないもの: URL・名前空間・パスでない / ・1 段だけのパス
            array( 'see https://example.com/home/taro/a.php', 'see https://example.com/home/taro/a.php' ),
            array( 'GET http://localhost:8080/wp-content/x.php', 'GET http://localhost:8080/wp-content/x.php' ),
            array( 'src=//cdn.example.com/a/b.js', 'src=//cdn.example.com/a/b.js' ),
            array( $w( 'Class "Foo|Bar|Baz" not found' ), $w( 'Class "Foo|Bar|Baz" not found' ) ),
            array( 'a / b / c and/or 1/2/3', 'a / b / c and/or 1/2/3' ),
            array( 'cache /tmp full', 'cache /tmp full' ),
          );
          $rows = array();
          foreach ( $table as $t ) {
            $rows[] = array( 'in' => $t[0], 'want' => $t[1], 'got' => WpEvoManager\\Dashboard_Cards::redact_paths( $t[0], $dirs ) );
          }
          // 引数を省くと、このサイトのパス（ABSPATH など）で伏せる
          $own = array(
            WpEvoManager\\Dashboard_Cards::redact_paths( 'in ' . $r . 'wp-content/plugins/x/y.php on line 3' ),
            WpEvoManager\\Dashboard_Cards::redact_paths( '/backup' . $r . 'q.php' ),
          );
          echo wp_json_encode( array( 'rows' => $rows, 'own' => $own ) );`)
      );
      expect(out.rows.length).toBeGreaterThanOrEqual(30);
      // 1 行ずつ比べる（違ったときに入力が分かるように、表の形のまま比べる）
      expect(out.rows.map((r) => [r.in, r.got])).toEqual(out.rows.map((r) => [r.in, r.want]));
      expect(out.own).toEqual(['in wp-content/plugins/x/y.php on line 3', '…/q.php']);
    });

    // 正しくない UTF-8: WordPress のサイトの文字コード（blog_charset）に左右されず、行が消えず、Notice も出ない
    test('正しくない UTF-8 の行も数え、Notice を出さない（サイトの文字コードが UTF-8 でなくても）', () => {
      const out = JSON.parse(
        wpPhp(`
          $errors = array();
          set_error_handler( function ( $no, $msg ) use ( &$errors ) { $errors[] = $msg; return true; } );
          add_filter( 'pre_option_blog_charset', function () { return 'ISO-8859-1'; } );
          $bad  = 'PHP Warning:  bad ' . chr( 255 ) . chr( 254 ) . ' utf8 あ';
          $file = tempnam( sys_get_temp_dir(), 'wpem-e2e-log' );
          try {
            file_put_contents( $file, '[' . gmdate( 'd-M-Y H:i:s' ) . ' UTC] ' . $bad . "\\n" );
            $groups = WpEvoManager\\Dashboard_Cards::error_groups( $file, time() - DAY_IN_SECONDS );
          } finally {
            unlink( $file );
            restore_error_handler();
          }
          echo wp_json_encode( array(
            'direct' => WpEvoManager\\Dashboard_Plain_Text::to_utf8( $bad ),
            'texts'  => wp_list_pluck( $groups, 'text' ),
            'errors' => $errors,
          ) );`)
      );
      // U+FFFD に置き換えるか、正しくないバイトを除く（どちらでもよい）
      const ok = /^PHP Warning: {2}bad \uFFFD* utf8 あ$/u;
      expect(out.direct).toMatch(ok);
      expect(out.texts).toHaveLength(1);
      expect(out.texts[0]).toMatch(ok);
      expect(out.errors).toEqual([]);
    });

    test('カード: 直近 7 日の分を数えて出し、文面はタグを除かずに文字として出す（パスはサイトのルートからの相対）', async ({ page }) => {
      const token = unique('wpemerr');
      const old = unique('wpemold');
      // 環境のログにほかのエラーが多くても上位 20 件に入るよう、いまの最多より多く書く（数字だけが違うので 1 つにまとまる）。
      // ほかに 8 日前の 1 件（数えない）
      const n = Number(
        wpPhp(`
          $path = WpEvoManager\\Dashboard_Cards::error_log_path();
          $g = WpEvoManager\\Dashboard_Cards::error_groups( $path, time() - 7 * DAY_IN_SECONDS );
          $n = min( 2000, ( $g ? $g[0]['count'] : 0 ) + 5 );
          for ( $i = 1; $i <= $n; $i++ ) {
            error_log( "PHP Warning:  ${token} a<'2026-12-01' AND b>3 Undefined array key " . $i . ' in ' . ABSPATH . 'wp-content/plugins/wpem-e2e/x.php on line ' . ( $i + 1 ) );
          }
          file_put_contents( $path, '[' . gmdate( 'd-M-Y H:i:s', time() - 8 * DAY_IN_SECONDS ) . ' UTC] PHP Warning:  ${old} old' . "\\n", FILE_APPEND );
          echo $n;`)
      );
      await openManager(page);
      const data = await rest(page, { path: '/wpem/v1/dashboard/widgets/error-log?refresh=1' });
      const rows = data.blocks[0].rows;
      const row = rows.find((r) => r[0].text.includes(token));
      expect(row[1]).toBe(n);
      expect(row[0].state).toBe('warn');
      // いちばん新しいものを出す。サイトのルートは除く。< > は消さない
      expect(row[0].text).toBe(`PHP Warning:  ${token} a<'2026-12-01' AND b>3 Undefined array key ${n} in wp-content/plugins/wpem-e2e/x.php on line ${n + 1}`);
      expect(rows.some((r) => r[0].text.includes(old))).toBe(false);

      await openManager(page);
      const tr = card(page, 'error-log').locator('tbody tr', { hasText: token });
      await expect(tr.locator('td').nth(0)).toContainText(`a<'2026-12-01' AND b>3`);
      await expect(tr.locator('td').nth(1)).toHaveText(n.toLocaleString('en-US'));
      await expect(card(page, 'error-log').locator('.wpem-widget__note')).toHaveText('管理者だけ・この 7 日');
    });

    test('管理者でないユーザー（編集者）には出さない', async ({ browser }) => {
      await asRole(browser, 'editor', async (page) => {
        const ids = (await rest(page, { path: '/wpem/v1/dashboard/widgets' })).widgets.map((w) => w.id);
        expect(ids).toContain('usual-folders');
        expect(ids).not.toContain('error-log');
        expect((await restError(page, { path: '/wpem/v1/dashboard/widgets/error-log' })).status).toBe(403);
      });
    });
  });
});
