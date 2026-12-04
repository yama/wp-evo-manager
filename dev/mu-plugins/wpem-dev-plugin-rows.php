<?php
/**
 * Plugin Name: WP Evo Manager - 開発用プラグインの一覧の確かめ
 * Description: 開発環境専用。E2E（tests/e2e/plugin-list.spec.mjs）の確かめ用。クッキー wpem_e2e_plugin_rows があるときだけ、Hello Dolly に「設定」などのリンクを足し、更新の情報を固定します。
 */

if ( empty( $_COOKIE['wpem_e2e_plugin_rows'] ) ) {
	return;
}

// 多くのプラグイン（Contact Form 7 など）と同じく、リンクのフィルターは管理画面の読み込みのときだけ登録する
if ( is_admin() ) {
	// 「設定」のページ。URL は menu_page_url() で作る（admin_menu のあとでないと空になる）
	add_action(
		'admin_menu',
		function () {
			add_submenu_page( 'options-general.php', 'E2E', 'E2E', 'manage_options', 'wpem-e2e-plugin-rows', '__return_null' );
		}
	);
	add_filter(
		'plugin_action_links_hello.php',
		function ( $links ) {
			array_unshift( $links, '<a href="' . esc_url( menu_page_url( 'wpem-e2e-plugin-rows', false ) ) . '">E2E 設定</a>' );
			// 相対の URL（標準の画面 plugins.php から見た URL）と、使えない URL
			$links[] = '<a href="?page=wpem-e2e-relative">E2E 相対</a>';
			$links[] = '<a href="javascript:alert(1)">E2E スクリプト</a>';
			return $links;
		}
	);
	add_filter(
		'plugin_row_meta',
		function ( $meta, $file ) {
			if ( 'hello.php' === $file ) {
				$meta[] = 'E2E 文字だけ';
				$meta[] = '<a href="https://example.com/docs">E2E 説明書</a>';
				// 1 つの項目に複数のリンク（標準の画面ではどれも押せる）
				$meta[] = '<a href="https://example.com/faq">E2E よくある質問</a> | <a href="https://example.com/support">E2E サポート</a>';
			}
			return $meta;
		},
		10,
		2
	);
}

// 更新の情報を固定する（WordPress.org への問い合わせに頼らずに、「詳細を表示」と自動更新の切り替えを出す）
add_filter(
	'site_transient_update_plugins',
	function ( $value ) {
		if ( ! is_object( $value ) ) {
			$value = new stdClass();
		}
		$value->no_update              = isset( $value->no_update ) ? (array) $value->no_update : array();
		$value->no_update['hello.php'] = (object) array(
			'id'          => 'w.org/plugins/hello-dolly',
			'slug'        => 'hello-dolly',
			'plugin'      => 'hello.php',
			'new_version' => '1.7.2',
			'url'         => 'https://wordpress.org/plugins/hello-dolly/',
			'package'     => '',
		);
		return $value;
	}
);
