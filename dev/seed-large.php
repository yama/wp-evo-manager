<?php
/**
 * 大量データでの速度を確かめるための投入（wp eval-file で実行。通常の ./bin/setup.sh では投入しない）。
 *
 *   ./bin/wp eval-file /dev-scripts/seed-large.php          投入する（投入済みなら何もしない）
 *   ./bin/wp eval-file /dev-scripts/seed-large.php delete   投入したものだけを消す
 *
 * 速さのため wp_insert_post() を使わず、行をまとめて INSERT する（2 万件で 1 分以内）。フックは通らないので、
 * 操作の記録・キャッシュ系プラグインには残らない。投入したものはスラッグ・ユーザー名の接頭辞 wpem-large- で見分ける。
 *
 * 固定ページ（約 1 万件。どれも「大量」の文字を含む）:
 *   - 広く浅い: ルート直下に 100 件、それぞれに子 20 件（2,100 件）
 *   - 1 つの親に多数の子: 「大量の子」の下に 5,000 件。うち先頭の 50 件に子 10 件（5,501 件）
 *   - 深い: 50 階層の一本道（50 件）と、4 分岐 × 5 階層（1,365 件）
 *   - ルート直下に、子を持たないページ 984 件
 * 投稿 1 万件（カテゴリー 20・タグ 200 を付ける）、メディア 1,000 件（ファイルは開発用の画像を 1 つ共有する）、
 * ユーザー 500 人（購読者・寄稿者・投稿者・編集者）。
 */

global $wpdb;

$prefix = 'wpem-large-';
$delete = isset( $args[0] ) && 'delete' === $args[0];

if ( $delete ) {
	$ids = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_name LIKE %s", $wpdb->esc_like( $prefix ) . '%' ) );
	foreach ( array_chunk( array_map( 'intval', $ids ), 1000 ) as $chunk ) {
		$in = implode( ',', $chunk );
		$wpdb->query( "DELETE FROM {$wpdb->postmeta} WHERE post_id IN ($in)" );
		$wpdb->query( "DELETE FROM {$wpdb->term_relationships} WHERE object_id IN ($in)" );
		$wpdb->query( "DELETE FROM {$wpdb->posts} WHERE ID IN ($in)" );
	}
	$terms = $wpdb->get_col( $wpdb->prepare( "SELECT term_id FROM {$wpdb->terms} WHERE slug LIKE %s", $wpdb->esc_like( $prefix ) . '%' ) );
	foreach ( $terms as $t ) {
		$tt = get_term( (int) $t );
		if ( $tt && ! is_wp_error( $tt ) ) {
			wp_delete_term( $tt->term_id, $tt->taxonomy );
		}
	}
	$users = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->users} WHERE user_login LIKE %s", $wpdb->esc_like( $prefix ) . '%' ) );
	foreach ( array_chunk( array_map( 'intval', $users ), 1000 ) as $chunk ) {
		$in = implode( ',', $chunk );
		$wpdb->query( "DELETE FROM {$wpdb->usermeta} WHERE user_id IN ($in)" );
		$wpdb->query( "DELETE FROM {$wpdb->users} WHERE ID IN ($in)" );
	}
	delete_option( 'wpem_dev_large_seeded' );
	wp_cache_flush();
	update_option( 'wpem_tree_version', time() );
	WP_CLI::success( sprintf( '投入したデータを消しました（投稿 %d 件、ターム %d 件、ユーザー %d 人）。', count( $ids ), count( $terms ), count( $users ) ) );
	return;
}

if ( get_option( 'wpem_dev_large_seeded' ) ) {
	WP_CLI::log( '大量データは投入済みです（消すときは delete を付けて実行）。' );
	return;
}

$started = microtime( true );
$author  = (int) ( get_user_by( 'login', 'admin' ) ? get_user_by( 'login', 'admin' )->ID : 1 );
$next_id = (int) $wpdb->get_var( "SELECT MAX(ID) FROM {$wpdb->posts}" ) + 1;
$rows    = array();
$meta    = array();
$seq     = 0;
mt_srand( 20261203 );

/**
 * 投稿の行を 1 件ためる。
 *
 * @return int 割り当てた ID。
 */
