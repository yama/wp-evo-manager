<?php
/**
 * Plugin Name: WP Evo Manager - 開発用サンプル投稿タイプ
 * Description: 開発環境専用。階層型（マニュアル）と非階層型（製品）のカスタム投稿タイプ、カスタムタクソノミー、固定ページの登録済みのメタを登録します。
 */

add_action( 'init', function () {
	$labels = function ( $name ) {
		return array(
			'name'               => $name,
			'singular_name'      => $name,
			'menu_name'          => $name,
			'add_new'            => '新規追加',
			'add_new_item'       => $name . 'を追加',
			'edit_item'          => $name . 'を編集',
			'new_item'           => '新しい' . $name,
			'view_item'          => $name . 'を表示',
			'view_items'         => $name . 'を表示',
			'search_items'       => $name . 'を検索',
			'not_found'          => $name . 'が見つかりません',
			'not_found_in_trash' => 'ゴミ箱に' . $name . 'はありません',
			'parent_item_colon'  => '親' . $name . ':',
			'all_items'          => $name . '一覧',
			'archives'           => $name . 'アーカイブ',
		);
	};

	register_post_type( 'manual', array(
		'label'        => 'マニュアル',
		'labels'       => $labels( 'マニュアル' ),
		'public'       => true,
		'hierarchical' => true,
		'show_in_rest' => true,
		'menu_icon'    => 'dashicons-book',
		'supports'     => array( 'title', 'editor', 'page-attributes', 'excerpt', 'thumbnail', 'revisions' ),
	) );
	register_post_type( 'item', array(
		'label'        => '製品',
		'labels'       => $labels( '製品' ),
		'public'       => true,
		'hierarchical' => false,
		'show_in_rest' => true,
		'has_archive'  => true,
		'menu_icon'    => 'dashicons-cart',
		'supports'     => array( 'title', 'editor', 'excerpt', 'thumbnail', 'custom-fields', 'revisions' ),
	) );
	register_taxonomy( 'item_cat', 'item', array(
		'label'        => '製品カテゴリー',
		'hierarchical' => true,
		'show_in_rest' => true,
	) );

	// 登録済みのメタ（編集画面の「カスタムフィールド」タブの「登録済みの項目」。スキーマの enum・範囲の確認用。tests/e2e/fields.spec.mjs が使う）
	register_post_meta( 'page', 'wpemdev_layout', array(
		'type'         => 'string',
		'single'       => true,
		'default'      => 'normal',
		'description'  => 'レイアウト（normal・wide・narrow のどれか）',
		'show_in_rest' => array( 'schema' => array( 'enum' => array( 'normal', 'wide', 'narrow' ) ) ),
	) );
	register_post_meta( 'page', 'wpemdev_priority', array(
		'type'         => 'integer',
		'single'       => true,
		'description'  => '優先度（0〜10）',
		'show_in_rest' => array( 'schema' => array( 'minimum' => 0, 'maximum' => 10 ) ),
	) );
} );
