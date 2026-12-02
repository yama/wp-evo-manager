<?php
/**
 * WP Evo Manager 開発用テーマ（Twenty Twenty-Five の子テーマ）。開発・検証環境専用。
 *
 * @package WpemDevTheme
 */

add_action( 'wp_enqueue_scripts', function () {
	wp_enqueue_style(
		'wpem-dev-theme',
		get_stylesheet_uri(),
		array(),
		(string) filemtime( get_stylesheet_directory() . '/style.css' )
	);
} );

/**
 * エディタ用のスタイル（リッチテキストエディタの本文に当たる）。
 * 当プラグインの「テーマのエディタ用スタイル」の確認用。tests/e2e/editor-css.spec.mjs が使う。
 * editor-extra.css は登録しない（設定 → Evo 管理画面 →「エディタのスタイルシート」で足す確認用）。
 */
add_action( 'after_setup_theme', function () {
	add_editor_style( 'editor-style.css' );
} );

/**
 * マニュアル（階層型カスタム投稿タイプ）の目次。表示中のページを強調する。
 * templates/single-manual.html から使う。
 */
add_shortcode( 'wpem_dev_manual_nav', function () {
	$html = wp_list_pages( array(
		'post_type'         => 'manual',
		'title_li'          => '',
		'echo'              => false,
		'sort_column'       => 'menu_order,post_title',
		'current_page_item' => is_singular( 'manual' ) ? get_queried_object_id() : 0,
	) );
	return '<nav class="dev-manual-toc" aria-label="マニュアル目次"><ul>' . $html . '</ul></nav>';
} );
