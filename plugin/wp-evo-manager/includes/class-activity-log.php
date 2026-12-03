<?php
/**
 * 操作の記録（MODX の「管理操作ログ」「最近編集したリソース」にあたる）。
 *
 * だれが・いつ・何を（作成・更新・公開・ゴミ箱・復元・削除・移動・ログイン）したかを、専用のテーブル
 * {$wpdb->prefix}wpem_log に残す。WordPress のフックで記録するので、当画面からの操作も、標準の管理画面や
 * REST API からの操作も同じように残る。
 *
 * 個人情報への配慮:
 *   - IP アドレス・ユーザーエージェントは保存しない（ユーザー ID と操作の内容だけ）
 *   - 保存するのは最長 90 日・最大 5000 件（毎日の wp-cron と、記録時にときどき古いものを消す）
 *   - 設定「操作を記録する」を外すと何も記録しない
 *   - アンインストールでテーブル・オプション・予約したイベントを消す（uninstall.php）
 *
 * 見られる範囲（rest_list() / visible_sql() / can_see()）:
 *   - 記録を見るには edit_posts が必要
 *   - コンテンツの記録は「自分の操作」か「自分が編集できるコンテンツ（edit_post）」のものだけ
 *   - 削除済みのコンテンツの記録は、自分の操作か、list_users を持つユーザー（管理者）だけ
 *   - ログインの記録は list_users を持つユーザー（管理者）だけ
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 操作の記録。
 */
class Activity_Log {

	const NS = Rest_Util::NS;

	/** テーブルの定義の版（変えたら maybe_install() が dbDelta をやり直す） */
	const DB_VERSION = '1';

	/** テーブルの定義の版を覚えるオプション */
	const OPTION_DB_VERSION = 'wpem_log_db_version';

	/** 記録するか（設定 → Evo 管理画面。既定は記録する） */
	const OPTION_ENABLED = 'wpem_log_enabled';

	/** 古い記録を消す wp-cron のイベント */
	const CRON_PRUNE = 'wpem_log_prune';

	/** 保存する日数 */
	const KEEP_DAYS = 90;

	/** 保存する件数の上限 */
	const KEEP_ROWS = 5000;

	/** 同じユーザーが同じコンテンツを続けて更新したとき、1 件にまとめる時間（秒） */
	const COALESCE_SECONDS = 600;

	/**
	 * 状態の変化を記録済みの投稿（同じ保存で続けて呼ばれる post_updated で「更新」を重ねて記録しないため）。
	 *
	 * @var array<int,bool>
	 */
	private static $handled = array();

