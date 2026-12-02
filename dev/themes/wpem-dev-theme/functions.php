<?php
/**
 * WP Evo Manager 開発用テーマ（Twenty Twenty-Five の子テーマ）。開発・検証環境専用。
 *
 * スタイルは 2 つに分けている。
 *   editor-style.css  本文の中身（見出し・表・.dev-○○ の部品）。公開ページと、本文エディタの両方で使える書き方にしている
 *   style.css         ヘッダー・フッター・一覧など、ページの枠組み
 * editor-style.css はエディタ用スタイルとしても登録する（add_editor_style。下記）。
 *
 * @package WpemDevTheme
 */

add_action( 'wp_enqueue_scripts', function () {
	$dir = get_stylesheet_directory();
	$uri = get_stylesheet_directory_uri();
	wp_enqueue_style( 'wpem-dev-content', $uri . '/editor-style.css', array(), (string) filemtime( $dir . '/editor-style.css' ) );
	wp_enqueue_style( 'wpem-dev-theme', get_stylesheet_uri(), array( 'wpem-dev-content' ), (string) filemtime( $dir . '/style.css' ) );
} );

/**
 * WooCommerce（./bin/install-plugins.sh で入れた場合）がヘッダーのメニューの後ろに差し込む、
 * アカウントとカートのボタンを出さない（会社サイトのヘッダーには不要で、スマホ幅で横にはみ出す）。
 */
add_filter( 'hooked_block_types', function ( $types ) {
	return array_values( array_diff( $types, array( 'woocommerce/customer-account', 'woocommerce/mini-cart' ) ) );
}, 99 );

/**
 * エディタ用のスタイル（リッチテキストエディタの本文に当たる）。
 * 当プラグインの「テーマのエディタ用スタイル」の確認用。tests/e2e/editor-css.spec.mjs が使う。
 * editor-extra.css は登録しない（設定 → Evo 管理画面 →「エディタのスタイルシート」で足す確認用）。
 */
add_action( 'after_setup_theme', function () {
	add_editor_style( 'editor-style.css' );
} );

/**
 * マニュアル（階層型カスタム投稿タイプ）の目次。表示中のページを強調する。
 * templates/single-manual.html から使う。
 */
add_shortcode( 'wpem_dev_manual_nav', function () {
	$html = wp_list_pages( array(
		'post_type'         => 'manual',
		'title_li'          => '',
		'echo'              => false,
		'sort_column'       => 'menu_order,post_title',
		'current_page_item' => is_singular( 'manual' ) ? get_queried_object_id() : 0,
	) );
	return '<nav class="dev-manual-toc" aria-label="マニュアル目次"><ul>' . $html . '</ul></nav>';
} );

/**
 * パンくずリスト。テンプレートの見出し部分から使う。
 */
add_shortcode( 'wpem_dev_breadcrumb', function () {
	$items = array( array( 'ホーム', home_url( '/' ) ) );
	$news  = (int) get_option( 'page_for_posts' );
	$news  = array( $news ? get_the_title( $news ) : 'お知らせ', $news ? get_permalink( $news ) : home_url( '/' ) );

	if ( is_home() ) {
		$items[] = array( $news[0], '' );
	} elseif ( is_search() ) {
		$items[] = array( '検索結果', '' );
	} elseif ( is_post_type_archive( 'item' ) ) {
		$items[] = array( '製品情報', '' );
	} elseif ( is_category() || is_tag() || is_date() || is_author() ) {
		$items[] = $news;
		$items[] = array( wp_strip_all_tags( get_the_archive_title() ), '' );
	} elseif ( is_singular() ) {
		$post = get_queried_object();
		if ( 'post' === $post->post_type ) {
			$items[] = $news;
		} elseif ( 'item' === $post->post_type ) {
			$items[] = array( '製品情報', get_post_type_archive_link( 'item' ) );
		} elseif ( 'manual' === $post->post_type ) {
			$top     = get_page_by_path( 'getting-started', OBJECT, 'manual' );
			$items[] = array( 'サポートマニュアル', $top && $top->ID !== $post->ID ? get_permalink( $top ) : '' );
		}
		foreach ( array_reverse( get_post_ancestors( $post ) ) as $ancestor ) {
			$items[] = array( get_the_title( $ancestor ), get_permalink( $ancestor ) );
		}
		$items[] = array( get_the_title( $post ), '' );
	}

	$html = '';
	foreach ( $items as $item ) {
		$html .= '<li>' . ( $item[1] ? '<a href="' . esc_url( $item[1] ) . '">' . esc_html( $item[0] ) . '</a>' : '<span aria-current="page">' . esc_html( $item[0] ) . '</span>' ) . '</li>';
	}
	return '<nav class="dev-breadcrumb" aria-label="パンくずリスト"><ol>' . $html . '</ol></nav>';
} );

