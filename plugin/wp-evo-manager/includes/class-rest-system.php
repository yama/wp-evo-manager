<?php
/**
 * システム系 REST API（/wpem/v1/*）: 表示モード、セットアップ、テーマ、設定、ダッシュボード。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * システム API。
 */
class Rest_System {

	const NS = Rest_Util::NS;

	/**
	 * タイムゾーンの値のうち、UTC オフセットの形（例: UTC+9）。標準画面と同じく gmt_offset に保存する。
	 */
	const UTC_OFFSET_PATTERN = '/^UTC([+-]?[0-9.]+)$/';

	/**
	 * プラグインの検索で返す件数（標準の画面の 1 ページ分より少なく、見比べやすい数）。
	 */
	const PLUGIN_SEARCH_PER_PAGE = 12;

	/**
	 * 設定画面で扱うオプションの表。取得（get_settings）と保存（update_settings）は、この表を 1 本のループで回す。
	 *
	 * 各項目のキー:
	 *   section   画面の区分。
	 *   type      値の型（bool / int / string / open / list）。受け取った値はまずこの型にそろえ（coerce）、取得の値もこの型で返す（cast）。
	 *   read      取得: 画面に返す値（型をそろえる前）を返す。省略時は get_option( キー )。
	 *   sanitize  保存: 型をそろえた値を受け取り、保存する値か WP_Error（その項目のエラー。文言を errors に返す）を返す。
	 *   save      保存: sanitize した値を保存する。省略時は update_option( キー, 値 )。
	 *   rewrite   true なら、保存したあとに書き換えの規則を作り直す（パーマリンク）。
	 *
	 * コアの設定と当プラグインの設定は、sanitize の既定が違う:
	 *
	 *   | 表                       | sanitize の既定      | 検証のある項目                                   |
	 *   | ------------------------ | -------------------- | ------------------------------------------------ |
	 *   | core_setting_fields()    | sanitize_option()    | 検証してから sanitize_option()（core_check()）   |
	 *   | manager_setting_fields() | 型をそろえた値のまま | 項目の sanitize で決まった値の形にそろえる・検証 |
	 *
	 * 設定を足すときは、どちらかの表に 1 項目足す。
	 *
	 * @return array<string,array>
	 */
	public static function setting_fields() {
		$fields = array();
		foreach ( self::core_setting_fields() as $key => $f ) {
			$fields[ $key ] = $f + array(
				'sanitize' => function ( $value ) use ( $key ) {
					return sanitize_option( $key, $value );
				},
			);
		}
		foreach ( self::manager_setting_fields() as $key => $f ) {
			$fields[ $key ] = $f + array(
				'sanitize' => function ( $value ) {
					return $value;
				},
			);
		}
		foreach ( $fields as $key => $f ) {
			$fields[ $key ] = $f + array(
				'read' => function () use ( $key ) {
					return get_option( $key );
				},
				'save' => function ( $value ) use ( $key ) {
					update_option( $key, $value );
				},
			);
		}
		return $fields;
	}

