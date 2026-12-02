<?php
/**
 * サイトの停止（MODX の「サイトの状態: オフライン」にあたる）。
 *
 * 停止中は、公開サイトを見られる人（既定: edit_posts を持つユーザー）以外には、HTTP 503 と
 * Retry-After を付けて、選んだ固定ページかメッセージを返す。
 *
 * 止めないもの: wp-admin・wp-login.php・admin-ajax.php・wp-cron.php・XML-RPC（どれも公開ページの
 * 表示の経路を通らない）、robots.txt、favicon。フィード・サイトマップ・REST API は 503 にする。
 * wp-config.php の WPEM_DISABLE でプラグインの機能を止めると、この停止も解除される（緊急時の戻し方）。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * サイトの停止。
 */
class Maintenance {

	const OPTION_STATUS  = 'wpem_site_status';
	const OPTION_MODE    = 'wpem_offline_mode';
	const OPTION_PAGE    = 'wpem_offline_page';
	const OPTION_MESSAGE = 'wpem_offline_message';
	const OPTION_ROLES   = 'wpem_offline_roles';

	const RETRY_AFTER = 3600;
	const REST_ERROR  = 'wpem_site_offline';

	/**
	 * 今回の要求で、停止中のページとして固定ページを出しているか（その ID）。
	 *
	 * @var int
	 */
	private static $serving_page = 0;

