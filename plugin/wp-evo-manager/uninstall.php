<?php
/**
 * アンインストール時に当プラグインの設定とユーザーごとの表示モードを削除する。
 * 投稿・固定ページ等のコンテンツや、他プラグインの有効化状態には触れない。
 * 「部品」で作ったショートコードの定義（投稿タイプ wpem_shortcode）も、本文の [名前] と対になる内容なので残す
 * （入れ直せば元どおり展開される）。
 *
 * 公開終了日時（投稿メタ _wpem_unpublish_at / _wpem_unpublish_to）もコンテンツの一部として残し、WP-Cron の予定だけを消す
 * （入れ直せば、期限を過ぎた分は取りこぼしの確認で公開終了になる）。
 *
 * @package WpEvoManager
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

foreach ( array( 'wpem_default_mode', 'wpem_activation_notice', 'wpem_site_status', 'wpem_offline_mode', 'wpem_offline_page', 'wpem_offline_message', 'wpem_offline_roles' ) as $wpem_option ) {
	delete_option( $wpem_option );
}
foreach ( array( 'wpem_mode', 'wpem_welcome_done' ) as $wpem_meta ) {
	delete_metadata( 'user', 0, $wpem_meta, '', true );
}
foreach ( array( 'wpem_unpublish', 'wpem_unpublish_sweep' ) as $wpem_hook ) {
	wp_unschedule_hook( $wpem_hook );
}
delete_transient( 'wpem_unpublish_sweep' );
