<?php
/**
 * 部品（MODX のエレメントにあたる）用 REST API（/wpem/v1/elements）。
 *
 * MODX の「エレメント管理」のように、WordPress に既にある部品を一覧・参照・挿入できるようにする。
 * MODX の機能を再現するのではなく、WordPress の仕組みをそのまま見せる（他のプラグイン等の部品は閲覧と挿入のみ）。
 * この管理画面で作った HTML の断片のショートコードだけは、class-custom-shortcodes.php で追加・編集できる。
 *
 *   MODX のスニペット（引数付きの PHP） → ショートコード（提供元のプラグイン・テーマを表示）
 *   MODX のチャンク（使い回す HTML）    → 同期パターン（wp_block。<!-- wp:block {"ref":ID} /--> で呼び出す）
 *   スニペットの呼び出し例              → Contact Form 7 のフォームなど、プラグインが作る実体
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 部品 API。
 */
class Rest_Elements {

	const NS = Rest_Util::NS;

	/** 使用箇所として返す件数の上限（本文の全文検索のため） */
	const USAGE_LIMIT = 50;

	/**
	 * フックの登録（wp-evo-manager.php の plugins_loaded から呼ぶ）。
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * ルート登録。
	 */
	public static function register_routes() {
		$can = function () {
			return Mode::user_can_use();
		};
		register_rest_route( self::NS, '/elements', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'index' ),
			'permission_callback' => $can,
		) );
		register_rest_route( self::NS, '/elements/usage', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'usage' ),
			'permission_callback' => $can,
			'args'                => array(
				'kind' => array( 'type' => 'string', 'required' => true, 'enum' => array( 'shortcode', 'pattern' ) ),
				'key'  => array( 'type' => 'string', 'required' => true, 'pattern' => '^[A-Za-z0-9_\-]+$' ),
			),
		) );
	}

	/**
	 * 一覧。
	 */
	public static function index() {
		return rest_ensure_response( array(
			'shortcodes' => self::shortcodes(),
			'patterns'   => self::patterns(),
			'forms'      => self::forms(),
		) );
	}

	/**
	 * 登録済みのショートコードと提供元。
	 */
	private static function shortcodes() {
		global $shortcode_tags;
		$out = array();
		// この管理画面で作ったショートコード（class-custom-shortcodes.php）は先頭のグループにし、説明と挿入例を付ける
		$custom = array();
		foreach ( Custom_Shortcodes::definitions() as $def ) {
			$custom[ $def->post_title ] = Custom_Shortcodes::to_array( $def );
		}
		// ツリーからのメニュー・一覧（class-tree-menus.php）は、属性の説明と使用例を付けて、自作のショートコードの次に出す
		$builtin = Tree_Menus::docs();
		foreach ( (array) $shortcode_tags as $tag => $callback ) {
			if ( isset( $builtin[ $tag ] ) && is_array( $callback ) && 'WpEvoManager\\Tree_Menus' === $callback[0] ) {
				$out[] = array_merge( $builtin[ $tag ], array(
					'tag'      => $tag,
					'provider' => array( 'type' => 'builtin', 'slug' => 'wpem-tree', 'name' => __( 'Menus and lists from the tree (WP Evo Manager)', 'wp-evo-manager' ), 'order' => -1 ),
					'code'     => '[' . $tag . ']',
					'builtin'  => true,
				) );
				continue;
			}
			if ( isset( $custom[ $tag ] ) && $custom[ $tag ]['active'] ) {
				$out[] = array(
					'tag'         => $tag,
					'provider'    => array( 'type' => 'custom', 'slug' => 'wpem', 'name' => __( 'Created in this admin screen', 'wp-evo-manager' ), 'order' => -2 ),
					'code'        => $custom[ $tag ]['code'],
					'description' => $custom[ $tag ]['description'],
					'custom'      => $custom[ $tag ]['id'],
				);
				continue;
			}
			$out[] = array(
				'tag'      => $tag,
				'provider' => self::provider( $callback ),
				'code'     => '[' . $tag . ']',
			);
		}
		usort( $out, function ( $a, $b ) {
			return array( $a['provider']['order'], $a['provider']['name'], $a['tag'] ) <=> array( $b['provider']['order'], $b['provider']['name'], $b['tag'] );
		} );
		return $out;
	}

	/**
	 * コールバックの定義場所から提供元（WordPress 本体・プラグイン・テーマ）を求める。
	 *
	 * @param callable $callback ショートコードのコールバック。
	 */
	private static function provider( $callback ) {
		$file = '';
		try {
			if ( is_string( $callback ) && false !== strpos( $callback, '::' ) ) {
				$callback = explode( '::', $callback, 2 );
			}
			if ( is_array( $callback ) && 2 === count( $callback ) ) {
				$file = ( new \ReflectionMethod( $callback[0], $callback[1] ) )->getFileName();
			} elseif ( $callback instanceof \Closure || is_string( $callback ) ) {
				$file = ( new \ReflectionFunction( $callback ) )->getFileName();
			} elseif ( is_object( $callback ) && method_exists( $callback, '__invoke' ) ) {
				$file = ( new \ReflectionMethod( $callback, '__invoke' ) )->getFileName();
			}
		} catch ( \ReflectionException $e ) {
			$file = '';
		}
		$file = wp_normalize_path( (string) $file );

		$plugin_dir = wp_normalize_path( WP_PLUGIN_DIR ) . '/';
		$mu_dir     = wp_normalize_path( WPMU_PLUGIN_DIR ) . '/';
		$theme_dir  = wp_normalize_path( get_theme_root() ) . '/';

		if ( $file && 0 === strpos( $file, $plugin_dir ) ) {
			$slug = strtok( substr( $file, strlen( $plugin_dir ) ), '/' );
			return array( 'type' => 'plugin', 'slug' => $slug, 'name' => self::plugin_name( $slug ), 'order' => 1 );
		}
		if ( $file && 0 === strpos( $file, $mu_dir ) ) {
			/* translators: %s: file name of the must-use plugin */
			return array( 'type' => 'mu-plugin', 'slug' => basename( $file, '.php' ), 'name' => sprintf( __( 'Must-use plugin (%s)', 'wp-evo-manager' ), basename( $file ) ), 'order' => 2 );
		}
		if ( $file && 0 === strpos( $file, $theme_dir ) ) {
			$slug = strtok( substr( $file, strlen( $theme_dir ) ), '/' );
			/* translators: %s: theme name */
			return array( 'type' => 'theme', 'slug' => $slug, 'name' => sprintf( __( 'Theme: %s', 'wp-evo-manager' ), wp_get_theme( $slug )->get( 'Name' ) ), 'order' => 3 );
		}
		if ( $file && 0 === strpos( $file, wp_normalize_path( ABSPATH ) ) ) {
			return array( 'type' => 'core', 'slug' => 'wordpress', 'name' => __( 'WordPress core', 'wp-evo-manager' ), 'order' => 0 );
		}
		return array( 'type' => 'unknown', 'slug' => '', 'name' => __( 'Unknown', 'wp-evo-manager' ), 'order' => 4 );
	}

	/**
	 * プラグインのフォルダー名から表示名を求める。
	 *
	 * @param string $slug フォルダー名（単一ファイルのプラグインはファイル名）。
	 */
	private static function plugin_name( $slug ) {
		if ( ! function_exists( 'get_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		foreach ( get_plugins() as $file => $data ) {
			if ( $file === $slug || 0 === strpos( $file, $slug . '/' ) ) {
				return $data['Name'];
			}
		}
		return $slug;
	}

	/**
	 * ユーザーが作ったパターン（wp_block）。同期パターンはチャンクのように参照で呼び出せる。
	 */
	private static function patterns() {
		$out = array();
		foreach ( get_posts( array(
			'post_type'      => 'wp_block',
			'post_status'    => array( 'publish', 'draft', 'private' ),
			'posts_per_page' => 200, // phpcs:ignore WordPress.WP.PostsPerPage.posts_per_page_posts_per_page -- 部品の一覧に並べるパターンの上限（管理画面の表示用）
			'orderby'        => 'title',
			'order'          => 'ASC',
		) ) as $p ) {
			$synced = 'unsynced' !== get_post_meta( $p->ID, 'wp_pattern_sync_status', true );
			$out[]  = array(
				'id'       => $p->ID,
				'title'    => $p->post_title,
				'synced'   => $synced,
				'status'   => $p->post_status,
				'modified' => mysql_to_rfc3339( $p->post_modified ),
				// 同期パターンは参照（1 か所直せば全部に反映）、非同期パターンは中身をそのまま挿入する
				'code'     => $synced ? sprintf( '<!-- wp:block {"ref":%d} /-->', $p->ID ) : $p->post_content,
				'preview'  => html_entity_decode( wp_trim_words( wp_strip_all_tags( $p->post_content ), 30 ), ENT_QUOTES, 'UTF-8' ),
				'edit_url' => admin_url( 'post.php?post=' . $p->ID . '&action=edit' ),
			);
		}
		return $out;
	}

	/**
	 * プラグインが作るフォームなどの実体（現在は Contact Form 7）。
	 */
	private static function forms() {
		$out = array();
		if ( post_type_exists( 'wpcf7_contact_form' ) && current_user_can( 'wpcf7_read_contact_forms' ) ) {
			foreach ( get_posts( array( 'post_type' => 'wpcf7_contact_form', 'posts_per_page' => 200, 'orderby' => 'title', 'order' => 'ASC' ) ) as $p ) { // phpcs:ignore WordPress.WP.PostsPerPage.posts_per_page_posts_per_page -- 部品の一覧に並べるフォームの上限（管理画面の表示用）
				$out[] = array(
					'id'       => $p->ID,
					'title'    => $p->post_title,
					'provider' => 'Contact Form 7',
					'tag'      => 'contact-form-7',
					'code'     => sprintf( '[contact-form-7 id="%d" title="%s"]', $p->ID, esc_attr( $p->post_title ) ),
					'edit_url' => admin_url( 'admin.php?page=wpcf7&post=' . $p->ID . '&action=edit' ),
				);
			}
		}
		return $out;
	}

	/**
	 * 使用箇所（本文に含むコンテンツ）。全文検索のため件数に上限を設ける。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function usage( $req ) {
		global $wpdb;
		$kind = (string) $req['kind'];
		$key  = (string) $req['key'];

		$types = array_keys( Mode::editable_post_types() );
		if ( ! $types ) {
			return rest_ensure_response( array( 'items' => array(), 'more' => false ) );
		}
		$needle   = 'shortcode' === $kind ? '[' . $key : '"ref":' . (int) $key;
		$type_ph  = implode( ',', array_fill( 0, count( $types ), '%s' ) );
		$statuses = array( 'publish', 'future', 'draft', 'pending', 'private' );
		$st_ph    = implode( ',', array_fill( 0, count( $statuses ), '%s' ) );
		// IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery -- IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type IN ($type_ph) AND post_status IN ($st_ph) AND post_content LIKE %s ORDER BY post_modified DESC LIMIT %d", array_merge( $types, $statuses, array( '%' . $wpdb->esc_like( $needle ) . '%', self::USAGE_LIMIT + 1 ) ) ) );

		$items = array();
		foreach ( array_slice( $ids, 0, self::USAGE_LIMIT ) as $id ) {
			$p = get_post( (int) $id );
			if ( ! $p || ! current_user_can( 'edit_post', $p->ID ) ) {
				continue;
			}
			// LIKE は [tag-other] なども拾うため、ショートコードは WordPress の判定で確かめる
			if ( 'shortcode' === $kind && ! has_shortcode( $p->post_content, $key ) ) {
				continue;
			}
			$items[] = Rest_Tree::node( $p );
		}
		return rest_ensure_response( array( 'items' => $items, 'more' => count( $ids ) > self::USAGE_LIMIT ) );
	}
}
