<?php
/**
 * コンテンツツリー用 REST API（/wpem/v1/tree/*）。
 *
 * 投稿の作成・更新・ゴミ箱移動・削除・公開状態の変更は WordPress コアの REST API（/wp/v2/*）を使う。
 * ここではコアにない、ツリー表示・移動（親子と並び順）・複製・ゴミ箱からの復元を提供する。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * ツリー API。
 */
class Rest_Tree {

	const NS = Rest_Util::NS;

	/** 非階層型（ブログ・製品など）を展開したときに最初に返す件数（新しい順） */
	const FLAT_FIRST = 10;

	/** 非階層型の「さらに表示」で追加する件数 */
	const FLAT_MORE = 20;

	/**
	 * 階層型で子がこの件数を超えたら、MODX の limit_by_container と同様に
	 * 「子を持つもの（フォルダー）を全部＋子を持たないものを一部」だけ返す。
	 */
	const CONTAINER_LIMIT = 100;

	/** 子が多い場合に、子を持たないものを一度に返す件数 */
	const LEAF_PAGE = 50;

	/**
	 * 子ごと複製できる子孫の数の上限（1 件ずつ wp_insert_post() で作るので、1 件 20ms ほどかかる。
	 * 上限がないと、数千件の枝で PHP の実行時間の上限に達し、途中までの複製が残る）。wpem_duplicate_limit で変更できる。
	 */
	const DUPLICATE_LIMIT = 500;

	/** ツリーの検索で一度に返す件数 */
	const SEARCH_PAGE = 30;

	/**
	 * 並び順を間隔のある値で持つか（サイトのオプション。既定はオフ）。オフなら、移動のたびに新しい親の子を 0,1,2… に振り直す
	 * （従来どおり。「順序」欄に飛んだ値が出ない）。オンなら ORDER_GAP 刻みの値で持ち、移動では動かした 1 件だけを書き換える。
	 * 切り替えても既存の値は書き換えない。
	 */
	const OPTION_SPARSE = 'wpem_sparse_order';

	/**
	 * 並び順（menu_order）の間隔。移動では、移した 1 件に前後の値の間の値を入れ、ほかの兄弟は書き換えない。
	 * 前後の値に隙間がないときだけ、その周りの兄弟をこの間隔で振り直す（plan_orders()）。
	 */
	const ORDER_GAP = 10;

	/** 振り直すときに許す、いちばん詰まった間隔（これより詰まるなら、振り直す範囲を広げる） */
	const ORDER_MIN_STEP = 5;

	/** menu_order の上限（wp_posts.menu_order は int(11)） */
	const ORDER_MAX = 2147483647;

	/**
	 * 並び順を間隔のある値で持つか（OPTION_SPARSE）。
	 */
	public static function sparse_order() {
		return (bool) get_option( self::OPTION_SPARSE, 0 );
	}

	/**
	 * フックの登録（wp-evo-manager.php の plugins_loaded から呼ぶ）。
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_order_last' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * 編集画面からの新規作成・親の変更で、並び順を新しい親の子の末尾にする（画面が wpem_order=last を送ったときだけ）。
	 * 投稿タイプがそろってから（rest_api_init で）、並び順を持つ投稿タイプごとにフィルターを付ける。
	 */
	public static function register_order_last() {
		foreach ( get_post_types( array( 'show_in_rest' => true ) ) as $type ) {
			if ( is_post_type_hierarchical( $type ) || post_type_supports( $type, 'page-attributes' ) ) {
				add_filter( "rest_pre_insert_{$type}", array( __CLASS__, 'order_last' ), 10, 2 );
			}
		}
	}

