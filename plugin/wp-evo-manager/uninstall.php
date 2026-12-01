<?php
/**
 * アンインストール時に当プラグインの設定とユーザーごとの表示モードを削除する。
 * 投稿・固定ページ等のコンテンツや、他プラグインの有効化状態には触れない。
 * 「部品」で作ったショートコードの定義（投稿タイプ wpem_shortcode）も、本文の [名前] と対になる内容なので残す
 * （入れ直せば元どおり展開される）。リンクだけのページの設定（投稿メタ _wpem_link*）も、ページの内容なので残す。
 *
 * @package WpEvoManager
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

foreach ( array( 'wpem_default_mode', 'wpem_activation_notice' ) as $wpem_option ) {
	delete_option( $wpem_option );
}
foreach ( array( 'wpem_mode', 'wpem_welcome_done' ) as $wpem_meta ) {
	delete_metadata( 'user', 0, $wpem_meta, '', true );
}
