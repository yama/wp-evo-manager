<?php
/**
 * アンインストール時に当プラグインの設定とユーザーごとの表示モードを削除する。
 * 投稿・固定ページ等のコンテンツや、他プラグインの有効化状態には触れない。
 *
 * @package WpEvoManager
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

foreach ( array( 'wpem_snapshot', 'wpem_setup_done', 'wpem_deactivated_by_us', 'wpem_setup_log', 'wpem_default_mode' ) as $wpem_option ) {
	delete_option( $wpem_option );
}
delete_metadata( 'user', 0, 'wpem_mode', '', true );
