<?php
/**
 * ホームのカード（ダッシュボードの部品）の登録と REST API（/wpem/v1/dashboard/*）。
 *
 * サイトのコード（mu-plugin・テーマ・別のプラグイン）から、次のように部品を登録する（説明は docs/dashboard.md）。
 *
 *     add_action( 'wpem_dashboard_setup', function () {
 *         wpem_register_dashboard_widget( 'my-site-inquiries', array(
 *             'title'    => '問い合わせ',
 *             'callback' => function () {
 *                 return array( 'kpis' => array( array( 'label' => '今月', 'value' => 12, 'unit' => '件' ) ) );
 *             },
 *         ) );
 *     } );
 *
 * 部品の一覧（見出しなど）とデータは別の要求で返す。画面はカードごとに並行してデータを読み込むので、
 * 重い部品があってもほかのカードは先に出る。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * ダッシュボードの部品。
 */
class Dashboard {

	const NS = Rest_Util::NS;

	/** 列の値（main: 左・side: 右・wide: 2 列ぶん）。 */
	const COLUMNS = array( 'main', 'side', 'wide' );

	/** 返すデータの型（ブロックの種類）。 */
	const TYPES = array( 'kpis', 'bars', 'table', 'list', 'html' );

	/** 状態の印。 */
	const STATES = array( 'ok', 'warn', 'ng' );

	/** バナーの重要度。 */
	const LEVELS = array( 'info', 'warn', 'urgent' );

	/** 1 つのブロックに入れる行の上限（大きすぎる応答で画面が重くならないように）。 */
	const MAX_ROWS = 100;

	/** キャッシュ（transient）の名前の接頭辞。 */
	const TRANSIENT_PREFIX = 'wpem_dw_';

	/** キャッシュの世代（部品の ID => 数。wpem_flush_dashboard_widget_cache() で上げる）。 */
	const OPTION_CACHE_GEN = 'wpem_dashboard_cache_gen';

	/** 設定画面で決めた並びと非表示（array( 'order' => array( id ), 'hidden' => array( id ) )）。 */
	const OPTION_LAYOUT = 'wpem_dashboard_layout';

	/** 設定画面で書いたお知らせ（バナー）の一覧。 */
	const OPTION_NOTICES = 'wpem_dashboard_notices';

	/** 設定画面で書けるお知らせの数の上限。 */
	const MAX_NOTICES = 10;

	/** お知らせを見せる相手（all: ホームを開ける全員・admins: 管理者（manage_options）だけ）。 */
	const AUDIENCES = array( 'all', 'admins' );

	/** お知らせの見出し・本文の長さの上限（文字数）。 */
	const MAX_NOTICE_TITLE = 200;
	const MAX_NOTICE_TEXT  = 1000;

	/**
	 * 登録された部品（id => 引数）。
	 *
	 * @var array<string,array>
	 */
	private static $widgets = array();

	/**
	 * 部品の登録（wpem_dashboard_setup）を済ませたか。
	 *
	 * @var bool
	 */
	private static $setup = false;

	/**
	 * いま組み込みのカードのデータを検証しているか（normalize() の間だけ true）。
	 *
	 * @var bool
	 */
	private static $builtin = false;

	/**
	 * 部品を登録する（wpem_register_dashboard_widget() の本体）。同じ id を登録し直すと置き換える。
	 *
	 * @param string $id   部品の ID（英小文字・数字・-・_）。
	 * @param array  $args 引数（docs/dashboard.md）。
	 * @return bool 登録できたか。
	 */
	public static function register( $id, $args ) {
		$id = sanitize_key( (string) $id );
		if ( '' === $id || ! is_array( $args ) ) {
			_doing_it_wrong( 'wpem_register_dashboard_widget', esc_html__( 'A dashboard widget needs an ID and an array of arguments.', 'wp-evo-manager' ), '0.1.0' );
			return false;
		}
		$args = wp_parse_args( $args, array(
			'title'      => '',
			'note'       => '',
			'icon'       => '',
			'capability' => 'edit_posts',
			'column'     => 'main',
			'priority'   => 100,
			'cache'      => 0,
			'per_user'   => false,
			'callback'   => null,
			'client'     => '',
		) );
		// 画面の側で表示する部品（client）は当プラグインの組み込みだけ。ほかは callback が要る
		if ( '' === $args['client'] && ! is_callable( $args['callback'] ) ) {
			_doing_it_wrong( 'wpem_register_dashboard_widget', esc_html__( 'A dashboard widget needs a callback that returns its data.', 'wp-evo-manager' ), '0.1.0' );
			return false;
		}
		if ( ! in_array( $args['column'], self::COLUMNS, true ) ) {
			$args['column'] = 'main';
		}
		$args['priority'] = (int) $args['priority'];
		$args['cache']    = max( 0, (int) $args['cache'] );
		$args['per_user'] = (bool) $args['per_user'];
		// 同じ priority の中では、登録した順に並べる
		$args['order']      = count( self::$widgets );
		self::$widgets[ $id ] = $args;
		return true;
	}

