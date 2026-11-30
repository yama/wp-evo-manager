<?php
/**
 * サンプルデータ投入（wp eval-file で実行）。既に投入済みなら何もしない。
 */
if ( get_option( 'wpem_dev_seeded' ) ) {
	WP_CLI::log( 'サンプルデータは投入済みです。' );
	return;
}

$make = function ( $type, $title, $parent = 0, $order = 0, $status = 'publish', $extra = array() ) {
	return wp_insert_post( array_merge( array(
		'post_type'    => $type,
		'post_title'   => $title,
		'post_status'  => $status,
		'post_parent'  => $parent,
		'menu_order'   => $order,
		'post_content' => '<p>' . esc_html( $title ) . ' の本文です。</p>',
	), $extra ) );
};

$home    = $make( 'page', 'ホーム', 0, 0 );
$about   = $make( 'page', '会社案内', 0, 1 );
$make( 'page', '代表挨拶', $about, 0 );
$make( 'page', '沿革', $about, 1 );
$access  = $make( 'page', 'アクセス', $about, 2, 'draft' );
$service = $make( 'page', 'サービス', 0, 2 );
$web     = $make( 'page', 'Web制作', $service, 0 );
$make( 'page', 'コーポレートサイト', $web, 0 );
$make( 'page', 'ECサイト', $web, 1, 'pending' );
$make( 'page', '保守・運用', $service, 1 );
$make( 'page', '社内向け資料', 0, 3, 'private' );
$make( 'page', 'キャンペーン（予約）', 0, 4, 'future', array( 'post_date' => gmdate( 'Y-m-d H:i:s', time() + 30 * DAY_IN_SECONDS ) ) );
$make( 'page', 'お問い合わせ', 0, 5 );
$blog    = $make( 'page', 'お知らせ', 0, 6 );

update_option( 'show_on_front', 'page' );
update_option( 'page_on_front', $home );
update_option( 'page_for_posts', $blog );

$news = wp_insert_term( 'ニュース', 'category' );
for ( $i = 1; $i <= 15; $i++ ) {
	$id = $make( 'post', sprintf( 'お知らせ その%d', $i ), 0, 0, $i % 5 === 0 ? 'draft' : 'publish', array(
		'post_date' => gmdate( 'Y-m-d H:i:s', time() - ( 16 - $i ) * DAY_IN_SECONDS ),
	) );
	if ( ! is_wp_error( $news ) ) {
		wp_set_post_terms( $id, array( $news['term_id'] ), 'category' );
	}
	wp_set_post_terms( $id, array( 'サンプル' ), 'post_tag' );
}

$m1 = $make( 'manual', 'はじめに', 0, 0 );
$make( 'manual', 'インストール', $m1, 0 );
$make( 'manual', '初期設定', $m1, 1 );
$m2 = $make( 'manual', '使い方', 0, 1 );
$make( 'manual', '基本操作', $m2, 0 );

$cat = wp_insert_term( 'ハードウェア', 'product_cat' );
foreach ( array( 'ルーター A100', 'スイッチ S200', 'アクセスポイント W300' ) as $t ) {
	$id = $make( 'product', $t );
	if ( ! is_wp_error( $cat ) ) {
		wp_set_post_terms( $id, array( $cat['term_id'] ), 'product_cat' );
	}
}

update_option( 'wpem_dev_seeded', 1 );
WP_CLI::success( 'サンプルデータを投入しました。' );