	/**
	 * ルート登録。
	 */
	public static function register_routes() {
		$type_arg = array(
			'type'              => 'string',
			'required'          => true,
			'validate_callback' => function ( $v ) {
				return Mode::is_supported_post_type( $v );
			},
		);

		register_rest_route( self::NS, '/tree/children', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'children' ),
			'permission_callback' => array( __CLASS__, 'can_view_type' ),
			'args'                => array(
				'post_type'  => $type_arg,
				'parent'     => array( 'type' => 'integer', 'default' => 0, 'minimum' => 0 ),
				// 続きを読み込むときの開始位置（すでに読み込んだ件数）
				'offset'     => array( 'type' => 'integer', 'default' => 0, 'minimum' => 0 ),
				// 一度に返す件数でなくても、必ず含めるノード（ツリーで編集中のコンテンツを表示するため）
				'include'    => array( 'type' => 'integer', 'default' => 0, 'minimum' => 0 ),
				'show_trash' => array( 'type' => 'boolean', 'default' => false ),
				'orderby'    => array( 'type' => 'string', 'default' => 'menu_order', 'enum' => array( 'menu_order', 'title', 'date', 'modified', 'id' ) ),
			),
		) );

		register_rest_route( self::NS, '/tree/path/(?P<id>\d+)', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'path' ),
			'permission_callback' => function ( $req ) {
				return Rest_Util::post_permission( (int) $req['id'] );
			},
		) );

		register_rest_route( self::NS, '/tree/move', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'move' ),
			'permission_callback' => function ( $req ) {
				return Rest_Util::post_permission( (int) $req['id'] );
			},
			'args'                => array(
				'id'       => array( 'type' => 'integer', 'required' => true ),
				// target=0 かつ position=inside でルート直下の末尾へ移動。
				'target'   => array( 'type' => 'integer', 'required' => true, 'minimum' => 0 ),
				'position' => array( 'type' => 'string', 'required' => true, 'enum' => array( 'before', 'after', 'inside' ) ),
				// 「元に戻す」用: 移動先の親がこの値と違えば、関係のない枝を変えずに競合として断る
				'expect_parent' => array( 'type' => 'integer', 'minimum' => 0 ),
			),
		) );

		register_rest_route( self::NS, '/tree/duplicate', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'duplicate' ),
			'permission_callback' => function ( $req ) {
				$can = Rest_Util::post_permission( (int) $req['id'] );
				if ( true !== $can ) {
					return $can;
				}
				return current_user_can( get_post_type_object( get_post_type( (int) $req['id'] ) )->cap->create_posts );
			},
			'args'                => array(
				'id'       => array( 'type' => 'integer', 'required' => true ),
				'children' => array( 'type' => 'boolean', 'default' => false ),
			),
		) );

		register_rest_route( self::NS, '/tree/untrash', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'untrash' ),
			'permission_callback' => function ( $req ) {
				return Rest_Util::post_permission( (int) $req['id'], 'delete_post' );
			},
			'args'                => array(
				'id' => array( 'type' => 'integer', 'required' => true ),
			),
		) );

		register_rest_route( self::NS, '/tree/empty-trash', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'empty_trash' ),
			'permission_callback' => array( __CLASS__, 'can_view_type' ),
			'args'                => array( 'post_type' => $type_arg ),
		) );

		register_rest_route( self::NS, '/tree/search', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'search' ),
			'permission_callback' => function () {
				return Mode::user_can_use();
			},
			'args'                => array(
				'q'      => array( 'type' => 'string', 'required' => true ),
				// title: タイトルに一致するもの（件数つき）、body: 本文にだけ一致するもの（件数なし）
				'scope'  => array( 'type' => 'string', 'default' => 'title', 'enum' => array( 'title', 'body' ) ),
				// 続きを読み込むときの開始位置（同じ scope の前の応答の next_offset）
				'offset' => array( 'type' => 'integer', 'default' => 0, 'minimum' => 0 ),
			),
		) );

		// 種類ごとの公開側の一覧のページ（ツリーの見出しの「公開ページを表示」）。
		// 起動データにもあるが、表示・パーマリンクの設定や投稿ページを変えたあとに取り直す
		register_rest_route( self::NS, '/tree/archive-links', array(
			'methods'             => 'GET',
			'callback'            => function () {
				return rest_ensure_response( Admin_Page::archive_links() );
			},
			'permission_callback' => function () {
				return Mode::user_can_use();
			},
		) );
	}

	/**
	 * 投稿タイプの編集権限。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function can_view_type( $req ) {
		$obj = get_post_type_object( (string) $req['post_type'] );
		return $obj && current_user_can( $obj->cap->edit_posts );
	}

	/**
	 * ツリーに表示する状態。
	 *
	 * @param bool $trash ゴミ箱を含めるか。
	 */
	private static function statuses( $trash = false ) {
		$s = array( 'publish', 'future', 'draft', 'pending', 'private' );
		if ( $trash ) {
			$s[] = 'trash';
		}
		return $s;
	}

	/**
	 * 子ノード一覧。
	 *
	 * 大量のコンテンツでもツリーが重くならないよう、MODX の考え方にならって一度に返す量を絞る。
	 * - 非階層型: 新しい順に FLAT_FIRST 件。続きは offset 指定で FLAT_MORE 件ずつ（本格的な閲覧は一覧画面）。
	 * - 階層型: 子が CONTAINER_LIMIT 件以下なら全件。超える場合は、子を持つもの（フォルダー）を全件と、
	 *   子を持たないものを LEAF_PAGE 件。続きは offset 指定で子を持たないものを LEAF_PAGE 件ずつ。
	 * - include: 一度に返す範囲になくても、そのノードを必ず含める（編集中のコンテンツをツリーで表示するため）。
	 * - フロントページは固定ページのルートの先頭に固定表示する（MODX のサイト開始リソースにあたる）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function children( $req ) {
		$type    = (string) $req['post_type'];
		$obj     = get_post_type_object( $type );
		$parent  = (int) $req['parent'];
		$trash   = (bool) $req['show_trash'];
		$offset  = (int) $req['offset'];
		$include = (int) $req['include'];

		$orderby = array(
			'menu_order' => array( 'menu_order' => 'ASC', 'title' => 'ASC' ),
			'title'      => array( 'title' => 'ASC' ),
			'date'       => array( 'date' => 'DESC' ),
			'modified'   => array( 'modified' => 'DESC' ),
			'id'         => array( 'ID' => 'ASC' ),
		)[ $req['orderby'] ];

		$base = array(
			'post_type'              => $type,
			'post_status'            => self::statuses( $trash ),
			'orderby'                => $orderby,
			'update_post_term_cache' => false,
			'suppress_filters'       => false,
			'ignore_sticky_posts'    => true,
		);
		// 他人の非公開・下書きは編集権限がなければ表示しない。
		if ( ! current_user_can( $obj->cap->edit_others_posts ) ) {
			$base['perm'] = 'editable';
		}

		$posts   = array();
		$total   = 0;
		$more    = 0;
		$large   = false;
		$next    = 0;

		if ( ! $obj->hierarchical ) {
			$base['orderby'] = 'menu_order' === $req['orderby'] ? array( 'date' => 'DESC' ) : $orderby;
			$limit           = $offset ? self::FLAT_MORE : self::FLAT_FIRST;
			$q               = new \WP_Query( array_merge( $base, array( 'posts_per_page' => $limit, 'offset' => $offset ) ) );
			$posts           = $q->posts;
			$total           = (int) $q->found_posts;
			$next            = $offset + count( $posts );
			$more            = max( 0, $total - $next );
		} else {
			$base['post_parent'] = $parent;
			$total               = self::count_children( $type, $parent, $trash );
			if ( $total <= self::CONTAINER_LIMIT && ! $offset ) {
				$posts = ( new \WP_Query( array_merge( $base, array( 'posts_per_page' => -1, 'no_found_rows' => true ) ) ) )->posts;
			} else {
				$large      = true;
				$containers = self::container_ids( $type, $parent, $trash );
				if ( ! $offset && $containers ) {
					$posts = ( new \WP_Query( array_merge( $base, array( 'post__in' => $containers, 'posts_per_page' => -1, 'no_found_rows' => true ) ) ) )->posts;
				}
				$leaf_args = array( 'posts_per_page' => self::LEAF_PAGE, 'offset' => $offset );
				if ( $containers ) {
					$leaf_args['post__not_in'] = $containers;
				}
				$q     = new \WP_Query( array_merge( $base, $leaf_args ) );
				$posts = array_merge( $posts, $q->posts );
				$next  = $offset + count( $q->posts );
				$more  = max( 0, (int) $q->found_posts - $next );
			}
		}

		$posts = array_values( array_filter( $posts, function ( $p ) {
			return 'publish' === $p->post_status || current_user_can( 'edit_post', $p->ID );
		} ) );

		// 必ず含めるノード（編集中のコンテンツ・フロントページ）
		$front = ( 'page' === $type && ! $parent && 'page' === get_option( 'show_on_front' ) ) ? (int) get_option( 'page_on_front' ) : 0;
		foreach ( array_filter( array( $include, $front ) ) as $must ) {
			if ( in_array( $must, wp_list_pluck( $posts, 'ID' ), true ) ) {
				continue;
			}
			$p = get_post( $must );
			if ( $p && $p->post_type === $type && ( ! $obj->hierarchical || (int) $p->post_parent === $parent )
				&& in_array( $p->post_status, self::statuses( $trash ), true ) && current_user_can( 'edit_post', $p->ID ) ) {
				$posts[] = $p;
			}
		}
		// フロントページを先頭へ
		if ( $front ) {
			usort( $posts, function ( $a, $b ) use ( $front ) {
				return ( $b->ID === $front ) - ( $a->ID === $front );
			} );
		}

		$counts = $obj->hierarchical ? self::child_counts( wp_list_pluck( $posts, 'ID' ), $type, $trash ) : array();
		$nodes  = array();
		foreach ( $posts as $p ) {
			$nodes[] = self::node( $p, isset( $counts[ $p->ID ] ) ? $counts[ $p->ID ] : 0 );
		}

		return rest_ensure_response( array(
			'nodes'       => $nodes,
			'total'       => $total,
			'more'        => $more,
			'next_offset' => $next,
			'large'       => $large,
			'trashed'     => self::trash_count( $type ),
		) );
	}

	/**
	 * 親の直下の件数。
	 *
	 * @param string $type   投稿タイプ。
	 * @param int    $parent 親 ID。
	 * @param bool   $trash  ゴミ箱を含めるか。
	 */
	private static function count_children( $type, $parent, $trash ) {
		$c = self::child_counts( array( $parent ), $type, $trash );
		return isset( $c[ $parent ] ) ? $c[ $parent ] : 0;
	}

	/**
	 * 親の直下で、子を持つもの（フォルダー）の ID。
	 *
	 * @param string $type   投稿タイプ。
	 * @param int    $parent 親 ID。
	 * @param bool   $trash  ゴミ箱を含めるか。
	 * @return int[]
	 */
	private static function container_ids( $type, $parent, $trash ) {
		global $wpdb;
		$statuses = self::statuses( $trash );
		$st_ph    = implode( ',', array_fill( 0, count( $statuses ), '%s' ) );
		// IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery -- IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT p.ID FROM {$wpdb->posts} p INNER JOIN {$wpdb->posts} c ON c.post_parent = p.ID AND c.post_type = p.post_type AND c.post_status IN ($st_ph) WHERE p.post_type = %s AND p.post_parent = %d AND p.post_status IN ($st_ph) LIMIT 1000", array_merge( $statuses, array( $type, $parent ), $statuses ) ) );
		return array_map( 'intval', $ids );
	}

	/**
	 * 子の件数をまとめて取得する。
	 *
	 * @param int[]  $ids   親 ID。
	 * @param string $type  投稿タイプ。
	 * @param bool   $trash ゴミ箱を含めるか。
	 * @return array<int,int>
	 */
	private static function child_counts( $ids, $type, $trash ) {
		global $wpdb;
		$ids = array_map( 'intval', $ids );
		if ( ! $ids ) {
			return array();
		}
		$statuses = self::statuses( $trash );
		$id_ph    = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		$st_ph    = implode( ',', array_fill( 0, count( $statuses ), '%s' ) );
		// IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery -- IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT post_parent, COUNT(*) AS c FROM {$wpdb->posts} WHERE post_type = %s AND post_parent IN ($id_ph) AND post_status IN ($st_ph) GROUP BY post_parent", array_merge( array( $type ), $ids, $statuses ) ) );
		$out  = array();
		foreach ( $rows as $r ) {
			$out[ (int) $r->post_parent ] = (int) $r->c;
		}
		return $out;
	}

	/**
	 * ゴミ箱内の件数。
	 *
	 * @param string $type 投稿タイプ。
	 */
	private static function trash_count( $type ) {
		$c = wp_count_posts( $type );
		return isset( $c->trash ) ? (int) $c->trash : 0;
	}

	/**
	 * ノード表現。
	 *
	 * @param \WP_Post $p        投稿。
	 * @param int      $children 子の数。
	 */
	public static function node( $p, $children = 0 ) {
		$front = 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_on_front' ) : 0;
		$posts = 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_for_posts' ) : 0;
		$title = $p->post_title;
		return array(
			'id'          => $p->ID,
			'type'        => $p->post_type,
			'title'       => $title,
			'status'      => $p->post_status,
			'parent'      => (int) $p->post_parent,
			'menu_order'  => (int) $p->menu_order,
			'slug'        => $p->post_name,
			'date'        => mysql_to_rfc3339( $p->post_date ),
			'modified'    => mysql_to_rfc3339( $p->post_modified ),
			'password'    => '' !== $p->post_password,
			'children'    => (int) $children,
			'is_front'    => $p->ID === $front,
			'is_posts'    => $p->ID === $posts,
			'sticky'      => 'post' === $p->post_type && is_sticky( $p->ID ),
			// メニュー（[wpem_menu]）に表示しない設定と、メニューでの表示名
			'hide_menu'   => Tree_Menus::is_hidden( $p->ID ),
			'menu_title'  => Tree_Menus::menu_title( $p->ID ),
			'link'        => get_permalink( $p ),
			// リンクだけのページ（class-weblink.php）なら、そのリンク先。ツリーのアイコンとツールチップに使う
			'link_url'    => Weblink::target_url( $p->ID ),
			'can_edit'    => current_user_can( 'edit_post', $p->ID ),
			'can_delete'  => current_user_can( 'delete_post', $p->ID ),
			'can_publish' => current_user_can( get_post_type_object( $p->post_type )->cap->publish_posts ),
			// 標準（プラグイン側）の編集画面で編集するもの: 独自の編集画面を持つ投稿タイプ、ページビルダーのページ
			'builder'     => Mode::page_builder( $p->ID ),
			'classic'     => Mode::uses_classic_editor( $p->post_type ),
			// 公開終了の予定（公開中・予約中で、公開終了日時があるとき。サイトの時刻。class-unpublish.php）
			'unpublish'   => Unpublish::pending_local( $p ),
		);
	}

	/**
	 * 祖先 ID の一覧（ツリーで該当ノードまで展開するため）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function path( $req ) {
		$post = get_post( (int) $req['id'] ); // ないときは permission_callback が 404 にしている
		return rest_ensure_response( array(
			'id'        => $post->ID,
			'type'      => $post->post_type,
			'ancestors' => array_reverse( array_map( 'intval', get_post_ancestors( $post ) ) ),
			'builder'   => Mode::page_builder( $post->ID ),
			'classic'   => Mode::uses_classic_editor( $post->post_type ),
		) );
	}

	/**
	 * 移動・並び替え。
	 *
	 * position=inside なら target の子の末尾へ、before/after なら target の前後へ移動する。
	 * 並び順は、既定では新しい親の子を 0,1,2… に振り直す（dense_orders()）。間隔のある値の設定（OPTION_SPARSE）がオンなら、
	 * 移したものに前後の兄弟の値の間の値を入れる（plan_orders()。隙間がないときだけ周りの兄弟を振り直す）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function move( $req ) {
		$post     = get_post( (int) $req['id'] ); // ないときは permission_callback が 404 にしている
		$target   = (int) $req['target'];
		$position = (string) $req['position'];
		// ほかのユーザーが編集中（編集ロック）なら移さない（標準のクイック編集・一括編集が、ロック中の親の変更を断るのと同じ）。
		// 移動で並び順が振り直されるだけの兄弟は、ロック中でも振り直す（編集画面の保存は、変えていない並び順を送らない）
		$locked_by = Edit_Lock::locked_by( $post->ID );
		if ( $locked_by ) {
			/* translators: %s: user display name */
			return new \WP_Error( 'wpem_locked', sprintf( __( '%s is currently editing it.', 'wp-evo-manager' ), $locked_by['name'] ), array( 'status' => 409 ) );
		}
		$target_post = $target ? get_post( $target ) : null;
		if ( $target && ( ! $target_post || $target_post->post_type !== $post->post_type ) ) {
			return new \WP_Error( 'wpem_bad_target', __( 'Invalid destination.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		if ( ! $target && 'inside' !== $position ) {
			return new \WP_Error( 'wpem_bad_target', __( 'Invalid destination.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		if ( $target === $post->ID ) {
			return new \WP_Error( 'wpem_cycle', __( 'An item cannot be moved to its own position.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		$parent = 'inside' === $position ? $target : (int) $target_post->post_parent;
		// 「元に戻す」で、戻し先の基準のページがその後ほかの親へ移っていた場合は、関係のない枝に動かさない
		if ( null !== $req['expect_parent'] && (int) $req['expect_parent'] !== $parent ) {
			return new \WP_Error( 'wpem_conflict', __( 'This cannot be undone because the original location was changed by a later operation.', 'wp-evo-manager' ), array( 'status' => 409 ) );
		}
		$obj = get_post_type_object( $post->post_type );
		if ( ! $obj->hierarchical ) {
			return new \WP_Error( 'wpem_not_hierarchical', __( 'This post type is not hierarchical.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		if ( $parent ) {
			$parent_post = get_post( $parent );
			if ( ! $parent_post || $parent_post->post_type !== $post->post_type ) {
				return new \WP_Error( 'wpem_bad_parent', __( 'Invalid destination.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
			if ( $parent === $post->ID || in_array( $post->ID, array_map( 'intval', get_post_ancestors( $parent_post ) ), true ) ) {
				return new \WP_Error( 'wpem_cycle', __( 'An item cannot be moved under itself or its descendants.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
		}

		// 「元に戻す」で使う、移動前の位置（画面の並び替えやページ分割に左右されないよう、保存されている順序で求める）
		$old_parent = (int) $post->post_parent;
		$old_ids    = self::sibling_ids( $post->post_type, $old_parent );
		$undo       = self::position_of( $post, $old_ids );

		$ids = $old_parent === $parent
			? array_values( array_diff( $old_ids, array( $post->ID ) ) )
			: self::sibling_ids( $post->post_type, $parent, $post->ID );
		if ( 'inside' === $position ) {
			$ids[] = $post->ID;
		} else {
			$at = array_search( $target, $ids, true );
			$at = false === $at ? count( $ids ) : ( 'after' === $position ? $at + 1 : $at );
			array_splice( $ids, $at, 0, array( $post->ID ) );
		}

		// 兄弟が数千件あっても投稿の全体（本文・メタ）を読まないよう、並び順だけを読む
		$orders  = self::menu_orders( $ids );
		$changed = array();
		$plan    = self::sparse_order()
			? self::plan_orders( $ids, array_search( $post->ID, $ids, true ), $orders )
			: self::dense_orders( $ids, $orders );
		foreach ( $plan as $id => $order ) {
			$changed[ $id ] = array( 'menu_order' => $order );
		}
		if ( (int) $post->post_parent !== $parent ) {
			$changed[ $post->ID ] = array(
				'menu_order'  => isset( $changed[ $post->ID ] ) ? $changed[ $post->ID ]['menu_order'] : (int) $orders[ $post->ID ],
				'post_parent' => $parent,
			);
		}
		// 権限の確認（edit_post）は投稿を読むので、変える行だけをまとめて読み込んでおく
		_prime_post_caches( array_keys( $changed ), false, false );
		foreach ( array_keys( $changed ) as $id ) {
			if ( ! current_user_can( 'edit_post', $id ) ) {
				/* translators: %s: post title */
				return new \WP_Error( 'wpem_forbidden', sprintf( __( 'Cannot reorder because you do not have permission to edit “%s”.', 'wp-evo-manager' ), get_the_title( $id ) ), array( 'status' => 403 ) );
			}
		}
		$written = self::write_orders( $changed );
		if ( is_wp_error( $written ) ) {
			return $written;
		}
		if ( $changed ) {
			// clean_post_cache() が clean_post_cache アクションを発火するため、キャッシュ系プラグインはそれで追随できる。
			// save_post は投稿フォームの送信を前提にする処理があるため発火しない。代わりに専用のアクションを出す。
			// 4 つめは移動前の親（操作の記録で使う。class-activity-log.php）
			do_action( 'wpem_tree_moved', get_post( $post->ID ), $parent, array_keys( $changed ), $old_parent );
		}
		return rest_ensure_response( array(
			'moved'   => $post->ID,
			'parent'  => $parent,
			'changed' => array_keys( $changed ),
			'node'    => self::node( get_post( $post->ID ) ),
			// 「元に戻す」ときに送る移動先（expect_parent で元の親が変わっていないことを確かめる）
			'undo'    => $undo,
		) );
	}

	/**
	 * コアの REST での保存の前に、並び順を兄弟の末尾（いちばん大きい値 + ORDER_GAP。兄弟がなければ ORDER_GAP）にする。
	 *
	 * Evo 管理画面の編集画面が、新規作成と、親を変えた保存で「順序」欄を変えていないときに wpem_order=last を送る
	 * （値を 0 のまま作ると先頭に、親を変えただけだと元の親での値のまま、新しい親の子の途中に入るため）。
	 * menu_order を送ったとき、親を変えない更新、標準の画面・ブロックエディタからの保存では何もしない。
	 *
	 * @param \stdClass|\WP_Error $prepared 保存する投稿。
	 * @param \WP_REST_Request    $request  リクエスト。
	 * @return \stdClass|\WP_Error
	 */
	public static function order_last( $prepared, $request ) {
		if ( is_wp_error( $prepared ) || ! self::sparse_order() || 'last' !== $request['wpem_order'] || null !== $request['menu_order'] ) {
			return $prepared;
		}
		$id      = isset( $prepared->ID ) ? (int) $prepared->ID : 0;
		$current = $id ? get_post( $id ) : null;
		if ( $current && ( ! isset( $prepared->post_parent ) || (int) $prepared->post_parent === (int) $current->post_parent ) ) {
			return $prepared;
		}
		$type   = $current ? $current->post_type : ( isset( $prepared->post_type ) ? $prepared->post_type : '' );
		$parent = isset( $prepared->post_parent ) ? (int) $prepared->post_parent : 0;
		if ( ! $type ) {
			return $prepared;
		}
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- 兄弟の並び順の最大値だけを読む（WP_Query では全件を読む）。保存の直前の値が要るのでキャッシュしない
		$max   = $wpdb->get_var( $wpdb->prepare( "SELECT MAX(menu_order) FROM {$wpdb->posts} WHERE post_type = %s AND post_parent = %d AND ID <> %d AND post_status NOT IN ('auto-draft','inherit')", $type, $parent, $id ) );
		$order = ( null === $max ? 0 : (int) $max ) + self::ORDER_GAP;
		if ( $order > self::ORDER_MAX ) {
			// 兄弟に上限に近い値（標準の画面で入れたものなど）があり、その後ろに値を取れない: 兄弟を 10, 20, 30… に振り直してから末尾へ
			$order = self::renumber_for_last( $type, $parent, $id );
			if ( is_wp_error( $order ) ) {
				return $order;
			}
		}
		$prepared->menu_order = $order;
		return $prepared;
	}

	/**
	 * 兄弟（$exclude を除く）を ORDER_GAP 刻みに振り直し、その末尾に置く値を返す（order_last() で上限を超えるとき）。
	 * 振り直しの要る兄弟に編集できないものがある・書き込めないときは、保存を止めるエラーを返す（黙って先頭側に入れないように）。
	 *
	 * @param string $type    投稿タイプ。
	 * @param int    $parent  親。
	 * @param int    $exclude 保存するもの（既存なら ID）。
	 * @return int|\WP_Error
	 */
	private static function renumber_for_last( $type, $parent, $exclude ) {
		$ids  = self::sibling_ids( $type, $parent, $exclude );
		$last = self::ORDER_GAP * ( count( $ids ) + 1 );
		$fail = new \WP_Error( 'wpem_order_full', __( 'Could not place it last because the order values of its siblings are too large. Set the “Order” value yourself, or reorder the siblings in the tree.', 'wp-evo-manager' ), array( 'status' => 409 ) );
		if ( $last > self::ORDER_MAX ) {
			return $fail;
		}
		$orders  = self::menu_orders( $ids );
		$changed = array();
		foreach ( $ids as $i => $sid ) {
			$v = self::ORDER_GAP * ( $i + 1 );
			if ( ! isset( $orders[ $sid ] ) || $orders[ $sid ] !== $v ) {
				$changed[ $sid ] = array( 'menu_order' => $v );
			}
		}
		_prime_post_caches( array_keys( $changed ), false, false );
		foreach ( array_keys( $changed ) as $sid ) {
			if ( ! current_user_can( 'edit_post', $sid ) ) {
				return $fail;
			}
		}
		return is_wp_error( self::write_orders( $changed ) ) ? $fail : $last;
	}

	/**
	 * 並び順（と親）を書き込み、キャッシュを消す。
	 *
	 * 並び順と親だけを更新する。wp_update_post() は投稿全体を保存し直すため、現在のテーマにない
	 * ページテンプレートが設定されたページ（テーマ変更後やページビルダーのページ）があると
	 * invalid_page_template で失敗し、並び替えが途中までしか反映されない。そのため列を直接更新する。
	 * 途中の 1 行が失敗して並びが中途半端にならないよう、まとめて適用し、失敗したらすべて取り消す。
	 *
	 * @param array $changed ID => array( 'menu_order' => int, 'post_parent' => int（変えるときだけ） )。
	 * @return true|\WP_Error
	 */
	private static function write_orders( $changed ) {
		if ( ! $changed ) {
			return true;
		}
		global $wpdb;
		// phpcs:disable WordPress.DB.DirectDatabaseQuery -- 並び順の一括の保存をトランザクションで行う（WordPress の API にはない）
		// query() は失敗すると false を返す（成功時の 0 と区別するため === で判定する）
		if ( false === $wpdb->query( 'START TRANSACTION' ) ) {
			// 何も変更していない
			return new \WP_Error( 'wpem_move_failed', __( 'Could not save the order (the database transaction could not be started).', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		if ( ! self::update_orders( $changed ) ) {
			$wpdb->query( 'ROLLBACK' );
			return new \WP_Error( 'wpem_move_failed', __( 'Could not save the order. The changes were rolled back.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		if ( false === $wpdb->query( 'COMMIT' ) ) {
			// 確定できなかった（MySQL では確定に失敗したトランザクションは反映されない）。念のため取り消しを送る
			$wpdb->query( 'ROLLBACK' );
			foreach ( array_keys( $changed ) as $id ) {
				clean_post_cache( $id );
			}
			return new \WP_Error( 'wpem_move_failed', __( 'Could not save the order. The changes were rolled back.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		// phpcs:enable
		foreach ( array_keys( $changed ) as $id ) {
			clean_post_cache( $id );
		}
		return true;
	}

	/**
	 * 兄弟を 0,1,2… に振り直すときに値を変える行（ID => 新しい menu_order）。間隔のある値を使わないとき（既定）の方式。
	 *
	 * @param int[] $ids    移したあとの兄弟の並び。
	 * @param int[] $orders いまの並び順（ID => menu_order）。
	 * @return array<int,int>
	 */
	private static function dense_orders( $ids, $orders ) {
		$out = array();
		foreach ( $ids as $order => $id ) {
			if ( ! isset( $orders[ $id ] ) || (int) $orders[ $id ] !== $order ) {
				$out[ $id ] = $order;
			}
		}
		return $out;
	}

	/**
	 * 兄弟の並び（$ids）の $k 番目に置いたものの並び順を決める（間隔のある値。OPTION_SPARSE がオンのとき）。値を変える行（ID => 新しい menu_order）を返す。
	 *
	 * 並び順の値は「間隔のある値」（ORDER_GAP 刻み）として扱い、兄弟をすべて振り直すことはしない。
	 * 1. いまの値のままで前後の兄弟の値の間に収まるなら、何も変えない。
	 * 2. 前後の値に隙間があれば、移したもの 1 件だけに間の値を入れる（前の値と次の値の中間。末尾なら前の値 + ORDER_GAP、
	 *    先頭なら次の値 - ORDER_GAP（0 未満にはしない））。
	 * 3. 隙間がなければ、移したものを中心に範囲を倍々に広げ、その範囲の外側の値の間に ORDER_MIN_STEP 以上の間隔で
	 *    収まったところで、範囲の中だけを等間隔（最大 ORDER_GAP）に振り直す。末尾まで広がった範囲は ORDER_GAP 刻み。
	 *    0,1,2… と詰まった既存の並び順では、末尾以外への移動で一度その兄弟を振り直すことになる（以後は 1 件で済む）。
	 *
	 * 範囲の外の兄弟は値を変えないので、標準の画面の「順序」欄で入力した値（同じ値が並ぶ場合も）もそのまま残る。
	 * 同じ値の兄弟はタイトル順に並ぶ（$ids はその順。sibling_ids()）ので、移したものだけは前後と違う値にする。
	 *
	 * @param int[] $ids    移したあとの兄弟の並び（移したものを含む）。
	 * @param int   $k      移したものの位置。
	 * @param int[] $orders いまの並び順（ID => menu_order）。
	 * @return array<int,int>
	 */
	public static function plan_orders( $ids, $k, $orders ) {
		$n   = count( $ids );
		$val = function ( $i ) use ( $ids, $orders ) {
			return isset( $orders[ $ids[ $i ] ] ) ? (int) $orders[ $ids[ $i ] ] : 0;
		};
		$cur  = $val( $k );
		$prev = $k > 0 ? $val( $k - 1 ) : null;
		$next = $k < $n - 1 ? $val( $k + 1 ) : null;
		if ( ( null === $prev || $prev < $cur ) && ( null === $next || $cur < $next ) ) {
			return array();
		}

		$x = null;
		if ( null === $prev ) {
			if ( $next >= self::ORDER_GAP ) {
				$x = $next - self::ORDER_GAP;
			} elseif ( $next > 0 ) {
				$x = intdiv( $next, 2 );
			}
		} elseif ( null === $next ) {
			if ( $prev <= self::ORDER_MAX - self::ORDER_GAP ) {
				$x = $prev + self::ORDER_GAP;
			}
		} elseif ( $next - $prev >= 2 ) {
			$x = $prev + intdiv( $next - $prev, 2 );
		}
		if ( null !== $x ) {
			return array( $ids[ $k ] => $x );
		}

		// 隙間がない: 振り直す範囲を広げる。末尾まで広がれば上限はないので、必ず止まる
		for ( $grow = 1; ; $grow *= 2 ) {
			$lo    = max( 0, $k - $grow );
			$hi    = min( $n - 1, $k + $grow );
			$low   = $lo > 0 ? $val( $lo - 1 ) : 0;
			$count = $hi - $lo + 1;
			if ( $hi === $n - 1 ) {
				$step = self::ORDER_GAP;
				$fits = $low + $step * $count <= self::ORDER_MAX;
			} else {
				$step = min( self::ORDER_GAP, intdiv( $val( $hi + 1 ) - $low, $count + 1 ) );
				$fits = $step >= self::ORDER_MIN_STEP;
			}
			if ( $fits || ( 0 === $lo && $hi === $n - 1 ) ) {
				break;
			}
		}
		$out = array();
		for ( $i = $lo; $i <= $hi; $i++ ) {
			$v = $low + $step * ( $i - $lo + 1 );
			if ( $i === $k || $val( $i ) !== $v ) {
				$out[ $ids[ $i ] ] = $v;
			}
		}
		return $out;
	}

	/**
	 * 同じ親の子の ID（保存されている順序。menu_order、同じならタイトル順）。
	 *
	 * @param string $type    投稿タイプ。
	 * @param int    $parent  親。
	 * @param int    $exclude 除く ID。
	 * @return int[]
	 */
	private static function sibling_ids( $type, $parent, $exclude = 0 ) {
		// ID だけを読む（兄弟が数千件でも、投稿の全体とメタを読み込まない）
		$siblings = get_posts( array(
			'post_type'              => $type,
			'post_parent'            => $parent,
			'post_status'            => array( 'publish', 'future', 'draft', 'pending', 'private', 'trash' ),
			'posts_per_page'         => -1,
			'fields'                 => 'ids',
			'no_found_rows'          => true,
			'update_post_meta_cache' => false,
			'update_post_term_cache' => false,
			'orderby'                => array( 'menu_order' => 'ASC', 'title' => 'ASC' ),
			'exclude'                => $exclude ? array( $exclude ) : array(),
			'suppress_filters'       => false,
		) );
		return array_map( 'intval', $siblings );
	}

	/**
	 * 保存されている menu_order（ID => 値）。
	 *
	 * @param int[] $ids 投稿 ID。
	 * @return array<int,int>
	 */
	private static function menu_orders( $ids ) {
		global $wpdb;
		$out = array();
		foreach ( array_chunk( array_map( 'intval', $ids ), 1000 ) as $chunk ) {
			$ph = implode( ',', array_fill( 0, count( $chunk ), '%d' ) );
			// IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
			// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
			$rows = $wpdb->get_results( $wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE ID IN ($ph)", $chunk ) );
			foreach ( $rows as $r ) {
				$out[ (int) $r->ID ] = (int) $r->menu_order;
			}
		}
		return $out;
	}

	/**
	 * 並び順（と親）を書き込む。兄弟が多いと数千行になるので、1 行ずつではなく CASE でまとめて更新する。
	 * 呼び出し側のトランザクションの中で呼ぶ。
	 *
	 * @param array $changed ID => array( 'menu_order' => int, 'post_parent' => int（変えるときだけ） )。
	 * @return bool 失敗したら false。
	 */
	private static function update_orders( $changed ) {
		global $wpdb;
		foreach ( array_chunk( $changed, 500, true ) as $chunk ) {
			$cases  = array();
			$values = array();
			foreach ( $chunk as $id => $data ) {
				$cases[]  = 'WHEN %d THEN %d';
				$values[] = (int) $id;
				$values[] = (int) $data['menu_order'];
			}
			$ids = array_map( 'intval', array_keys( $chunk ) );
			$ph  = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
			$sql = "UPDATE {$wpdb->posts} SET menu_order = CASE ID " . implode( ' ', $cases ) . " END WHERE ID IN ($ph)";
			// CASE と IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
			// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- CASE と IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
			if ( false === $wpdb->query( $wpdb->prepare( $sql, array_merge( $values, $ids ) ) ) ) {
				return false;
			}
		}
		foreach ( $changed as $id => $data ) {
			if ( isset( $data['post_parent'] ) ) {
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- 並び順と一緒に、呼び出し側のトランザクションの中で親を書き換える
				if ( false === $wpdb->update( $wpdb->posts, array( 'post_parent' => (int) $data['post_parent'] ), array( 'ID' => (int) $id ), array( '%d' ), array( '%d' ) ) ) {
					return false;
				}
			}
		}
		return true;
	}

	/**
	 * いまの位置を、移動の要求（target・position）の形で表す。次の兄弟の前、なければ前の兄弟の後ろ、なければ親の中。
	 *
	 * @param \WP_Post $post 投稿。
	 * @param int[]    $all  同じ親の子の ID（保存されている順序。sibling_ids()）。
	 */
	private static function position_of( $post, $all ) {
		$parent = (int) $post->post_parent;
		$at     = array_search( (int) $post->ID, $all, true );
		$next   = false !== $at && isset( $all[ $at + 1 ] ) ? $all[ $at + 1 ] : 0;
		$prev   = false !== $at && $at > 0 ? $all[ $at - 1 ] : 0;
		if ( $next ) {
			return array( 'target' => $next, 'position' => 'before', 'expect_parent' => $parent );
		}
		if ( $prev ) {
			return array( 'target' => $prev, 'position' => 'after', 'expect_parent' => $parent );
		}
		return array( 'target' => $parent, 'position' => 'inside', 'expect_parent' => $parent );
	}

	/**
	 * 複製（下書きとして作成）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function duplicate( $req ) {
		$src = get_post( (int) $req['id'] );
		if ( $req['children'] ) {
			$limit = (int) apply_filters( 'wpem_duplicate_limit', self::DUPLICATE_LIMIT );
			if ( self::count_descendants( $src, $limit + 1 ) > $limit ) {
				return new \WP_Error(
					'wpem_too_many',
					/* translators: %d: maximum number of child pages */
					sprintf( _n( 'Cannot duplicate including child pages because there are more than %d child page. Duplicate a smaller branch instead.', 'Cannot duplicate including child pages because there are more than %d child pages. Duplicate a smaller branch instead.', $limit, 'wp-evo-manager' ), $limit ),
					array( 'status' => 400, 'limit' => $limit )
				);
			}
		}
		/* translators: %s: name of the original item (post title, field label…) */
		$new = self::copy_post( $src, (int) $src->post_parent, sprintf( __( '%s (copy)', 'wp-evo-manager' ), $src->post_title ), (int) $src->menu_order + 1 );
		if ( is_wp_error( $new ) ) {
			return $new;
		}
		// 元のすぐ後ろに並べられなかったとき（並び順の書き込みの失敗）は、複製は作ったまま理由を返す
		// （全体のエラーにすると、やり直しで複製が増えるため）
		$order_error = '';
		if ( self::sparse_order() && is_post_type_hierarchical( $src->post_type ) ) {
			$placed = self::place_after( $new, $src );
			if ( is_wp_error( $placed ) ) {
				$order_error = $placed->get_error_message();
			}
		}
		$failed  = array();
		$skipped = array();
		$hidden  = 0;
		if ( $req['children'] ) {
			self::copy_children( $src->ID, $new, $failed, $skipped, $hidden );
		}
		// 子の一部を複製できなかったときは、その枝を返す（作成済みの下書きは残す。画面で一部だけ複製されたことを知らせる）。
		// 閲覧できない子は、タイトルを出さずに件数だけを返す
		return rest_ensure_response( array(
			'id'             => $new,
			'node'           => self::node( get_post( $new ) ),
			'partial'        => (bool) ( $failed || $skipped || $hidden ),
			'failed'         => $failed,
			'skipped'        => $skipped,
			'skipped_hidden' => $hidden,
			'order_error'    => $order_error,
		) );
	}

	/**
	 * 複製したものを、元のすぐ後ろに並べる（作るときの「元の値 + 1」は、詰まった並び順では次の兄弟と同じ値になり、
	 * タイトル順で前後するため）。間に隙間があれば複製の 1 件だけを書き換える（plan_orders()）。
	 * 振り直しの要る兄弟に編集できないものがあれば並べ直さない（複製は元の値 + 1 のまま）。
	 *
	 * @param int      $id  複製。
	 * @param \WP_Post $src 元。
	 * @return true|\WP_Error 並び順を書き込めなかったら WP_Error（並べ直さないと決めたときは true）。
	 */
	private static function place_after( $id, $src ) {
		$ids = self::sibling_ids( $src->post_type, (int) $src->post_parent, $id );
		$at  = array_search( (int) $src->ID, $ids, true );
		if ( false === $at ) {
			return true;
		}
		array_splice( $ids, $at + 1, 0, array( $id ) );
		$plan = self::plan_orders( $ids, $at + 1, self::menu_orders( $ids ) );
		_prime_post_caches( array_keys( $plan ), false, false );
		$changed = array();
		foreach ( $plan as $pid => $order ) {
			if ( $pid !== $id && ! current_user_can( 'edit_post', $pid ) ) {
				return true;
			}
			$changed[ $pid ] = array( 'menu_order' => $order );
		}
		return self::write_orders( $changed );
	}

	/**
	 * 子孫の数（複製の対象と同じ状態）。$stop 件に達したらそこで数えるのをやめる。
	 *
	 * @param \WP_Post $post 起点。
	 * @param int      $stop 数えるのをやめる件数。
	 */
	private static function count_descendants( $post, $stop ) {
		global $wpdb;
		$statuses = array( 'publish', 'future', 'draft', 'pending', 'private' );
		$st_ph    = implode( ',', array_fill( 0, count( $statuses ), '%s' ) );
		$level    = array( (int) $post->ID );
		$count    = 0;
		// 1 階層ずつ、子の ID だけを読む
		while ( $level && $count < $stop ) {
			$id_ph = implode( ',', array_fill( 0, count( $level ), '%d' ) );
			// IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
			// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery -- IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
			$level  = array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s AND post_parent IN ($id_ph) AND post_status IN ($st_ph) LIMIT %d", array_merge( array( $post->post_type ), $level, $statuses, array( $stop - $count ) ) ) ) );
			$count += count( $level );
		}
		return $count;
	}

	/**
	 * 子を再帰的に複製する。
	 *
	 * @param int   $src_parent 複製元の親。
	 * @param int   $new_parent 複製先の親。
	 * @param array $failed     複製に失敗した子（タイトルと理由）を追加する。
	 * @param array $skipped    権限がなく複製しなかった子（タイトル）を追加する。
	 * @param int   $hidden     権限がなく複製しなかった子のうち、閲覧もできないもの（タイトルは返さない）の数。
	 */
	private static function copy_children( $src_parent, $new_parent, &$failed, &$skipped, &$hidden ) {
		$children = get_children( array(
			'post_parent' => $src_parent,
			'post_type'   => get_post_type( $src_parent ),
			'post_status' => array( 'publish', 'future', 'draft', 'pending', 'private' ),
		) );
		foreach ( $children as $child ) {
			if ( ! current_user_can( 'edit_post', $child->ID ) ) {
				// 他人の下書き・非公開のページなど、閲覧できないもののタイトルは知らせない（件数だけ）
				if ( current_user_can( 'read_post', $child->ID ) ) {
					$skipped[] = $child->post_title;
				} else {
					++$hidden;
				}
				continue;
			}
			$id = self::copy_post( $child, $new_parent, $child->post_title, (int) $child->menu_order );
			if ( is_wp_error( $id ) ) {
				// この子とその下の枝は複製されない
				$failed[] = array( 'title' => $child->post_title, 'message' => $id->get_error_message() );
				continue;
			}
			self::copy_children( $child->ID, $id, $failed, $skipped, $hidden );
		}
	}

	/**
	 * 投稿 1 件の複製（本文・抜粋・タームと、内部用以外のカスタムフィールド）。
	 *
	 * @param \WP_Post $src    複製元。
	 * @param int      $parent 親。
	 * @param string   $title  タイトル。
	 * @param int      $order  menu_order。
	 */
	private static function copy_post( $src, $parent, $title, $order ) {
		$new = wp_insert_post( wp_slash( array(
			'post_type'      => $src->post_type,
			'post_title'     => $title,
			'post_content'   => $src->post_content,
			'post_excerpt'   => $src->post_excerpt,
			'post_status'    => 'draft',
			'post_parent'    => $parent,
			'menu_order'     => $order,
			'comment_status' => $src->comment_status,
			'ping_status'    => $src->ping_status,
			'post_password'  => $src->post_password,
			'post_author'    => get_current_user_id(),
		) ), true );
		if ( is_wp_error( $new ) ) {
			return $new;
		}
		// 公開終了日時（class-unpublish.php）は引き継がない（公開日時と同じく、複製は予定を持たない下書きにする）
		$skip = array( '_edit_lock', '_edit_last', '_wp_old_slug', '_wp_old_date', '_wp_trash_meta_status', '_wp_trash_meta_time', '_wp_desired_post_slug', Unpublish::META_AT, Unpublish::META_TO );
		foreach ( get_post_meta( $src->ID ) as $key => $values ) {
			if ( in_array( $key, $skip, true ) ) {
				continue;
			}
			foreach ( $values as $v ) {
				add_post_meta( $new, $key, wp_slash( maybe_unserialize( $v ) ) );
			}
		}
		foreach ( get_object_taxonomies( $src->post_type ) as $tax ) {
			$terms = wp_get_object_terms( $src->ID, $tax, array( 'fields' => 'ids' ) );
			if ( is_wp_error( $terms ) || ! $terms ) {
				continue;
			}
			// コアの REST と同じく、付けられるタームだけを付ける（タームごとの assign_term を確認）
			$allowed = array_values( array_filter( $terms, function ( $term_id ) {
				return current_user_can( 'assign_term', (int) $term_id );
			} ) );
			if ( $allowed ) {
				wp_set_object_terms( $new, array_map( 'intval', $allowed ), $tax );
			}
		}
		return $new;
	}

	/**
	 * ゴミ箱から復元（元の状態に戻す）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function untrash( $req ) {
		$post = get_post( (int) $req['id'] );
		if ( 'trash' !== $post->post_status ) {
			return new \WP_Error( 'wpem_not_trashed', __( 'This item is not in the trash.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		// WordPress 5.6 以降は既定で下書きに戻るため、ゴミ箱に入れる前の状態へ戻す。
		$restore_previous = function ( $new_status, $post_id, $previous_status ) {
			return $previous_status ? $previous_status : $new_status;
		};
		add_filter( 'wp_untrash_post_status', $restore_previous, 10, 3 );
		$r = wp_untrash_post( $post->ID );
		remove_filter( 'wp_untrash_post_status', $restore_previous, 10 );
		if ( ! $r ) {
			return new \WP_Error( 'wpem_untrash_failed', __( 'Failed to restore.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'node' => self::node( get_post( $post->ID ) ) ) );
	}

	/** ゴミ箱を空にするとき、1 回の要求で完全に削除する上限 */
	const EMPTY_TRASH_LIMIT = 500;

	/**
	 * ゴミ箱を空にする（削除権限のあるものだけ）。
	 *
	 * 1 回の要求で削除するのは EMPTY_TRASH_LIMIT 件まで。削除できないもの（ほかの人の投稿など）は飛ばして先を調べるので、
	 * 削除できないものが上限より多くても、その先の削除できるものに届く。
	 * 応答: deleted（削除した件数）、ids（削除したものの ID。開いている編集画面を追従させるため）、
	 * skipped（調べた中で削除できなかった件数）、more（上限に達したので、まだ残っているかもしれない）。
	 * 画面は more が true の間（かつ deleted が 0 でない間）繰り返し呼ぶ。more が false の応答の skipped は、
	 * ゴミ箱に残った削除できないものの件数になる（すべて調べ終えているため）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function empty_trash( $req ) {
		$type    = (string) $req['post_type'];
		$deleted = array();
		$skipped = 0;
		$more    = false;
		for ( ;; ) {
			// 削除したものはゴミ箱から消えるので、飛ばした件数だけずらせば次の未確認のものから読める
			$ids = get_posts( array(
				'post_type'      => $type,
				'post_status'    => 'trash',
				'posts_per_page' => self::EMPTY_TRASH_LIMIT,
				'offset'         => $skipped,
				'orderby'        => 'ID',
				'order'          => 'ASC',
				'fields'         => 'ids',
			) );
			if ( ! $ids ) {
				break;
			}
			foreach ( $ids as $id ) {
				if ( count( $deleted ) >= self::EMPTY_TRASH_LIMIT ) {
					$more = true;
					break 2;
				}
				if ( current_user_can( 'delete_post', $id ) && wp_delete_post( $id, true ) ) {
					$deleted[] = (int) $id;
				} else {
					++$skipped;
				}
			}
			// 読んだ件数が一度に読む数より少なければ、最後まで調べ終えた
			if ( count( $ids ) < self::EMPTY_TRASH_LIMIT ) {
				break;
			}
		}
		return rest_ensure_response( array(
			'deleted' => count( $deleted ),
			'ids'     => $deleted,
			'skipped' => $skipped,
			'more'    => $more,
		) );
	}

	/**
	 * タイトル・スラッグ・ID 検索（ツリーの検索ボックス用）。
	 *
	 * 大量のコンテンツでも速く、多すぎることが分かるように、タイトルと本文を分けて探す:
	 * - 数字だけなら ID で探す。
	 * - scope=title: タイトルに一致するもの（完全一致・前方一致・新しい順）を SEARCH_PAGE 件ずつ。並べ替えのために
	 *   一致するものをすべて調べるので、件数（total）は同じ走査で数える（FOUND_ROWS）。
	 * - scope=body: 本文（と抜粋）にだけ一致するもの（タイトルの一致を除く）を新しい順に SEARCH_PAGE 件ずつ。
	 *   本文の LIKE は件数と本文の長さに比例して重いので、件数は数えず、次の 1 件があるかだけを見る。
	 *   画面は、タイトルの一致を出し切ってから求める（タイトルの一致を先に出す）。
	 * 探す条件（語の分け方・「-語」の除外・引用符）は WordPress の検索（WP_Query の s）と同じ。「タイトルの一致」は
	 * 標準の検索に当たり、かつ除外でない語がすべてタイトルにあるもの（「-語」は標準どおりタイトル・抜粋・本文のどこに
	 * あっても除く）。タイトルの一致と本文の一致を合わせると標準の検索と同じ集合になり、並び順だけが違う。
	 * スラッグ（post_name）に検索の言葉を含むものも「タイトルの一致」に入れる（標準の検索はスラッグを見ない）。
	 * スラッグは日本語を URL の形（%e3…）で持つので、言葉も sanitize_title() でスラッグと同じ形にしてから比べる。
	 * 「-語」の除外を含む検索では、スラッグでは探さない（スラッグの条件が除外をすり抜けないように）。除外かどうかは
	 * WordPress が分けた語（search_terms。空白のほか「,」「+」でも分ける）と除外の接頭辞で判断する。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function search( $req ) {
		$q      = trim( (string) $req['q'] );
		$scope  = (string) $req['scope'];
		$offset = (int) $req['offset'];
		$types  = array_keys( Mode::editable_post_types() );
		$out    = array(
			'nodes'       => array(),
			'mode'        => 'text',
			'scope'       => $scope,
			// タイトルに一致する件数（scope=title のとき）
			'total'       => 0,
			'more'        => false,
			'next_offset' => $offset,
		);
		if ( '' === $q || ! $types ) {
			return rest_ensure_response( $out );
		}
		$base = array(
			'post_type'              => $types,
			'post_status'            => self::statuses( true ),
			'update_post_term_cache' => false,
			'suppress_filters'       => false,
			'ignore_sticky_posts'    => true,
			'no_found_rows'          => true,
		);

		if ( ctype_digit( $q ) ) {
			$out['mode'] = 'id';
			if ( 'title' === $scope ) {
				foreach ( get_posts( array_merge( $base, array( 'post__in' => array( (int) $q ) ) ) ) as $p ) {
					if ( current_user_can( 'edit_post', $p->ID ) ) {
						$out['nodes'][] = array_merge( self::node( $p ), array( 'match' => 'id' ) );
					}
				}
			}
			$out['total'] = count( $out['nodes'] );
			return rest_ensure_response( $out );
		}

		// 他人のものを編集できない種類（投稿者・寄稿者）は、自分のものだけを探す（数えた件数と出せる件数を揃える）
		$own = array();
		foreach ( $types as $type ) {
			if ( ! current_user_can( get_post_type_object( $type )->cap->edit_others_posts ) ) {
				$own[] = $type;
			}
		}
		$state = array(
			'q'    => $q,
			'own'  => $own,
			'slug' => sanitize_title( $q ),
		);
		$hooks = array(
			// どちらも標準の検索の条件（タイトル・抜粋・本文。「-語」の除外もすべての列）に、
			// 「除外でない語がすべてタイトルにある」（WP_Query が並べ替えのために組み立てる search_orderby_title）を
			// title は足し、body は否定して足す。title は本文を読まずに絞れるよう、タイトルの条件を先に置く
			'posts_search'  => function ( $search, $query ) use ( &$state ) {
				global $wpdb;
				$phase = $query->get( 'wpem_search' );
				if ( ( 'title' !== $phase && 'body' !== $phase ) || '' === trim( $search ) ) {
					return $search;
				}
				$titles = (array) $query->get( 'search_orderby_title' );
				$in     = $titles ? '(' . implode( ' AND ', $titles ) . ')' : '1=0';
				if ( '' === $state['slug'] || self::has_search_exclusion( $query ) ) {
					return 'title' === $phase ? " AND {$in}{$search}" : "{$search} AND NOT {$in}";
				}
				$slug = $wpdb->prepare( "{$wpdb->posts}.post_name LIKE %s", '%' . $wpdb->esc_like( $state['slug'] ) . '%' );
				// $search は「 AND (標準の検索の条件)」の形。スラッグに一致するものは、標準の検索に当たらなくても title に入れ、body から除く
				return 'title' === $phase ? " AND (({$in}{$search}) OR {$slug})" : "{$search} AND NOT {$in} AND NOT {$slug}";
			},
			'posts_where'   => function ( $where, $query ) use ( &$state ) {
				global $wpdb;
				if ( $query->get( 'wpem_search' ) && $state['own'] ) {
					$ph = implode( ',', array_fill( 0, count( $state['own'] ), '%s' ) );
					// IN (...) のプレースホルダーは件数に応じて組み立てているため、置き換えの数は静的には数えられない
					// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
					$where .= $wpdb->prepare( " AND ({$wpdb->posts}.post_type NOT IN ($ph) OR {$wpdb->posts}.post_author = %d)", array_merge( $state['own'], array( get_current_user_id() ) ) );
				}
				return $where;
			},
			'posts_clauses' => function ( $clauses, $query ) use ( &$state ) {
				global $wpdb;
				if ( 'title' === $query->get( 'wpem_search' ) ) {
					// タイトルの完全一致 → スラッグの完全一致 → タイトルの前方一致 → 新しい順
					$clauses['orderby'] = $wpdb->prepare( "({$wpdb->posts}.post_title = %s) DESC, ({$wpdb->posts}.post_name = %s) DESC, ({$wpdb->posts}.post_title LIKE %s) DESC, ", $state['q'], $state['slug'], $wpdb->esc_like( $state['q'] ) . '%' ) . $clauses['orderby'];
				}
				return $clauses;
			},
		);
		foreach ( $hooks as $hook => $fn ) {
			add_filter( $hook, $fn, 10, 2 );
		}
		$args = array_merge( $base, array(
			's'              => $q,
			'orderby'        => array(
				'date' => 'DESC',
				'ID'   => 'DESC',
			),
			'offset'         => $offset,
			'posts_per_page' => self::SEARCH_PAGE,
		) );
		try {
			if ( 'title' === $scope ) {
				$wq           = new \WP_Query( array_merge( $args, array(
					'no_found_rows' => false,
					'wpem_search'   => 'title',
				) ) );
				$posts        = $wq->posts;
				$out['total'] = (int) $wq->found_posts;
				$out['more']  = $offset + count( $posts ) < $out['total'];
			} else {
				$posts       = ( new \WP_Query( array_merge( $args, array(
					'posts_per_page' => self::SEARCH_PAGE + 1,
					'wpem_search'    => 'body',
				) ) ) )->posts;
				$out['more'] = count( $posts ) > self::SEARCH_PAGE;
				$posts       = array_slice( $posts, 0, self::SEARCH_PAGE );
			}
		} finally {
			foreach ( $hooks as $hook => $fn ) {
				remove_filter( $hook, $fn, 10 );
			}
		}

		foreach ( $posts as $p ) {
			if ( current_user_can( 'edit_post', $p->ID ) ) {
				$out['nodes'][] = array_merge( self::node( $p ), array( 'match' => $scope ) );
			}
		}
		$out['next_offset'] = $offset + count( $posts );
		return rest_ensure_response( $out );
	}

	/**
	 * 検索に「-語」の除外があるか。WP_Query::parse_search() と同じく、分けた語（search_terms）が
	 * 除外の接頭辞で始まり、接頭辞のあとに文字があるものを除外とする。
	 *
	 * @param \WP_Query $query 検索の問い合わせ（parse_search() のあと）。
	 * @return bool
	 */
	private static function has_search_exclusion( $query ) {
		/** This filter is documented in wp-includes/class-wp-query.php */
		$prefix = apply_filters( 'wp_query_search_exclusion_prefix', '-' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準の検索と同じ接頭辞にする）
		if ( ! $prefix ) {
			return false;
		}
		foreach ( (array) $query->get( 'search_terms' ) as $term ) {
			if ( strlen( $term ) > strlen( $prefix ) && str_starts_with( $term, $prefix ) ) {
				return true;
			}
		}
		return false;
	}
}
