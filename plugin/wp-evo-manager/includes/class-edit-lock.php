<?php
/**
 * 編集ロック（同時編集の保護）の REST API（/wpem/v1/lock）。
 *
 * WordPress 標準の編集ロック（投稿メタ _edit_lock。wp_check_post_lock() / wp_set_post_lock()）をそのまま使うので、
 * 標準の編集画面・ブロックエディタとの間でも効く。標準は heartbeat でロックを更新するが、Evo の編集画面は
 * このエンドポイントを定期的に呼ぶ（assets/src/lib/edit-lock.js）。
 *
 *   GET    /lock/{id}         いまのロックの持ち主（自分以外）を返す。ロックはしない
 *   POST   /lock/{id}         ロックを取る・更新する。ほかのユーザーが持っていれば取らずに持ち主を返す（take: true なら引き継ぐ）
 *   DELETE /lock/{id}         自分のロックを外す（標準の wp_ajax_wp_remove_post_lock と同じく、期限切れの時刻にする）
 *   GET    /locks?ids=1,2,3   ほかのユーザーがロックしているものだけを返す。ツリー・一覧の操作の前の確認と、
 *                             ツリー・一覧の「編集中」の印（表示中の ID を定期的に確かめる。lib/edit-lock.js の useLockMarks）に使う
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 編集ロック API。
 */