	/**
	 * フック登録。
	 */
	public static function init() {
		self::maybe_install();
		add_action( self::CRON_PRUNE, array( __CLASS__, 'prune' ) );
		add_action( 'admin_init', array( __CLASS__, 'schedule' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );

		add_action( 'transition_post_status', array( __CLASS__, 'on_transition' ), 10, 3 );
		add_action( 'post_updated', array( __CLASS__, 'on_updated' ), 10, 3 );
		// 保存の終わりに印を消す（post_updated が呼ばれない保存。予約公開など）
		add_action( 'wp_after_insert_post', array( __CLASS__, 'forget' ), 10, 1 );
		add_action( 'deleted_post', array( __CLASS__, 'on_deleted' ), 10, 2 );
		add_action( 'wpem_tree_moved', array( __CLASS__, 'on_tree_moved' ), 10, 4 );
		add_action( 'wp_login', array( __CLASS__, 'on_login' ), 10, 2 );
	}

	/**
	 * テーブル名。
	 */
	public static function table() {
		global $wpdb;
		return $wpdb->prefix . 'wpem_log';
	}

	/**
	 * 記録するか。
	 */
	public static function is_enabled() {
		return (bool) get_option( self::OPTION_ENABLED, 1 );
	}

	/* ===== 導入・後始末 ===== */

	/**
	 * 有効化フック。
	 */
	public static function on_activate() {
		self::install();
		self::schedule();
	}

	/**
	 * 無効化フック（予約したイベントを外す。記録は残す）。
	 */
	public static function on_deactivate() {
		wp_clear_scheduled_hook( self::CRON_PRUNE );
	}

	/**
	 * テーブルがない・定義が古いときに作り直す（プラグインの更新では有効化フックが呼ばれないため）。
	 */
	public static function maybe_install() {
		if ( self::DB_VERSION !== get_option( self::OPTION_DB_VERSION ) ) {
			self::install();
		}
	}

	/**
	 * テーブルを作る（dbDelta）。
	 */
	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$table   = self::table();
		$charset = $wpdb->get_charset_collate();
		// dbDelta の書式（PRIMARY KEY の後ろは空白 2 つ、KEY は 1 行ずつ）に合わせる。IP アドレスの列は持たない
		dbDelta(
			"CREATE TABLE {$table} (
  id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  created_at datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  user_id bigint(20) unsigned NOT NULL DEFAULT 0,
  action varchar(32) NOT NULL DEFAULT '',
  object_type varchar(20) NOT NULL DEFAULT '',
  object_id bigint(20) unsigned NOT NULL DEFAULT 0,
  object_subtype varchar(20) NOT NULL DEFAULT '',
  title varchar(255) NOT NULL DEFAULT '',
  details longtext,
  PRIMARY KEY  (id),
  KEY created_at (created_at),
  KEY object (object_type,object_id),
  KEY user_id (user_id)
) {$charset};"
		);
		update_option( self::OPTION_DB_VERSION, self::DB_VERSION, true );
	}

	/**
	 * 古い記録を消すイベントを予約する（予約済みなら何もしない）。
	 */
	public static function schedule() {
		if ( ! wp_next_scheduled( self::CRON_PRUNE ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', self::CRON_PRUNE );
		}
	}

	/**
	 * 古い記録を消す（KEEP_DAYS 日より前のものと、KEEP_ROWS 件を超えた古いもの）。
	 */
	public static function prune() {
		global $wpdb;
		$table = self::table();
		// 当プラグインのテーブルの整理。WordPress の API では扱えず、結果をキャッシュする読み取りでもない
		// phpcs:disable WordPress.DB.DirectDatabaseQuery -- 当プラグインのテーブル（WordPress の API では扱えない）の整理
		$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE created_at < %s', $table, gmdate( 'Y-m-d H:i:s', time() - self::KEEP_DAYS * DAY_IN_SECONDS ) ) );
		// 新しい順（一覧と同じ created_at, id の順）で KEEP_ROWS 件目より後ろ（古いもの）を消す。
		// 更新の記録はまとめるときに created_at だけを新しくするので、ID の順では最近の操作を消してしまう
		$edge = $wpdb->get_row( $wpdb->prepare( 'SELECT id, created_at FROM %i ORDER BY created_at DESC, id DESC LIMIT 1 OFFSET %d', $table, self::KEEP_ROWS ) );
		if ( $edge ) {
			$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE created_at < %s OR ( created_at = %s AND id <= %d )', $table, $edge->created_at, $edge->created_at, (int) $edge->id ) );
		}
		// phpcs:enable
	}

	/* ===== 記録 ===== */

	/**
	 * 記録の対象にする投稿か（Evo 管理画面で扱う投稿タイプと、自作のショートコード。リビジョン・自動保存・
	 * メニュー項目などは対象外）。
	 *
	 * @param \WP_Post|null $post 投稿。
	 */
	private static function is_loggable( $post ) {
		if ( ! $post instanceof \WP_Post || wp_is_post_revision( $post ) || wp_is_post_autosave( $post ) ) {
			return false;
		}
		return Custom_Shortcodes::POST_TYPE === $post->post_type || Mode::is_supported_post_type( $post->post_type );
	}

	/**
	 * 1 件記録する。
	 *
	 * @param string $action  操作（actions() のキー）。
	 * @param array  $data    object_type / object_id / object_subtype / title / details / user_id。
	 */
	private static function add( $action, $data ) {
		// マルチサイトで別のサイトに切り替えている（switch_to_blog()）ときは、そのサイトにテーブルがある（当プラグインが
		// 用意済みの）ときだけ記録する。当プラグインが有効でないサイトの新規作成（既定の投稿の作成）などで、ないテーブルに書かない
		if ( ! self::is_enabled() || ( is_multisite() && self::DB_VERSION !== get_option( self::OPTION_DB_VERSION ) ) ) {
			return;
		}
		global $wpdb;
		$details     = isset( $data['details'] ) && $data['details'] ? wp_json_encode( $data['details'] ) : null;
		$user_id     = isset( $data['user_id'] ) ? (int) $data['user_id'] : get_current_user_id();
		$object_type = isset( $data['object_type'] ) ? (string) $data['object_type'] : 'post';
		// 当プラグインのテーブルへの書き込み（WordPress の API では扱えない）
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- 当プラグインのテーブル（WordPress の API では扱えない）への書き込み
		$ok = $wpdb->insert(
			self::table(),
			array(
				'created_at'     => gmdate( 'Y-m-d H:i:s' ),
				'user_id'        => $user_id,
				'action'         => $action,
				'object_type'    => $object_type,
				'object_id'      => isset( $data['object_id'] ) ? (int) $data['object_id'] : 0,
				'object_subtype' => isset( $data['object_subtype'] ) ? (string) $data['object_subtype'] : '',
				'title'          => self::snapshot( isset( $data['title'] ) ? $data['title'] : '' ),
				'details'        => $details,
			),
			array( '%s', '%d', '%s', '%s', '%d', '%s', '%s', '%s' )
		);
		if ( $ok ) {
			// ホームの「いつものフォルダ」はこの記録から作るので、そのユーザーのカードのキャッシュを消す
			Dashboard_Cards::on_activity( $action, $object_type, $user_id );
		}
		// 毎日の wp-cron が動かないサイトでも増え続けないよう、100 件ごとに整理する
		if ( $ok && 0 === $wpdb->insert_id % 100 ) {
			self::prune();
		}
	}

	/**
	 * 投稿についての記録を 1 件残す。
	 *
	 * @param string   $action  操作。
	 * @param \WP_Post $post    投稿。
	 * @param array    $details 補足（状態・親の変化など）。
	 */
	private static function add_post( $action, $post, $details = array() ) {
		self::add( $action, array(
			'object_type'    => 'post',
			'object_id'      => $post->ID,
			'object_subtype' => $post->post_type,
			'title'          => $post->post_title,
			'details'        => $details,
		) );
	}

	/**
	 * タイトルの控え（削除後も読めるように残す。列の長さに合わせて切る）。
	 *
	 * @param string $title タイトル。
	 */
	private static function snapshot( $title ) {
		$title = wp_strip_all_tags( (string) $title, true );
		// mb_substr() は mbstring がなくても WordPress 本体（wp-includes/compat.php）が用意する。文字の途中で切らない
		return mb_substr( $title, 0, 255 );
	}

	/**
	 * 状態の変化（作成・公開・公開の取り消し・予約・非公開・ゴミ箱・復元）。
	 *
	 * @param string   $new  新しい状態。
	 * @param string   $old  前の状態。
	 * @param \WP_Post $post 投稿。
	 */
	public static function on_transition( $new, $old, $post ) {
		if ( 'auto-draft' === $new || 'inherit' === $new || ! self::is_enabled() || ! self::is_loggable( $post ) ) {
			return;
		}
		$details = array( 'old_status' => $old, 'new_status' => $new );
		$fresh   = in_array( $old, array( 'new', 'auto-draft' ), true );
		if ( $fresh ) {
			// 初めての保存（自動下書きから出たとき）
			self::add_post( 'created', $post, array( 'new_status' => $new ) );
		}
		$action = '';
		if ( $new === $old ) {
			$action = '';
		} elseif ( 'trash' === $new ) {
			$action = 'trashed';
		} elseif ( 'trash' === $old ) {
			$action = 'restored';
		} elseif ( 'publish' === $new ) {
			$action = 'published';
		} elseif ( 'future' === $new ) {
			$action = 'scheduled';
		} elseif ( 'private' === $new ) {
			$action = 'privatized';
		} elseif ( in_array( $old, array( 'publish', 'future', 'private' ), true ) ) {
			$action = 'unpublished';
		}
		if ( $action ) {
			self::add_post( $action, $post, $fresh ? array( 'new_status' => $new ) : $details );
		}
		// 既存の投稿の保存では、この後に post_updated が呼ばれる。状態の変化を記録したら「更新」は重ねない
		// （新規の保存では post_updated は呼ばれないので、印を残さない）
		if ( ( $action || $fresh ) && 'new' !== $old ) {
			self::$handled[ $post->ID ] = true;
		}
	}

	/**
	 * 保存が終わったら、状態の変化を記録した印を消す。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function forget( $post_id ) {
		unset( self::$handled[ (int) $post_id ] );
	}

	/**
	 * 内容の更新と、親の変更（標準の画面・REST からの移動）。
	 *
	 * @param int      $post_id 投稿 ID。
	 * @param \WP_Post $after   保存後。
	 * @param \WP_Post $before  保存前。
	 */
	public static function on_updated( $post_id, $after, $before ) {
		$handled = ! empty( self::$handled[ $post_id ] );
		unset( self::$handled[ $post_id ] );
		if ( ! self::is_enabled() || ! self::is_loggable( $after ) || in_array( $after->post_status, array( 'auto-draft', 'trash' ), true ) ) {
			return;
		}
		$moved = (int) $after->post_parent !== (int) $before->post_parent;
		if ( $moved ) {
			self::add_post( 'moved', $after, self::parent_details( (int) $before->post_parent, (int) $after->post_parent ) );
		}
		if ( $handled ) {
			return;
		}
		// 親だけを変えた保存は「移動」だけにする
		$edited = $after->post_title !== $before->post_title || $after->post_content !== $before->post_content
			|| $after->post_excerpt !== $before->post_excerpt || $after->post_name !== $before->post_name;
		if ( $moved && ! $edited ) {
			return;
		}
		self::add_update( $after );
	}

	/**
	 * 「更新」を記録する。同じユーザーが同じ投稿を COALESCE_SECONDS 秒以内に続けて更新したときは、
	 * 行を増やさず、直前の「更新」の時刻（とタイトルの控え）を書き換える。
	 *
	 * @param \WP_Post $post 投稿。
	 */
	private static function add_update( $post ) {
		global $wpdb;
		// 記録の直前の 1 件を見るだけの読み取り（書き込みの判断に使うのでキャッシュしない）
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- 当プラグインのテーブル（WordPress の API では扱えない）の読み取り。書き込みの判断に使うのでキャッシュしない
		$last = $wpdb->get_row( $wpdb->prepare( 'SELECT id, user_id, action, created_at FROM %i WHERE object_type = %s AND object_id = %d ORDER BY id DESC LIMIT 1', self::table(), 'post', $post->ID ) );
		if ( $last && 'updated' === $last->action && (int) $last->user_id === get_current_user_id()
			&& strtotime( $last->created_at . ' UTC' ) >= time() - self::COALESCE_SECONDS ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- 当プラグインのテーブル（WordPress の API では扱えない）の更新
			$wpdb->update(
				self::table(),
				array( 'created_at' => gmdate( 'Y-m-d H:i:s' ), 'title' => self::snapshot( $post->post_title ) ),
				array( 'id' => (int) $last->id ),
				array( '%s', '%s' ),
				array( '%d' )
			);
			return;
		}
		self::add_post( 'updated', $post );
	}

	/**
	 * 完全な削除（タイトルの控えを残す）。
	 *
	 * @param int      $post_id 投稿 ID。
	 * @param \WP_Post $post    削除された投稿。
	 */
	public static function on_deleted( $post_id, $post ) {
		unset( self::$handled[ $post_id ] );
		// 一度も保存していない自動下書きの掃除は記録しない
		if ( ! self::is_loggable( $post ) || 'auto-draft' === $post->post_status ) {
			return;
		}
		self::add_post( 'deleted', $post );
	}

	/**
	 * ツリーでの移動・並び替え（class-rest-tree.php の move）。兄弟の並び順も振り直されるが、記録は動かした 1 件だけ。
	 *
	 * @param \WP_Post $post       動かした投稿（移動後）。
	 * @param int      $parent     移動後の親。
	 * @param int[]    $changed    並び順・親を書き換えた投稿 ID。
	 * @param int|null $old_parent 移動前の親。
	 */
	public static function on_tree_moved( $post, $parent, $changed = array(), $old_parent = null ) {
		if ( ! self::is_loggable( $post ) ) {
			return;
		}
		$details = ( null === $old_parent || (int) $old_parent === (int) $parent )
			? array( 'reorder' => true )
			: self::parent_details( (int) $old_parent, (int) $parent );
		self::add_post( 'moved', $post, $details );
	}

	/**
	 * 親の変化の補足（親のタイトルも控える）。
	 *
	 * @param int $old 移動前の親。
	 * @param int $new 移動後の親。
	 */
	private static function parent_details( $old, $new ) {
		return array(
			'old_parent'       => $old,
			'new_parent'       => $new,
			'old_parent_title' => $old ? self::snapshot( get_the_title( $old ) ) : '',
			'new_parent_title' => $new ? self::snapshot( get_the_title( $new ) ) : '',
		);
	}

	/**
	 * ログイン（管理画面を使えるユーザーだけ。会員サイトの利用者のログインで記録が埋まらないように）。IP アドレスは残さない。
	 *
	 * @param string   $user_login ログイン名。
	 * @param \WP_User $user       ユーザー。
	 */
	public static function on_login( $user_login, $user = null ) {
		if ( ! $user instanceof \WP_User || ! user_can( $user, Mode::MIN_CAPABILITY ) ) {
			return;
		}
		self::add( 'login', array(
			'object_type' => 'user',
			'object_id'   => $user->ID,
			'title'       => $user->display_name,
			'user_id'     => $user->ID,
		) );
	}

	/* ===== 読み取り（REST） ===== */

	/**
	 * 操作の名前（一覧の表示と絞り込みに使う）。
	 *
	 * @return array<string,string>
	 */
	public static function actions() {
		return array(
			'created'     => _x( 'Created', 'activity', 'wp-evo-manager' ),
			'updated'     => _x( 'Updated', 'activity', 'wp-evo-manager' ),
			'published'   => _x( 'Published', 'activity', 'wp-evo-manager' ),
			'unpublished' => _x( 'Unpublished', 'activity', 'wp-evo-manager' ),
			'scheduled'   => _x( 'Scheduled', 'activity', 'wp-evo-manager' ),
			'privatized'  => _x( 'Made private', 'activity', 'wp-evo-manager' ),
			'trashed'     => _x( 'Moved to trash', 'activity', 'wp-evo-manager' ),
			'restored'    => _x( 'Restored', 'activity', 'wp-evo-manager' ),
			'deleted'     => _x( 'Deleted permanently', 'activity', 'wp-evo-manager' ),
			'moved'       => _x( 'Moved', 'activity', 'wp-evo-manager' ),
			'login'       => _x( 'Logged in', 'activity', 'wp-evo-manager' ),
		);
	}

	/**
	 * ルート登録。
	 */
	public static function register_routes() {
		$can = function () {
			return Mode::user_can_use();
		};
		register_rest_route( self::NS, '/log', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'rest_list' ),
			'permission_callback' => $can,
			'args'                => array(
				'page'     => array( 'type' => 'integer', 'default' => 1, 'minimum' => 1 ),
				'per_page' => array( 'type' => 'integer', 'default' => 30, 'minimum' => 1, 'maximum' => 100 ),
				'user'     => array( 'type' => 'integer', 'minimum' => 0 ),
				'action'   => array( 'type' => 'string', 'sanitize_callback' => 'sanitize_key' ),
				'type'     => array( 'type' => 'string', 'sanitize_callback' => 'sanitize_key' ),
				'object'   => array( 'type' => 'integer', 'minimum' => 1 ),
				'search'   => array( 'type' => 'string', 'sanitize_callback' => 'sanitize_text_field' ),
			),
		) );
		register_rest_route( self::NS, '/log/recent', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'rest_recent' ),
			'permission_callback' => $can,
		) );
		register_rest_route( self::NS, '/log/filters', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'rest_filters' ),
			'permission_callback' => $can,
		) );
	}

	/**
	 * いまのユーザーが、その種類の投稿をすべて編集できるか（他人の・公開済みの・非公開のものも）。
	 *
	 * @param string $type 投稿タイプ。
	 */
	private static function can_edit_all( $type ) {
		$obj = get_post_type_object( $type );
		return $obj && current_user_can( $obj->cap->edit_others_posts ) && current_user_can( $obj->cap->edit_published_posts ) && current_user_can( $obj->cap->edit_private_posts );
	}

	/**
	 * 記録の対象の投稿タイプ（いま登録されているもの）。
	 *
	 * @return string[]
	 */
	private static function loggable_types() {
		$types = array();
		foreach ( get_post_types( array(), 'names' ) as $name ) {
			if ( Custom_Shortcodes::POST_TYPE === $name || Mode::is_supported_post_type( $name ) ) {
				$types[] = $name;
			}
		}
		return $types;
	}

	/**
	 * 見られる範囲の条件（SQL）。l = 記録、p = 記録が指す投稿（削除済みなら NULL）。
	 *
	 * 返す 'exact' が true なら、この条件だけで見られる範囲が決まる（SQL で件数を数えてページを切れる）。
	 * false のときは候補を広めに取るだけなので、1 件ずつ can_see() で確かめる。
	 *
	 * @return array{sql:string,args:array,exact:bool}
	 */
	private static function visible_sql() {
		$me    = get_current_user_id();
		$admin = current_user_can( 'list_users' );
		$full  = array();
		$some  = array();
		$exact = true;
		foreach ( self::loggable_types() as $type ) {
			if ( self::can_edit_all( $type ) ) {
				$full[] = $type;
				continue;
			}
			$exact = false;
			// 他人のコンテンツの一部（下書きなど）だけ編集できる種類: その種類のものを候補にして、can_see() で確かめる
			$obj = get_post_type_object( $type );
			if ( $obj && current_user_can( $obj->cap->edit_others_posts ) ) {
				$some[] = $type;
			}
		}
		// 自分の操作（コンテンツについてのもの）
		$parts = array( "(l.object_type = 'post' AND l.user_id = %d)" );
		$args  = array( $me );
		// いまもあるコンテンツ: すべて編集できる種類のもの、または自分が作成者のもの（後者は can_see() で確かめる）
		if ( $full ) {
			$parts[] = '(p.ID IS NOT NULL AND p.post_type IN (' . implode( ',', array_fill( 0, count( $full ), '%s' ) ) . '))';
			$args    = array_merge( $args, $full );
		}
		if ( $some ) {
			$parts[] = '(p.ID IS NOT NULL AND p.post_type IN (' . implode( ',', array_fill( 0, count( $some ), '%s' ) ) . '))';
			$args    = array_merge( $args, $some );
		}
		$parts[] = '(p.ID IS NOT NULL AND p.post_author = %d)';
		$args[]  = $me;
		if ( $admin ) {
			// 管理者: 削除済みのコンテンツの記録と、ログインの記録
			$parts[] = "(l.object_type = 'post' AND p.ID IS NULL)";
			$parts[] = "l.object_type <> 'post'";
		}
		return array( 'sql' => '(' . implode( ' OR ', $parts ) . ')', 'args' => $args, 'exact' => $exact );
	}

	/**
	 * その記録をいまのユーザーが見られるか（visible_sql() が exact でないときの確認）。
	 *
	 * @param object $row 記録（user_id / object_type / object_id）。
	 */
	private static function can_see( $row ) {
		if ( 'post' !== $row->object_type ) {
			return current_user_can( 'list_users' );
		}
		if ( (int) $row->user_id === get_current_user_id() ) {
			return true;
		}
		$post = get_post( (int) $row->object_id );
		if ( ! $post ) {
			return current_user_can( 'list_users' );
		}
		return post_type_exists( $post->post_type ) && current_user_can( 'edit_post', $post->ID );
	}

	/**
	 * 記録の一覧。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function rest_list( $req ) {
		global $wpdb;
		$page     = max( 1, (int) $req['page'] );
		$per_page = min( 100, max( 1, (int) $req['per_page'] ) );
		$visible  = self::visible_sql();
		$where    = array( $visible['sql'] );
		$args     = $visible['args'];

		if ( null !== $req['user'] ) {
			$where[] = 'l.user_id = %d';
			$args[]  = (int) $req['user'];
		}
		if ( $req['action'] ) {
			$where[] = 'l.action = %s';
			$args[]  = (string) $req['action'];
		}
		if ( $req['type'] ) {
			$where[] = "l.object_type = 'post' AND l.object_subtype = %s";
			$args[]  = (string) $req['type'];
		}
		if ( $req['object'] ) {
			$where[] = "l.object_type = 'post' AND l.object_id = %d";
			$args[]  = (int) $req['object'];
		}
		if ( '' !== trim( (string) $req['search'] ) ) {
			$where[] = 'l.title LIKE %s';
			$args[]  = '%' . $wpdb->esc_like( trim( (string) $req['search'] ) ) . '%';
		}
		$from = 'FROM %i l LEFT JOIN %i p ON l.object_type = \'post\' AND p.ID = l.object_id WHERE ' . implode( ' AND ', $where );
		$args = array_merge( array( self::table(), $wpdb->posts ), $args );

		// 当プラグインのテーブルの読み取り。条件はすべて prepare() のプレースホルダーで渡す（条件の数に応じて組み立てて
		// いるため、置き換えの数は静的には数えられない）。操作のたびに変わる一覧なのでキャッシュしない
		// （$from は固定の SQL 片とプレースホルダーだけでできていて、値は含まない）
		// phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, PluginCheck.Security.DirectDB.UnescapedDBParameter -- 当プラグインのテーブル（WordPress の API では扱えない）の読み取り。条件の数に応じて組み立てたプレースホルダー（値はすべて prepare() で渡す）
		if ( $visible['exact'] ) {
			$total = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) {$from}", $args ) );
			$rows  = $wpdb->get_results( $wpdb->prepare( "SELECT l.* {$from} ORDER BY l.created_at DESC, l.id DESC LIMIT %d OFFSET %d", array_merge( $args, array( $per_page, ( $page - 1 ) * $per_page ) ) ) );
		} else {
			// 編集できないコンテンツがあるユーザー（投稿者・寄稿者など）: 候補（自分の操作と自分のコンテンツ。最大でも
			// KEEP_ROWS 件）を軽い列だけで取り、1 件ずつ確かめてからページを切る
			$light = $wpdb->get_results( $wpdb->prepare( "SELECT l.id, l.user_id, l.object_type, l.object_id {$from} ORDER BY l.created_at DESC, l.id DESC LIMIT %d", array_merge( $args, array( self::KEEP_ROWS ) ) ) );
			$ids   = array();
			foreach ( $light as $row ) {
				if ( self::can_see( $row ) ) {
					$ids[] = (int) $row->id;
				}
			}
			$total = count( $ids );
			$ids   = array_slice( $ids, ( $page - 1 ) * $per_page, $per_page );
			$rows  = array();
			if ( $ids ) {
				$id_ph = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
				$rows  = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM %i WHERE id IN ({$id_ph}) ORDER BY created_at DESC, id DESC", array_merge( array( self::table() ), $ids ) ) );
			}
		}
		// phpcs:enable

		return rest_ensure_response( array(
			'items' => array_map( array( __CLASS__, 'to_item' ), $rows ),
			'total' => $total,
			'pages' => (int) ceil( $total / $per_page ),
		) );
	}

	/**
	 * 記録 1 件を画面用の形にする。
	 *
	 * @param object $row 記録。
	 */
	public static function to_item( $row ) {
		$actions = self::actions();
		$user_id = (int) $row->user_id;
		$user    = $user_id ? get_userdata( $user_id ) : null;
		if ( ! $user_id ) {
			// 予約公開（wp-cron）や WP-CLI など、ログインしていない処理
			$name = __( 'System', 'wp-evo-manager' );
		} else {
			$name = $user ? $user->display_name : __( '(deleted user)', 'wp-evo-manager' );
		}

		$object = array(
			'type'         => $row->object_type,
			'subtype'      => $row->object_subtype,
			'id'           => (int) $row->object_id,
			'title'        => $row->title,
			'exists'       => false,
			'status'       => '',
			'can_edit'     => false,
			'editUrlRoute' => '',
		);
		if ( 'post' === $row->object_type ) {
			$post = get_post( (int) $row->object_id );
			if ( $post && post_type_exists( $post->post_type ) ) {
				$object['exists']   = true;
				$object['status']   = $post->post_status;
				$object['can_edit'] = current_user_can( 'edit_post', $post->ID );
				if ( $object['can_edit'] && Custom_Shortcodes::POST_TYPE === $post->post_type ) {
					$object['editUrlRoute'] = current_user_can( 'edit_theme_options' ) ? 'elements/shortcodes' : '';
				} elseif ( $object['can_edit'] && Mode::is_supported_post_type( $post->post_type ) ) {
					$object['editUrlRoute'] = 'resource/' . $post->ID;
				}
			}
		} elseif ( 'user' === $row->object_type ) {
			$object['exists'] = (bool) get_userdata( (int) $row->object_id );
			if ( $object['exists'] && current_user_can( 'edit_user', (int) $row->object_id ) ) {
				$object['can_edit']     = true;
				$object['editUrlRoute'] = 'user/' . (int) $row->object_id;
			}
		}

		$details = $row->details ? json_decode( $row->details, true ) : null;
		return array(
			'id'      => (int) $row->id,
			'time'    => gmdate( 'Y-m-d\TH:i:s\Z', strtotime( $row->created_at . ' UTC' ) ),
			'user'    => array(
				'id'     => $user_id,
				'name'   => $name,
				'avatar' => $user ? get_avatar_url( $user_id, array( 'size' => 48 ) ) : '',
			),
			'action'  => $row->action,
			'label'   => isset( $actions[ $row->action ] ) ? $actions[ $row->action ] : $row->action,
			'object'  => $object,
			'details' => is_array( $details ) ? $details : new \stdClass(),
		);
	}

	/**
	 * いまのユーザーが最近編集したコンテンツ（ホームの「自分が最近編集したもの」）。同じものは 1 件にまとめ、新しい順に 10 件。
	 * いまもあって編集できるものだけ（ゴミ箱・削除済みは出さない）。
	 */
	public static function rest_recent() {
		global $wpdb;
		$types = array_values( array_filter( get_post_types( array(), 'names' ), array( Mode::class, 'is_supported_post_type' ) ) );
		$items = array();
		if ( ! $types ) {
			return rest_ensure_response( array( 'items' => $items, 'enabled' => self::is_enabled() ) );
		}
		// いまもあってゴミ箱にないものだけを SQL で選び、編集できるかは 1 件ずつ確かめる。
		// 編集できないものが続いても 10 件そろうまで（または記録が尽きるまで）次の候補を読む
		$type_ph = implode( ',', array_fill( 0, count( $types ), '%s' ) );
		$batch   = 40;
		for ( $offset = 0; count( $items ) < 10; $offset += $batch ) {
			// 当プラグインのテーブルの読み取り（操作のたびに変わるのでキャッシュしない）
			// （IN の %s は投稿タイプの数だけ並べたもの）
			// phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- 当プラグインのテーブル（WordPress の API では扱えない）の読み取り。IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
			$rows = $wpdb->get_results( $wpdb->prepare(
				"SELECT l.object_id, MAX(l.created_at) AS last_at FROM %i l INNER JOIN %i p ON p.ID = l.object_id WHERE l.user_id = %d AND l.object_type = %s AND l.action <> %s AND p.post_status <> %s AND p.post_type IN ({$type_ph}) GROUP BY l.object_id ORDER BY last_at DESC, l.object_id DESC LIMIT %d OFFSET %d",
				array_merge( array( self::table(), $wpdb->posts, get_current_user_id(), 'post', 'deleted', 'trash' ), $types, array( $batch, $offset ) )
			) );
			// phpcs:enable
			foreach ( $rows as $row ) {
				$post = get_post( (int) $row->object_id );
				if ( ! $post || 'trash' === $post->post_status || ! Mode::is_supported_post_type( $post->post_type ) || ! current_user_can( 'edit_post', $post->ID ) ) {
					continue;
				}
				$items[] = array(
					'id'     => $post->ID,
					'type'   => $post->post_type,
					'title'  => $post->post_title,
					'status' => $post->post_status,
					'time'   => gmdate( 'Y-m-d\TH:i:s\Z', strtotime( $row->last_at . ' UTC' ) ),
				);
				if ( count( $items ) >= 10 ) {
					break;
				}
			}
			if ( count( $rows ) < $batch ) {
				break;
			}
		}
		return rest_ensure_response( array( 'items' => $items, 'enabled' => self::is_enabled() ) );
	}

	/**
	 * 絞り込みの選択肢（操作の名前と、管理者には記録にあるユーザー）。
	 */
	public static function rest_filters() {
		global $wpdb;
		$admin   = current_user_can( 'list_users' );
		$actions = array();
		foreach ( self::actions() as $key => $label ) {
			if ( 'login' !== $key || $admin ) {
				$actions[] = array( 'value' => $key, 'label' => $label );
			}
		}
		$users = array();
		if ( $admin ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- 当プラグインのテーブル（WordPress の API では扱えない）の読み取り（管理者の絞り込みの候補）
			$ids = $wpdb->get_col( $wpdb->prepare( 'SELECT DISTINCT user_id FROM %i WHERE user_id > 0 LIMIT 200', self::table() ) );
			foreach ( $ids as $id ) {
				$u = get_userdata( (int) $id );
				if ( $u ) {
					$users[] = array( 'value' => (int) $id, 'label' => $u->display_name );
				}
			}
			usort( $users, function ( $a, $b ) {
				return strcmp( $a['label'], $b['label'] );
			} );
		}
		return rest_ensure_response( array(
			'actions' => $actions,
			'users'   => $users,
			'enabled' => self::is_enabled(),
		) );
	}
}
