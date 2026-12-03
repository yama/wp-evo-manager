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

/**
 * いまのサイトの設定・予定・操作の記録のテーブルを消す。
 */
function wpem_uninstall_site() {
	foreach ( array( 'wpem_default_mode', 'wpem_activation_notice', 'wpem_editor_css', 'wpem_editor_css_mode', 'wpem_editor_style_formats', 'wpem_log_enabled', 'wpem_log_db_version', 'wpem_sparse_order', 'wpem_site_status', 'wpem_offline_mode', 'wpem_offline_page', 'wpem_offline_message', 'wpem_offline_roles', 'wpem_tree_version', 'wpem_dashboard_cache_gen', 'wpem_dashboard_layout', 'wpem_dashboard_notices' ) as $wpem_option ) {
		delete_option( $wpem_option );
	}
	foreach ( array( 'wpem_unpublish', 'wpem_unpublish_sweep' ) as $wpem_hook ) {
		wp_unschedule_hook( $wpem_hook );
	}
	delete_transient( 'wpem_unpublish_sweep' );

	// 操作の記録（includes/class-activity-log.php）: 古い記録を消すイベントと、専用のテーブル
	wp_clear_scheduled_hook( 'wpem_log_prune' );
	global $wpdb;
	// 当プラグインが作ったテーブルを消す（WordPress の API にはテーブルを消す手段がない）。テーブル名は %i で渡す
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.SchemaChange
	$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'wpem_log' ) );

	// ホームのカードのキャッシュ（includes/class-dashboard.php。名前は wpem_dw_ + ハッシュで、一覧の API がないため名前の接頭辞で消す。
	// オブジェクトキャッシュを使うサイトでは DB に入らず、有効期限で消える）
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery
	$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s OR option_name LIKE %s", $wpdb->esc_like( '_transient_wpem_dw_' ) . '%', $wpdb->esc_like( '_transient_timeout_wpem_dw_' ) . '%' ) );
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
foreach ( array( 'wpem_mode', 'wpem_welcome_done' ) as $wpem_meta ) {
	delete_metadata( 'user', 0, $wpem_meta, '', true );
}
