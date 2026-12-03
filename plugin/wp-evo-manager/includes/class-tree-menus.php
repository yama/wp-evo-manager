<?php
/**
 * ツリーをそのままサイトの構造として出力する（MODX の Wayfinder・Ditto にあたる）。
 *
 *   [wpem_menu]  ツリー（親子と並び順）から、入れ子の <ul> のメニューを作る（Wayfinder）
 *   [wpem_list]  子・子孫のページや投稿の一覧を作る（Ditto / DocLister）
 *
 * 項目ごとの設定（MODX の hidemenu・menutitle）は投稿メタに持つ:
 *   _wpem_hide_in_menu（真偽。メニューに表示しない）・_wpem_menu_title（メニューでの表示名。空ならタイトル）
 *
 * 方針:
 *   - 出すのは、公開済みでパスワード保護のないものだけ。非公開・パスワード保護のものは、それを読める（編集できる）人にだけ出す
 *   - 値（タイトル・URL・抜粋・カスタムフィールド）は、差し込む位置に合わせて必ずエスケープする（Custom_Shortcodes::fill()）
 *   - 取得する件数と深さに上限を設ける（MAX_ITEMS・MAX_DEPTH・MAX_LIMIT）
 *   - 取得した項目（HTML ではなくデータ）を、引数と「ツリーの版」をキーにした transient に置く。
 *     ツリーの版は、保存・移動・ゴミ箱・削除・メタや分類の変更で進める（古いキャッシュは参照されなくなり、期限で消える）。
 *     表示中のページを表すクラスはリクエストごとに付けるので、キャッシュはページごとに増えない
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * ツリーからのメニュー・一覧。
 */
class Tree_Menus {

	const META_HIDE  = '_wpem_hide_in_menu';
	const META_TITLE = '_wpem_menu_title';

	/** ツリーの版（キャッシュのキーに含める） */
	const OPTION_VERSION = 'wpem_tree_version';

	/** キャッシュ（transient）の名前の接頭辞。後ろに引数と版のハッシュを付ける */
	const TRANSIENT_PREFIX = 'wpem_tm_';

	/** 深さの上限 */
	const MAX_DEPTH = 10;

	/** 1 つのメニュー・1 回の子孫の探索で扱う件数の上限 */
	const MAX_ITEMS = 500;

	/** [wpem_list] の 1 ページの件数の上限 */
	const MAX_LIMIT = 100;

	/** ページ送りで受け付けるページ番号の上限 */
	const MAX_PAGE = 1000;

	/** キャッシュの期限（秒）。版が進めば、期限の前でも参照されなくなる */
	const CACHE_TTL = 21600;

	/** このリクエストで、最後に版を読んだあとに版を進めたか（1 リクエストで何度も書き込まないため） */
	private static $bumped = false;

