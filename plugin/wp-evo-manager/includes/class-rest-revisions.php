<?php
/**
 * リビジョン用 REST API（/wpem/v1/revisions）。
 *
 * リビジョンの保存は WordPress 本体が行う（当画面から REST で保存した場合も同じ）。
 * ここでは編集画面の「リビジョン」タブ向けに、一覧（作成者名・自動保存かどうか・文字数つき）と、
 * コア REST API にない「リビジョンへ戻す」を提供する。比較は WordPress 標準の比較画面（revision.php）を使う。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * リビジョン API。
 */
class Rest_Revisions {

	const NS = Rest_Util::NS;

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
		register_rest_route( self::NS, '/revisions', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'index' ),
			'permission_callback' => function ( $req ) {
				return Rest_Util::post_permission( (int) $req['post'] );
			},
			'args'                => array(
				'post' => array( 'type' => 'integer', 'required' => true, 'minimum' => 1 ),
			),
		) );

		register_rest_route( self::NS, '/revisions/restore', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'restore' ),
			'permission_callback' => function ( $req ) {
				$rev_id = (int) $req['id']; // wp_get_post_revision() は参照渡しのため変数で渡す
				$rev    = wp_get_post_revision( $rev_id );
				// リビジョンでない ID・親のないリビジョンは 404。権限は親の投稿で確かめる
				return Rest_Util::post_permission( $rev ? (int) $rev->post_parent : null );
			},
			'args'                => array(
				'id' => array( 'type' => 'integer', 'required' => true, 'minimum' => 1 ),
			),
		) );
	}

	/**
	 * 本文の文字数（タグを除く）。
	 *
	 * @param string $content 本文。
	 */
	private static function length( $content ) {
		return mb_strlen( trim( preg_replace( '/\s+/u', ' ', wp_strip_all_tags( (string) $content ) ) ) );
	}

	/**
	 * リビジョン一覧（新しい順）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function index( $req ) {
		$post = get_post( (int) $req['post'] ); // ないときは permission_callback が 404 にしている
		if ( ! post_type_supports( $post->post_type, 'revisions' ) ) {
			return rest_ensure_response( array( 'supported' => false, 'revisions' => array() ) );
		}

		$current   = self::length( $post->post_content );
		$out       = array();
		$latest    = true;
		$revisions = wp_get_post_revisions( $post->ID, array( 'order' => 'DESC', 'orderby' => 'date ID' ) );
		// 比較の相手にする「現在の内容」のリビジョン（最新の、自動保存でないもの）
		$current_rev = 0;
		foreach ( $revisions as $r ) {
			if ( ! wp_is_post_autosave( $r ) ) {
				$current_rev = $r->ID;
				break;
			}
		}
		foreach ( $revisions as $rev ) {
			$autosave = (bool) wp_is_post_autosave( $rev );
			// WordPress は保存のたびに現在の内容と同じリビジョンを作るため、最新のリビジョン（自動保存以外）は現在の内容
			$is_current = ! $autosave && $latest
				&& $rev->post_content === $post->post_content && $rev->post_title === $post->post_title && $rev->post_excerpt === $post->post_excerpt;
			if ( ! $autosave ) {
				$latest = false;
			}
			$out[] = array(
				'id'          => $rev->ID,
				'date'        => mysql_to_rfc3339( $rev->post_modified ),
				'author'      => get_the_author_meta( 'display_name', $rev->post_author ),
				'title'       => $rev->post_title,
				'autosave'    => $autosave,
				'current'     => $is_current,
				'length'      => self::length( $rev->post_content ),
				// 比較は「このリビジョン → 現在の内容」。現在の内容そのものは「ひとつ前 → 現在」。
				// wpem_embed=compact はモーダル用の表示（見出し・通知を隠す。class-mode.php の print_embed_support）
				'compare_url' => ( $current_rev && $rev->ID !== $current_rev )
					? admin_url( 'revision.php?from=' . $rev->ID . '&to=' . $current_rev . '&wpem_embed=compact' )
					: admin_url( 'revision.php?revision=' . $rev->ID . '&wpem_embed=compact' ),
			);
		}

		return rest_ensure_response( array(
			'supported'      => true,
			'current_length' => $current,
			// 保存するリビジョンの上限（wp_revisions_to_keep: -1 は無制限、0 は保存しない）
			'keep'           => wp_revisions_to_keep( $post ),
			'revisions'      => $out,
		) );
	}

	/**
	 * リビジョンの内容に戻す（WordPress 標準の比較画面の「このリビジョンを復元」と同じ処理）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function restore( $req ) {
		$rev_id = (int) $req['id']; // wp_get_post_revision() は参照渡しのため変数で渡す
		$rev    = wp_get_post_revision( $rev_id );
		$parent = (int) $rev->post_parent;
		// ほかのユーザーが編集中（編集ロック）なら戻さない（その人の保存と食い違う。includes/class-edit-lock.php）
		$locked_by = Edit_Lock::locked_by( $parent );
		if ( $locked_by ) {
			/* translators: %s: user display name */
			return new \WP_Error( 'wpem_locked', sprintf( __( '%s is currently editing it.', 'wp-evo-manager' ), $locked_by['name'] ), array( 'status' => 409 ) );
		}
		if ( wp_is_post_autosave( $rev ) ) {
			// 自動保存は wp_restore_post_revision() の対象外のため、内容を書き戻す
			$r = wp_update_post( wp_slash( array(
				'ID'           => $parent,
				'post_title'   => $rev->post_title,
				'post_content' => $rev->post_content,
				'post_excerpt' => $rev->post_excerpt,
			) ), true );
		} else {
			$r = wp_restore_post_revision( $rev->ID );
		}
		if ( ! $r || is_wp_error( $r ) ) {
			return is_wp_error( $r ) ? $r : new \WP_Error( 'wpem_restore_failed', __( 'Could not restore the revision.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'post' => $parent, 'restored' => $rev->ID ) );
	}
}