	/**
	 * 部品の登録を取り消す（組み込みの部品を出さないときなど）。
	 *
	 * @param string $id 部品の ID。
	 */
	public static function unregister( $id ) {
		unset( self::$widgets[ sanitize_key( (string) $id ) ] );
	}

	/**
	 * 登録されたすべての部品（初回に wpem_dashboard_setup を実行する）。並びは priority の小さい順。
	 *
	 * @return array<string,array>
	 */
	public static function all() {
		if ( ! self::$setup ) {
			self::$setup = true;
			self::register_builtin();
			/**
			 * ホームの部品を登録する。wpem_register_dashboard_widget() はこの中で呼ぶ。
			 */
			do_action( 'wpem_dashboard_setup' );
		}
		$widgets = self::$widgets;
		uasort( $widgets, function ( $a, $b ) {
			return $a['priority'] === $b['priority'] ? $a['order'] - $b['order'] : $a['priority'] - $b['priority'];
		} );
		return $widgets;
	}

	/**
	 * 設定画面で決めた並びと非表示（オプション LAYOUT_OPTION）。登録されていない ID は捨て、重なりは除く。
	 *
	 * @return array{order: string[], hidden: string[]}
	 */
	public static function layout() {
		$raw = get_option( self::OPTION_LAYOUT, array() );
		return self::sanitize_layout( is_array( $raw ) ? $raw : array() );
	}

	/**
	 * 部品の ID の一覧（文字列）。数字だけの ID（'123'）は PHP の配列のキーでは整数になるので、文字列に戻す
	 * （並び・非表示の ID は文字列で持ち、厳密に比べるため）。
	 *
	 * @param array<string,array> $widgets 部品（id => 引数）。
	 * @return string[]
	 */
	private static function ids( $widgets ) {
		return array_map( 'strval', array_keys( $widgets ) );
	}

	/**
	 * 並びと非表示を検証する: 登録されている部品の ID（文字列）だけを、重なりを除いて残す。
	 *
	 * @param array $input array( 'order' => …, 'hidden' => … )。
	 * @return array{order: string[], hidden: string[]}
	 */
	private static function sanitize_layout( $input ) {
		$ids   = self::ids( self::all() );
		$clean = function ( $list ) use ( $ids ) {
			$out = array();
			foreach ( is_array( $list ) ? $list : array() as $id ) {
				if ( is_string( $id ) && in_array( $id, $ids, true ) && ! in_array( $id, $out, true ) ) {
					$out[] = $id;
				}
			}
			return $out;
		};
		return array(
			'order'  => $clean( $input['order'] ?? array() ),
			'hidden' => $clean( $input['hidden'] ?? array() ),
		);
	}

	/**
	 * 設定の並びを当てた部品の一覧（id => 引数。引数に hidden を足す）。非表示のものも含む。
	 *
	 * 設定に保存された順に並べ、保存されていない部品（あとから登録されたもの）は、priority の順で 1 つ前に来る部品の
	 * すぐ後ろに入れる（いちばん前のものは先頭）。保存した並びを崩さずに、priority で決めた近くに出すため。
	 *
	 * @return array<string,array>
	 */
	public static function ordered() {
		$all    = self::all();
		$layout = self::layout();
		$ids    = $layout['order'];
		$prev   = null;
		foreach ( self::ids( $all ) as $id ) {
			if ( ! in_array( $id, $ids, true ) ) {
				$pos = null === $prev ? 0 : (int) array_search( $prev, $ids, true ) + 1;
				array_splice( $ids, $pos, 0, array( $id ) );
			}
			$prev = $id;
		}
		$out = array();
		foreach ( $ids as $id ) {
			$out[ $id ]           = $all[ $id ];
			$out[ $id ]['hidden'] = in_array( $id, $layout['hidden'], true );
		}
		return $out;
	}

	/**
	 * いまのユーザーに見せる部品か。
	 *
	 * @param array $w 部品の引数。
	 */
	private static function can_view( $w ) {
		$cap = $w['capability'];
		try {
			if ( is_callable( $cap ) && ! is_string( $cap ) ) {
				return (bool) call_user_func( $cap );
			}
			return is_string( $cap ) && '' !== $cap && current_user_can( $cap );
		} catch ( \Throwable $e ) {
			return false;
		}
	}

