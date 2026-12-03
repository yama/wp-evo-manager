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
	 * 設定画面で扱うオプション。
	 * type: 値の型 / section: 画面の区分。保存時は WordPress の sanitize_option() を必ず通す。
	 *
	 * @return array<string,array>
	 */
	public static function setting_fields() {
		return array(
			// 一般。
			'blogname'               => array( 'section' => 'general', 'type' => 'string' ),
			'blogdescription'        => array( 'section' => 'general', 'type' => 'string' ),
			'admin_email'            => array( 'section' => 'general', 'type' => 'string' ),
			'users_can_register'     => array( 'section' => 'general', 'type' => 'bool' ),
			'default_role'           => array( 'section' => 'general', 'type' => 'string' ),
			'timezone_string'        => array( 'section' => 'general', 'type' => 'string' ),
			'date_format'            => array( 'section' => 'general', 'type' => 'string' ),
			'time_format'            => array( 'section' => 'general', 'type' => 'string' ),
			'start_of_week'          => array( 'section' => 'general', 'type' => 'int' ),
			'WPLANG'                 => array( 'section' => 'general', 'type' => 'string' ),
			// 投稿設定。
			'default_category'       => array( 'section' => 'writing', 'type' => 'int' ),
			'default_post_format'    => array( 'section' => 'writing', 'type' => 'string' ),
			'use_smilies'            => array( 'section' => 'writing', 'type' => 'bool' ),
			// 表示設定。
			'show_on_front'          => array( 'section' => 'reading', 'type' => 'string' ),
			'page_on_front'          => array( 'section' => 'reading', 'type' => 'int' ),
			'page_for_posts'         => array( 'section' => 'reading', 'type' => 'int' ),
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
			'permalink_structure'    => array( 'section' => 'permalink', 'type' => 'string' ),
			'category_base'          => array( 'section' => 'permalink', 'type' => 'string' ),
			'tag_base'               => array( 'section' => 'permalink', 'type' => 'string' ),
			// 当プラグイン。
			Mode::OPTION             => array( 'section' => 'manager', 'type' => 'string' ),
			// 本文エディタのスタイル（class-editor-styles.php）。
			Editor_Styles::OPTION_CSS     => array( 'section' => 'manager', 'type' => 'string' ),
			Editor_Styles::OPTION_MODE    => array( 'section' => 'manager', 'type' => 'string' ),
			Editor_Styles::OPTION_FORMATS => array( 'section' => 'manager', 'type' => 'string' ),
			// 操作の記録（class-activity-log.php）。
			Activity_Log::OPTION     => array( 'section' => 'manager', 'type' => 'bool' ),
			// 並び順を間隔のある値で持つか（class-rest-tree.php）。
			Rest_Tree::OPTION_SPARSE => array( 'section' => 'manager', 'type' => 'bool' ),
			// サイトの停止（class-maintenance.php）。
			Maintenance::OPTION_STATUS  => array( 'section' => 'manager', 'type' => 'string' ),
			Maintenance::OPTION_MODE    => array( 'section' => 'manager', 'type' => 'string' ),
			Maintenance::OPTION_PAGE    => array( 'section' => 'manager', 'type' => 'int' ),
			Maintenance::OPTION_MESSAGE => array( 'section' => 'manager', 'type' => 'string' ),
			Maintenance::OPTION_ROLES   => array( 'section' => 'manager', 'type' => 'list' ),
		);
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
				return current_user_can( 'edit_posts' );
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
				return current_user_can( 'edit_posts' );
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

		register_rest_route( self::NS, '/welcome/complete', array(
			'methods'             => 'POST',
			'callback'            => function () {
				Welcome::complete();
				return rest_ensure_response( array( 'done' => true ) );
			},
			'permission_callback' => function () {
				return current_user_can( 'edit_posts' );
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
			$v = get_option( $key );
			if ( Mode::OPTION === $key ) {
				$v = Mode::get_default_mode();
			} elseif ( Editor_Styles::OPTION_MODE === $key ) {
				$v = Editor_Styles::mode();
			} elseif ( Maintenance::OPTION_STATUS === $key ) {
				$v = Maintenance::is_offline() ? 'offline' : 'online';
			} elseif ( Maintenance::OPTION_MODE === $key ) {
				$v = 'page' === $v ? 'page' : 'message';
			} elseif ( Maintenance::OPTION_ROLES === $key ) {
				$v = Maintenance::allowed_roles();
			}
			if ( Activity_Log::OPTION === $key ) {
				// 未保存なら既定（記録する）
				$v = Activity_Log::is_enabled();
			}
			$values[ $key ] = self::cast( $v, $f['type'] );
		}
		if ( ! $values['timezone_string'] ) {
			// UTC オフセット指定の場合（例: UTC+9）。
			$offset                    = (float) get_option( 'gmt_offset' );
			$values['timezone_string'] = 'UTC' . ( $offset >= 0 ? '+' : '' ) . $offset;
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
	 * 設定の保存。許可リストにある項目だけを sanitize_option() を通して保存する。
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
			$type = $fields[ $key ]['type'];
			// 一覧（権限グループなど）だけは配列で受け取る
			if ( 'list' === $type ? ! is_array( $value ) : ! is_scalar( $value ) ) {
				continue;
			}
			if ( 'list' === $type ) {
				$value = array_values( array_filter( $value, 'is_string' ) );
			} elseif ( 'bool' === $type ) {
				$value = $value ? 1 : 0;
			} elseif ( 'int' === $type ) {
				$value = (int) $value;
			} elseif ( 'open' === $type ) {
				$value = $value ? 'open' : 'closed';
			} else {
				$value = (string) $value;
			}

			if ( Mode::OPTION === $key ) {
				update_option( Mode::OPTION, 'classic' === $value ? 'classic' : 'evo' );
				$updated[] = $key;
				continue;
			}
			// 本文エディタのスタイル。同じサイトのスタイルシートだけ・クラス名の形だけを通す（不正なら保存せず、その項目のエラーにする）
			if ( Editor_Styles::OPTION_MODE === $key ) {
				if ( ! in_array( $value, Editor_Styles::MODES, true ) ) {
					$errors[ $key ] = __( 'Invalid value.', 'wp-evo-manager' );
					continue;
				}
				update_option( $key, $value );
				$updated[] = $key;
				continue;
			}
			if ( Editor_Styles::OPTION_CSS === $key || Editor_Styles::OPTION_FORMATS === $key ) {
				$clean = Editor_Styles::OPTION_CSS === $key ? Editor_Styles::sanitize_css( $value ) : Editor_Styles::parse_formats( $value );
				if ( is_wp_error( $clean ) ) {
					$errors[ $key ] = $clean->get_error_message();
					continue;
				}
				update_option( $key, $clean['value'] );
				$updated[] = $key;
				continue;
			}
			if ( Activity_Log::OPTION === $key ) {
				update_option( Activity_Log::OPTION, $value ? 1 : 0 );
				$updated[] = $key;
				continue;
			}
			if ( Rest_Tree::OPTION_SPARSE === $key ) {
				// 切り替えても既存の値は書き換えない（次に移動したときに、その方式で兄弟を扱う）
				update_option( Rest_Tree::OPTION_SPARSE, $value ? 1 : 0 );
				$updated[] = $key;
				continue;
			}
			// サイトの停止。
			if ( Maintenance::OPTION_STATUS === $key ) {
				update_option( $key, 'offline' === $value ? 'offline' : 'online' );
				$updated[] = $key;
				continue;
			}
			if ( Maintenance::OPTION_MODE === $key ) {
				update_option( $key, 'page' === $value ? 'page' : 'message' );
				$updated[] = $key;
				continue;
			}
			if ( Maintenance::OPTION_PAGE === $key ) {
				if ( $value && ! Maintenance::is_valid_page( $value ) ) {
					$errors[ $key ] = __( 'Please choose a published page without a password (the posts page cannot be used).', 'wp-evo-manager' );
					continue;
				}
				update_option( $key, $value );
				$updated[] = $key;
				continue;
			}
			if ( Maintenance::OPTION_MESSAGE === $key ) {
				update_option( $key, sanitize_textarea_field( $value ) );
				$updated[] = $key;
				continue;
			}
			if ( Maintenance::OPTION_ROLES === $key ) {
				$roles = array_values( array_filter( array_map( 'sanitize_key', $value ), 'get_role' ) );
				update_option( $key, implode( ',', $roles ) );
				$updated[] = $key;
				continue;
			}
			if ( 'timezone_string' === $key && preg_match( '/^UTC([+-]?[0-9.]+)$/', $value, $m ) ) {
				// 標準画面と同様、UTC オフセットは gmt_offset に保存する。
				update_option( 'gmt_offset', (float) $m[1] );
				update_option( 'timezone_string', '' );
				$updated[] = $key;
				continue;
			}
			if ( 'timezone_string' === $key && ! in_array( $value, timezone_identifiers_list(), true ) ) {
				$errors[ $key ] = __( 'Invalid timezone.', 'wp-evo-manager' );
				continue;
			}
			if ( 'admin_email' === $key && ! is_email( $value ) ) {
				$errors[ $key ] = __( 'Invalid email address.', 'wp-evo-manager' );
				continue;
			}
			// 新規ユーザーの既定の権限グループは、存在する権限グループのみ。管理者は不可（登録を許可した場合に危険なため）。
			if ( 'default_role' === $key && ( ! get_role( $value ) || 'administrator' === $value ) ) {
				$errors[ $key ] = __( 'Invalid default role for new users.', 'wp-evo-manager' );
				continue;
			}
			if ( in_array( $key, array( 'page_on_front', 'page_for_posts' ), true ) && $value && 'page' !== get_post_type( $value ) ) {
				$errors[ $key ] = __( 'Please specify a page.', 'wp-evo-manager' );
				continue;
			}
			if ( 'WPLANG' === $key && '' !== $value && ! in_array( $value, get_available_languages(), true ) ) {
				$errors[ $key ] = __( 'Invalid language.', 'wp-evo-manager' );
				continue;
			}

			$sanitized = sanitize_option( $key, $value );
			if ( in_array( $key, array( 'permalink_structure', 'category_base', 'tag_base' ), true ) ) {
				$rewrite = true;
			}
			if ( 'permalink_structure' === $key ) {
				global $wp_rewrite;
				$wp_rewrite->set_permalink_structure( $sanitized );
			} elseif ( 'category_base' === $key ) {
				global $wp_rewrite;
				$wp_rewrite->set_category_base( $sanitized );
			} elseif ( 'tag_base' === $key ) {
				global $wp_rewrite;
				$wp_rewrite->set_tag_base( $sanitized );
			} else {
				update_option( $key, $sanitized );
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
}
