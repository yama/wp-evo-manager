<?php
/**
 * E2E テストが途中で失敗して残った一時データを削除する（wp eval-file で実行）。
 *   ./bin/wp eval-file /dev-scripts/cleanup-e2e.php
 */
$wpem_pattern = '/^(DnD|Rich|HTML|Parent|Child|Cycle|Ctx|After|Post)-[a-z0-9]+/';
$wpem_count   = 0;
foreach ( get_posts( array( 'post_type' => array( 'page', 'post' ), 'post_status' => 'any', 'posts_per_page' => -1 ) ) as $wpem_post ) {
	if ( preg_match( $wpem_pattern, $wpem_post->post_title ) ) {
		wp_delete_post( $wpem_post->ID, true );
		++$wpem_count;
	}
}
foreach ( get_posts( array( 'post_type' => array( 'page', 'post' ), 'post_status' => 'trash', 'posts_per_page' => -1 ) ) as $wpem_post ) {
	if ( preg_match( $wpem_pattern, $wpem_post->post_title ) ) {
		wp_delete_post( $wpem_post->ID, true );
		++$wpem_count;
	}
}
foreach ( get_terms( array( 'taxonomy' => array( 'category', 'post_tag' ), 'hide_empty' => false ) ) as $wpem_term ) {
	if ( preg_match( '/^(cat-[a-z0-9]+|E2Eタグ)$/u', $wpem_term->name ) ) {
		wp_delete_term( $wpem_term->term_id, $wpem_term->taxonomy );
		++$wpem_count;
	}
}
WP_CLI::success( "{$wpem_count} 件の一時データを削除しました。" );
