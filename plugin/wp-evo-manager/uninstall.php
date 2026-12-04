<?php
/**
 * アンインストール時に当プラグインの設定とユーザーごとの表示モード、操作の記録を削除する。
 * 投稿・固定ページ等のコンテンツや、他プラグインの有効化状態には触れない。
 * 「部品」で作ったショートコードの定義（投稿タイプ wpem_shortcode）も、本文の [名前] と対になる内容なので残す
 * （入れ直せば元どおり展開される）。リンクだけのページの設定（投稿メタ _wpem_link*）も、ページの内容なので残す。
 * 項目ごとのメニューの設定（投稿メタ _wpem_hide_in_menu・_wpem_menu_title）も、コンテンツの一部として残す。
 *
 * 公開終了日時（投稿メタ _wpem_unpublish_at / _wpem_unpublish_to）もコンテンツの一部として残し、WP-Cron の予定だけを消す
 * （入れ直せば、期限を過ぎた分は取りこぼしの確認で公開終了になる）。
 *
 * @package WpEvoManager
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

// 消すオプション・予定・メタの名前は、それを使うクラスの定数から取る（名前を 2 か所に書かないため）。
// アンインストールではプラグイン本体（wp-evo-manager.php）は読み込まれないので、定数を持つクラスのファイルだけを読み込む。
// どれもクラスの定義だけで、読み込んでもフックは付かない。同じ名前のクラスが読み込み済み（別のフォルダーに置いた
// 同じプラグインが有効なときなど）なら、二重に定義しないよう読み込まない。
foreach ( array(
	'Rest_Util'     => 'class-rest-util.php',
	'Mode'          => 'class-mode.php',
	'Welcome'       => 'class-welcome.php',
	'Editor_Styles' => 'class-editor-styles.php',
	'Activity_Log'  => 'class-activity-log.php',
	'Rest_Tree'     => 'class-rest-tree.php',
	'Maintenance'   => 'class-maintenance.php',
	'Tree_Menus'    => 'class-tree-menus.php',
	'Dashboard'     => 'class-dashboard.php',
	'Unpublish'     => 'class-unpublish.php',
	'Ai_Assistant'  => 'class-ai-assistant.php',
) as $wpem_class => $wpem_file ) {
	if ( ! class_exists( 'WpEvoManager\\' . $wpem_class, false ) ) {
		require_once __DIR__ . '/includes/' . $wpem_file;
	}
}

/**
 * いまのサイトの設定・予定・一時的なキャッシュ・操作の記録のテーブルを消す。
 * オプションを足したら、ここに足す（足し忘れは tests/e2e/multisite.spec.mjs のアンインストールのテストで分かる）。
 */
function wpem_uninstall_site() {
	$options = array(
		WpEvoManager\Mode::OPTION_DEFAULT_MODE,
		WpEvoManager\Welcome::OPTION_ACTIVATION_NOTICE,
		WpEvoManager\Editor_Styles::OPTION_CSS,
		WpEvoManager\Editor_Styles::OPTION_MODE,
		WpEvoManager\Editor_Styles::OPTION_FORMATS,
		WpEvoManager\Activity_Log::OPTION_ENABLED,
		WpEvoManager\Activity_Log::OPTION_DB_VERSION,
		WpEvoManager\Rest_Tree::OPTION_SPARSE,
		WpEvoManager\Ai_Assistant::OPTION_ENABLED,
		WpEvoManager\Maintenance::OPTION_STATUS,
		WpEvoManager\Maintenance::OPTION_MODE,
		WpEvoManager\Maintenance::OPTION_PAGE,
		WpEvoManager\Maintenance::OPTION_MESSAGE,
		WpEvoManager\Maintenance::OPTION_ROLES,
		WpEvoManager\Tree_Menus::OPTION_VERSION,
		WpEvoManager\Dashboard::OPTION_CACHE_GEN,
		WpEvoManager\Dashboard::OPTION_LAYOUT,
		WpEvoManager\Dashboard::OPTION_NOTICES,
	);
	foreach ( $options as $option ) {
		delete_option( $option );
	}
	foreach ( array( WpEvoManager\Unpublish::CRON_UNPUBLISH, WpEvoManager\Unpublish::CRON_SWEEP ) as $hook ) {
		wp_unschedule_hook( $hook );
	}
	delete_transient( WpEvoManager\Unpublish::TRANSIENT_SWEEP );

	// 操作の記録（includes/class-activity-log.php）: 古い記録を消すイベントと、専用のテーブル
	wp_clear_scheduled_hook( WpEvoManager\Activity_Log::CRON_PRUNE );
	global $wpdb;
	// 当プラグインが作ったテーブルを消す（WordPress の API にはテーブルを消す手段がない）。テーブル名は %i で渡す
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.SchemaChange -- 当プラグインのテーブルを消す（WordPress の API にはテーブルを消す手段がない）
	$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', WpEvoManager\Activity_Log::table() ) );

	// 名前にハッシュを含む一時的なキャッシュ（transient）: ホームのカード（Dashboard::TRANSIENT_PREFIX）・ツリーからのメニュー（Tree_Menus::TRANSIENT_PREFIX）。
	// 一覧の API がないため、名前の接頭辞 wpem_ でまとめて消す（オブジェクトキャッシュを使うサイトでは DB に入らず、有効期限で消える）
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- transient の一覧の API がないため、接頭辞でまとめて消す
	$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s OR option_name LIKE %s", $wpdb->esc_like( '_transient_wpem_' ) . '%', $wpdb->esc_like( '_transient_timeout_wpem_' ) . '%' ) );
}

if ( is_multisite() ) {
	// マルチサイトでは、サイトごとに設定・予定・テーブルを持つ（ネットワークで有効化したか、どのサイトで有効化したかによらず、すべてのサイトを片付ける）
	$wpem_offset = 0;
	do {
		$wpem_sites = get_sites( array( 'fields' => 'ids', 'number' => 100, 'offset' => $wpem_offset ) );
		foreach ( $wpem_sites as $wpem_site ) {
			switch_to_blog( (int) $wpem_site );
			wpem_uninstall_site();
			restore_current_blog();
		}
		$wpem_offset += 100;
	} while ( count( $wpem_sites ) === 100 );
} else {
	wpem_uninstall_site();
}

// 表示モードと「はじめに」を見たかはユーザーメタ（マルチサイトでもネットワークで共通）
foreach ( array( WpEvoManager\Mode::META_MODE, WpEvoManager\Welcome::META_DONE ) as $wpem_meta ) {
	delete_metadata( 'user', 0, $wpem_meta, '', true );
}
