<?php
/**
 * E2E テストが途中で失敗して残った一時データを削除する（wp eval-file で実行）。
 *   ./bin/wp eval-file /dev-scripts/cleanup-e2e.php
 *
 * テストが作るデータの名前だけを対象にする（タイトル全体が一致するものだけ。通常のページを消さないように）。
 *   投稿・固定ページ・パターン: 「接頭辞-英数字 8 文字以上」（tests/e2e/helpers.mjs の unique()。Date.now() の 36 進表記 + 通し番号）、
 *     その後ろに「 改」などの追記や「（コピー）」が付いたもの、固定の名前（Ctx-elementor・Post-e2e-xss）
 *   添付ファイル: e2e-○○（screens.spec.mjs・roles.spec.mjs がアップロードするファイル名）
 *   自作のショートコード: e2e_○○（elements.spec.mjs）
 *   ACF のフィールドグループ: キーが group_wpeme2e_○○（fields-overview.spec.mjs）
 */
$wpem_title = '/^(?:(?:DnD(?:-[AB])?|Bulk-[A-Z]|Rich|HTML|Parent|Child|Cycle(?:-[A-Z])?|Ctx|After|Post|Field(?:Author|-[a-z]+[0-9]*)?|Unpub|Log|Menu)-[a-z0-9]{8,}|Ctx-elementor|Post-e2e-xss)(?: \S+|（[^）]*）)*$/u';
$wpem_count = 0;

$wpem_types = array( 'page', 'post', 'wp_block' );
foreach ( get_posts( array( 'post_type' => $wpem_types, 'post_status' => array( 'any', 'trash' ), 'posts_per_page' => -1 ) ) as $wpem_post ) {
	if ( preg_match( $wpem_title, $wpem_post->post_title ) ) {
		wp_delete_post( $wpem_post->ID, true );
		++$wpem_count;
	}
}
foreach ( get_posts( array( 'post_type' => 'attachment', 'post_status' => 'any', 'posts_per_page' => -1 ) ) as $wpem_post ) {
	if ( preg_match( '/^e2e-[a-z0-9-]+$/', $wpem_post->post_title ) ) {
		wp_delete_attachment( $wpem_post->ID, true );
		++$wpem_count;
	}
}
if ( post_type_exists( 'wpem_shortcode' ) ) {
	foreach ( get_posts( array( 'post_type' => 'wpem_shortcode', 'post_status' => 'any', 'posts_per_page' => -1 ) ) as $wpem_post ) {
		if ( preg_match( '/^e2e_[a-z0-9]+$/', $wpem_post->post_title ) ) {
			wp_delete_post( $wpem_post->ID, true );
			++$wpem_count;
		}
	}
}
foreach ( get_terms( array( 'taxonomy' => array( 'category', 'post_tag' ), 'hide_empty' => false ) ) as $wpem_term ) {
	if ( preg_match( '/^(cat-[a-z0-9]+|E2Eタグ)$/u', $wpem_term->name ) ) {
		wp_delete_term( $wpem_term->term_id, $wpem_term->taxonomy );
		++$wpem_count;
	}
}
// フィールドグループ（fields-overview.spec.mjs が DB に作るもの。キーは group_wpeme2e_○○）
if ( function_exists( 'acf_get_field_groups' ) && function_exists( 'acf_delete_field_group' ) ) {
	foreach ( acf_get_field_groups() as $wpem_group ) {
		if ( ! empty( $wpem_group['ID'] ) && 0 === strpos( (string) $wpem_group['key'], 'group_wpeme2e_' ) ) {
			acf_delete_field_group( $wpem_group['ID'] );
			++$wpem_count;
		}
	}
}
WP_CLI::success( "{$wpem_count} 件の一時データを削除しました。" );
