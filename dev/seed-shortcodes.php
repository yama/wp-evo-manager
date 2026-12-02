<?php
/**
 * 開発環境: 「部品」で作るショートコード（HTML の断片）の例。
 * ./bin/wp eval-file /dev-scripts/seed-shortcodes.php
 */

if ( ! post_type_exists( 'wpem_shortcode' ) ) {
	echo "wpem_shortcode is not registered (plugin inactive?)\n";
	return;
}

$wpem_samples = array(
	array(
		'tag'         => 'cta_button',
		'description' => 'お問い合わせなどへのボタン（url・label を指定できます）',
		'template'    => '<p class="dev-cta"><a class="dev-button" href="{url|/contact/}">{label|お問い合わせはこちら}</a></p>',
	),
	array(
		'tag'         => 'note',
		'description' => '囲んだ文章を注意書きの枠で表示します',
		'template'    => '<div class="dev-note"><strong>{title|ご注意}</strong><div>{content}</div></div>',
	),
	array(
		'tag'         => 'news_item',
		'description' => 'お知らせの一覧の 1 件（[wpem_list tpl="news_item"] の項目のひな形。日付とタイトル）',
		'template'    => '<li class="{classes}"><time>{date}</time> <a href="{url}">{title}</a></li>',
	),
);

foreach ( $wpem_samples as $wpem_s ) {
	$wpem_exists = get_posts( array(
		'post_type'   => 'wpem_shortcode',
		'post_status' => 'any',
		'title'       => $wpem_s['tag'],
		'numberposts' => 1,
		'fields'      => 'ids',
	) );
	if ( $wpem_exists ) {
		echo "skip: [{$wpem_s['tag']}]\n";
		continue;
	}
	kses_remove_filters();
	wp_insert_post( wp_slash( array(
		'post_type'    => 'wpem_shortcode',
		'post_status'  => 'publish',
		'post_title'   => $wpem_s['tag'],
		'post_name'    => $wpem_s['tag'],
		'post_excerpt' => $wpem_s['description'],
		'post_content' => $wpem_s['template'],
	) ) );
	kses_init_filters();
	echo "created: [{$wpem_s['tag']}]\n";
}