	/**
	 * WordPress のコアの設定。保存時は WordPress の sanitize_option() を必ず通す。
	 *
	 * @return array<string,array>
	 */
	private static function core_setting_fields() {
		$page_or_empty = function ( $value ) {
			return ! $value || 'page' === get_post_type( $value );
		};
		// パーマリンクは $wp_rewrite を通して保存する（その中で update_option する）
		$save_rewrite = function ( $method ) {
			return function ( $value ) use ( $method ) {
				global $wp_rewrite;
				$wp_rewrite->$method( $value );
			};
		};
		return array(
			// 一般。
			'blogname'               => array( 'section' => 'general', 'type' => 'string' ),
			'blogdescription'        => array( 'section' => 'general', 'type' => 'string' ),
			'admin_email'            => array(
				'section'  => 'general',
				'type'     => 'string',
				'sanitize' => self::core_check( 'admin_email', 'is_email', __( 'Invalid email address.', 'wp-evo-manager' ) ),
			),
			'users_can_register'     => array( 'section' => 'general', 'type' => 'bool' ),
			'default_role'           => array(
				'section'  => 'general',
				'type'     => 'string',
				// 新規ユーザーの既定の権限グループは、存在する権限グループのみ。管理者は不可（登録を許可した場合に危険なため）。
				'sanitize' => self::core_check(
					'default_role',
					function ( $value ) {
						return get_role( $value ) && 'administrator' !== $value;
					},
					__( 'Invalid default role for new users.', 'wp-evo-manager' )
				),
			),
			'timezone_string'        => array(
				'section'  => 'general',
				'type'     => 'string',
				// 未設定なら UTC オフセット指定（例: UTC+9）。
				'read'     => function () {
					$timezone = (string) get_option( 'timezone_string' );
					if ( $timezone ) {
						return $timezone;
					}
					$offset = (float) get_option( 'gmt_offset' );
					return 'UTC' . ( $offset >= 0 ? '+' : '' ) . $offset;
				},
				// UTC オフセットはタイムゾーンの名前ではないので、sanitize_option() を通さず、gmt_offset に保存する値（配列）にして save へ渡す。
				// オフセットかどうかは、sanitize_option() の前の入力で決める（フィルターが名前を UTC+x の形に変えても、オフセットとしては保存しない）
				'sanitize' => function ( $value ) {
					if ( preg_match( self::UTC_OFFSET_PATTERN, $value, $m ) ) {
						return array( 'gmt_offset' => (float) $m[1] );
					}
					$check = self::core_check(
						'timezone_string',
						function ( $value ) {
							return in_array( $value, timezone_identifiers_list(), true );
						},
						__( 'Invalid timezone.', 'wp-evo-manager' )
					);
					return $check( $value );
				},
				// 標準画面と同様、UTC オフセットは gmt_offset に保存する。
				'save'     => function ( $value ) {
					if ( is_array( $value ) ) {
						update_option( 'gmt_offset', $value['gmt_offset'] );
						update_option( 'timezone_string', '' );
						return;
					}
					update_option( 'timezone_string', $value );
				},
			),
			'date_format'            => array( 'section' => 'general', 'type' => 'string' ),
			'time_format'            => array( 'section' => 'general', 'type' => 'string' ),
			'start_of_week'          => array( 'section' => 'general', 'type' => 'int' ),
			'WPLANG'                 => array(
				'section'  => 'general',
				'type'     => 'string',
				'sanitize' => self::core_check(
					'WPLANG',
					function ( $value ) {
						return '' === $value || in_array( $value, get_available_languages(), true );
					},
					__( 'Invalid language.', 'wp-evo-manager' )
				),
			),
			// 投稿設定。
			'default_category'       => array( 'section' => 'writing', 'type' => 'int' ),
			'default_post_format'    => array( 'section' => 'writing', 'type' => 'string' ),
			'use_smilies'            => array( 'section' => 'writing', 'type' => 'bool' ),
			// 表示設定。
			'show_on_front'          => array( 'section' => 'reading', 'type' => 'string' ),
			'page_on_front'          => array(
				'section'  => 'reading',
				'type'     => 'int',
				'sanitize' => self::core_check( 'page_on_front', $page_or_empty, __( 'Please specify a page.', 'wp-evo-manager' ) ),
			),
			'page_for_posts'         => array(
				'section'  => 'reading',
				'type'     => 'int',
				'sanitize' => self::core_check( 'page_for_posts', $page_or_empty, __( 'Please specify a page.', 'wp-evo-manager' ) ),
			),
			'posts_per_page'         => array( 'section' => 'reading', 'type' => 'int' ),
			'posts_per_rss'          => array( 'section' => 'reading', 'type' => 'int' ),
			'rss_use_excerpt'        => array( 'section' => 'reading', 'type' => 'bool' ),
			'blog_public'            => array( 'section' => 'reading', 'type' => 'bool' ),
			// ディスカッション。
			'default_pingback_flag'  => array( 'section' => 'discussion', 'type' => 'bool' ),
			'default_ping_status'    => array( 'section' => 'discussion', 'type' => 'open' ),
			'default_comment_status' => array( 'section' => 'discussion', 'type' => 'open' ),
			'require_name_email'     => array( 'section' => 'discussion', 'type' => 'bool' ),
			'comment_registration'   => array( 'section' => 'discussion', 'type' => 'bool' ),
			'close_comments_for_old_posts' => array( 'section' => 'discussion', 'type' => 'bool' ),
			'close_comments_days_old' => array( 'section' => 'discussion', 'type' => 'int' ),
			'thread_comments'        => array( 'section' => 'discussion', 'type' => 'bool' ),
			'comments_notify'        => array( 'section' => 'discussion', 'type' => 'bool' ),
			'moderation_notify'      => array( 'section' => 'discussion', 'type' => 'bool' ),
			'comment_moderation'     => array( 'section' => 'discussion', 'type' => 'bool' ),
			'comment_previously_approved' => array( 'section' => 'discussion', 'type' => 'bool' ),
			'show_avatars'           => array( 'section' => 'discussion', 'type' => 'bool' ),
			// メディア。
			'thumbnail_size_w'       => array( 'section' => 'media', 'type' => 'int' ),
			'thumbnail_size_h'       => array( 'section' => 'media', 'type' => 'int' ),
			'thumbnail_crop'         => array( 'section' => 'media', 'type' => 'bool' ),
			'medium_size_w'          => array( 'section' => 'media', 'type' => 'int' ),
			'medium_size_h'          => array( 'section' => 'media', 'type' => 'int' ),
			'large_size_w'           => array( 'section' => 'media', 'type' => 'int' ),
			'large_size_h'           => array( 'section' => 'media', 'type' => 'int' ),
			'uploads_use_yearmonth_folders' => array( 'section' => 'media', 'type' => 'bool' ),
			// パーマリンク。
			'permalink_structure'    => array( 'section' => 'permalink', 'type' => 'string', 'save' => $save_rewrite( 'set_permalink_structure' ), 'rewrite' => true ),
			'category_base'          => array( 'section' => 'permalink', 'type' => 'string', 'save' => $save_rewrite( 'set_category_base' ), 'rewrite' => true ),
			'tag_base'               => array( 'section' => 'permalink', 'type' => 'string', 'save' => $save_rewrite( 'set_tag_base' ), 'rewrite' => true ),
		);
	}

