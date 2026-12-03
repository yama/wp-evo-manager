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
	const CACHE_PREFIX = 'wpem_dw_';

	/** キャッシュの世代（部品の ID => 数。wpem_flush_dashboard_widget_cache() で上げる）。 */
	const CACHE_GEN_OPTION = 'wpem_dashboard_cache_gen';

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
	 * 組み込みの部品（これまでホームに直接書いていたもの）。データは GET /wpem/v1/dashboard（と /log/recent）を
	 * 画面の側で読み、client の名前ごとに表示する。登録しておくのは、一覧に並べて表示・非表示や並びを変えられるようにするため。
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
	}

	/**
	 * いまのユーザーに見せる部品の一覧（見出しなどだけで、データは含めない）。
	 */
	public static function rest_widgets() {
		$out = array();
		foreach ( self::all() as $id => $w ) {
			if ( ! self::can_view( $w ) ) {
				continue;
			}
			$out[] = array(
				'id'     => $id,
				'title'  => wp_strip_all_tags( (string) $w['title'] ),
				'note'   => wp_strip_all_tags( (string) $w['note'] ),
				'icon'   => sanitize_key( (string) $w['icon'] ),
				'column' => $w['column'],
				'client' => (string) $w['client'],
			);
		}
		return rest_ensure_response( array( 'widgets' => $out ) );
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
		$blocks = self::normalize( $raw );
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
		$gen = get_option( self::CACHE_GEN_OPTION, array() );
		$gen = is_array( $gen ) && isset( $gen[ $id ] ) ? (int) $gen[ $id ] : 0;
		return self::CACHE_PREFIX . md5( $id . '|' . $gen . '|' . $user . '|' . $locale );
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
			$gen        = get_option( self::CACHE_GEN_OPTION, array() );
			$gen        = is_array( $gen ) ? $gen : array();
			$gen[ $id ] = ( isset( $gen[ $id ] ) ? (int) $gen[ $id ] : 0 ) + 1;
			update_option( self::CACHE_GEN_OPTION, $gen, true );
			return;
		}
		$user_id = (int) $user_id;
		// 表示の言語は、サイトに入っている言語と英語（既定）のどれか。ユーザーの設定と、いまの言語も念のため足す
		$locales = array_unique( array_merge( array( 'en_US', get_locale(), get_user_locale( $user_id ), determine_locale() ), get_available_languages() ) );
		foreach ( $locales as $locale ) {
			delete_transient( self::key_for( $id, $user_id, $locale ) );
		}
	}

	/**
	 * callback の戻り値を、ブロックの並びにそろえる。
	 * 形: array( 'kpis' => … ) のように型の名前をキーにする（キーが複数なら書いた順に並べる）か、
	 * array( 'blocks' => array( array( 'kpis' => …, 'title' => '小見出し' ), … ) )。null・空・中身のない型は捨てる。
	 *
	 * @param mixed $raw callback の戻り値。
	 * @return array[] ブロック（type と、型ごとの中身。title は任意）。
	 */
	public static function normalize( $raw ) {
		if ( ! is_array( $raw ) || ! $raw ) {
			return array();
		}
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
		if ( 'html' === $type ) {
			$html = is_scalar( $data ) ? trim( wp_kses_post( (string) $data ) ) : '';
			return '' === $html ? null : array( 'type' => 'html', 'html' => $html );
		}
		if ( 'table' === $type ) {
			if ( ! is_array( $data ) || empty( $data['rows'] ) || ! is_array( $data['rows'] ) ) {
				return null;
			}
			$columns = array();
			foreach ( isset( $data['columns'] ) && is_array( $data['columns'] ) ? $data['columns'] : array() as $c ) {
				$columns[] = self::text( $c );
			}
			$rows = array();
			foreach ( array_slice( array_values( $data['rows'] ), 0, self::MAX_ROWS ) as $row ) {
				if ( ! is_array( $row ) ) {
					continue;
				}
				$cells = array();
				foreach ( array_values( $row ) as $cell ) {
					$cells[] = self::cell( $cell );
				}
				$rows[] = $cells;
			}
			return $rows ? array( 'type' => 'table', 'columns' => $columns, 'rows' => $rows ) : null;
		}
		if ( ! is_array( $data ) ) {
			return null;
		}
		$items = array();
		foreach ( array_slice( array_values( $data ), 0, self::MAX_ROWS ) as $item ) {
			if ( ! is_array( $item ) ) {
				continue;
			}
			if ( 'kpis' === $type ) {
				if ( ! isset( $item['value'] ) || ! is_scalar( $item['value'] ) ) {
					continue;
				}
				$items[] = array(
					'label' => self::text( isset( $item['label'] ) ? $item['label'] : '' ),
					'value' => self::value( $item['value'] ),
					'unit'  => self::text( isset( $item['unit'] ) ? $item['unit'] : '' ),
					'state' => self::state( isset( $item['state'] ) ? $item['state'] : '' ),
					'href'  => self::url( isset( $item['href'] ) ? $item['href'] : '' ),
				);
			} elseif ( 'bars' === $type ) {
				if ( ! isset( $item['value'] ) || ! is_numeric( $item['value'] ) ) {
					continue;
				}
				$items[] = array(
					'label' => self::text( isset( $item['label'] ) ? $item['label'] : '' ),
					'value' => 0 + $item['value'],
					'href'  => self::url( isset( $item['href'] ) ? $item['href'] : '' ),
				);
			} elseif ( 'list' === $type ) {
				$title = self::text( isset( $item['title'] ) ? $item['title'] : '' );
				if ( '' === $title ) {
					continue;
				}
				$items[] = array(
					'title' => $title,
					'href'  => self::url( isset( $item['href'] ) ? $item['href'] : '' ),
					'meta'  => self::text( isset( $item['meta'] ) ? $item['meta'] : '' ),
					'badge' => self::text( isset( $item['badge'] ) ? $item['badge'] : '' ),
					'state' => self::state( isset( $item['state'] ) ? $item['state'] : '' ),
				);
			}
		}
		return $items ? array( 'type' => $type, 'items' => $items ) : null;
	}

	/**
	 * 表のセル: 文字・数か、array( 'text' => …, 'href' => …, 'state' => … )。
	 *
	 * @param mixed $cell セル。
	 */
	private static function cell( $cell ) {
		if ( is_array( $cell ) ) {
			return array(
				'text'  => self::text( isset( $cell['text'] ) ? $cell['text'] : '' ),
				'href'  => self::url( isset( $cell['href'] ) ? $cell['href'] : '' ),
				'state' => self::state( isset( $cell['state'] ) ? $cell['state'] : '' ),
			);
		}
		return self::value( $cell );
	}

	/**
	 * 文字（タグを除く）。
	 *
	 * @param mixed $v 値。
	 */
	private static function text( $v ) {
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
		if ( '#' === $v[0] ) {
			return preg_match( '~^#/[^\s"<>]*$~', $v ) ? $v : '';
		}
		return (string) esc_url_raw( $v, array( 'http', 'https' ) );
	}

	/**
	 * バナー（お知らせ）の一覧。wpem_dashboard_notices フィルターで足されたものを検証して返す。
	 */
	public static function rest_notices() {
		try {
			/**
			 * ホームの上部に出すバナー。1 件の形は array( 'level' => info|warn|urgent, 'title' => …, 'text' => …, 'href' => … )。
			 *
			 * @param array[] $notices バナー。
			 */
			$raw = apply_filters( 'wpem_dashboard_notices', array() );
		} catch ( \Throwable $e ) {
			$raw = array();
		}
		$out = array();
		foreach ( is_array( $raw ) ? array_values( $raw ) : array() as $n ) {
			if ( ! is_array( $n ) ) {
				continue;
			}
			$title = self::text( isset( $n['title'] ) ? $n['title'] : '' );
			$text  = self::text( isset( $n['text'] ) ? $n['text'] : '' );
			if ( '' === $title && '' === $text ) {
				continue;
			}
			$level = isset( $n['level'] ) && in_array( $n['level'], self::LEVELS, true ) ? $n['level'] : 'info';
			$out[] = array(
				'level' => $level,
				'title' => $title,
				'text'  => $text,
				'href'  => self::url( isset( $n['href'] ) ? $n['href'] : '' ),
			);
		}
		return rest_ensure_response( array( 'notices' => $out ) );
	}
}