$add = function ( $type, $title, $parent = 0, $order = 0, $extra = array() ) use ( &$rows, &$next_id, &$seq, $author, $prefix ) {
	global $wpdb;
	$id   = $next_id++;
	++$seq;
	$time = time() - ( 20000 - $seq ) * 3 * HOUR_IN_SECONDS - mt_rand( 0, 3600 );
	$date = gmdate( 'Y-m-d H:i:s', $time + 9 * HOUR_IN_SECONDS );
	$gmt  = gmdate( 'Y-m-d H:i:s', $time );
	$r    = array_merge( array(
		'ID'                    => $id,
		'post_author'           => $author,
		'post_date'             => $date,
		'post_date_gmt'         => $gmt,
		'post_content'          => sprintf( '<p>%1$s の本文です。大量データの速度を確かめるためのサンプルです。</p><p>%2$s</p>', $title, str_repeat( 'サンプルの文章。', 20 ) ),
		'post_title'            => $title,
		'post_excerpt'          => '',
		'post_status'           => 0 === $seq % 31 ? 'draft' : ( 0 === $seq % 97 ? 'private' : 'publish' ),
		'comment_status'        => 'closed',
		'ping_status'           => 'closed',
		'post_password'         => '',
		'post_name'             => $prefix . $id,
		'to_ping'               => '',
		'pinged'                => '',
		'post_modified'         => $date,
		'post_modified_gmt'     => $gmt,
		'post_content_filtered' => '',
		'post_parent'           => $parent,
		'guid'                  => home_url( '/?p=' . $id ),
		'menu_order'            => $order,
		'post_type'             => $type,
		'post_mime_type'        => '',
		'comment_count'         => 0,
	), $extra );
	$rows[] = $wpdb->prepare( '(' . implode( ',', array_fill( 0, count( $r ), '%s' ) ) . ')', array_values( $r ) );
	return $id;
};

$flush_rows = function () use ( &$rows, &$meta ) {
	global $wpdb;
	if ( $rows ) {
		$cols = 'ID,post_author,post_date,post_date_gmt,post_content,post_title,post_excerpt,post_status,comment_status,ping_status,post_password,post_name,to_ping,pinged,post_modified,post_modified_gmt,post_content_filtered,post_parent,guid,menu_order,post_type,post_mime_type,comment_count';
		foreach ( array_chunk( $rows, 500 ) as $chunk ) {
			$wpdb->query( "INSERT INTO {$wpdb->posts} ($cols) VALUES " . implode( ',', $chunk ) );
		}
		$rows = array();
	}
	if ( $meta ) {
		foreach ( array_chunk( $meta, 1000 ) as $chunk ) {
			$wpdb->query( "INSERT INTO {$wpdb->postmeta} (post_id,meta_key,meta_value) VALUES " . implode( ',', $chunk ) );
		}
		$meta = array();
	}
};

// ---- 固定ページ ----
$pages = 0;
// 広く浅い: 100 × 20
for ( $i = 1; $i <= 100; $i++ ) {
	$sec = $add( 'page', sprintf( '大量 部門 %03d', $i ), 0, 100 + $i );
	++$pages;
	for ( $j = 1; $j <= 20; $j++ ) {
		$add( 'page', sprintf( '大量 部門 %03d の案内 %02d', $i, $j ), $sec, $j );
		++$pages;
	}
}
// 1 つの親に多数の子
$big = $add( 'page', '大量の子', 0, 300 );
++$pages;
for ( $i = 1; $i <= 5000; $i++ ) {
	$c = $add( 'page', sprintf( '大量の子 %04d', $i ), $big, $i );
	++$pages;
	if ( $i <= 50 ) {
		for ( $j = 1; $j <= 10; $j++ ) {
			$add( 'page', sprintf( '大量の子 %04d の孫 %02d', $i, $j ), $c, $j );
			++$pages;
		}
	}
}
// 深い: 一本道 50 階層
$p = 0;
for ( $d = 1; $d <= 50; $d++ ) {
	$p = $add( 'page', sprintf( '大量 深い階層 %02d', $d ), $p, 1 === $d ? 301 : 1 );
	++$pages;
}
// 深い: 4 分岐 × 5 階層
$level = array( $add( 'page', '大量 分岐', 0, 302 ) );
++$pages;
for ( $d = 1; $d <= 5; $d++ ) {
	$nextlevel = array();
	foreach ( $level as $par ) {
		for ( $k = 1; $k <= 4; $k++ ) {
			$nextlevel[] = $add( 'page', sprintf( '大量 分岐 %d-%d-%d', $d, $par, $k ), $par, $k );
			++$pages;
		}
	}
	$level = $nextlevel;
}
// ルート直下の子を持たないページ
while ( $pages < 10000 ) {
	$add( 'page', sprintf( '大量 単独ページ %04d', $pages ), 0, 400 + $pages );
	++$pages;
}
$flush_rows();
WP_CLI::log( sprintf( '固定ページ %d 件', $pages ) );

// ---- カテゴリー・タグ ----
$cats = array();
for ( $i = 1; $i <= 20; $i++ ) {
	$t = wp_insert_term( sprintf( '大量 カテゴリー %02d', $i ), 'category', array( 'slug' => $prefix . 'cat-' . $i ) );
	if ( ! is_wp_error( $t ) ) {
		$cats[] = (int) $t['term_taxonomy_id'];
	}
}
$tags = array();
for ( $i = 1; $i <= 200; $i++ ) {
	$t = wp_insert_term( sprintf( '大量タグ %03d', $i ), 'post_tag', array( 'slug' => $prefix . 'tag-' . $i ) );
	if ( ! is_wp_error( $t ) ) {
		$tags[] = (int) $t['term_taxonomy_id'];
	}
}