/**
 * 固定ページの「このセクションのページ」。いちばん上の親ページの下にあるページを並べ、表示中のページを強調する。
 * 親子のないページでは何も出さない（templates/page.html は、これが出たときだけ 2 段組みになる）。
 */
add_shortcode( 'wpem_dev_local_nav', function () {
	if ( ! is_page() ) {
		return '';
	}
	$post      = get_queried_object();
	$ancestors = get_post_ancestors( $post );
	$root      = $ancestors ? (int) end( $ancestors ) : (int) $post->ID;
	$list      = wp_list_pages( array(
		'child_of'    => $root,
		'depth'       => 3,
		'title_li'    => '',
		'echo'        => false,
		'sort_column' => 'menu_order,post_title',
	) );
	if ( ! $list ) {
		return '';
	}
	$current = $root === (int) $post->ID ? ' aria-current="page"' : '';
	return '<aside class="dev-localnav"><h2 class="dev-localnav__title"><a href="' . esc_url( get_permalink( $root ) ) . '"' . $current . '>' . esc_html( get_the_title( $root ) ) . '</a></h2>'
		. '<nav class="dev-manual-toc" aria-label="' . esc_attr( get_the_title( $root ) ) . 'のページ"><ul>' . $list . '</ul></nav></aside>';
} );

/**
 * 子ページをカードで並べる。本文から使う（ツリーで並べ替えたり、公開・下書きを切り替えたりすると、ここにも反映される）。
 *   [wpem_dev_child_pages]                    表示中のページの子ページ
 *   [wpem_dev_child_pages of="service"]       指定したページ（スラッグのパス）の子ページ
 *   [wpem_dev_child_pages of="works" limit="3"] 件数を絞る
 */
add_shortcode( 'wpem_dev_child_pages', function ( $atts ) {
	$atts   = shortcode_atts( array( 'of' => '', 'limit' => 0 ), $atts, 'wpem_dev_child_pages' );
	$parent = '' !== $atts['of'] ? get_page_by_path( $atts['of'] ) : get_post();
	if ( ! $parent ) {
		return '';
	}
	$children = get_posts( array(
		'post_type'      => 'page',
		'post_status'    => 'publish',
		'post_parent'    => $parent->ID,
		'orderby'        => array( 'menu_order' => 'ASC', 'title' => 'ASC' ),
		'posts_per_page' => (int) $atts['limit'] > 0 ? (int) $atts['limit'] : 50,
	) );
	if ( ! $children ) {
		return '';
	}
	$html = '';
	foreach ( $children as $child ) {
		$text = $child->post_excerpt;
		if ( '' === $text ) {
			$text = wp_html_excerpt( strip_shortcodes( $child->post_content ), 70, '…' );
		}
		$image = get_the_post_thumbnail( $child, 'medium_large', array( 'loading' => 'lazy', 'alt' => '' ) );
		$html .= '<a class="dev-pagecard" href="' . esc_url( get_permalink( $child ) ) . '">'
			. ( $image ? '<span class="dev-pagecard__image">' . $image . '</span>' : '' )
			. '<span class="dev-pagecard__body"><strong class="dev-pagecard__title">' . esc_html( get_the_title( $child ) ) . '</strong>'
			. '<span class="dev-pagecard__text">' . esc_html( $text ) . '</span></span></a>';
	}
	return '<div class="dev-pagecards">' . $html . '</div>';
} );