	public static function init() {
		add_action( 'init', array( __CLASS__, 'register_meta' ), 20 );
		add_action( 'init', array( __CLASS__, 'register_shortcodes' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_rest_fields' ) );

		// ツリーが変わったら版を進める。clean_post_cache は、保存・ゴミ箱・削除・ツリーの移動（Rest_Tree::move）のどれでも呼ばれる
		add_action( 'clean_post_cache', array( __CLASS__, 'on_post_change' ), 10, 2 );
		add_action( 'wpem_tree_moved', array( __CLASS__, 'bump' ), 10, 0 );
		foreach ( array( 'added_post_meta', 'updated_post_meta', 'deleted_post_meta' ) as $hook ) {
			add_action( $hook, array( __CLASS__, 'on_meta_change' ), 10, 3 );
		}
		foreach ( array( 'set_object_terms', 'edited_term', 'delete_term' ) as $hook ) {
			add_action( $hook, array( __CLASS__, 'bump' ), 10, 0 );
		}
		// URL や日付の表示に関わる設定
		foreach ( array( 'page_on_front', 'show_on_front', 'page_for_posts', 'permalink_structure', 'home', 'siteurl', 'date_format' ) as $option ) {
			add_action( 'update_option_' . $option, array( __CLASS__, 'bump' ), 10, 0 );
		}
	}

	// ---- 項目ごとの設定（投稿メタ） ----

	/**
	 * 投稿メタを登録する（コアの REST API の meta で、本体と一緒に保存できる）。
	 */
	public static function register_meta() {
		$auth = function ( $allowed, $meta_key, $post_id, $user_id ) {
			return user_can( (int) $user_id, 'edit_post', (int) $post_id );
		};
		foreach ( self::post_types() as $type ) {
			register_post_meta( $type, self::META_HIDE, array(
				'type'              => 'boolean',
				'single'            => true,
				'default'           => false,
				'show_in_rest'      => true,
				'sanitize_callback' => 'rest_sanitize_boolean',
				'auth_callback'     => $auth,
			) );
			register_post_meta( $type, self::META_TITLE, array(
				'type'              => 'string',
				'single'            => true,
				'default'           => '',
				'show_in_rest'      => true,
				'sanitize_callback' => 'sanitize_text_field',
				'auth_callback'     => $auth,
			) );
		}
	}

	/**
	 * コアの REST API は、custom-fields に対応する投稿タイプにだけ meta を出す。
	 * 対応しない投稿タイプ（階層型のカスタム投稿タイプなど）では、同じ値を wpem_menu という項目で読み書きする。
	 */
	public static function register_rest_fields() {
		foreach ( self::post_types() as $type ) {
			if ( post_type_supports( $type, 'custom-fields' ) ) {
				continue;
			}
			register_rest_field( $type, 'wpem_menu', array(
				'get_callback'    => function ( $data ) {
					$id = isset( $data['id'] ) ? (int) $data['id'] : 0;
					return array(
						'hide'  => (bool) get_post_meta( $id, self::META_HIDE, true ),
						'title' => (string) get_post_meta( $id, self::META_TITLE, true ),
					);
				},
				'update_callback' => function ( $value, $post ) {
					if ( ! current_user_can( 'edit_post', $post->ID ) ) {
						return new \WP_Error( 'rest_cannot_update', __( 'Sorry, you are not allowed to edit this item.', 'wp-evo-manager' ), array( 'status' => rest_authorization_required_code() ) );
					}
					if ( isset( $value['hide'] ) ) {
						update_post_meta( $post->ID, self::META_HIDE, rest_sanitize_boolean( $value['hide'] ) ? '1' : '' );
					}
					if ( isset( $value['title'] ) ) {
						update_post_meta( $post->ID, self::META_TITLE, wp_slash( sanitize_text_field( (string) $value['title'] ) ) );
					}
					return true;
				},
				'schema'          => array(
					'type'       => 'object',
					'context'    => array( 'edit' ),
					'properties' => array(
						'hide'  => array( 'type' => 'boolean' ),
						'title' => array( 'type' => 'string' ),
					),
				),
			) );
		}
	}

	/**
	 * 設定を持てる投稿タイプ（Evo 管理画面で編集できるもの。ユーザーの権限には左右されない）。
	 *
	 * @return string[]
	 */
	private static function post_types() {
		return Mode::supported_post_types();
	}

	/**
	 * メニューに表示しない設定か。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function is_hidden( $post_id ) {
		return (bool) get_post_meta( $post_id, self::META_HIDE, true );
	}

	/**
	 * メニューでの表示名（未設定なら空文字）。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function menu_title( $post_id ) {
		return trim( (string) get_post_meta( $post_id, self::META_TITLE, true ) );
	}

	// ---- キャッシュ ----

	/**
	 * ツリーの版を進める（これまでのキャッシュは参照されなくなる）。
	 */
	public static function bump() {
		if ( self::$bumped ) {
			return;
		}
		self::$bumped = true;
		update_option( self::OPTION_VERSION, uniqid( '', true ), true );
	}

	/**
	 * 投稿の変更。表示に関わらない種類（リビジョン、表示のたびに作られる oEmbed のキャッシュなど）は除く。
	 *
	 * @param int           $post_id 投稿 ID。
	 * @param \WP_Post|null $post    投稿。
	 */
	public static function on_post_change( $post_id, $post = null ) {
		$type = $post instanceof \WP_Post ? $post->post_type : '';
		if ( '' === $type || Custom_Shortcodes::POST_TYPE === $type || 'attachment' === $type || is_post_type_viewable( $type ) ) {
			self::bump();
		}
	}

	/**
	 * メタの変更。
	 * メニューの設定とアイキャッチ画像は、いつでも版を進める。そのほかのキー（{field:○○} で出せる、保護されていないメタ）は、
	 * ログイン中の人・WP-CLI・cron による変更のときだけ進める（閲覧のたびにメタを書き換える閲覧数のカウンターなどで、
	 * キャッシュが効かなくならないように）。編集中の印などの保護されたメタは表示に関わらないので除く。
	 *
	 * @param int|int[] $meta_id   メタ ID。
	 * @param int       $object_id 投稿 ID。
	 * @param string    $meta_key  キー。
	 */
	public static function on_meta_change( $meta_id, $object_id, $meta_key ) {
		if ( in_array( $meta_key, array( self::META_HIDE, self::META_TITLE, '_thumbnail_id' ), true ) ) {
			self::bump();
		} elseif ( ! is_protected_meta( $meta_key, 'post' ) && ( is_user_logged_in() || ( defined( 'WP_CLI' ) && WP_CLI ) || wp_doing_cron() ) ) {
			self::bump();
		}
	}

	private static function version() {
		// 版を読んだあとの変更は、もう一度版を進める
		self::$bumped = false;
		return (string) get_option( self::OPTION_VERSION, '0' );
	}

	/**
	 * 取得した項目をキャッシュする。
	 *
	 * @param array    $parts    キーにする引数。
	 * @param callable $build    項目を取得する処理（配列を返す）。
	 * @param bool     $use      キャッシュを使うか（非公開のものを読める人には使わない）。
	 * @param callable $cachable 結果をキャッシュしてよいか（省略時は常に）。
	 */
	private static function cached( $parts, $build, $use, $cachable = null ) {
		if ( ! $use ) {
			return $build();
		}
		$key = self::TRANSIENT_PREFIX . md5( (string) wp_json_encode( array( self::version(), get_locale(), $parts ) ) );
		$hit = get_transient( $key );
		if ( is_array( $hit ) ) {
			return $hit;
		}
		$data = $build();
		if ( ! $cachable || $cachable( $data ) ) {
			set_transient( $key, $data, self::CACHE_TTL );
		}
		return $data;
	}

	// ---- 取得 ----

	/**
	 * 非公開・パスワード保護のものを読めるかもしれない人か（そのときはキャッシュを使わず、1 件ずつ権限を確かめる）。
	 *
	 * @param \WP_Post_Type $obj 投稿タイプ。
	 */
	private static function privileged( $obj ) {
		return is_user_logged_in() && ( current_user_can( $obj->cap->read_private_posts ) || current_user_can( $obj->cap->edit_posts ) );
	}

	/**
	 * いまの閲覧者に見せてよいか。
	 *
	 * @param \WP_Post $post       投稿。
	 * @param bool     $privileged 非公開のものを読めるかもしれない人か。
	 */
	private static function visible( $post, $privileged ) {
		if ( 'publish' === $post->post_status ) {
			return '' === $post->post_password || ( $privileged && current_user_can( 'edit_post', $post->ID ) );
		}
		return $privileged && 'private' === $post->post_status && current_user_can( 'read_post', $post->ID );
	}

	/**
	 * ひな形が使う値のうち、取得に手間のかかるもの。
	 *
	 * @param string[] $templates ひな形。
	 * @return array{excerpt:bool,thumbnail:bool,fields:string[]}
	 */
	private static function needs( $templates ) {
		$need = array( 'excerpt' => false, 'thumbnail' => false, 'fields' => array() );
		foreach ( $templates as $template ) {
			foreach ( Custom_Shortcodes::template_vars( $template ) as $name ) {
				if ( 'excerpt' === $name || 'thumbnail' === $name ) {
					$need[ $name ] = true;
				} elseif ( 0 === strpos( $name, 'field:' ) ) {
					$need['fields'][] = substr( $name, 6 );
				}
			}
		}
		$need['fields'] = array_values( array_unique( $need['fields'] ) );
		sort( $need['fields'] );
		return $need;
	}

	/**
	 * 項目のデータ（エスケープ前の値。エスケープは差し込むときに行う）。
	 *
	 * @param \WP_Post $post       投稿。
	 * @param array    $need       needs() の結果。
	 * @param string   $image_size アイキャッチ画像のサイズ。
	 * @param bool     $menu       メニュー用か（メニューでの表示名を使う）。
	 */
	private static function row( $post, $need, $image_size, $menu ) {
		$title = $menu ? self::menu_title( $post->ID ) : '';
		$title = wp_strip_all_tags( '' !== $title ? $title : $post->post_title );
		$row   = array(
			'id'     => (int) $post->ID,
			'parent' => (int) $post->post_parent,
			'title'  => '' !== $title ? $title : __( '(no title)', 'wp-evo-manager' ),
			'url'    => (string) get_permalink( $post ),
			'date'   => (string) get_the_date( '', $post ),
		);
		if ( $need['excerpt'] ) {
			// パスワード保護のものは本文を出さない。本文のフィルター（the_content）は通さない（本文のショートコードを展開しない）
			$text           = '' !== $post->post_password ? '' : ( '' !== $post->post_excerpt ? $post->post_excerpt : wp_trim_words( strip_shortcodes( excerpt_remove_blocks( $post->post_content ) ), 55, '…' ) );
			$row['excerpt'] = trim( wp_strip_all_tags( $text ) );
		}
		if ( $need['thumbnail'] ) {
			$row['thumbnail'] = (string) get_the_post_thumbnail_url( $post, $image_size );
		}
		foreach ( $need['fields'] as $name ) {
			$row['fields'][ $name ] = self::field_value( $post->ID, $name );
		}
		return $row;
	}

	/**
	 * カスタムフィールドの値（保存されている値そのまま。ACF があれば get_field の整形前の値）。
	 * 保護されたメタ（アンダースコア始まりなど）は出さない。配列は「, 」でつなぐ。
	 *
	 * @param int    $post_id 投稿 ID。
	 * @param string $name    キー。
	 */
	private static function field_value( $post_id, $name ) {
		if ( is_protected_meta( $name, 'post' ) ) {
			return '';
		}
		$value = function_exists( 'get_field' ) ? get_field( $name, $post_id, false ) : null;
		if ( null === $value || false === $value ) {
			$value = get_post_meta( $post_id, $name, true );
		}
		if ( is_array( $value ) ) {
			$value = implode( ', ', array_filter( $value, 'is_scalar' ) );
		}
		return is_scalar( $value ) ? (string) $value : '';
	}

	/**
	 * parent 属性から親の ID を求める。
	 *
	 * @param string $value 0・root（ルート）、current（表示中のページ）、ID、スラッグのパス（about/history）。
	 * @param string $type  投稿タイプ。
	 * @return int|null 求められないとき（表示中のページがない・見つからない）は null。
	 */
	private static function resolve_parent( $value, $type ) {
		$value = trim( (string) $value );
		if ( '' === $value || '0' === $value || 'root' === strtolower( $value ) ) {
			return 0;
		}
		if ( 'current' === strtolower( $value ) ) {
			$current = self::current_post();
			return $current && $current->post_type === $type ? (int) $current->ID : null;
		}
		$post = ctype_digit( $value ) ? get_post( (int) $value ) : get_page_by_path( trim( $value, '/' ), OBJECT, $type );
		return $post && $post->post_type === $type ? (int) $post->ID : null;
	}

	/**
	 * 表示中のページ（個別のページ、または投稿ページ）。
	 *
	 * @return \WP_Post|null
	 */
	private static function current_post() {
		$object = ( is_singular() || is_home() ) ? get_queried_object() : null;
		return $object instanceof \WP_Post ? $object : null;
	}

	/**
	 * クラス名の並びを無害化する。
	 *
	 * @param string $value 空白区切りのクラス名。
	 */
	private static function classes( $value ) {
		return implode( ' ', array_filter( array_map( 'sanitize_html_class', preg_split( '/\s+/', (string) $value, -1, PREG_SPLIT_NO_EMPTY ) ) ) );
	}

	/**
	 * ショートコードで扱える投稿タイプ（公開されているものだけ）。
	 *
	 * @param string $type 投稿タイプ。
	 * @return \WP_Post_Type|null
	 */
	private static function type_object( $type ) {
		$obj = get_post_type_object( $type );
		return $obj && is_post_type_viewable( $obj ) && 'attachment' !== $type ? $obj : null;
	}

	/**
	 * ひな形と値から、項目 1 件の HTML を作る。
	 *
	 * @param string $template ひな形。
	 * @param array  $row      項目のデータ。
	 * @param string $classes  クラス名。
	 * @param array  $html     組み立て済みの HTML（children など）。
	 */
	private static function render_item( $template, $row, $classes, $html = array() ) {
		return Custom_Shortcodes::fill(
			$template,
			function ( $name ) use ( $row, $classes ) {
				if ( 'classes' === $name ) {
					return $classes;
				}
				if ( 0 === strpos( $name, 'field:' ) ) {
					$key = substr( $name, 6 );
					return isset( $row['fields'][ $key ] ) ? $row['fields'][ $key ] : '';
				}
				return isset( $row[ $name ] ) && is_scalar( $row[ $name ] ) ? (string) $row[ $name ] : null;
			},
			$html
		);
	}

	// ---- [wpem_menu] ----

	public static function register_shortcodes() {
		add_shortcode( 'wpem_menu', array( __CLASS__, 'menu_shortcode' ) );
		add_shortcode( 'wpem_list', array( __CLASS__, 'list_shortcode' ) );
	}

	/**
	 * [wpem_menu]: ツリーから入れ子のメニューを作る。
	 *
	 * @param array|string $atts 属性。
	 */
	public static function menu_shortcode( $atts ) {
		$a = shortcode_atts( array(
			'parent'         => '0',
			'depth'          => 2,
			'type'           => 'page',
			// phpcs:ignore WordPressVIPMinimum.Performance.WPQueryParams.PostNotIn_exclude -- ショートコードの属性名（クエリーの引数ではない。除くのは取得したあと）
			'exclude'        => '',
			'include_parent' => '',
			'class'          => '',
			'current_class'  => 'is-current',
			'ancestor_class' => 'is-ancestor',
			'item_tpl'       => '',
			'image_size'     => 'medium',
		), $atts, 'wpem_menu' );

		$type = sanitize_key( $a['type'] );
		$obj  = self::type_object( $type );
		if ( ! $obj ) {
			return '';
		}
		$parent = self::resolve_parent( $a['parent'], $type );
		if ( null === $parent ) {
			return '';
		}
		$depth          = max( 1, min( self::MAX_DEPTH, (int) $a['depth'] ) );
		$exclude        = wp_parse_id_list( $a['exclude'] );
		$include_parent = $parent && self::truthy( $a['include_parent'] );
		$template       = '' !== $a['item_tpl'] ? Custom_Shortcodes::template( $a['item_tpl'] ) : null;
		$need           = self::needs( array( (string) $template ) );
		$image_size     = sanitize_key( $a['image_size'] );
		$privileged     = self::privileged( $obj );

		$rows = self::cached(
			array( 'menu', $type, $parent, $depth, $exclude, $include_parent, $need, $image_size ),
			function () use ( $type, $parent, $depth, $exclude, $include_parent, $need, $image_size, $privileged ) {
				return self::menu_rows( $type, $parent, $depth, $exclude, $include_parent, $need, $image_size, $privileged );
			},
			! $privileged
		);
		if ( ! $rows ) {
			return '';
		}

		$children = array();
		$top      = array();
		foreach ( $rows as $row ) {
			if ( ! empty( $row['self'] ) ) {
				$top[] = $row;
			} else {
				$children[ $row['parent'] ][] = $row;
			}
		}
		$current   = self::current_post();
		$ancestors = $current ? array_map( 'intval', get_post_ancestors( $current ) ) : array();
		if ( $current && 'post' === $current->post_type && 'page' === get_option( 'show_on_front' ) ) {
			// 投稿の個別ページでは、投稿ページ（お知らせの一覧など）を祖先として扱う
			$ancestors[] = (int) get_option( 'page_for_posts' );
		}
		$ctx = array(
			'children'  => $children,
			'template'  => $template,
			'current'   => $current ? (int) $current->ID : 0,
			'ancestors' => $ancestors,
			'cur_class' => self::classes( $a['current_class'] ),
			'anc_class' => self::classes( $a['ancestor_class'] ),
		);

		$html = '';
		foreach ( $top as $row ) {
			// 親そのもの（include_parent）は、子と同じ階層の先頭に出す（子は入れ子にしない）
			$html .= self::menu_item( $row, 1, $ctx, false );
		}
		foreach ( isset( $children[ $parent ] ) ? $children[ $parent ] : array() as $row ) {
			$html .= self::menu_item( $row, 1, $ctx, true );
		}
		$class = trim( 'wpem-menu ' . self::classes( $a['class'] ) );
		return '<ul class="' . esc_attr( $class ) . '">' . $html . '</ul>';
	}

	/**
	 * メニューの項目を、階層ごとに上から取得する（1 階層 1 クエリ）。
	 * メニューに表示しない項目は、その下の階層も取得しない（MODX の hidemenu と同じ）。
	 *
	 * @return array[] 項目のデータ（並び順。include_parent の親は self => true）。
	 */
	private static function menu_rows( $type, $parent, $depth, $exclude, $include_parent, $need, $image_size, $privileged ) {
		$rows = array();
		if ( $include_parent ) {
			$post = get_post( $parent );
			// メニューに表示しない設定（is_hidden）は、親そのものにも当てる
			if ( $post && self::visible( $post, $privileged ) && ! in_array( (int) $post->ID, $exclude, true ) && ! self::is_hidden( $post->ID ) ) {
				$rows[] = array_merge( self::row( $post, $need, $image_size, true ), array( 'self' => true ) );
			}
		}
		$level = array( $parent );
		for ( $d = 1; $d <= $depth && $level && count( $rows ) < self::MAX_ITEMS; $d++ ) {
			$query = new \WP_Query( array(
				'post_type'              => $type,
				'post_status'            => $privileged ? array( 'publish', 'private' ) : 'publish',
				'post_parent__in'        => $level,
				'orderby'                => array( 'menu_order' => 'ASC', 'title' => 'ASC' ),
				'posts_per_page'         => self::MAX_ITEMS,
				'no_found_rows'          => true,
				'ignore_sticky_posts'    => true,
				'update_post_term_cache' => false,
			) );
			if ( $need['thumbnail'] ) {
				update_post_thumbnail_cache( $query );
			}
			$level = array();
			foreach ( $query->posts as $post ) {
				if ( count( $rows ) >= self::MAX_ITEMS ) {
					break;
				}
				if ( in_array( (int) $post->ID, $exclude, true ) || self::is_hidden( $post->ID ) || ! self::visible( $post, $privileged ) ) {
					continue;
				}
				$rows[]  = self::row( $post, $need, $image_size, true );
				$level[] = (int) $post->ID;
			}
		}
		return $rows;
	}

	/**
	 * メニューの項目 1 件（子を含む）。
	 *
	 * @param array $row   項目のデータ。
	 * @param int   $level 階層（1 から）。
	 * @param array $ctx   表示の条件。
	 * @param bool  $nest  子を入れ子にするか。
	 */
	private static function menu_item( $row, $level, $ctx, $nest ) {
		$sub = '';
		if ( $nest && ! empty( $ctx['children'][ $row['id'] ] ) ) {
			foreach ( $ctx['children'][ $row['id'] ] as $child ) {
				$sub .= self::menu_item( $child, $level + 1, $ctx, true );
			}
			$sub = '<ul class="wpem-menu__sub">' . $sub . '</ul>';
		}
		$is_current = $row['id'] === $ctx['current'];
		$classes    = 'wpem-menu__item level-' . (int) $level;
		if ( '' !== $sub ) {
			$classes .= ' has-children';
		}
		if ( $is_current && '' !== $ctx['cur_class'] ) {
			$classes .= ' ' . $ctx['cur_class'];
		}
		if ( in_array( $row['id'], $ctx['ancestors'], true ) && '' !== $ctx['anc_class'] ) {
			$classes .= ' ' . $ctx['anc_class'];
		}
		if ( null !== $ctx['template'] ) {
			return self::render_item( $ctx['template'], $row, $classes, array( 'children' => $sub ) );
		}
		return '<li class="' . esc_attr( $classes ) . '"><a href="' . esc_url( $row['url'] ) . '"' . ( $is_current ? ' aria-current="page"' : '' ) . '>' . esc_html( $row['title'] ) . '</a>' . $sub . '</li>';
	}

	// ---- [wpem_list] ----

	/**
	 * [wpem_list]: 子・子孫のページや投稿の一覧。
	 *
	 * @param array|string $atts 属性。
	 */
	public static function list_shortcode( $atts ) {
		$a = shortcode_atts( array(
			'parent'     => '',
			'type'       => '',
			'depth'      => 1,
			'limit'      => 10,
			'orderby'    => '',
			'order'      => '',
			'taxonomy'   => '',
			'terms'      => '',
			'tpl'        => '',
			'wrap_tpl'   => '',
			'paginate'   => '',
			'empty'      => '',
			'class'      => '',
			'image_size' => 'medium',
		), $atts, 'wpem_list' );

		$has_parent = '' !== trim( (string) $a['parent'] );
		// 種類を省いたとき: 親を指定していれば固定ページ（その子の一覧）、なければ投稿
		// （親が current なら、表示中のページの種類）
		$current = self::current_post();
		$type    = '' !== $a['type'] ? sanitize_key( $a['type'] ) : ( $has_parent ? ( $current && 'current' === strtolower( trim( $a['parent'] ) ) ? $current->post_type : 'page' ) : 'post' );
		$obj  = self::type_object( $type );
		if ( ! $obj ) {
			return '';
		}
		$parent = $has_parent ? self::resolve_parent( $a['parent'], $type ) : 0;
		if ( null === $parent ) {
			return '';
		}
		$depth   = max( 1, min( self::MAX_DEPTH, (int) $a['depth'] ) );
		$limit   = max( 1, min( self::MAX_LIMIT, (int) $a['limit'] ) );
		$orderby = in_array( $a['orderby'], array( 'menu_order', 'date', 'title', 'modified' ), true ) ? $a['orderby'] : ( $obj->hierarchical ? 'menu_order' : 'date' );
		$order   = strtoupper( (string) $a['order'] );
		$order   = in_array( $order, array( 'ASC', 'DESC' ), true ) ? $order : ( in_array( $orderby, array( 'date', 'modified' ), true ) ? 'DESC' : 'ASC' );

		$taxonomy = sanitize_key( $a['taxonomy'] );
		$terms    = array_values( array_filter( array_map( 'trim', explode( ',', (string) $a['terms'] ) ), 'strlen' ) );
		if ( '' !== $taxonomy && ( ! taxonomy_exists( $taxonomy ) || ! $terms ) ) {
			return '';
		}

		$paginate = self::truthy( $a['paginate'] );
		// ページ番号は表示を切り替えるだけで、何も変更しない（ノンスは不要）
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- ページ番号は表示を切り替えるだけで、何も変更しない
		$page = $paginate && isset( $_GET['wpem_page'] ) ? max( 1, min( self::MAX_PAGE, absint( wp_unslash( $_GET['wpem_page'] ) ) ) ) : 1;

		$custom     = '' !== $a['tpl'] ? Custom_Shortcodes::template( $a['tpl'] ) : null;
		$template   = null !== $custom ? $custom : '<li class="{classes}"><a href="{url}">{title}</a></li>';
		$wrap       = '' !== $a['wrap_tpl'] ? Custom_Shortcodes::template( $a['wrap_tpl'] ) : null;
		$need       = self::needs( array( $template ) );
		$image_size = sanitize_key( $a['image_size'] );
		$privileged = self::privileged( $obj );

		$query = compact( 'type', 'parent', 'depth', 'limit', 'orderby', 'order', 'taxonomy', 'terms', 'paginate', 'page' );
		$data  = self::cached(
			array( 'list', $query, $has_parent, $need, $image_size ),
			function () use ( $query, $has_parent, $need, $image_size, $privileged, $obj ) {
				return self::list_rows( $query, $has_parent, $need, $image_size, $privileged, $obj );
			},
			! $privileged,
			// 存在しないページ番号（?wpem_page=999 など）の結果はキャッシュしない（キャッシュを際限なく増やさない）
			function ( $data ) use ( $page ) {
				return 1 === $page || ! empty( $data['rows'] );
			}
		);

		if ( empty( $data['rows'] ) ) {
			return '' !== $a['empty'] ? '<p class="wpem-list__empty">' . esc_html( $a['empty'] ) . '</p>' : '';
		}
		$items = '';
		foreach ( $data['rows'] as $row ) {
			$items .= self::render_item( $template, $row, 'wpem-list__item' . ( $current && $current->ID === $row['id'] ? ' is-current' : '' ) );
		}
		$class = trim( 'wpem-list ' . self::classes( $a['class'] ) );
		if ( null !== $wrap ) {
			$html = Custom_Shortcodes::fill(
				$wrap,
				function ( $name ) use ( $class ) {
					return 'classes' === $name ? $class : null;
				},
				array( 'items' => $items )
			);
		} else {
			$html = '<ul class="' . esc_attr( $class ) . '">' . $items . '</ul>';
		}
		if ( $paginate ) {
			$html .= self::pagination( $page, (int) ceil( $data['total'] / $limit ) );
		}
		return $html;
	}

	/**
	 * 一覧の項目を取得する。
	 *
	 * @return array{rows:array[],total:int}
	 */
	private static function list_rows( $query, $has_parent, $need, $image_size, $privileged, $obj ) {
		$statuses = $privileged ? array( 'publish', 'private' ) : 'publish';
		$args     = array(
			'post_type'              => $query['type'],
			'post_status'            => $statuses,
			'posts_per_page'         => $query['limit'],
			'paged'                  => $query['page'],
			'no_found_rows'          => ! $query['paginate'],
			'ignore_sticky_posts'    => true,
			'update_post_term_cache' => false,
		);
		// 同じ値のものの並びがページごとに変わらないよう、2 番目の並び順も決める
		$args['orderby'] = array( $query['orderby'] => $query['order'], ( 'menu_order' === $query['orderby'] ? 'title' : 'ID' ) => $query['order'] );
		if ( ! $privileged ) {
			$args['has_password'] = false;
		}
		$filters = array();
		if ( $has_parent ) {
			// 子孫までたどる場合は、親にする ID を階層ごとに集める（件数に上限）
			$parents = array( $query['parent'] );
			$level   = $parents;
			for ( $d = 2; $obj->hierarchical && $d <= $query['depth'] && $level && count( $parents ) < self::MAX_ITEMS; $d++ ) {
				$level = get_posts( array(
					'post_type'        => $query['type'],
					'post_status'      => $statuses,
					'post_parent__in'  => $level,
					'posts_per_page'   => self::MAX_ITEMS - count( $parents ),
					'fields'           => 'ids',
					'orderby'          => 'ID',
					'order'            => 'ASC',
					'suppress_filters' => false,
				) );
				$parents = array_merge( $parents, array_map( 'intval', $level ) );
			}
			$args['post_parent__in'] = $parents;
			$filters['post_parent__in'] = $parents;
		}
		if ( '' !== $query['taxonomy'] ) {
			$numeric = ! array_filter( $query['terms'], function ( $t ) {
				return ! ctype_digit( $t );
			} );
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- 分類での絞り込みは、この属性の目的そのもの
			$args['tax_query'] = array( array(
				'taxonomy' => $query['taxonomy'],
				'field'    => $numeric ? 'term_id' : 'slug',
				'terms'    => $numeric ? array_map( 'intval', $query['terms'] ) : $query['terms'],
			) );
			$filters['tax_query'] = $args['tax_query']; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- 分類での絞り込みは、この属性の目的そのもの
		}
		if ( $privileged ) {
			// 読めない非公開・パスワード保護のものが件数やページ送りの枠を使わないよう、先にクエリから外す
			$hidden = self::unreadable_ids( $query['type'], $filters, $privileged );
			if ( $hidden ) {
				$args['post__not_in'] = $hidden;
			}
		}
		$q = new \WP_Query( $args );
		if ( $need['thumbnail'] ) {
			update_post_thumbnail_cache( $q );
		}
		$rows = array();
		foreach ( $q->posts as $post ) {
			if ( self::visible( $post, $privileged ) ) {
				$rows[] = self::row( $post, $need, $image_size, false );
			}
		}
		return array( 'rows' => $rows, 'total' => $query['paginate'] ? (int) $q->found_posts : count( $rows ) );
	}

	/**
	 * 非公開・パスワード保護のもののうち、いまの閲覧者が読めないものの ID（一覧の件数・ページ送りから外すため）。
	 * 対象になるのは非公開・パスワード保護のものだけなので、通常は少ない。
	 *
	 * @param string $type       投稿タイプ。
	 * @param array  $filters    一覧と同じ絞り込み（post_parent__in・tax_query）。
	 * @param bool   $privileged 非公開のものを読めるかもしれない人か。
	 * @return int[]
	 */
	private static function unreadable_ids( $type, $filters, $privileged ) {
		$base = array_merge( $filters, array(
			'post_type'              => $type,
			'posts_per_page'         => -1,
			'fields'                 => 'ids',
			'no_found_rows'          => true,
			'ignore_sticky_posts'    => true,
			'update_post_term_cache' => false,
			'suppress_filters'       => false,
		) );
		$ids = array_merge(
			get_posts( array_merge( $base, array( 'post_status' => 'publish', 'has_password' => true ) ) ),
			get_posts( array_merge( $base, array( 'post_status' => 'private' ) ) )
		);
		$out = array();
		foreach ( $ids as $id ) {
			$post = get_post( $id );
			if ( $post && ! self::visible( $post, $privileged ) ) {
				$out[] = (int) $id;
			}
		}
		return $out;
	}

	/**
	 * ページ送り（?wpem_page=N）。
	 *
	 * @param int $page  いまのページ。
	 * @param int $pages 全ページ数。
	 */
	private static function pagination( $page, $pages ) {
		if ( $pages < 2 ) {
			return '';
		}
		$url = function ( $n ) {
			return $n > 1 ? add_query_arg( 'wpem_page', $n ) : remove_query_arg( 'wpem_page' );
		};
		$html = '<nav class="wpem-pagination" aria-label="' . esc_attr__( 'Pagination', 'wp-evo-manager' ) . '">';
		if ( $page > 1 ) {
			$html .= '<a class="wpem-pagination__prev" rel="prev" href="' . esc_url( $url( $page - 1 ) ) . '">' . esc_html__( 'Previous', 'wp-evo-manager' ) . '</a> ';
		}
		/* translators: 1: current page number, 2: total number of pages */
		$html .= '<span class="wpem-pagination__status">' . esc_html( sprintf( __( 'Page %1$s of %2$s', 'wp-evo-manager' ), number_format_i18n( $page ), number_format_i18n( $pages ) ) ) . '</span>';
		if ( $page < $pages ) {
			$html .= ' <a class="wpem-pagination__next" rel="next" href="' . esc_url( $url( $page + 1 ) ) . '">' . esc_html__( 'Next', 'wp-evo-manager' ) . '</a>';
		}
		return $html . '</nav>';
	}

	/**
	 * 属性の真偽（1・true・yes・on）。
	 *
	 * @param mixed $value 値。
	 */
	private static function truthy( $value ) {
		return in_array( strtolower( trim( (string) $value ) ), array( '1', 'true', 'yes', 'on' ), true );
	}

	// ---- 「部品」での案内 ----

	/**
	 * 「部品」の一覧・挿入の画面に出す説明（属性・差し込み・使用例）。
	 *
	 * @return array tag => 説明。
	 */
	public static function docs() {
		$placeholders = __( 'Placeholders for item templates: {title}, {url}, {id}, {classes}, {excerpt}, {date}, {thumbnail} (featured image URL) and {field:name} (custom field). Values are escaped for the position where they are inserted.', 'wp-evo-manager' );
		return array(
			'wpem_menu' => array(
				'description' => __( 'A nested menu built from the content tree (parents, children and order). The MODX equivalent of Wayfinder.', 'wp-evo-manager' ),
				'attributes'  => array(
					array( 'parent', '0', __( 'Where to start: a page ID, a slug path (about/history), “current” (the page being viewed) or “root”.', 'wp-evo-manager' ) ),
					array( 'depth', '2', __( 'How many levels to show (up to 10).', 'wp-evo-manager' ) ),
					array( 'type', 'page', __( 'Post type.', 'wp-evo-manager' ) ),
					array( 'exclude', '', __( 'IDs to leave out, separated by commas.', 'wp-evo-manager' ) ),
					array( 'include_parent', '', __( 'Set to 1 to show the parent itself as the first item.', 'wp-evo-manager' ) ),
					array( 'class', '', __( 'Extra class names for the outer element.', 'wp-evo-manager' ) ),
					array( 'current_class', 'is-current', __( 'Class name for the page being viewed.', 'wp-evo-manager' ) ),
					array( 'ancestor_class', 'is-ancestor', __( 'Class name for the ancestors of the page being viewed.', 'wp-evo-manager' ) ),
					array( 'item_tpl', '', __( 'Name of a shortcode created on this screen to use as the item template. Add {children} where the submenu goes.', 'wp-evo-manager' ) ),
				),
				'notes'       => array(
					__( 'Only published items without a password are shown. Items with “Show in menus” turned off on the edit screen are left out together with their children, and the “Menu title” is used when it is set.', 'wp-evo-manager' ),
					$placeholders,
				),
				'examples'    => array(
					'[wpem_menu]',
					'[wpem_menu parent="current" depth="1"]',
					'[wpem_menu parent="about" include_parent="1" class="side-nav"]',
				),
			),
			'wpem_list' => array(
				'description' => __( 'A list of child pages or posts. The MODX equivalent of Ditto.', 'wp-evo-manager' ),
				'attributes'  => array(
					array( 'parent', '', __( 'List the children of this page: an ID, a slug path, “current” or “root”. Leave empty to list everything of the post type.', 'wp-evo-manager' ) ),
					array( 'type', '', __( 'Post type. When omitted: page if a parent is given, otherwise post.', 'wp-evo-manager' ) ),
					array( 'depth', '1', __( '1 lists children only; 2 or more includes descendants.', 'wp-evo-manager' ) ),
					array( 'limit', '10', __( 'Number of items (per page, up to 100).', 'wp-evo-manager' ) ),
					array( 'orderby', '', __( 'menu_order, date, title or modified. Default: menu_order for hierarchical types, otherwise date.', 'wp-evo-manager' ) ),
					array( 'order', '', __( 'ASC or DESC. Default: DESC for dates, otherwise ASC.', 'wp-evo-manager' ) ),
					array( 'taxonomy', '', __( 'Taxonomy to filter by (use together with terms).', 'wp-evo-manager' ) ),
					array( 'terms', '', __( 'Term slugs or IDs, separated by commas.', 'wp-evo-manager' ) ),
					array( 'tpl', '', __( 'Name of a shortcode created on this screen to use as the item template.', 'wp-evo-manager' ) ),
					array( 'wrap_tpl', '', __( 'Name of a shortcode to use as the outer template. Add {items} where the items go.', 'wp-evo-manager' ) ),
					array( 'paginate', '', __( 'Set to 1 to add previous/next links (?wpem_page=N).', 'wp-evo-manager' ) ),
					array( 'empty', '', __( 'Text shown when there are no items.', 'wp-evo-manager' ) ),
					array( 'class', '', __( 'Extra class names for the outer element.', 'wp-evo-manager' ) ),
				),
				'notes'       => array(
					__( 'Only published items without a password are shown. Without tpl, each item is a link in a list.', 'wp-evo-manager' ),
					$placeholders,
				),
				'examples'    => array(
					'[wpem_list type="post" limit="5"]',
					'[wpem_list parent="current"]',
					'[wpem_list type="post" taxonomy="category" terms="news" limit="10" paginate="1"]',
				),
			),
		);
	}
}
