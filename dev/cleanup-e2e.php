<?php
/**
 * E2E テストが途中で失敗して残った一時データを削除する（wp eval-file で実行）。
 *   ./bin/wp eval-file /dev-scripts/cleanup-e2e.php
 *
 * テストが作るデータの名前だけを対象にする（タイトル全体が一致するものだけ。通常のページを消さないように）。
 *   投稿・固定ページ・パターン: 「接頭辞-英数字 8 文字以上」（tests/e2e/helpers.mjs の unique()。Date.now() の 36 進表記 + 通し番号）、
 *     接頭辞は tests/e2e/*.spec.mjs の unique('○○') で使っているもの（日本語の接頭辞は weblink・maintenance の spec）。
 *     サンプルの内容（dev/seed-*.php）の題名は、この形（接頭辞-英数字 8 文字以上で終わる）にならない
 *     その後ろに「 改」などの追記や「（コピー）」が付いたもの、固定の名前（Ctx-elementor・Post-e2e-xss）
 *   添付ファイル: e2e-○○（screens.spec.mjs・roles.spec.mjs がアップロードするファイル名）
 *   自作のショートコード: e2e_○○（elements.spec.mjs）
 *   ACF のフィールドグループ: キーが group_wpeme2e_○○（fields-overview.spec.mjs・field-groups.spec.mjs）、
 *     または題名が「E2E-FG-」で始まるもの（field-groups.spec.mjs が Evo 管理画面で作るグループ。キーは uniqid() なので題名で見分ける。
 *     ゴミ箱・無効のものも含む）
 */
$wpem_title = '/^(?:(?:DnD(?:-[AB])?|Bulk-[A-Z]|Rich|HTML|Parent|Child|Cycle(?:-[A-Z])?|Ctx|After|Post|Smoke|Field(?:Author|-[a-z]+[0-9]*)?|Unpub|Log|Menu|Classic-sync|Many|[YZ]kbd-[A-Z]|外部リンク|内部リンク|パスのリンク|リンクの親|一覧のリンク|下書き(?:の先|へのリンク)?|検証|作らない|解除|輪(?:URL-)?[A-Z]|経由[A-Z]|メンテナンスのお知らせ|ブログ)-[a-z0-9]{8,}|Ctx-elementor|Post-e2e-xss)(?: \S+|（[^）]*）)*$/u';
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
// フィールドグループ（テストが DB に作るもの。キーが group_wpeme2e_○○ か、題名が E2E-FG- で始まる。ゴミ箱・無効のものも含む）。
// ACF の関数で消す（項目も一緒に消える）。ゴミ箱のグループはキー（post_name）が変わるので、元のキーも見る
if ( function_exists( 'acf_delete_field_group' ) ) {
	$wpem_groups = get_posts( array( 'post_type' => 'acf-field-group', 'post_status' => array( 'publish', 'acf-disabled', 'draft', 'trash' ), 'posts_per_page' => -1 ) );
	foreach ( $wpem_groups as $wpem_post ) {
		$wpem_key = (string) get_post_meta( $wpem_post->ID, '_wp_desired_post_slug', true );
		$wpem_key = '' !== $wpem_key ? $wpem_key : $wpem_post->post_name;
		if ( 0 === strpos( $wpem_key, 'group_wpeme2e_' ) || 0 === strpos( $wpem_post->post_title, 'E2E-FG-' ) ) {
			if ( 'trash' === $wpem_post->post_status && function_exists( 'acf_untrash_field_group' ) ) {
				acf_untrash_field_group( $wpem_post->ID ); // 項目もゴミ箱から戻してから消す
			}
			acf_delete_field_group( $wpem_post->ID );
			++$wpem_count;
		}
	}
}
WP_CLI::success( "{$wpem_count} 件の一時データを削除しました。" );