class Edit_Lock {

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
		$can_edit = function ( $req ) {
			return Rest_Util::post_permission( (int) $req['id'] );
		};
		register_rest_route( self::NS, '/lock/(?P<id>\d+)', array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'status' ),
				'permission_callback' => $can_edit,
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'acquire' ),
				'permission_callback' => $can_edit,
				'args'                => array(
					'take' => array( 'type' => 'boolean', 'default' => false ),
				),
			),
			array(
				'methods'             => 'DELETE',
				'callback'            => array( __CLASS__, 'release' ),
				'permission_callback' => $can_edit,
			),
		) );

		register_rest_route( self::NS, '/locks', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'locks' ),
			'permission_callback' => function () {
				return is_user_logged_in();
			},
			'args'                => array(
				'ids' => array(
					'type'     => 'array',
					'items'    => array( 'type' => 'integer' ),
					'required' => true,
					'maxItems' => 500,
				),
			),
		) );
	}

	/**
	 * ロックの有効時間（秒）。標準と同じフィルター wp_check_post_lock_window（既定 150 秒）。
	 */
	public static function window() {
		/** This filter is documented in wp-admin/includes/ajax-actions.php */
		return max( 10, (int) apply_filters( 'wp_check_post_lock_window', 150 ) ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準の編集ロックと同じ値を使う）
	}

	/**
	 * 画面がロックを更新する間隔（秒）。有効時間の 4 割（既定 60 秒。標準の heartbeat の既定の間隔と同じ）。
	 * 画面が隠れている間にブラウザーがタイマーを間引いても（1 分に 1 回まで）、有効時間の中で更新が届くように。
	 */
	public static function interval() {
		return max( 5, min( 60, (int) floor( self::window() * 0.4 ) ) );
	}

	/**
	 * 操作のない状態がこの秒数続いたら、編集画面はロックの更新をやめて外す（0 なら外さない）。
	 * 標準は heartbeat が 60 分操作のない状態で止まり、ロックが切れる（wp-includes/js/heartbeat.js）。それに合わせて既定は 60 分。
	 * フィルター wpem_edit_lock_idle で変えられる。
	 */
	public static function idle() {
		/**
		 * 編集画面が、操作のない状態が続いたときに編集ロックを外すまでの秒数。0 で外さない。
		 *
		 * @param int $seconds 秒数（既定 3600）。
		 */
		$seconds = (int) apply_filters( 'wpem_edit_lock_idle', HOUR_IN_SECONDS );
		return $seconds > 0 ? max( 10, $seconds ) : 0;
	}

	/**
	 * wp_check_post_lock() / wp_set_post_lock() は wp-admin/includes/post.php にあり、REST の要求では読み込まれていない。
	 */
	private static function load_post_functions() {
		if ( ! function_exists( 'wp_check_post_lock' ) ) {
			require_once ABSPATH . 'wp-admin/includes/post.php';
		}
	}

	/**
	 * ほかのユーザーがロックしていれば、そのユーザーの表示用の情報。していなければ null。
	 *
	 * @param int $post_id 投稿 ID。
	 * @return array|null
	 */
	public static function locked_by( $post_id ) {
		self::load_post_functions();
		$user_id = wp_check_post_lock( $post_id );
		$user    = $user_id ? get_userdata( $user_id ) : false;
		if ( ! $user ) {
			return null;
		}
		$info = array(
			'id'   => (int) $user->ID,
			'name' => $user->display_name,
		);
		if ( get_option( 'show_avatars' ) ) {
			$info['avatar'] = get_avatar_url( $user->ID, array( 'size' => 64 ) );
		}
		return $info;
	}

	/**
	 * 引き継ぎを許すか（標準の「引き継ぐ」ボタンと同じフィルター override_post_lock）。
	 *
	 * @param \WP_Post $post 投稿。
	 * @param array    $by   ロックしているユーザー（locked_by() の戻り値）。
	 */
	private static function can_take_over( $post, $by ) {
		/** This filter is documented in wp-admin/includes/post.php */
		return (bool) apply_filters( 'override_post_lock', true, $post, get_userdata( $by['id'] ) ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準の編集ロックと同じ判断にする）
	}

	/**
	 * 応答の共通部分。
	 *
	 * @param \WP_Post   $post 投稿。
	 * @param bool       $held 自分がロックを持っているか。
	 * @param array|null $by   ほかのユーザーがロックしていれば、そのユーザー。
	 */
	private static function response( $post, $held, $by ) {
		return rest_ensure_response( array(
			'held'          => $held,
			'locked_by'     => $by,
			'can_take_over' => $by ? self::can_take_over( $post, $by ) : true,
			'interval'      => self::interval(),
			'idle'          => self::idle(),
		) );
	}

	/**
	 * ロックの状態（ロックはしない）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function status( $req ) {
		$post = get_post( (int) $req['id'] ); // ないときは permission_callback が 404 にしている
		return self::response( $post, false, self::locked_by( $post->ID ) );
	}

	/**
	 * ロックを取る・更新する。ほかのユーザーが持っていれば、take のときだけ引き継ぐ。
	 * 編集中の更新で held: false が返ったら、ほかのユーザーに引き継がれている（標準の wp_refresh_post_lock と同じ判定）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function acquire( $req ) {
		$post = get_post( (int) $req['id'] ); // ないときは permission_callback が 404 にしている
		// ゴミ箱の中は編集できない（標準の編集画面も開けない）ので、ロックしない
		if ( 'trash' === $post->post_status ) {
			return self::response( $post, false, null );
		}
		self::load_post_functions();
		$by = self::locked_by( $post->ID );
		if ( $by && ! ( $req['take'] && self::can_take_over( $post, $by ) ) ) {
			return self::response( $post, false, $by );
		}
		if ( ! wp_set_post_lock( $post->ID ) ) {
			return new \WP_Error( 'wpem_lock_failed', __( 'Could not lock the content for editing.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		return self::response( $post, true, null );
	}

	/**
	 * 自分のロックを外す。ほかのユーザーのロックには触れない。
	 * 標準（wp_ajax_wp_remove_post_lock）と同じく、消さずに「有効時間を 5 秒残した過去の時刻」にする。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function release( $req ) {
		$post  = get_post( (int) $req['id'] ); // ないときは permission_callback が 404 にしている
		$lock  = (string) get_post_meta( $post->ID, '_edit_lock', true );
		$parts = array_map( 'absint', explode( ':', $lock ) );
		$user  = isset( $parts[1] ) ? $parts[1] : 0;
		if ( ! $lock || get_current_user_id() !== $user ) {
			return rest_ensure_response( array( 'released' => false ) );
		}
		$new_lock = ( time() - self::window() + 5 ) . ':' . $user;
		update_post_meta( $post->ID, '_edit_lock', $new_lock, $lock );
		return rest_ensure_response( array( 'released' => true ) );
	}

	/**
	 * ほかのユーザーがロックしているもの（編集できるものだけを調べる）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function locks( $req ) {
		$out = array();
		$ids = array_values( array_filter( array_unique( array_map( 'intval', (array) $req['ids'] ) ) ) );
		// 表示中の分（最大 500 件）をまとめて調べるので、投稿とメタ（_edit_lock）を先にまとめて読み込んでおく（1 件ずつ問い合わせない）
		if ( $ids ) {
			_prime_post_caches( $ids, false, true );
		}
		foreach ( $ids as $id ) {
			if ( $id <= 0 || ! current_user_can( 'edit_post', $id ) ) {
				continue;
			}
			$by = self::locked_by( $id );
			if ( $by ) {
				$out[ (string) $id ] = $by;
			}
		}
		return rest_ensure_response( array(
			'locks'    => (object) $out,
			// 印を確かめ直す間隔（秒）。編集画面がロックを更新する間隔と同じ
			'interval' => self::interval(),
		) );
	}
}