	/**
	 * 組み込みの部品。これまでホームに直接書いていたもの（client）は、画面の側が GET /wpem/v1/dashboard（と /log/recent）を
	 * 読み、client の名前ごとに表示する。登録しておくのは、一覧に並べて表示・非表示や並びを変えられるようにするため。
	 * いつものフォルダ・エラーの記録は、サイトのコードのカードと同じく callback でデータを作る（Dashboard_Cards）。
	 */
	private static function register_builtin() {
		$builtin = array(
			'recent'    => array( 'title' => __( 'Recently edited content', 'wp-evo-manager' ), 'icon' => 'backup', 'column' => 'wide', 'priority' => 10 ),
			'my-recent' => array( 'title' => __( 'Recently edited by you', 'wp-evo-manager' ), 'icon' => 'admin-users', 'column' => 'main', 'priority' => 20 ),
			'schedule'  => array( 'title' => __( 'Site schedule (scheduled publishing and unpublishing)', 'wp-evo-manager' ), 'icon' => 'clock', 'column' => 'side', 'priority' => 30 ),
			'drafts'    => array( 'title' => __( 'Your drafts & pending reviews', 'wp-evo-manager' ), 'icon' => 'edit', 'column' => 'main', 'priority' => 40 ),
			'counts'    => array( 'title' => __( 'Content', 'wp-evo-manager' ), 'icon' => 'chart-bar', 'column' => 'side', 'priority' => 50 ),
			'system'    => array( 'title' => __( 'System information', 'wp-evo-manager' ), 'icon' => 'info-outline', 'column' => 'main', 'priority' => 60 ),
		);
		foreach ( $builtin as $id => $args ) {
			self::register( $id, array_merge( $args, array( 'client' => $id, 'capability' => 'edit_posts' ) ) );
		}
		// サーバーでデータを作る組み込みのカード（いつものフォルダ・エラーの記録）
		Dashboard_Cards::register();
	}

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
		$logged_in = function () {
			return current_user_can( 'read' );
		};
		register_rest_route( self::NS, '/dashboard/widgets', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'rest_widgets' ),
			'permission_callback' => $logged_in,
		) );
		register_rest_route( self::NS, '/dashboard/widgets/(?P<id>[a-z0-9_-]+)', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'rest_widget' ),
			'permission_callback' => $logged_in,
			'args'                => array(
				// キャッシュを使わずに作り直す（画面の「再読み込み」用。キャッシュも書き換える）
				'refresh' => array( 'type' => 'boolean', 'default' => false ),
			),
		) );
		register_rest_route( self::NS, '/dashboard/notices', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'rest_notices' ),
			'permission_callback' => $logged_in,
		) );
		// 設定画面（設定 → Evo 管理画面 → ダッシュボード）: カードの並び・非表示と、お知らせの文面
		$admin = function () {
			return current_user_can( 'manage_options' );
		};
		register_rest_route( self::NS, '/dashboard/settings', array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'rest_get_settings' ),
				'permission_callback' => $admin,
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'rest_save_settings' ),
				'permission_callback' => $admin,
			),
		) );
	}

	/**
	 * いまのユーザーに見せる部品の一覧（見出しなどだけで、データは含めない）。設定の並びを当て、隠したものは除く。
	 */
	public static function rest_widgets() {
		$out = array();
		foreach ( self::ordered() as $id => $w ) {
			if ( $w['hidden'] || ! self::can_view( $w ) ) {
				continue;
			}
			$out[] = self::summary( $id, $w ) + array( 'client' => (string) $w['client'] );
		}
		return rest_ensure_response( array( 'widgets' => $out ) );
	}

	/**
	 * カードの見出しなど（ホームの一覧と設定画面の一覧で共通の項目）。
	 *
	 * @param string|int $id 部品の ID（数字だけの ID は配列のキーで整数になっている）。
	 * @param array      $w  部品の引数。
	 * @return array{id: string, title: string, note: string, icon: string, column: string}
	 */
	private static function summary( $id, $w ) {
		return array(
			'id'     => (string) $id,
			'title'  => wp_strip_all_tags( (string) $w['title'] ),
			'note'   => wp_strip_all_tags( (string) $w['note'] ),
			'icon'   => sanitize_key( (string) $w['icon'] ),
			'column' => $w['column'],
		);
	}

	/**
	 * 1 つの部品のデータ。callback の戻り値を検証して、ブロックの並び（blocks）にそろえて返す。
	 * blocks が空なら、画面はその部品を出さない。callback が例外を投げても、その部品のエラーとして返す（ほかの部品には影響しない）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function rest_widget( $req ) {
		$id      = sanitize_key( (string) $req['id'] );
		$widgets = self::all();
		if ( ! isset( $widgets[ $id ] ) ) {
			return new \WP_Error( 'wpem_widget_not_found', __( 'The widget was not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
		}
		$w = $widgets[ $id ];
		if ( ! self::can_view( $w ) ) {
			return new \WP_Error( 'wpem_widget_forbidden', __( 'You are not allowed to view this widget.', 'wp-evo-manager' ), array( 'status' => rest_authorization_required_code() ) );
		}
		// 設定で隠したカードは、ホームに出さないので作らない（重い集計も走らせない）
		if ( in_array( $id, self::layout()['hidden'], true ) ) {
			return new \WP_Error( 'wpem_widget_hidden', __( 'This widget is hidden in the settings.', 'wp-evo-manager' ), array( 'status' => 404 ) );
		}
		if ( '' !== $w['client'] ) {
			return new \WP_Error( 'wpem_widget_client', __( 'This widget is displayed by the admin screen itself.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}

		$key = self::cache_key( $id, $w );
		if ( $w['cache'] > 0 && ! $req['refresh'] ) {
			$hit = get_transient( $key );
			if ( is_array( $hit ) && isset( $hit['blocks'], $hit['time'] ) ) {
				return rest_ensure_response( array( 'id' => $id, 'blocks' => $hit['blocks'], 'cached' => true, 'time' => $hit['time'] ) );
			}
		}

		try {
			$raw = call_user_func( $w['callback'] );
		} catch ( \Throwable $e ) {
			// 詳しい内容（ファイルのパスなどを含むことがある）は、管理者にだけ見せる
			$message = __( 'This widget could not be loaded.', 'wp-evo-manager' );
			if ( current_user_can( 'manage_options' ) ) {
				$message .= ' ' . $e->getMessage();
			}
			return new \WP_Error( 'wpem_widget_failed', $message, array( 'status' => 500 ) );
		}
		$blocks = self::normalize( $raw, Dashboard_Cards::owns( $w['callback'] ) );
		$time   = gmdate( 'Y-m-d\TH:i:s\Z' );
		if ( $w['cache'] > 0 ) {
			set_transient( $key, array( 'blocks' => $blocks, 'time' => $time ), $w['cache'] );
		}
		return rest_ensure_response( array( 'id' => $id, 'blocks' => $blocks, 'cached' => false, 'time' => $time ) );
	}

	/**
	 * キャッシュの名前。表示の言語で中身（見出しなど）が変わるので、言語ごとにも分ける。
	 *
	 * @param string $id 部品の ID。
	 * @param array  $w  部品の引数。
	 */
	private static function cache_key( $id, $w ) {
		$user = $w['per_user'] ? get_current_user_id() : 0;
		return self::key_for( $id, $user, determine_locale() );
	}

	/**
	 * キャッシュの名前（部品の世代・ユーザー・言語から作る）。
	 * 世代（オプション CACHE_GEN_OPTION）を上げると、その部品のすべてのユーザー・言語のキャッシュが一度に使われなくなる
	 * （古いものは有効期限で消える）。
	 *
	 * @param string $id     部品の ID。
	 * @param int    $user   ユーザー（per_user でなければ 0）。
	 * @param string $locale 表示の言語。
	 */
	private static function key_for( $id, $user, $locale ) {
		$gen = (int) ( self::cache_generations()[ $id ] ?? 0 );
		return self::TRANSIENT_PREFIX . md5( $id . '|' . $gen . '|' . $user . '|' . $locale );
	}

	/**
	 * キャッシュの世代（オプション CACHE_GEN_OPTION。部品の ID => 数）。
	 *
	 * @return array<string,int>
	 */
	private static function cache_generations() {
		$gen = get_option( self::OPTION_CACHE_GEN, array() );
		return is_array( $gen ) ? $gen : array();
	}

	/**
	 * 部品のキャッシュを消す（データの元が変わったときに、サイトのコードから呼ぶ）。
	 * ユーザーを指定しなければ、すべてのユーザー・すべての言語の分を消す（世代を上げる）。
	 * per_user の部品でユーザーを指定すると、そのユーザーの分だけを、入っているすべての言語について消す。
	 *
	 * @param string   $id      部品の ID。
	 * @param int|null $user_id ユーザー（per_user の部品で、1 人の分だけを消すとき）。
	 */
	public static function flush_cache( $id, $user_id = null ) {
		$id      = sanitize_key( (string) $id );
		$widgets = self::all();
		if ( ! isset( $widgets[ $id ] ) ) {
			return;
		}
		if ( null === $user_id || ! $widgets[ $id ]['per_user'] ) {
			$gen        = self::cache_generations();
			$gen[ $id ] = (int) ( $gen[ $id ] ?? 0 ) + 1;
			update_option( self::OPTION_CACHE_GEN, $gen, true );
			return;
		}
		self::flush_user_cache( $id, $user_id );
	}

	/**
	 * per_user の部品の、1 人の分のキャッシュを（入っているすべての言語について）消す。
	 * flush_cache() と違い、部品の登録（wpem_dashboard_setup）を走らせない（投稿の保存のたびに呼ぶところから使う）。
	 *
	 * @param string $id      部品の ID（per_user で登録したもの）。
	 * @param int    $user_id ユーザー。
	 */
	public static function flush_user_cache( $id, $user_id ) {
		$user_id = (int) $user_id;
		foreach ( self::cache_locales( $user_id ) as $locale ) {
			delete_transient( self::key_for( $id, $user_id, $locale ) );
		}
	}

	/**
	 * キャッシュのある言語の候補: サイトに入っている言語と英語（既定）。ユーザーの設定と、いまの言語も念のため足す。
	 *
	 * @param int $user_id ユーザー。
	 * @return string[]
	 */
	private static function cache_locales( $user_id ) {
		return array_unique( array_merge( array( 'en_US', get_locale(), get_user_locale( $user_id ), determine_locale() ), get_available_languages() ) );
	}

	/**
	 * callback の戻り値を、ブロックの並びにそろえる。
	 * 形: array( 'kpis' => … ) のように型の名前をキーにする（キーが複数なら書いた順に並べる）か、
	 * array( 'blocks' => array( array( 'kpis' => …, 'title' => '小見出し' ), … ) )。null・空・中身のない型は捨てる。
	 *
	 * @param mixed $raw     callback の戻り値。
	 * @param bool  $builtin 組み込みのカード（Dashboard_Cards）のデータか。そのときだけ Dashboard_Plain_Text の印を受け付ける。
	 * @return array[] ブロック（type と、型ごとの中身。title は任意）。
	 */
	public static function normalize( $raw, $builtin = false ) {
		if ( ! is_array( $raw ) || ! $raw ) {
			return array();
		}
		self::$builtin = (bool) $builtin;
		try {
			return self::normalize_parts( $raw );
		} finally {
			self::$builtin = false;
		}
	}

	/**
	 * normalize() の本体。
	 *
	 * @param array $raw callback の戻り値。
	 * @return array[]
	 */
	private static function normalize_parts( $raw ) {
		$parts = isset( $raw['blocks'] ) && is_array( $raw['blocks'] ) ? array_values( $raw['blocks'] ) : array( $raw );
		$out   = array();
		foreach ( $parts as $part ) {
			if ( ! is_array( $part ) ) {
				continue;
			}
			$title = isset( $part['title'] ) && is_scalar( $part['title'] ) ? sanitize_text_field( (string) $part['title'] ) : '';
			// 返されたキーの順（書いた順）に並べる。型でないキー（title など）は飛ばす
			foreach ( $part as $type => $data ) {
				if ( ! in_array( $type, self::TYPES, true ) ) {
					continue;
				}
				$block = self::normalize_block( $type, $data );
				if ( $block ) {
					if ( '' !== $title ) {
						$block['title'] = $title;
						$title          = ''; // 小見出しは、そのまとまりの最初のブロックにだけ付ける
					}
					$out[] = $block;
				}
			}
		}
		return $out;
	}

	/**
	 * 型ごとの中身を検証する。中身がなければ null。
	 *
	 * @param string $type 型。
	 * @param mixed  $data 中身。
	 * @return array|null
	 */
	private static function normalize_block( $type, $data ) {
		return match ( $type ) {
			'html'  => self::html_block( $data ),
			'table' => self::table_block( $data ),
			default => self::items_block( $type, $data ),
		};
	}

	/**
	 * html の型: wp_kses_post() を通した HTML。
	 *
	 * @param mixed $data 中身。
	 * @return array|null
	 */
	private static function html_block( $data ) {
		$html = is_scalar( $data ) ? trim( wp_kses_post( (string) $data ) ) : '';
		return '' === $html ? null : array( 'type' => 'html', 'html' => $html );
	}

	/**
	 * table の型: 見出し（columns）と行（rows。MAX_ROWS 行まで。配列でない行は捨てる）。
	 *
	 * @param mixed $data 中身。
	 * @return array|null
	 */
	private static function table_block( $data ) {
		if ( ! is_array( $data ) || empty( $data['rows'] ) || ! is_array( $data['rows'] ) ) {
			return null;
		}
		$columns = array_map( array( __CLASS__, 'text' ), is_array( $data['columns'] ?? null ) ? array_values( $data['columns'] ) : array() );
		$rows    = array();
		foreach ( array_slice( array_values( $data['rows'] ), 0, self::MAX_ROWS ) as $row ) {
			if ( is_array( $row ) ) {
				$rows[] = array_map( array( __CLASS__, 'cell' ), array_values( $row ) );
			}
		}
		return $rows ? array( 'type' => 'table', 'columns' => $columns, 'rows' => $rows ) : null;
	}

	/**
	 * 項目の並びの型（kpis・bars・list）: MAX_ROWS 件まで、1 件ずつ item() で検証する。
	 *
	 * @param string $type 型。
	 * @param mixed  $data 中身。
	 * @return array|null
	 */
	private static function items_block( $type, $data ) {
		if ( ! is_array( $data ) ) {
			return null;
		}
		$items = array();
		foreach ( array_slice( array_values( $data ), 0, self::MAX_ROWS ) as $item ) {
			$clean = is_array( $item ) ? self::item( $type, $item ) : null;
			if ( null !== $clean ) {
				$items[] = $clean;
			}
		}
		return $items ? array( 'type' => $type, 'items' => $items ) : null;
	}

	/**
	 * 項目の 1 件。出せないもの（kpis は値がない・bars は値が数でない・list は見出しがない）は null。
	 *
	 * @param string $type 型（kpis・bars・list）。
	 * @param array  $item 項目。
	 * @return array|null
	 */
	private static function item( $type, $item ) {
		if ( 'kpis' === $type ) {
			if ( ! isset( $item['value'] ) || ! is_scalar( $item['value'] ) ) {
				return null;
			}
			return array(
				'label' => self::text( $item['label'] ?? '' ),
				'value' => self::value( $item['value'] ),
				'unit'  => self::text( $item['unit'] ?? '' ),
				'state' => self::state( $item['state'] ?? '' ),
				'href'  => self::url( $item['href'] ?? '' ),
			);
		}
		if ( 'bars' === $type ) {
			if ( ! isset( $item['value'] ) || ! is_numeric( $item['value'] ) ) {
				return null;
			}
			return array(
				'label' => self::text( $item['label'] ?? '' ),
				'value' => 0 + $item['value'],
				'href'  => self::url( $item['href'] ?? '' ),
			);
		}
		// list
		$title = self::text( $item['title'] ?? '' );
		if ( '' === $title ) {
			return null;
		}
		return array(
			'title' => $title,
			'href'  => self::url( $item['href'] ?? '' ),
			'meta'  => self::text( $item['meta'] ?? '' ),
			'badge' => self::text( $item['badge'] ?? '' ),
			'state' => self::state( $item['state'] ?? '' ),
		);
	}

	/**
	 * 表のセル: 文字・数か、array( 'text' => …, 'href' => …, 'state' => … )。
	 *
	 * @param mixed $cell セル。
	 */
	private static function cell( $cell ) {
		if ( is_array( $cell ) ) {
			return array(
				'text'  => self::text( $cell['text'] ?? '' ),
				'href'  => self::url( $cell['href'] ?? '' ),
				'state' => self::state( $cell['state'] ?? '' ),
			);
		}
		return self::value( $cell );
	}

	/**
	 * 文字（タグを除く）。組み込みのカード（normalize() の $builtin）が Dashboard_Plain_Text の印を付けたものは、タグを除かずに
	 * 正しい UTF-8 にして制御文字を除くだけにする（画面が文字としてエスケープして出す）。
	 * それ以外（サイトのコードのカード・バナー）で印が渡されたら、ふつうの文字と同じくタグを除く。
	 *
	 * @param mixed $v 値。
	 */
	private static function text( $v ) {
		if ( $v instanceof Dashboard_Plain_Text ) {
			return self::$builtin ? $v->clean() : sanitize_text_field( (string) $v );
		}
		return is_scalar( $v ) ? sanitize_text_field( (string) $v ) : '';
	}

	/**
	 * 値: 数ならそのまま（画面が桁区切りで表示する）、ほかは文字。
	 *
	 * @param mixed $v 値。
	 */
	private static function value( $v ) {
		if ( is_int( $v ) || is_float( $v ) ) {
			return is_finite( (float) $v ) ? $v : '';
		}
		return self::text( $v );
	}

	/**
	 * 状態の印（ok・warn・ng。ほかは空）。
	 *
	 * @param mixed $v 値。
	 */
	private static function state( $v ) {
		return is_string( $v ) && in_array( $v, self::STATES, true ) ? $v : '';
	}

	/**
	 * リンク先。http(s) の URL・サイト内のパス・Evo 管理画面の中の移動（#/…）だけを通す。
	 *
	 * @param mixed $v 値。
	 */
	private static function url( $v ) {
		if ( ! is_string( $v ) || '' === trim( $v ) ) {
			return '';
		}
		$v = trim( $v );
		if ( str_starts_with( $v, '#' ) ) {
			return preg_match( '~^#/[^\s"<>]*$~', $v ) ? $v : '';
		}
		return (string) esc_url_raw( $v, array( 'http', 'https' ) );
	}

	/**
	 * バナー（お知らせ）の一覧。設定画面で書いたもの（期限内で、いまのユーザーが相手のもの）に、
	 * wpem_dashboard_notices フィルターで足されたものを続けて、検証して返す。
	 */
	public static function rest_notices() {
		try {
			/**
			 * ホームの上部に出すバナー。1 件の形は array( 'level' => info|warn|urgent, 'title' => …, 'text' => …, 'href' => … )。
			 * 最初の値は、設定画面で書いたお知らせのうち、いまのユーザーに見せるもの（期限切れ・相手でないものは除いてある）。
			 *
			 * @param array[] $notices バナー。
			 */
			$raw = apply_filters( 'wpem_dashboard_notices', self::site_notices() );
		} catch ( \Throwable $e ) {
			$raw = array();
		}
		$out = array();
		foreach ( is_array( $raw ) ? array_values( $raw ) : array() as $n ) {
			if ( ! is_array( $n ) ) {
				continue;
			}
			$title = self::text( $n['title'] ?? '' );
			$text  = self::multiline( $n['text'] ?? '' );
			if ( '' === $title && '' === $text ) {
				continue;
			}
			$out[] = array(
				'level' => self::level( $n['level'] ?? '' ),
				'title' => $title,
				'text'  => $text,
				'href'  => self::url( $n['href'] ?? '' ),
			);
		}
		return rest_ensure_response( array( 'notices' => $out ) );
	}

	/**
	 * お知らせの重要度（info・warn・urgent。ほかは info）。
	 *
	 * @param mixed $v 値。
	 */
	private static function level( $v ) {
		return in_array( $v, self::LEVELS, true ) ? $v : 'info';
	}

	/**
	 * お知らせを見せる相手（all・admins。ほかは all）。
	 *
	 * @param mixed $v 値。
	 */
	private static function notice_audience( $v ) {
		return in_array( $v, self::AUDIENCES, true ) ? $v : 'all';
	}

	/**
	 * 文字（タグを除き、改行は残す。お知らせの本文）。
	 *
	 * @param mixed $v 値。
	 */
	private static function multiline( $v ) {
		return is_scalar( $v ) ? trim( sanitize_textarea_field( (string) $v ) ) : '';
	}

	/**
	 * 設定画面で書いたお知らせのうち、いまのユーザーに見せるもの（期限を過ぎたものと、管理者でない人には管理者だけのものを除く）。
	 *
	 * @return array[]
	 */
	public static function site_notices() {
		$out = array();
		$now = time();
		foreach ( self::stored_notices() as $n ) {
			if ( self::is_expired( $n, $now ) ) {
				continue;
			}
			if ( 'admins' === $n['audience'] && ! current_user_can( 'manage_options' ) ) {
				continue;
			}
			$out[] = array(
				'level' => $n['level'],
				'title' => $n['title'],
				'text'  => $n['text'],
				'href'  => $n['href'],
			);
		}
		return $out;
	}

	/**
	 * 保存されているお知らせ（オプション NOTICES_OPTION）。値は読むときにも検証する（WP-CLI などで直接書かれた値に備える）。
	 *
	 * @return array[]
	 */
	private static function stored_notices() {
		$raw = get_option( self::OPTION_NOTICES, array() );
		$out = array();
		foreach ( is_array( $raw ) ? array_slice( array_values( $raw ), 0, self::MAX_NOTICES ) : array() as $n ) {
			if ( ! is_array( $n ) ) {
				continue;
			}
			$expires = is_string( $n['expires'] ?? null ) ? self::parse_expires( $n['expires'] ) : '';
			$out[]   = array(
				'title'    => self::text( $n['title'] ?? '' ),
				'text'     => self::multiline( $n['text'] ?? '' ),
				'level'    => self::level( $n['level'] ?? '' ),
				'href'     => self::notice_url( $n['href'] ?? '' ),
				'expires'  => is_string( $expires ) ? $expires : '',
				'audience' => self::notice_audience( $n['audience'] ?? '' ),
			);
		}
		return $out;
	}

	/**
	 * 期限を過ぎたお知らせか。期限はサイトのタイムゾーンの日時（Y-m-d H:i）で、その時刻になったら出さない。
	 *
	 * @param array $n   お知らせ。
	 * @param int   $now いまの時刻（UNIX 時刻）。
	 */
	private static function is_expired( $n, $now ) {
		if ( '' === $n['expires'] ) {
			return false;
		}
		$at = \DateTimeImmutable::createFromFormat( '!Y-m-d H:i', $n['expires'], wp_timezone() );
		return $at && $at->getTimestamp() <= $now;
	}

	/**
	 * 期限の入力（Y-m-d H:i か、日時の入力欄の Y-m-d\TH:i）を Y-m-d H:i にそろえる。空なら ''、読めなければ WP_Error。
	 *
	 * @param string $v 入力。
	 * @return string|\WP_Error
	 */
	private static function parse_expires( $v ) {
		$v = trim( $v );
		if ( '' === $v ) {
			return '';
		}
		if ( preg_match( '/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/', $v, $m ) ) {
			$at = \DateTimeImmutable::createFromFormat( '!Y-m-d H:i', $m[1] . ' ' . $m[2], wp_timezone() );
			if ( $at && $at->format( 'Y-m-d H:i' ) === $m[1] . ' ' . $m[2] ) {
				return $m[1] . ' ' . $m[2];
			}
		}
		return new \WP_Error( 'wpem_notice_expires', __( 'Enter the expiry as a date and time.', 'wp-evo-manager' ), array( 'status' => 400 ) );
	}

	/**
	 * 設定画面のための、カードとお知らせの一覧。
	 * カードは、いまの管理者に見えないもの（権限が合わないもの）も含めてすべてを、設定の並びで返す。
	 */
	public static function rest_get_settings() {
		$widgets = array();
		foreach ( self::ordered() as $id => $w ) {
			$widgets[] = self::summary( $id, $w ) + array(
				'priority' => $w['priority'],
				'hidden'   => $w['hidden'],
				'visible'  => self::can_view( $w ), // いまの管理者に見えるか
				'audience' => self::audience( $w ),
			);
		}
		$now     = time();
		$notices = array();
		foreach ( self::stored_notices() as $n ) {
			$n['expired'] = self::is_expired( $n, $now );
			$notices[]    = $n;
		}
		return rest_ensure_response( array(
			'widgets'     => $widgets,
			'notices'     => $notices,
			'max_notices' => self::MAX_NOTICES,
			'timezone'    => wp_timezone_string(),
		) );
	}

	/**
	 * カードを見せる相手（設定画面に出す）。権限が文字列なら、その権限と、それを持つ権限グループの名前。関数で決めるものは custom。
	 *
	 * @param array $w 部品の引数。
	 * @return array{type: string, capability: string, roles: string[]}
	 */
	private static function audience( $w ) {
		$cap = $w['capability'];
		if ( ! is_string( $cap ) ) {
			return array( 'type' => 'custom', 'capability' => '', 'roles' => array() );
		}
		$roles = array();
		foreach ( wp_roles()->roles as $role ) {
			if ( ! empty( $role['capabilities'][ $cap ] ) ) {
				$roles[] = translate_user_role( $role['name'] );
			}
		}
		return array( 'type' => 'capability', 'capability' => $cap, 'roles' => $roles );
	}

	/**
	 * 設定を保存する。layout（array( 'order' => …, 'hidden' => … )）と notices（お知らせの配列）のうち、送られたものだけを書き換える。
	 * お知らせに直せない値（空・リンク先・期限・数の上限）があれば、どれも保存せずに 400 を返す。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function rest_save_settings( $req ) {
		$input   = (array) $req->get_json_params();
		$notices = null;
		if ( array_key_exists( 'layout', $input ) && ! is_array( $input['layout'] ) ) {
			return new \WP_Error( 'wpem_layout_invalid', __( 'Invalid value.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		if ( array_key_exists( 'notices', $input ) ) {
			$notices = self::sanitize_notices( $input['notices'] );
			if ( is_wp_error( $notices ) ) {
				return $notices;
			}
		}
		if ( isset( $input['layout'] ) && is_array( $input['layout'] ) ) {
			update_option( self::OPTION_LAYOUT, self::sanitize_layout( $input['layout'] ) );
		}
		if ( null !== $notices ) {
			update_option( self::OPTION_NOTICES, $notices );
		}
		return self::rest_get_settings();
	}

	/**
	 * 設定画面で書くお知らせのリンク先: http(s) の URL か、Evo 管理画面の中の移動（#/…）だけ。ほかは ''。
	 * 保存のときと、保存された値を読むとき（オプションに直接書かれた値に備える）の両方で使う。
	 * カードのリンク（url()）と違い、相対のパス（/…）は通さない。
	 *
	 * @param mixed $v 値。
	 */
	private static function notice_url( $v ) {
		if ( ! is_string( $v ) ) {
			return '';
		}
		$v = trim( $v );
		return preg_match( '~^(https?://|#/)~i', $v ) ? self::url( $v ) : '';
	}

	/**
	 * 設定画面から送られたお知らせを検証する。
	 * 見出しと本文はタグを除いた文字だけ（HTML は使えない。本文の改行は残す）。リンク先は http(s) の URL か、Evo 管理画面の中の移動（#/…）だけ。
	 *
	 * @param mixed $list お知らせの配列。
	 * @return array[]|\WP_Error
	 */
	private static function sanitize_notices( $list ) {
		if ( ! is_array( $list ) ) {
			return new \WP_Error( 'wpem_notice_invalid', __( 'Invalid value.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		$list = array_values( $list );
		if ( count( $list ) > self::MAX_NOTICES ) {
			/* translators: %d: maximum number of notices */
			return new \WP_Error( 'wpem_notice_limit', sprintf( __( 'You can add up to %d notices.', 'wp-evo-manager' ), self::MAX_NOTICES ), array( 'status' => 400 ) );
		}
		$out = array();
		foreach ( $list as $i => $n ) {
			/* translators: %d: position of the notice in the list (1, 2, 3…) */
			$where = sprintf( __( 'Notice %d:', 'wp-evo-manager' ), $i + 1 ) . ' ';
			// 形の崩れた項目を黙って捨てると、残りが空になって今のお知らせを消してしまうので、保存しない
			if ( ! is_array( $n ) ) {
				return new \WP_Error( 'wpem_notice_invalid', $where . __( 'Invalid value.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
			$title = mb_substr( self::text( $n['title'] ?? '' ), 0, self::MAX_NOTICE_TITLE );
			$text  = mb_substr( self::multiline( $n['text'] ?? '' ), 0, self::MAX_NOTICE_TEXT );
			if ( '' === $title && '' === $text ) {
				return new \WP_Error( 'wpem_notice_empty', $where . __( 'Enter a title or a message.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
			$href = is_string( $n['href'] ?? null ) ? trim( $n['href'] ) : '';
			if ( '' !== $href ) {
				$clean = self::notice_url( $href );
				if ( '' === $clean ) {
					return new \WP_Error( 'wpem_notice_link', $where . __( 'The link must be a URL starting with http:// or https://, or a screen of Evo Manager starting with #/.', 'wp-evo-manager' ), array( 'status' => 400 ) );
				}
				$href = $clean;
			}
			$expires = self::parse_expires( is_string( $n['expires'] ?? null ) ? $n['expires'] : '' );
			if ( is_wp_error( $expires ) ) {
				return new \WP_Error( $expires->get_error_code(), $where . $expires->get_error_message(), array( 'status' => 400 ) );
			}
			$out[] = array(
				'title'    => $title,
				'text'     => $text,
				'level'    => self::level( $n['level'] ?? '' ),
				'href'     => $href,
				'expires'  => $expires,
				'audience' => self::notice_audience( $n['audience'] ?? '' ),
			);
		}
		return $out;
	}
}