	/**
	 * フック登録。
	 */
	public static function init() {
		add_action( 'admin_bar_menu', array( __CLASS__, 'admin_bar_node' ), 110 );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'admin_bar_style' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'admin_bar_style' ) );

		if ( ! self::is_offline() ) {
			return;
		}
		add_filter( 'request', array( __CLASS__, 'filter_request' ), 0 );
		add_action( 'parse_request', array( __CLASS__, 'block_feed' ), 0 );
		add_action( 'template_redirect', array( __CLASS__, 'template_redirect' ), 0 );
		add_filter( 'rest_authentication_errors', array( __CLASS__, 'rest_authentication_errors' ), 200 );
		add_filter( 'rest_post_dispatch', array( __CLASS__, 'rest_post_dispatch' ), 10, 1 );
	}

	/**
	 * サイトを停止中か。
	 */
	public static function is_offline() {
		return 'offline' === get_option( self::OPTION_STATUS, 'online' );
	}

	/**
	 * 停止中でもサイトを見られる権限グループ（空なら既定: edit_posts を持つユーザー）。
	 *
	 * @return string[]
	 */
	public static function allowed_roles() {
		$roles = array_filter( array_map( 'sanitize_key', explode( ',', (string) get_option( self::OPTION_ROLES, '' ) ) ) );
		return array_values( array_filter( $roles, 'get_role' ) );
	}

	/**
	 * 現在のユーザーが、停止中でもサイトを見られるか。
	 * 権限グループを選んでいなければ edit_posts を持つユーザー。選んでいれば、その権限グループのユーザーと管理者
	 * （設定を変えられる人が自分を締め出さないよう、manage_options を持つユーザーは常に見られる）。
	 */
	public static function user_can_bypass() {
		$can = false;
		if ( is_user_logged_in() ) {
			$roles = self::allowed_roles();
			if ( current_user_can( 'manage_options' ) ) {
				$can = true;
			} elseif ( ! $roles ) {
				$can = current_user_can( 'edit_posts' );
			} else {
				$can = (bool) array_intersect( $roles, (array) wp_get_current_user()->roles );
			}
		}
		/**
		 * 停止中でもサイトを見られるかを変える。
		 *
		 * @param bool $can 見られるか。
		 */
		return (bool) apply_filters( 'wpem_offline_can_bypass', $can );
	}

	/**
	 * 現在の要求を止めるか。
	 */
	public static function is_blocked() {
		return self::is_offline() && ! self::user_can_bypass();
	}

	/**
	 * 停止中に出す固定ページの ID。「ページを表示」を選んでいて、公開中・パスワードなしのページのときだけ。それ以外は 0（メッセージを出す）。
	 */
	public static function offline_page_id() {
		if ( 'page' !== get_option( self::OPTION_MODE, 'message' ) ) {
			return 0;
		}
		$id = (int) get_option( self::OPTION_PAGE, 0 );
		return $id && self::is_valid_page( $id ) ? $id : 0;
	}

	/**
	 * 停止中のページとして使えるか（公開中・パスワードなしの固定ページ）。
	 * 投稿ページ（設定 > 表示の「投稿ページ」）は、WordPress が投稿の一覧として表示する（is_page にならない）ので使えない。
	 *
	 * @param int $id 投稿 ID。
	 */
	public static function is_valid_page( $id ) {
		$post = get_post( $id );
		if ( ! $post || 'page' !== $post->post_type || 'publish' !== $post->post_status || '' !== $post->post_password ) {
			return false;
		}
		return ! ( 'page' === get_option( 'show_on_front' ) && (int) get_option( 'page_for_posts' ) === (int) $post->ID );
	}

	/**
	 * 停止中のメッセージ（未入力なら既定の文）。
	 */
	public static function message() {
		$message = trim( (string) get_option( self::OPTION_MESSAGE, '' ) );
		return '' !== $message ? $message : __( 'The site is under maintenance. Please check back soon.', 'wp-evo-manager' );
	}

	/**
	 * 停止中のページを出す場合、どの URL への要求も、選んだ固定ページへの要求として扱う。
	 * こうするとテーマ（ブロックテーマも含む）が通常どおりそのページを描画する。
	 * フィード・サイトマップ・robots.txt・REST などはそのままにして、template_redirect で扱う。
	 *
	 * @param array $vars クエリ変数。
	 */
	public static function filter_request( $vars ) {
		if ( is_admin() || ! is_array( $vars ) ) {
			return $vars;
		}
		foreach ( array( 'rest_route', 'feed', 'sitemap', 'sitemap-stylesheet', 'robots', 'favicon', 'embed', 'tb' ) as $key ) {
			if ( ! empty( $vars[ $key ] ) ) {
				return $vars;
			}
		}
		$page = self::offline_page_id();
		if ( ! $page || ! self::is_blocked() ) {
			return $vars;
		}
		self::$serving_page = $page;
		return array( 'page_id' => $page );
	}

	/**
	 * 公開サイトの表示を止める。
	 */
	public static function template_redirect() {
		// robots.txt と favicon は止めない
		if ( is_robots() || is_favicon() || ! self::is_blocked() ) {
			return;
		}
		if ( ! headers_sent() ) {
			header( 'Retry-After: ' . self::RETRY_AFTER );
		}
		if ( self::$serving_page && is_page( self::$serving_page ) && ! is_feed() ) {
			// 選んだ固定ページをテーマで描画する。状態だけ 503 にし、ページの本来の URL への転送はしない
			remove_action( 'template_redirect', 'redirect_canonical' );
			status_header( 503 );
			nocache_headers();
			return;
		}
		// メッセージだけの最小の HTML（フィードなどの XML・JSON の要求には、wp_die() がその形式で返す）
		// XML・JSON の応答には HTML を入れず、文だけを渡す
		self::die_offline( is_feed() || wp_is_json_request() || wp_is_xml_request() );
	}

	/**
	 * フィードの要求は、ここ（parse_request）で止める。
	 * WordPress はフィードの要求に If-Modified-Since・If-None-Match が付いていると、template_redirect より前の
	 * WP::send_headers() で 304 を返して終えるため、そこまで待つと 503 にならない。
	 *
	 * @param \WP $wp 要求。
	 */
	public static function block_feed( $wp ) {
		if ( is_admin() || empty( $wp->query_vars['feed'] ) || ! self::is_blocked() ) {
			return;
		}
		if ( ! headers_sent() ) {
			header( 'Retry-After: ' . self::RETRY_AFTER );
		}
		self::die_offline( true );
	}

	/**
	 * 停止中のメッセージを 503 で返して終える。
	 *
	 * @param bool $plain HTML を入れず、文だけにするか（XML・JSON の応答）。
	 */
	private static function die_offline( $plain ) {
		$name = get_bloginfo( 'name' );
		wp_die(
			$plain ? esc_html( self::message() ) : '<h1>' . esc_html( $name ) . '</h1><p>' . nl2br( esc_html( self::message() ) ) . '</p>',
			esc_html( $name ),
			array( 'response' => 503 )
		);
	}

	/**
	 * REST API も、サイトを見られない人には 503 を返す（停止中に内容を読めないように）。
	 * ログイン中で見られる人と、管理画面を使える人（Evo 管理画面・ブロックエディタなど）はそのまま。
	 * 見られる権限グループを選んでいても、それ以外の編集者などの管理画面の作業は止めない（各エンドポイントの権限の確認はそのまま効く）。
	 *
	 * @param \WP_Error|null|true $result これまでの判定。
	 */
	public static function rest_authentication_errors( $result ) {
		if ( is_wp_error( $result ) || ! self::is_blocked() ) {
			return $result;
		}
		if ( is_user_logged_in() && current_user_can( Mode::MIN_CAPABILITY ) ) {
			return $result;
		}
		/**
		 * 停止中に、サイトを見られない人の REST API の要求を止めるか（外部からの通知を受ける必要がある場合は false に）。
		 *
		 * @param bool $block 止めるか。
		 */
		if ( ! apply_filters( 'wpem_offline_block_rest', true ) ) {
			return $result;
		}
		return new \WP_Error( self::REST_ERROR, self::message(), array( 'status' => 503 ) );
	}

	/**
	 * REST の 503 に Retry-After を付ける。
	 *
	 * @param \WP_HTTP_Response $response 応答。
	 */
	public static function rest_post_dispatch( $response ) {
		if ( $response instanceof \WP_HTTP_Response && 503 === $response->get_status() ) {
			$data = $response->get_data();
			if ( is_array( $data ) && isset( $data['code'] ) && self::REST_ERROR === $data['code'] ) {
				$response->header( 'Retry-After', (string) self::RETRY_AFTER );
			}
		}
		return $response;
	}

	/**
	 * 管理バーに「サイト停止中」を出す（公開ページと標準の管理画面）。
	 *
	 * @param \WP_Admin_Bar $bar 管理バー。
	 */
	public static function admin_bar_node( $bar ) {
		if ( ! self::is_offline() || ! self::user_can_bypass() ) {
			return;
		}
		$bar->add_node( array(
			'id'    => 'wpem-site-offline',
			'title' => esc_html__( 'Site offline', 'wp-evo-manager' ),
			'href'  => current_user_can( 'manage_options' ) ? Mode::manager_url( 'settings/manager' ) : false,
			'meta'  => array( 'title' => __( 'Visitors see the maintenance page (HTTP 503).', 'wp-evo-manager' ) ),
		) );
	}

	/**
	 * 管理バーの「サイト停止中」を赤くする。
	 */
	public static function admin_bar_style() {
		if ( ! self::is_offline() || ! is_admin_bar_showing() ) {
			return;
		}
		wp_add_inline_style( 'admin-bar', '#wpadminbar #wp-admin-bar-wpem-site-offline>.ab-item{background:#b32d2e;color:#fff;font-weight:600}' );
	}
}