	/**
	 * 当プラグインの設定。sanitize_option() は通さず、項目の sanitize で決まった値の形にそろえる。
	 *
	 * @return array<string,array>
	 */
	private static function manager_setting_fields() {
		return array(
			Mode::OPTION_DEFAULT_MODE     => array(
				'section'  => 'manager',
				'type'     => 'string',
				'read'     => array( Mode::class, 'get_default_mode' ),
				'sanitize' => function ( $value ) {
					return 'classic' === $value ? 'classic' : 'evo';
				},
			),
			// 本文エディタのスタイル（class-editor-styles.php）。同じサイトのスタイルシートだけ・クラス名の形だけを通す（不正なら保存せず、その項目のエラーにする）
			Editor_Styles::OPTION_CSS     => array(
				'section'  => 'manager',
				'type'     => 'string',
				'sanitize' => function ( $value ) {
					return self::cleaned_value( Editor_Styles::sanitize_css( $value ) );
				},
			),
			Editor_Styles::OPTION_MODE    => array(
				'section'  => 'manager',
				'type'     => 'string',
				'read'     => array( Editor_Styles::class, 'mode' ),
				'sanitize' => function ( $value ) {
					return in_array( $value, Editor_Styles::MODES, true ) ? $value : new \WP_Error( 'wpem_invalid_setting', __( 'Invalid value.', 'wp-evo-manager' ) );
				},
			),
			Editor_Styles::OPTION_FORMATS => array(
				'section'  => 'manager',
				'type'     => 'string',
				'sanitize' => function ( $value ) {
					return self::cleaned_value( Editor_Styles::parse_formats( $value ) );
				},
			),
			// 操作の記録（class-activity-log.php）。未保存なら既定（記録する）
			Activity_Log::OPTION_ENABLED  => array(
				'section' => 'manager',
				'type'    => 'bool',
				'read'    => array( Activity_Log::class, 'is_enabled' ),
			),
			// 並び順を間隔のある値で持つか（class-rest-tree.php）。
			// 切り替えても既存の値は書き換えない（次に移動したときに、その方式で兄弟を扱う）
			Rest_Tree::OPTION_SPARSE      => array( 'section' => 'manager', 'type' => 'bool' ),
			// 編集画面の AI アシスタント（class-ai-assistant.php）。既定はオフ
			Ai_Assistant::OPTION_ENABLED  => array( 'section' => 'manager', 'type' => 'bool' ),
			// サイトの停止（class-maintenance.php）。
			Maintenance::OPTION_STATUS    => array(
				'section'  => 'manager',
				'type'     => 'string',
				'read'     => function () {
					return Maintenance::is_offline() ? 'offline' : 'online';
				},
				'sanitize' => function ( $value ) {
					return 'offline' === $value ? 'offline' : 'online';
				},
			),
			Maintenance::OPTION_MODE      => array(
				'section'  => 'manager',
				'type'     => 'string',
				'read'     => function () {
					return 'page' === get_option( Maintenance::OPTION_MODE ) ? 'page' : 'message';
				},
				'sanitize' => function ( $value ) {
					return 'page' === $value ? 'page' : 'message';
				},
			),
			Maintenance::OPTION_PAGE      => array(
				'section'  => 'manager',
				'type'     => 'int',
				'sanitize' => function ( $value ) {
					if ( $value && ! Maintenance::is_valid_page( $value ) ) {
						return new \WP_Error( 'wpem_invalid_setting', __( 'Please choose a published page without a password (the posts page cannot be used).', 'wp-evo-manager' ) );
					}
					return $value;
				},
			),
			Maintenance::OPTION_MESSAGE   => array(
				'section'  => 'manager',
				'type'     => 'string',
				'sanitize' => 'sanitize_textarea_field',
			),
			// 見られる権限グループ。存在する権限グループだけを、カンマ区切りで保存する
			Maintenance::OPTION_ROLES     => array(
				'section'  => 'manager',
				'type'     => 'list',
				'read'     => array( Maintenance::class, 'allowed_roles' ),
				'sanitize' => function ( $value ) {
					return implode( ',', array_values( array_filter( array_map( 'sanitize_key', $value ), 'get_role' ) ) );
				},
			),
		);
	}

