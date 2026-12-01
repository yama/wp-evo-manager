<?php
/**
 * サンプルのパターン（wp eval-file で実行。何度実行しても安全）。
 *
 * 同期パターンは MODX のチャンクのように使い回せる（1 か所直すと、使っているすべてのページに反映）。
 * 「お問い合わせ先」を同期パターンにして、会社案内とお問い合わせのページから参照する。
 */
if ( get_option( 'wpem_dev_patterns_seeded' ) ) {
	WP_CLI::log( 'サンプルのパターンは投入済みです。' );
	return;
}

$synced = wp_insert_post( wp_slash( array(
	'post_type'    => 'wp_block',
	'post_status'  => 'publish',
	'post_title'   => 'お問い合わせ先（共通）',
	'post_content' => '<!-- wp:html --><div class="dev-note"><strong>お問い合わせ先</strong><br>みなとウェブワークス（架空）　TEL 03-0000-0000（平日 10:00〜18:00）<br>メール: info@example.com</div><!-- /wp:html -->',
) ) );

wp_insert_post( wp_slash( array(
	'post_type'    => 'wp_block',
	'post_status'  => 'publish',
	'post_title'   => 'お知らせのひな形',
	'post_content' => '<!-- wp:html --><h2>概要</h2><p>（ここに概要を書きます）</p><h2>日時・場所</h2><ul><li>日時:</li><li>場所:</li></ul><!-- /wp:html -->',
	'meta_input'   => array( 'wp_pattern_sync_status' => 'unsynced' ),
) ) );

// 同期パターンを参照で埋め込む（MODX の {{チャンク}} にあたる）
foreach ( array( 'about', 'contact' ) as $slug ) {
	$page = get_page_by_path( $slug );
	if ( $page && $synced && false === strpos( $page->post_content, '"ref":' . $synced ) ) {
		wp_update_post( wp_slash( array(
			'ID'           => $page->ID,
			'post_content' => $page->post_content . "\n" . sprintf( '<!-- wp:block {"ref":%d} /-->', $synced ),
		) ) );
	}
}

update_option( 'wpem_dev_patterns_seeded', 1 );
WP_CLI::success( 'サンプルのパターンを投入しました。' );
