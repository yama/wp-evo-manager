<?php
/**
 * リソースツリー用 REST API（/wpem/v1/tree/*）。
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

	const NS = 'wpem/v1';

	/**
	 * 非階層型の一覧で一度に返す件数。
	 */
	const PAGE_SIZE = 50;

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
				'page'       => array( 'type' => 'integer', 'default' => 1, 'minimum' => 1 ),
				'show_trash' => array( 'type' => 'boolean', 'default' => false ),
				'orderby'    => array( 'type' => 'string', 'default' => 'menu_order', 'enum' => array( 'menu_order', 'title', 'date', 'modified', 'id' ) ),
			),
		) );

		register_rest_route( self::NS, '/tree/path/(?P<id>\d+)', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'path' ),
			'permission_callback' => function ( $req ) {
				return current_user_can( 'edit_post', (int) $req['id'] );
			},
		) );

		register_rest_route( self::NS, '/tree/move', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'move' ),
			'permission_callback' => function ( $req ) {
				return current_user_can( 'edit_post', (int) $req['id'] );
			},
			'args'                => array(
				'id'       => array( 'type' => 'integer', 'required' => true ),
				// target=0 かつ position=inside でルート直下の末尾へ移動。
				'target'   => array( 'type' => 'integer', 'required' => true, 'minimum' => 0 ),
				'position' => array( 'type' => 'string', 'required' => true, 'enum' => array( 'before', 'after', 'inside' ) ),
			),
		) );

		register_rest_route( self::NS, '/tree/duplicate', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'duplicate' ),
			'permission_callback' => function ( $req ) {
				$post = get_post( (int) $req['id'] );
				if ( ! $post || ! current_user_can( 'edit_post', $post->ID ) ) {
					return false;
				}
				return current_user_can( get_post_type_object( $post->post_type )->cap->create_posts );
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
				return current_user_can( 'delete_post', (int) $req['id'] );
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
				return current_user_can( 'edit_posts' );
			},
			'args'                => array(
				'q' => array( 'type' => 'string', 'required' => true ),
			),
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
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function children( $req ) {
		$type   = (string) $req['post_type'];
		$obj    = get_post_type_object( $type );
		$parent = (int) $req['parent'];
		$trash  = (bool) $req['show_trash'];

		$orderby = array(
			'menu_order' => array( 'menu_order' => 'ASC', 'title' => 'ASC' ),
			'title'      => array( 'title' => 'ASC' ),
			'date'       => array( 'date' => 'DESC' ),
			'modified'   => array( 'modified' => 'DESC' ),
			'id'         => array( 'ID' => 'ASC' ),
		)[ $req['orderby'] ];

		$args = array(
			'post_type'              => $type,
			'post_status'            => self::statuses( $trash ),
			'orderby'                => $orderby,
			'no_found_rows'          => false,
			'update_post_term_cache' => false,
			'suppress_filters'       => false,
			'ignore_sticky_posts'    => true,
		);
		if ( $obj->hierarchical ) {
			$args['post_parent']    = $parent;
			$args['posts_per_page'] = -1;
		} else {
			// 非階層型は新しい順にページ送りで返す。
			$args['orderby']        = 'menu_order' === $req['orderby'] ? array( 'date' => 'DESC' ) : $orderby;
			$args['posts_per_page'] = self::PAGE_SIZE;
			$args['paged']          = (int) $req['page'];
		}
		// 他人の非公開・下書きは編集権限がなければ表示しない。
		if ( ! current_user_can( $obj->cap->edit_others_posts ) ) {
			$args['perm'] = 'editable';
		}

		$q     = new \WP_Query( $args );
		$posts = array_filter( $q->posts, function ( $p ) {
			return 'publish' === $p->post_status || current_user_can( 'edit_post', $p->ID );
		} );

		$counts = $obj->hierarchical ? self::child_counts( wp_list_pluck( $posts, 'ID' ), $type, $trash ) : array();
		$nodes  = array();
		foreach ( $posts as $p ) {
			$nodes[] = self::node( $p, isset( $counts[ $p->ID ] ) ? $counts[ $p->ID ] : 0 );
		}

		return rest_ensure_response( array(
			'nodes'    => $nodes,
			'total'    => (int) $q->found_posts,
			'page'     => (int) $req['page'],
			'pages'    => $obj->hierarchical ? 1 : (int) $q->max_num_pages,
			'trashed'  => self::trash_count( $type ),
		) );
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
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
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
			'link'        => get_permalink( $p ),
			'can_edit'    => current_user_can( 'edit_post', $p->ID ),
			'can_delete'  => current_user_can( 'delete_post', $p->ID ),
			'can_publish' => current_user_can( get_post_type_object( $p->post_type )->cap->publish_posts ),
		);
	}

	/**
	 * 祖先 ID の一覧（ツリーで該当ノードまで展開するため）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function path( $req ) {
		$post = get_post( (int) $req['id'] );
		if ( ! $post ) {
			return new \WP_Error( 'wpem_not_found', 'リソースが見つかりません。', array( 'status' => 404 ) );
		}
		return rest_ensure_response( array(
			'id'        => $post->ID,
			'type'      => $post->post_type,
			'ancestors' => array_reverse( array_map( 'intval', get_post_ancestors( $post ) ) ),
		) );
	}

	/**
	 * 移動・並び替え。
	 *
	 * position=inside なら target の子の末尾へ、before/after なら target の前後へ移動し、
	 * 新しい親の子の menu_order を 0 から振り直す。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function move( $req ) {
		$post     = get_post( (int) $req['id'] );
		$target   = (int) $req['target'];
		$position = (string) $req['position'];
		if ( ! $post ) {
			return new \WP_Error( 'wpem_not_found', 'リソースが見つかりません。', array( 'status' => 404 ) );
		}
		$target_post = $target ? get_post( $target ) : null;
		if ( $target && ( ! $target_post || $target_post->post_type !== $post->post_type ) ) {
			return new \WP_Error( 'wpem_bad_target', '移動先が不正です。', array( 'status' => 400 ) );
		}
		if ( ! $target && 'inside' !== $position ) {
			return new \WP_Error( 'wpem_bad_target', '移動先が不正です。', array( 'status' => 400 ) );
		}
		if ( $target === $post->ID ) {
			return new \WP_Error( 'wpem_cycle', '自分自身の位置には移動できません。', array( 'status' => 400 ) );
		}
		$parent = 'inside' === $position ? $target : (int) $target_post->post_parent;
		$obj = get_post_type_object( $post->post_type );
		if ( ! $obj->hierarchical ) {
			return new \WP_Error( 'wpem_not_hierarchical', 'この投稿タイプは階層を持ちません。', array( 'status' => 400 ) );
		}
		if ( $parent ) {
			$parent_post = get_post( $parent );
			if ( ! $parent_post || $parent_post->post_type !== $post->post_type ) {
				return new \WP_Error( 'wpem_bad_parent', '移動先が不正です。', array( 'status' => 400 ) );
			}
			if ( $parent === $post->ID || in_array( $post->ID, array_map( 'intval', get_post_ancestors( $parent_post ) ), true ) ) {
				return new \WP_Error( 'wpem_cycle', '自分自身または子孫の下には移動できません。', array( 'status' => 400 ) );
			}
		}

		$siblings = get_posts( array(
			'post_type'        => $post->post_type,
			'post_parent'      => $parent,
			'post_status'      => array( 'publish', 'future', 'draft', 'pending', 'private', 'trash' ),
			'posts_per_page'   => -1,
			'orderby'          => array( 'menu_order' => 'ASC', 'title' => 'ASC' ),
			'exclude'          => array( $post->ID ),
			'suppress_filters' => false,
		) );
		$ids = array_map( 'intval', wp_list_pluck( $siblings, 'ID' ) );
		if ( 'inside' === $position ) {
			$ids[] = $post->ID;
		} else {
			$at = array_search( $target, $ids, true );
			$at = false === $at ? count( $ids ) : ( 'after' === $position ? $at + 1 : $at );
			array_splice( $ids, $at, 0, array( $post->ID ) );
		}

		$changed = array();
		foreach ( $ids as $order => $id ) {
			$p = ( $id === $post->ID ) ? $post : get_post( $id );
			$needs_parent = ( $id === $post->ID && (int) $post->post_parent !== $parent );
			if ( (int) $p->menu_order === $order && ! $needs_parent ) {
				continue;
			}
			if ( ! current_user_can( 'edit_post', $id ) ) {
				return new \WP_Error( 'wpem_forbidden', sprintf( '「%s」を編集する権限がないため並び替えできません。', get_the_title( $id ) ), array( 'status' => 403 ) );
			}
			$changed[ $id ] = array(
				'ID'         => $id,
				'menu_order' => $order,
			);
			if ( $needs_parent ) {
				$changed[ $id ]['post_parent'] = $parent;
			}
		}
		foreach ( $changed as $data ) {
			$r = wp_update_post( wp_slash( $data ), true );
			if ( is_wp_error( $r ) ) {
				return $r;
			}
		}
		return rest_ensure_response( array(
			'moved'   => $post->ID,
			'parent'  => $parent,
			'changed' => array_keys( $changed ),
			'node'    => self::node( get_post( $post->ID ) ),
		) );
	}

	/**
	 * 複製（下書きとして作成）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function duplicate( $req ) {
		$src = get_post( (int) $req['id'] );
		$new = self::copy_post( $src, (int) $src->post_parent, $src->post_title . '（コピー）', (int) $src->menu_order + 1 );
		if ( is_wp_error( $new ) ) {
			return $new;
		}
		if ( $req['children'] ) {
			self::copy_children( $src->ID, $new );
		}
		return rest_ensure_response( array( 'id' => $new, 'node' => self::node( get_post( $new ) ) ) );
	}

	/**
	 * 子を再帰的に複製する。
	 *
	 * @param int $src_parent 複製元の親。
	 * @param int $new_parent 複製先の親。
	 */
	private static function copy_children( $src_parent, $new_parent ) {
		$children = get_children( array(
			'post_parent' => $src_parent,
			'post_type'   => get_post_type( $src_parent ),
			'post_status' => array( 'publish', 'future', 'draft', 'pending', 'private' ),
		) );
		foreach ( $children as $child ) {
			if ( ! current_user_can( 'edit_post', $child->ID ) ) {
				continue;
			}
			$id = self::copy_post( $child, $new_parent, $child->post_title, (int) $child->menu_order );
			if ( ! is_wp_error( $id ) ) {
				self::copy_children( $child->ID, $id );
			}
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
		$skip = array( '_edit_lock', '_edit_last', '_wp_old_slug', '_wp_old_date', '_wp_trash_meta_status', '_wp_trash_meta_time', '_wp_desired_post_slug' );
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
			if ( ! is_wp_error( $terms ) && $terms ) {
				wp_set_object_terms( $new, $terms, $tax );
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
		if ( ! $post || 'trash' !== $post->post_status ) {
			return new \WP_Error( 'wpem_not_trashed', 'ゴミ箱にありません。', array( 'status' => 400 ) );
		}
		// WordPress 5.6 以降は既定で下書きに戻るため、ゴミ箱に入れる前の状態へ戻す。
		$restore_previous = function ( $new_status, $post_id, $previous_status ) {
			return $previous_status ? $previous_status : $new_status;
		};
		add_filter( 'wp_untrash_post_status', $restore_previous, 10, 3 );
		$r = wp_untrash_post( $post->ID );
		remove_filter( 'wp_untrash_post_status', $restore_previous, 10 );
		if ( ! $r ) {
			return new \WP_Error( 'wpem_untrash_failed', '復元に失敗しました。', array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'node' => self::node( get_post( $post->ID ) ) ) );
	}

	/**
	 * ゴミ箱を空にする（削除権限のあるものだけ）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function empty_trash( $req ) {
		$ids     = get_posts( array(
			'post_type'      => (string) $req['post_type'],
			'post_status'    => 'trash',
			'posts_per_page' => 500,
			'fields'         => 'ids',
		) );
		$deleted = 0;
		$skipped = 0;
		foreach ( $ids as $id ) {
			if ( current_user_can( 'delete_post', $id ) && wp_delete_post( $id, true ) ) {
				++$deleted;
			} else {
				++$skipped;
			}
		}
		return rest_ensure_response( array( 'deleted' => $deleted, 'skipped' => $skipped ) );
	}

	/**
	 * タイトル・ID 検索（ツリーの検索ボックス用）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function search( $req ) {
		$q     = trim( (string) $req['q'] );
		$types = array();
		foreach ( get_post_types( array( 'show_ui' => true ), 'objects' ) as $name => $obj ) {
			if ( Mode::is_supported_post_type( $name ) && current_user_can( $obj->cap->edit_posts ) ) {
				$types[] = $name;
			}
		}
		$args = array(
			'post_type'        => $types,
			'post_status'      => self::statuses( true ),
			'posts_per_page'   => 30,
			'suppress_filters' => false,
		);
		if ( ctype_digit( $q ) ) {
			$args['post__in'] = array( (int) $q );
		} else {
			$args['s'] = $q;
		}
		$out = array();
		foreach ( get_posts( $args ) as $p ) {
			if ( current_user_can( 'edit_post', $p->ID ) ) {
				$out[] = self::node( $p );
			}
		}
		return rest_ensure_response( $out );
	}
}
