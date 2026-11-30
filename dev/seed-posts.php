<?php
/**
 * 一覧のページ送り・ツリーの「さらに表示」を確かめるための、過去のお知らせ（wp eval-file で実行。何度実行しても安全）。
 *
 * 約 3 年分・150 件の投稿を、カテゴリー・タグ・下書き・予約を混ぜて作る。件数は WPEM_DEV_POSTS で変更できる。
 */
if ( get_option( 'wpem_dev_posts_seeded' ) ) {
	WP_CLI::log( '過去のお知らせは投入済みです。' );
	return;
}

$count = (int) ( getenv( 'WPEM_DEV_POSTS' ) ? getenv( 'WPEM_DEV_POSTS' ) : 150 );

$cats = array();
foreach ( array( 'ニュース', 'セミナー・イベント', '制作実績', 'ブログ' ) as $name ) {
	$term = term_exists( $name, 'category' );
	if ( ! $term ) {
		$term = wp_insert_term( $name, 'category' );
	}
	if ( ! is_wp_error( $term ) ) {
		$cats[ $name ] = (int) $term['term_id'];
	}
}

// 種類ごとのタイトルのひな形（{n} は通し番号、{m} は月、{c} は業種）
$templates = array(
	'ニュース'           => array( '{m}月の営業日のお知らせ', 'サービス料金改定のお知らせ（{m}月）', 'サポート窓口の受付時間変更について', 'システムメンテナンスのお知らせ（{m}月{n}日）', '新しいメンバーが加わりました' ),
	'セミナー・イベント' => array( '「Web 担当者のための更新講座」第{n}回 開催のお知らせ', '{c}向け Web 活用セミナーを開催しました', 'オンライン相談会（{m}月）のご案内', 'アクセス解析入門ワークショップ 開催報告' ),
	'制作実績'           => array( '{c}さまのコーポレートサイトを制作しました', '{c}さまの採用サイトをリニューアルしました', '{c}さまの EC サイトを構築しました', '{c}さまのサイトに予約機能を追加しました' ),
	'ブログ'             => array( '更新しやすいサイトにするための {n} つのポイント', '画像の容量を減らすコツ', 'スマートフォンで見やすい表の作り方', 'サイトの表示速度を見直しました', 'お問い合わせフォームの改善事例' ),
);
$industries = array( '工務店', '歯科医院', '学習塾', '和菓子店', '社会福祉法人', '観光協会', '税理士事務所', '自動車整備工場', 'NPO 法人', '設計事務所' );
$tags       = array( 'お知らせ', 'WordPress', 'セミナー', '制作実績', '保守', 'アクセシビリティ', 'SEO', '採用', 'EC' );
$names      = array_keys( $templates );

mt_srand( 20261201 ); // 毎回同じ内容にする
for ( $i = 1; $i <= $count; $i++ ) {
	$cat   = $names[ $i % count( $names ) ];
	$tpl   = $templates[ $cat ][ mt_rand( 0, count( $templates[ $cat ] ) - 1 ) ];
	$days  = (int) round( ( $count - $i + 1 ) * ( 3 * 365 / $count ) ) + 90; // 古いものから順に、約 3 年前〜3 か月前
	$time  = time() - $days * DAY_IN_SECONDS;
	$title = strtr( $tpl, array(
		'{n}' => (string) mt_rand( 1, 12 ),
		'{m}' => wp_date( 'n', $time ),
		'{c}' => $industries[ mt_rand( 0, count( $industries ) - 1 ) ],
	) );
	$status = 0 === $i % 23 ? 'draft' : 'publish';
	$id     = wp_insert_post( wp_slash( array(
		'post_type'    => 'post',
		'post_status'  => $status,
		'post_title'   => $title,
		'post_content' => sprintf( '<p>%s</p><p>詳しくは担当までお問い合わせください。（サンプル記事 %d）</p>', esc_html( $title ), $i ),
		'post_date'    => wp_date( 'Y-m-d H:i:s', $time ),
	) ) );
	if ( $id && ! is_wp_error( $id ) ) {
		if ( isset( $cats[ $cat ] ) ) {
			wp_set_post_terms( $id, array( $cats[ $cat ] ), 'category' );
		}
		wp_set_post_terms( $id, array( $tags[ mt_rand( 0, count( $tags ) - 1 ) ] ), 'post_tag' );
	}
}

update_option( 'wpem_dev_posts_seeded', 1 );
WP_CLI::success( "過去のお知らせを {$count} 件投入しました。" );