// ---- 投稿 ----
$rel = array();
for ( $i = 1; $i <= 10000; $i++ ) {
	$id    = $add( 'post', sprintf( '大量の記事 %05d', $i ) );
	$rel[] = sprintf( '(%d,%d)', $id, $cats[ $i % count( $cats ) ] );
	$rel[] = sprintf( '(%d,%d)', $id, $tags[ mt_rand( 0, count( $tags ) - 1 ) ] );
	if ( count( $rows ) >= 500 ) {
		$flush_rows();
	}
}
$flush_rows();
foreach ( array_chunk( $rel, 2000 ) as $chunk ) {
	$wpdb->query( "INSERT IGNORE INTO {$wpdb->term_relationships} (object_id,term_taxonomy_id) VALUES " . implode( ',', $chunk ) );
}
wp_update_term_count_now( $cats, 'category' );
wp_update_term_count_now( $tags, 'post_tag' );
WP_CLI::log( '投稿 10000 件' );

// ---- メディア（ファイルは既存の画像を共有する） ----
$sample = $wpdb->get_row( "SELECT p.ID, m.meta_value AS file FROM {$wpdb->posts} p INNER JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = '_wp_attached_file' WHERE p.post_type = 'attachment' AND p.post_mime_type = 'image/png' LIMIT 1" );
if ( $sample ) {
	$attmeta = get_post_meta( (int) $sample->ID, '_wp_attachment_metadata', true );
	for ( $i = 1; $i <= 1000; $i++ ) {
		$id     = $add( 'attachment', sprintf( '大量の画像 %04d', $i ), 0, 0, array(
			'post_status'    => 'inherit',
			'post_mime_type' => 'image/png',
			'post_content'   => '',
			'guid'           => wp_get_upload_dir()['baseurl'] . '/' . $sample->file,
		) );
		$meta[] = $wpdb->prepare( '(%d,%s,%s)', $id, '_wp_attached_file', $sample->file );
		$meta[] = $wpdb->prepare( '(%d,%s,%s)', $id, '_wp_attachment_metadata', maybe_serialize( $attmeta ) );
		if ( count( $rows ) >= 500 ) {
			$flush_rows();
		}
	}
	$flush_rows();
	WP_CLI::log( 'メディア 1000 件' );
}

// ---- ユーザー ----
$roles = array( 'subscriber', 'subscriber', 'contributor', 'author', 'editor' );
$hash  = wp_hash_password( 'wpem-large' );
$urows = array();
$umeta = array();
$uid   = (int) $wpdb->get_var( "SELECT MAX(ID) FROM {$wpdb->users}" ) + 1;
for ( $i = 1; $i <= 500; $i++, $uid++ ) {
	$login   = $prefix . $i;
	$urows[] = $wpdb->prepare( '(%d,%s,%s,%s,%s,%s,%s,%d,%s)', $uid, $login, $hash, $login, $login . '@example.com', '', gmdate( 'Y-m-d H:i:s', time() - $i * DAY_IN_SECONDS ), 0, sprintf( '大量ユーザー %03d', $i ) );
	$role    = $roles[ $i % count( $roles ) ];
	$umeta[] = $wpdb->prepare( '(%d,%s,%s)', $uid, $wpdb->get_blog_prefix() . 'capabilities', maybe_serialize( array( $role => true ) ) );
	$umeta[] = $wpdb->prepare( '(%d,%s,%s)', $uid, $wpdb->get_blog_prefix() . 'user_level', 'editor' === $role ? '7' : ( 'author' === $role ? '2' : ( 'contributor' === $role ? '1' : '0' ) ) );
	$umeta[] = $wpdb->prepare( '(%d,%s,%s)', $uid, 'nickname', $login );
}
$wpdb->query( "INSERT INTO {$wpdb->users} (ID,user_login,user_pass,user_nicename,user_email,user_url,user_registered,user_status,display_name) VALUES " . implode( ',', $urows ) );
foreach ( array_chunk( $umeta, 1000 ) as $chunk ) {
	$wpdb->query( "INSERT INTO {$wpdb->usermeta} (user_id,meta_key,meta_value) VALUES " . implode( ',', $chunk ) );
}
WP_CLI::log( 'ユーザー 500 人' );

wp_cache_flush();
update_option( 'wpem_tree_version', time() );
update_option( 'wpem_dev_large_seeded', 1, false );
WP_CLI::success( sprintf( '大量データを投入しました（%.1f 秒）。', microtime( true ) - $started ) );
