// マルチサイト（サブディレクトリ型）での動作（PLAN.md 20 章）。./bin/setup-multisite.sh で作った環境で、E2E_MULTISITE=1 を付けて流す。
//   サイト: メインサイト（/）・サイト 2（/site2/）・サイト 3（/site3/）。admin は特権管理者、siteadmin はサイト 2 だけの管理者。
//   当プラグインはネットワークで有効化している。
// 有効化・無効化・アンインストールでネットワークの状態を変えるので、順に流し、終わったら元の状態（ネットワークで有効化）に戻す。
import { test, expect } from '@playwright/test';
import { MANAGER, authFile, openManager, rest, wpPhp } from './helpers.mjs';

const PLUGIN = 'wp-evo-manager/wp-evo-manager.php';

test.describe.configure({ mode: 'serial' });

/**
 * ネットワークのすべてのサイトについて、操作の記録のテーブル・記録の版のオプション・古い記録を消す予定があるかを返す。
 * 例: { 1: { table: true, option: true, cron: true }, 2: {...} }
 */
function siteState() {
  return JSON.parse(
    wpPhp(`
      global $wpdb;
      $out = array();
      foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $id ) {
        switch_to_blog( $id );
        $table = $wpdb->prefix . 'wpem_log';
        $out[ $id ] = array(
          'table'  => $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ),
          'option' => false !== get_option( 'wpem_log_db_version' ),
          'cron'   => false !== wp_next_scheduled( 'wpem_log_prune' ),
        );
        restore_current_blog();
      }
      echo wp_json_encode( $out );
    `),
  );
}

/** すべてのサイトで、各項目が want か */
function expectAllSites(state, want) {
  expect(Object.keys(state).length).toBeGreaterThanOrEqual(3);
  for (const [id, s] of Object.entries(state)) {
    expect({ id, ...s }).toEqual({ id, ...want });
  }
}

/** ネットワーク管理のプラグイン画面で、当プラグインの行のリンク（ネットワークで有効化・無効化）を押す */
async function networkToggle(page, action) {
  await page.goto('/wp-admin/network/plugins.php');
  const row = page.locator(`tr[data-plugin="${PLUGIN}"]`);
  await row.locator(`.${action} a`).click();
  await expect(page.locator('#message, .notice.updated, .notice-success').first()).toBeVisible();
  await expect(page.locator(`tr[data-plugin="${PLUGIN}"]`)).toHaveClass(action === 'activate' ? /\bactive\b/ : /\binactive\b/);
}

/**
 * ネットワークで有効化し直す（すべてのサイトのテーブル・予定を用意する）。
 * 途中で失敗したテストが残した状態（テーブルのないサイトなど）から、同じ前提で始められるように
 */
function restoreNetworkActive() {
  wpPhp(`
    deactivate_plugins( '${PLUGIN}', true, true );
    activate_plugin( '${PLUGIN}', '', true );
  `);
}

