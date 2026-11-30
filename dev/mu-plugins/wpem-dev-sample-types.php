<?php
/**
 * Plugin Name: WP Evo Manager - 開発用サンプル投稿タイプ
 * Description: 開発環境専用。階層型（マニュアル）と非階層型（製品）のカスタム投稿タイプ、カスタムタクソノミーを登録します。
 */

add_action( 'init', function () {
	register_post_type( 'manual', array(
		'label'        => 'マニュアル',
		'public'       => true,
		'hierarchical' => true,
		'show_in_rest' => true,
		'menu_icon'    => 'dashicons-book',
		'supports'     => array( 'title', 'editor', 'page-attributes', 'excerpt', 'thumbnail' ),
	) );
	register_post_type( 'product', array(
		'label'        => '製品',
		'public'       => true,
		'hierarchical' => false,
		'show_in_rest' => true,
		'has_archive'  => true,
		'menu_icon'    => 'dashicons-cart',
		'supports'     => array( 'title', 'editor', 'excerpt', 'thumbnail', 'custom-fields' ),
	) );
	register_taxonomy( 'product_cat', 'product', array(
		'label'        => '製品カテゴリー',
		'hierarchical' => true,
		'show_in_rest' => true,
	) );
} );