	/**
	 * コアの設定の sanitize を作る: 検証に通れば sanitize_option() を通した値、通らなければ WP_Error。
	 *
	 * @param string   $key      オプション名。
	 * @param callable $is_valid 検証（値を受け取り、真偽を返す）。
	 * @param string   $message  通らないときのエラーの文言。
	 * @return callable
	 */
	private static function core_check( $key, $is_valid, $message ) {
		return function ( $value ) use ( $key, $is_valid, $message ) {
			if ( ! call_user_func( $is_valid, $value ) ) {
				return new \WP_Error( 'wpem_invalid_setting', $message );
			}
			return sanitize_option( $key, $value );
		};
	}

	/**
	 * Editor_Styles の検証の結果（array( 'value' => 保存する値 ) か WP_Error）から、保存する値を取り出す。
	 *
	 * @param array|\WP_Error $result 検証の結果。
	 * @return mixed
	 */
	private static function cleaned_value( $result ) {
		return is_wp_error( $result ) ? $result : $result['value'];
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
		$admin = function () {
			return current_user_can( 'manage_options' );
		};
		register_rest_route( self::NS, '/mode', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'set_mode' ),
			'permission_callback' => 'is_user_logged_in',
			'args'                => array(
				'mode' => array( 'type' => 'string', 'required' => true, 'enum' => array( 'evo', 'classic' ) ),
			),
		) );

		register_rest_route( self::NS, '/dashboard', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'dashboard' ),
			'permission_callback' => function () {
				return Mode::user_can_use();
			},
		) );

		register_rest_route( self::NS, '/settings', array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'get_settings' ),
				'permission_callback' => $admin,
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'update_settings' ),
				'permission_callback' => $admin,
			),
		) );

		// 本文エディタの設定（スタイルシート・スタイルの選択肢）。テーマを替えたあとに、再読み込みなしで画面に反映するために使う
		// （有効化の要求の中では、前のテーマが登録したエディタ用スタイルのままなので、別の要求で取り直す）
		register_rest_route( self::NS, '/editor-styles', array(
			'methods'             => 'GET',
			'callback'            => function () {
				return rest_ensure_response( Editor_Styles::config() );
			},
			'permission_callback' => function () {
				return Mode::user_can_use();
			},
		) );

		register_rest_route( self::NS, '/themes/activate', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'activate_theme' ),
			'permission_callback' => function () {
				return current_user_can( 'switch_themes' );
			},
			'args'                => array(
				'stylesheet' => array( 'type' => 'string', 'required' => true ),
			),
		) );

		// WordPress.org のプラグインの検索。インストールの前に、候補の一覧と詳細を見せるため（コアの REST には検索がない）
		register_rest_route( self::NS, '/plugins/search', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'search_plugins' ),
			'permission_callback' => function () {
				return current_user_can( 'install_plugins' );
			},
			'args'                => array(
				'search' => array( 'type' => 'string', 'required' => true, 'minLength' => 1, 'maxLength' => 100 ),
			),
		) );

		register_rest_route( self::NS, '/welcome/complete', array(
			'methods'             => 'POST',
			'callback'            => function () {
				Welcome::complete();
				return rest_ensure_response( array( 'done' => true ) );
			},
			'permission_callback' => function () {
				return Mode::user_can_use();
			},
		) );
	}

	/**
	 * 表示モードの変更。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function set_mode( $req ) {
		Mode::set_mode( (string) $req['mode'] );
		return rest_ensure_response( array(
			'mode'     => Mode::get_mode(),
			'redirect' => 'classic' === $req['mode'] ? admin_url( 'index.php' ) : Mode::manager_url(),
		) );
	}

	/**
	 * ダッシュボード（MODX のホーム画面に相当: 最近の編集・予約・下書き・サイト情報）。
	 */
	public static function dashboard() {
		$types = array();
		foreach ( Admin_Page::post_types() as $t ) {
			$types[] = $t['name'];
		}
		$q = function ( $args ) use ( $types ) {
			$out = array();
			foreach ( get_posts( array_merge( array(
				'post_type'        => $types,
				'posts_per_page'   => 10,
				'suppress_filters' => false,
			), $args ) ) as $p ) {
				if ( current_user_can( 'edit_post', $p->ID ) ) {
					$node            = Rest_Tree::node( $p );
					$node['author']  = get_the_author_meta( 'display_name', $p->post_author );
					$out[]           = $node;
				}
			}
			return $out;
		};

		$counts = array();
		foreach ( Admin_Page::post_types() as $t ) {
			$c        = wp_count_posts( $t['name'] );
			$counts[] = array(
				'name'    => $t['name'],
				'label'   => $t['label'],
				'publish' => (int) $c->publish,
				'draft'   => (int) $c->draft,
				'pending' => (int) $c->pending,
				'future'  => (int) $c->future,
				'private' => (int) $c->private,
				'trash'   => isset( $c->trash ) ? (int) $c->trash : 0,
			);
		}
		$theme    = wp_get_theme();
		$comments = wp_count_comments();

		$unpublishing = array();
		foreach ( Unpublish::upcoming( $types ) as $p ) {
			if ( current_user_can( 'edit_post', $p->ID ) ) {
				$unpublishing[] = Rest_Tree::node( $p );
			}
		}

		return rest_ensure_response( array(
			'recent'    => $q( array( 'orderby' => 'modified', 'order' => 'DESC', 'post_status' => array( 'publish', 'future', 'draft', 'pending', 'private' ) ) ),
			'scheduled' => $q( array( 'orderby' => 'date', 'order' => 'ASC', 'post_status' => 'future' ) ),
			// 公開終了を待っているコンテンツ（日時の早い順。各項目の unpublish がその日時）
			'unpublishing' => $unpublishing,
			'drafts'    => $q( array( 'orderby' => 'modified', 'order' => 'DESC', 'post_status' => array( 'draft', 'pending' ), 'author' => get_current_user_id() ) ),
			'counts'    => $counts,
			'comments'  => array( 'moderated' => (int) $comments->moderated, 'approved' => (int) $comments->approved ),
			'system'    => array(
				'wp'      => get_bloginfo( 'version' ),
				'php'     => PHP_VERSION,
				'theme'   => $theme->get( 'Name' ) . ' ' . $theme->get( 'Version' ),
				'plugins' => count( (array) get_option( 'active_plugins', array() ) ),
				'public'  => (bool) get_option( 'blog_public' ),
				'debug'   => defined( 'WP_DEBUG' ) && WP_DEBUG,
			),
		) );
	}

	/**
	 * 設定の取得（選択肢も含む）。
	 *
	 * ページを選ぶ項目（フロントページ・投稿ページ・停止中に表示するページ）は、画面がツリーから選ぶので選択肢を返さず、
	 * いま選ばれているページのタイトルだけを返す（page_titles。ページが数千件あっても大きくならないように）。
	 */
	public static function get_settings() {
		$values = array();
		foreach ( self::setting_fields() as $key => $f ) {
			$values[ $key ] = self::cast( call_user_func( $f['read'] ), $f['type'] );
		}

		require_once ABSPATH . 'wp-admin/includes/translation-install.php';
		$languages = array( array( 'value' => '', 'label' => 'English (United States)' ) );
		foreach ( get_available_languages() as $lang ) {
			$languages[] = array( 'value' => $lang, 'label' => $lang );
		}
		// ページを選ぶ項目の、いまの値のタイトル（ゴミ箱へ移した・消したページは、画面で ID と「見つからない」を出す）
		$titles = array();
		foreach ( array( 'page_on_front', 'page_for_posts', Maintenance::OPTION_PAGE ) as $key ) {
			$post = $values[ $key ] ? get_post( $values[ $key ] ) : null;
			if ( $post && 'page' === $post->post_type && 'trash' !== $post->post_status ) {
				$titles[ $values[ $key ] ] = $post->post_title;
			}
		}
		$cats = array();
		foreach ( get_categories( array( 'hide_empty' => false ) ) as $c ) {
			$cats[] = array( 'value' => $c->term_id, 'label' => $c->name );
		}
		$formats = array();
		foreach ( get_post_format_strings() as $k => $label ) {
			$formats[] = array( 'value' => 'standard' === $k ? '0' : $k, 'label' => $label );
		}

		return rest_ensure_response( array(
			'values'  => $values,
			'choices' => array(
				'timezones'  => self::timezones(),
				'languages'  => $languages,
				'categories' => $cats,
				'formats'    => $formats,
				'roles'      => array_map( function ( $k, $v ) {
					return array( 'value' => $k, 'label' => translate_user_role( $v ) );
				}, array_keys( wp_roles()->get_names() ), wp_roles()->get_names() ),
			),
			'page_titles' => (object) $titles,
		) );
	}

	/**
	 * タイムゾーンの選択肢。
	 */
	private static function timezones() {
		$out = array();
		foreach ( timezone_identifiers_list() as $tz ) {
			$out[] = array( 'value' => $tz, 'label' => $tz );
		}
		foreach ( array( -12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 5.5, 6, 7, 8, 9, 10, 11, 12, 13, 14 ) as $o ) {
			$label = 'UTC' . ( $o >= 0 ? '+' : '' ) . $o;
			$out[] = array( 'value' => $label, 'label' => $label );
		}
		return $out;
	}

	/**
	 * 型変換。
	 *
	 * @param mixed  $v    値。
	 * @param string $type 型。
	 */
	private static function cast( $v, $type ) {
		switch ( $type ) {
			case 'bool':
				return (bool) $v;
			case 'int':
				return (int) $v;
			case 'open':
				return 'open' === $v;
			case 'list':
				return array_values( (array) $v );
		}
		return (string) $v;
	}

	/**
	 * 受け取った値を項目の型にそろえる。型の違う値（一覧の項目に文字列、ほかの項目に配列など）は null（その項目を無視する）。
	 *
	 * @param mixed  $value 値。
	 * @param string $type  型。
	 * @return mixed|null
	 */
	private static function coerce( $value, $type ) {
		// 一覧（権限グループなど）だけは配列で受け取る
		if ( 'list' === $type ? ! is_array( $value ) : ! is_scalar( $value ) ) {
			return null;
		}
		switch ( $type ) {
			case 'list':
				return array_values( array_filter( $value, 'is_string' ) );
			case 'bool':
				return $value ? 1 : 0;
			case 'int':
				return (int) $value;
			case 'open':
				return $value ? 'open' : 'closed';
		}
		return (string) $value;
	}

	/**
	 * 設定の保存。設定の表（setting_fields()）にある項目だけを、項目の sanitize を通して保存する。
	 * 不正な値は保存せず、その項目のエラー（errors）にする（ほかの項目は保存する）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function update_settings( $req ) {
		$fields  = self::setting_fields();
		$input   = (array) $req->get_json_params();
		$updated = array();
		$errors  = array();
		$rewrite = false;

		foreach ( $input as $key => $value ) {
			if ( ! isset( $fields[ $key ] ) ) {
				continue;
			}
			$field = $fields[ $key ];
			$value = self::coerce( $value, $field['type'] );
			if ( null === $value ) {
				continue;
			}
			$clean = call_user_func( $field['sanitize'], $value );
			if ( is_wp_error( $clean ) ) {
				$errors[ $key ] = $clean->get_error_message();
				continue;
			}
			call_user_func( $field['save'], $clean );
			if ( ! empty( $field['rewrite'] ) ) {
				$rewrite = true;
			}
			$updated[] = $key;
		}

		$notice = '';
		if ( $rewrite ) {
			// 標準のパーマリンク設定画面と同じく、.htaccess（Apache）/ web.config（IIS）も書き換える（hard flush）。
			// 書き込みに使う関数は管理画面用のファイルにあるため、REST の要求でも読み込んでおく
			require_once ABSPATH . 'wp-admin/includes/file.php';
			require_once ABSPATH . 'wp-admin/includes/misc.php';
			flush_rewrite_rules( true );
			// 書き込めなかった場合は、標準画面と同じく手動での更新が必要なことを知らせる
			if ( got_mod_rewrite() && get_option( 'permalink_structure' ) ) {
				$htaccess = get_home_path() . '.htaccess';
				// 標準のパーマリンク設定画面（wp-admin/options-permalink.php）と同じ判定。wp_is_writable() は WordPress の関数
				$writable = ( ! file_exists( $htaccess ) && wp_is_writable( get_home_path() ) ) || wp_is_writable( $htaccess );
				if ( ! $writable ) {
					$notice = __( 'Could not write to .htaccess. Please update .htaccess manually with the rules shown on the standard Permalink Settings screen.', 'wp-evo-manager' );
				}
			}
		}
		$settings            = self::get_settings()->get_data();
		$settings['updated'] = $updated;
		$settings['errors']  = $errors;
		$settings['notice']  = $notice;
		// 本文エディタの設定を、再読み込みなしで画面に反映できるように返す
		$settings['editor']  = Editor_Styles::config();
		// AI アシスタントのオン・オフと使える状態も、再読み込みなしで編集画面に反映できるように返す
		$settings['ai']      = Ai_Assistant::boot_data();
		return rest_ensure_response( $settings );
	}

	/**
	 * テーマの有効化。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function activate_theme( $req ) {
		$theme = wp_get_theme( (string) $req['stylesheet'] );
		if ( ! $theme->exists() || ! $theme->is_allowed() ) {
			return new \WP_Error( 'wpem_theme_not_found', __( 'Theme not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
		}
		if ( $theme->errors() ) {
			return new \WP_Error( 'wpem_theme_broken', $theme->errors()->get_error_message(), array( 'status' => 400 ) );
		}
		switch_theme( $theme->get_stylesheet() );
		return rest_ensure_response( array( 'stylesheet' => get_stylesheet() ) );
	}

	/**
	 * WordPress.org のプラグインを検索する（標準の「新規プラグインを追加」の検索と同じ plugins_api()）。
	 * 画面でそのまま文字として出せるよう、タグを除き、実体参照を戻した値を返す。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function search_plugins( $req ) {
		require_once ABSPATH . 'wp-admin/includes/plugin-install.php';
		$res = plugins_api(
			'query_plugins',
			array(
				'search'   => trim( (string) $req['search'] ),
				'per_page' => self::PLUGIN_SEARCH_PER_PAGE,
				// 一覧に出す値は、既定に頼らず明示して求める（既定で返らない項目がある）
				'fields'   => array(
					'short_description' => true,
					'icons'             => true,
					'rating'            => true,
					'num_ratings'       => true,
					'active_installs'   => true,
					'last_updated'      => true,
					'requires'          => true,
					'tested'            => true,
					'requires_php'      => true,
					'description'       => false,
					'sections'          => false,
					'banners'           => false,
					'tags'              => false,
				),
			)
		);
		if ( is_wp_error( $res ) ) {
			return new \WP_Error( 'wpem_plugin_search_failed', $res->get_error_message(), array( 'status' => 502 ) );
		}
		$text  = function ( $v ) {
			return html_entity_decode( wp_strip_all_tags( (string) $v ), ENT_QUOTES, 'UTF-8' );
		};
		$items = array();
		foreach ( (array) $res->plugins as $p ) {
			$p     = (array) $p;
			$icons = isset( $p['icons'] ) ? (array) $p['icons'] : array();
			$icon  = $icons['1x'] ?? $icons['svg'] ?? $icons['default'] ?? '';
			$slug  = sanitize_key( $p['slug'] ?? '' );
			if ( '' === $slug ) {
				continue;
			}
			$items[] = array(
				'slug'              => $slug,
				'name'              => $text( $p['name'] ?? $slug ),
				'version'           => $text( $p['version'] ?? '' ),
				'author'            => $text( $p['author'] ?? '' ),
				'short_description' => $text( $p['short_description'] ?? '' ),
				'icon'              => esc_url_raw( $icon ),
				'rating'            => (int) ( $p['rating'] ?? 0 ),
				'num_ratings'       => (int) ( $p['num_ratings'] ?? 0 ),
				'active_installs'   => (int) ( $p['active_installs'] ?? 0 ),
				'last_updated'      => $text( $p['last_updated'] ?? '' ),
				'requires'          => $text( $p['requires'] ?? '' ),
				'tested'            => $text( $p['tested'] ?? '' ),
				'requires_php'      => $text( $p['requires_php'] ?? '' ),
			);
		}
		return rest_ensure_response( array( 'plugins' => $items ) );
	}
}