test.describe('マルチサイト', () => {
  test.beforeAll(() => restoreNetworkActive());
  test.afterAll(() => restoreNetworkActive());

  test('ネットワーク管理（network/）は、Evo 管理画面に振り替えずに開ける', async ({ page }) => {
    // サイトのダッシュボードは Evo 管理画面へ振り替える（比べるため）
    await page.goto('/wp-admin/');
    await expect(page).toHaveURL(/page=wp-evo-manager/);
    await expect(page.locator('.wpem-shell')).toBeVisible();

    // 同じ名前の画面（index.php・plugins.php・users.php・themes.php）も、ネットワーク管理では標準の画面のまま
    for (const screen of ['', 'index.php', 'plugins.php', 'users.php', 'themes.php', 'sites.php']) {
      // eslint-disable-next-line no-await-in-loop
      await page.goto(`/wp-admin/network/${screen}`);
      // eslint-disable-next-line no-await-in-loop
      await expect(page, screen || 'network/').toHaveURL(new RegExp(`/wp-admin/network/${screen.replace('.', '\\.')}$`));
      // eslint-disable-next-line no-await-in-loop
      await expect(page.locator('body.network-admin')).toBeVisible();
    }
    // ネットワークのプラグインの管理で、当プラグインがネットワークで有効になっている
    await page.goto('/wp-admin/network/plugins.php');
    await expect(page.locator(`tr[data-plugin="${PLUGIN}"]`)).toHaveClass(/\bactive\b/);
  });

  test('右上のメニューに「参加サイト」と「サイトネットワーク管理」を出し、ほかのサイトの Evo 管理画面へ移れる', async ({ page }) => {
    await openManager(page);
    await page.locator('.wpem-usermenu > button').click();
    const drop = page.locator('.wpem-usermenu .wpem-menu__drop');
    await expect(drop.locator('.wpem-menu__heading', { hasText: '参加サイト' })).toBeVisible();
    await expect(drop.locator('a', { hasText: 'サイトネットワーク管理' })).toHaveAttribute('href', /\/wp-admin\/network\/$/);
    // 属するサイト（admin はすべてのサイトの管理者）。いまのサイトには「（表示中）」
    await expect(drop.locator('a', { hasText: /（表示中）$/ })).toHaveCount(1);
    await expect(drop.locator('a', { hasText: /（表示中）$/ })).toHaveAttribute('href', /localhost:\d+\/wp-admin\/$/);
    await expect(drop.locator('a', { hasText: /^サイト 3$/ })).toHaveAttribute('href', /\/site3\/wp-admin\/$/);

    // サイト 2 へ移ると、サイト 2 の Evo 管理画面が開き、ツリーや REST もサイト 2 のもの
    await drop.locator('a', { hasText: /^サイト 2$/ }).click();
    await expect(page).toHaveURL(/\/site2\/wp-admin\/admin\.php\?page=wp-evo-manager/);
    await expect(page.locator('.wpem-shell')).toBeVisible();
    const site = await page.evaluate(() => ({ admin: window.wpemBoot.site.admin, root: window.wpApiSettings && window.wpApiSettings.root }));
    expect(site.admin).toMatch(/\/site2\/wp-admin\/$/);
    const settings = await rest(page, { path: '/wp/v2/settings' });
    expect(settings.title).toBe('サイト 2');
    await page.locator('.wpem-usermenu > button').click();
    await expect(drop.locator('a', { hasText: 'サイト 2（表示中）' })).toBeVisible();
  });

  test.describe('サイトの管理者（特権管理者ではない）', () => {
    test.use({ storageState: authFile('siteadmin') });

    test('プラグイン・ユーザーの作成は出さず、ユーザー一覧には編集できるユーザーだけと案内する', async ({ page }) => {
      await page.goto(`/site2${MANAGER}#/`);
      await expect(page.locator('.wpem-shell')).toBeVisible();
      const boot = await page.evaluate(() => window.wpemBoot);
      expect(boot.user.caps.activate_plugins).toBe(false);
      expect(boot.user.caps.create_users).toBe(false);
      expect(boot.urls.network).toBe('');

      // 外観・拡張: テーマはあっても、プラグインは出さない
      await page.locator('.wpem-menu__top > button', { hasText: '外観・拡張' }).click();
      const ext = page.locator('.wpem-menu__top.is-open .wpem-menu__drop');
      await expect(ext.locator('a', { hasText: 'テーマ' })).toBeVisible();
      await expect(ext.locator('a', { hasText: 'プラグイン' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      // ユーザー: 新規作成は出さない
      await page.locator('.wpem-menu__top > button', { hasText: 'ユーザー' }).click();
      const users = page.locator('.wpem-menu__top.is-open .wpem-menu__drop');
      await expect(users.locator('a', { hasText: 'ユーザー一覧' })).toBeVisible();
      await expect(users.locator('a', { hasText: '新規ユーザー' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      // 右上のメニュー: 属するサイトは 1 つだけで、ネットワーク管理の権限もないので「参加サイト」は出さない
      await page.locator('.wpem-usermenu > button').click();
      await expect(page.locator('.wpem-usermenu .wpem-menu__heading', { hasText: '参加サイト' })).toHaveCount(0);
      await expect(page.locator('.wpem-usermenu a', { hasText: 'サイトネットワーク管理' })).toHaveCount(0);

      await page.goto('about:blank');
      await page.goto(`/site2${MANAGER}#/users`);
      await expect(page.locator('.wpem-notice', { hasText: 'ここには編集できるユーザーだけが表示されます' })).toBeVisible();
      await expect(page.locator('.wpem-notice a', { hasText: '標準の「ユーザー」画面を開く' })).toBeVisible();
      await expect(page.locator('.wpem-btn', { hasText: '新規ユーザー' })).toHaveCount(0);
      await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    });
  });

  test('ユーザーの削除ボタンは出さず、標準の画面で外すよう案内する', async ({ page }) => {
    await openManager(page, 'users');
    await expect(page.locator('.wpem-notice', { hasText: 'ここからユーザーを削除できません' })).toBeVisible();
    await expect(page.locator('.wpem-notice a', { hasText: '標準の「ユーザー」画面を開く' })).toBeVisible();
    // 特権管理者は、ほかのユーザーを編集できる（新規作成も出す）が、削除ボタンは出さない（コアの REST はマルチサイトでは 501）
    await expect(page.locator('.wpem-btn', { hasText: '新規ユーザー' })).toBeVisible();
    const [editor] = await rest(page, { path: '/wp/v2/users?slug=editor&context=edit&_fields=id' });
    await openManager(page, `user/${editor.id}`);
    await expect(page.locator('.wpem-btn', { hasText: '保存' })).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: '一覧へ戻る' })).toBeVisible();
    await expect(page.locator('.wpem-btn--danger', { hasText: '削除' })).toHaveCount(0);
  });

  test('ネットワークで無効化すると、すべてのサイトの予定を外す', async ({ page }) => {
    expectAllSites(siteState(), { table: true, option: true, cron: true });
    await networkToggle(page, 'deactivate');
    // 記録（テーブル）と設定は残し、予定だけを外す
    expectAllSites(siteState(), { table: true, option: true, cron: false });
  });

  test('ネットワークで有効化すると、既存のサイトと、あとから作ったサイトに操作の記録のテーブルを作る', async ({ page }) => {
    // 一度も有効化していない状態にする（テーブルと記録の版を消す）
    wpPhp(`
      deactivate_plugins( '${PLUGIN}', true, true );
      global $wpdb;
      foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $id ) {
        switch_to_blog( $id );
        $wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'wpem_log' ) );
        delete_option( 'wpem_log_db_version' );
        wp_clear_scheduled_hook( 'wpem_log_prune' );
        restore_current_blog();
      }
    `);
    expectAllSites(siteState(), { table: false, option: false, cron: false });

    await networkToggle(page, 'activate');
    expectAllSites(siteState(), { table: true, option: true, cron: true });

    // あとから作ったサイト（wp_initialize_site）。作ったら消す
    const slug = `e2e-ms-${Date.now().toString(36)}`;
    const created = JSON.parse(
      wpPhp(`
        global $wpdb;
        $id = wp_insert_site( array( 'domain' => get_network()->domain, 'path' => '/${slug}/', 'title' => '${slug}', 'user_id' => 1 ) );
        if ( is_wp_error( $id ) ) {
          echo wp_json_encode( array( 'error' => $id->get_error_message() ) );
          return;
        }
        switch_to_blog( $id );
        $table = $wpdb->prefix . 'wpem_log';
        $out   = array(
          'table' => $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ),
          'option' => false !== get_option( 'wpem_log_db_version' ),
        );
        restore_current_blog();
        wp_delete_site( $id );
        $wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $table ) );
        echo wp_json_encode( $out );
      `),
    );
    expect(created).toEqual({ table: true, option: true });
  });

  test('アンインストールで、すべてのサイトから wpem_ で始まる設定・一時的なキャッシュ・予定と、テーブル・ユーザーメタを消す', async () => {
    // 画面からの削除はプラグインのファイル（リポジトリのものをマウントしている）も消すので、uninstall.php を直接呼ぶ。
    // 足し忘れを見つけるため、当プラグインが作りうる値をすべてのサイトに入れておき、消したあとは名前の接頭辞 wpem_ で
    // 残っているものを探す（消す一覧を写して確かめると、一覧と一緒に足し忘れるため）。設定画面の当プラグインの設定は
    // Rest_System::setting_fields() から取るので、設定を足せば、ここも自動で増える
    wpPhp(`
      foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $id ) {
        switch_to_blog( $id );
        foreach ( WpEvoManager\\Rest_System::setting_fields() as $key => $field ) {
          if ( 'manager' === $field['section'] ) {
            add_option( $key, '' );
          }
        }
        foreach ( array( WpEvoManager\\Welcome::OPTION_ACTIVATION_NOTICE, WpEvoManager\\Tree_Menus::OPTION_VERSION, WpEvoManager\\Dashboard::OPTION_CACHE_GEN, WpEvoManager\\Dashboard::OPTION_LAYOUT, WpEvoManager\\Dashboard::OPTION_NOTICES ) as $key ) {
          add_option( $key, '' );
        }
        set_transient( WpEvoManager\\Dashboard::TRANSIENT_PREFIX . 'e2e', 1, HOUR_IN_SECONDS );
        set_transient( WpEvoManager\\Tree_Menus::TRANSIENT_PREFIX . 'e2e', 1, HOUR_IN_SECONDS );
        set_transient( WpEvoManager\\Unpublish::TRANSIENT_SWEEP, 1, HOUR_IN_SECONDS );
        wp_schedule_single_event( time() + DAY_IN_SECONDS, WpEvoManager\\Unpublish::CRON_UNPUBLISH, array( 0 ) );
        restore_current_blog();
      }
    `);
    expectAllSites(siteState(), { table: true, option: true, cron: true });
    // アンインストールはユーザーメタ（表示モード・「はじめに」を見たか）も消すので、あとで戻す
    const meta = JSON.parse(
      wpPhp(`
        global $wpdb;
        echo wp_json_encode( $wpdb->get_results( $wpdb->prepare( "SELECT user_id, meta_key, meta_value FROM {$wpdb->usermeta} WHERE meta_key LIKE %s", 'wpem\\\\_%' ) ) );
      `),
    );
    // 画面と同じく、ネットワークで無効化してから（有効なままだと、次の読み込みでメインサイトのテーブルを作り直す）。
    // アンインストールは無効化した後の別の読み込みで呼ぶ（本番と同じく、プラグイン本体を読み込んでいない状態で動くことを確かめる）
    wpPhp(`deactivate_plugins( '${PLUGIN}', true, true );`);
    const loaded = wpPhp(`
      echo class_exists( 'WpEvoManager\\\\Mode', false ) ? 'loaded' : 'not loaded';
      define( 'WP_UNINSTALL_PLUGIN', '${PLUGIN}' );
      include WP_PLUGIN_DIR . '/${PLUGIN.replace('wp-evo-manager.php', 'uninstall.php')}';
    `);
    expect(loaded).toBe('not loaded');
    expectAllSites(siteState(), { table: false, option: false, cron: false });
    const left = JSON.parse(
      wpPhp(`
        global $wpdb;
        $out = array();
        foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $id ) {
          switch_to_blog( $id );
          $names = $wpdb->get_col( $wpdb->prepare( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s OR option_name LIKE %s OR option_name LIKE %s", 'wpem\\\\_%', '\\\\_transient\\\\_wpem\\\\_%', '\\\\_transient\\\\_timeout\\\\_wpem\\\\_%' ) );
          foreach ( (array) _get_cron_array() as $hooks ) {
            foreach ( array_keys( $hooks ) as $hook ) {
              if ( str_starts_with( $hook, 'wpem_' ) ) {
                $names[] = 'cron:' . $hook;
              }
            }
          }
          $out[ $id ] = $names;
          restore_current_blog();
        }
        $out['network'] = $wpdb->get_col( $wpdb->prepare( "SELECT meta_key FROM {$wpdb->sitemeta} WHERE meta_key LIKE %s OR meta_key LIKE %s", 'wpem\\\\_%', '\\\\_site\\\\_transient\\\\_wpem\\\\_%' ) );
        $out['usermeta'] = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT meta_key FROM {$wpdb->usermeta} WHERE meta_key LIKE %s", 'wpem\\\\_%' ) );
        echo wp_json_encode( $out );
      `),
    );
    expect(Object.keys(left).length).toBeGreaterThanOrEqual(5);
    for (const [where, names] of Object.entries(left)) expect({ where, names }).toEqual({ where, names: [] });
    wpPhp(`
      foreach ( json_decode( base64_decode( '${Buffer.from(JSON.stringify(meta)).toString('base64')}' ) ) as $m ) {
        update_user_meta( (int) $m->user_id, $m->meta_key, $m->meta_value );
      }
    `);
    // 元に戻す（ネットワークで有効化し直す）
    restoreNetworkActive();
    expectAllSites(siteState(), { table: true, option: true, cron: true });
  });
});
