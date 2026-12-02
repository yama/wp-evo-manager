<?php
/**
 * 公開終了日時（MODX Evolution の unpub_date にあたる）。
 *
 * 指定した日時になったら、公開中のコンテンツを下書き・非公開・ゴミ箱のどれかへ自動で移す。
 *
 * データ（投稿メタ。どちらも公開終了を実行したら消す）:
 *   _wpem_unpublish_at  公開終了日時（GMT の 'Y-m-d H:i:s'）
 *   _wpem_unpublish_to  公開終了後の状態（draft（既定）・private・trash）
 *
 * 実行:
 *   - 投稿ごとに 1 つの WP-Cron の予定（フック wpem_unpublish、引数は投稿 ID）。メタの変更と状態の変更のたびに
 *     組み直す（sync）。予定を持つのは、公開中・予約中で、公開終了日時がある投稿だけ
 *   - 取りこぼしへの備え（sweep）: 1 時間ごとの予定（wpem_unpublish_sweep）と管理画面のリクエスト（数分に 1 回）で、
 *     期限を過ぎた公開中の投稿を最大 50 件まで公開終了にする
 *
 * 編集画面からの読み書きは、コアの REST API（/wp/v2/{rest_base}）に足した項目 wpem_unpublish
 * （{ at: サイトの時刻 'Y-m-d\TH:i:s' または ''、to: draft|private|trash }）で行う。
 * custom-fields に対応しない投稿タイプでは REST の meta が使えないため、どの投稿タイプでもこの項目を使う。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 公開終了日時の保存・予定・実行。
 */
class Unpublish {

	const META_AT    = '_wpem_unpublish_at';
	const META_TO    = '_wpem_unpublish_to';
	const HOOK       = 'wpem_unpublish';
	const SWEEP_HOOK = 'wpem_unpublish_sweep';
	const REST_FIELD = 'wpem_unpublish';
	/** 1 回の取りこぼしの確認で扱う件数の上限 */
	const SWEEP_LIMIT = 50;
	/** 管理画面のリクエストで取りこぼしを確認する間隔（秒）の目印にする transient */
	const SWEEP_TRANSIENT = 'wpem_unpublish_sweep';

	/**
	 * フックの登録。
	 */
	public static function init() {
		// 投稿タイプの登録（init の既定の優先度）が済んでから、メタと REST の項目を登録する
		add_action( 'init', array( __CLASS__, 'register_meta' ), 99 );
		add_action( 'init', array( __CLASS__, 'ensure_sweep' ), 99 );
		add_action( 'rest_api_init', array( __CLASS__, 'register_rest' ) );

		add_action( 'added_post_meta', array( __CLASS__, 'on_meta_change' ), 10, 3 );
		add_action( 'updated_post_meta', array( __CLASS__, 'on_meta_change' ), 10, 3 );
		add_action( 'deleted_post_meta', array( __CLASS__, 'on_meta_change' ), 10, 3 );
		add_action( 'transition_post_status', array( __CLASS__, 'on_transition' ), 10, 3 );
		add_action( 'deleted_post', array( __CLASS__, 'clear' ) );

		add_action( self::HOOK, array( __CLASS__, 'run' ) );
		add_action( self::SWEEP_HOOK, array( __CLASS__, 'sweep' ) );
		add_action( 'admin_init', array( __CLASS__, 'maybe_sweep' ) );
	}

	/**
	 * 公開終了日時を持てる投稿タイプ（Evo 管理画面で編集できる種類。ユーザーの権限は見ない）。
	 *
	 * @return string[]
	 */
	public static function post_types() {
		$out = array();
		foreach ( get_post_types( array( 'show_ui' => true ) ) as $name ) {
			if ( Mode::is_supported_post_type( $name ) ) {
				$out[] = $name;
			}
		}
		return $out;
	}

	/**
	 * 公開終了後の状態として選べる値。
	 *
	 * @return string[]
	 */
	public static function targets() {
		return array( 'draft', 'private', 'trash' );
	}

	/**
	 * メタの登録。custom-fields に対応する投稿タイプでは、コアの REST API の meta からも読み書きできる。
	 */
	public static function register_meta() {
		$auth = function ( $allowed, $meta_key, $post_id ) {
			return current_user_can( 'edit_post', $post_id );
		};
		foreach ( self::post_types() as $type ) {
			register_post_meta( $type, self::META_AT, array(
				'type'              => 'string',
				'description'       => 'Date and time (GMT, Y-m-d H:i:s) at which the content is unpublished.',
				'single'            => true,
				'default'           => '',
				'show_in_rest'      => true,
				'sanitize_callback' => array( __CLASS__, 'sanitize_at' ),
				'auth_callback'     => $auth,
			) );
			register_post_meta( $type, self::META_TO, array(
				'type'              => 'string',
				'description'       => 'Status after unpublishing: draft, private or trash.',
				'single'            => true,
				'default'           => 'draft',
				'show_in_rest'      => true,
				'sanitize_callback' => array( __CLASS__, 'sanitize_to' ),
				'auth_callback'     => $auth,
			) );
		}
	}

	/**
	 * 公開終了日時のメタの値をそろえる（GMT の 'Y-m-d H:i:s'。読めない値は空）。
	 *
	 * @param mixed $value 値。
	 */
	public static function sanitize_at( $value ) {
		$value = is_string( $value ) ? trim( $value ) : '';
		if ( '' === $value ) {
			return '';
		}
		$d = date_create_immutable_from_format( 'Y-m-d H:i:s', $value, new \DateTimeZone( 'UTC' ) );
		return $d && $d->format( 'Y-m-d H:i:s' ) === $value ? $value : '';
	}

	/**
	 * 公開終了後の状態のメタの値をそろえる。
	 *
	 * @param mixed $value 値。
	 */
	public static function sanitize_to( $value ) {
		return in_array( $value, self::targets(), true ) ? $value : 'draft';
	}

	/**
	 * 公開終了日時（GMT の 'Y-m-d H:i:s'）。無ければ空文字。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function get_at( $post_id ) {
		return self::sanitize_at( get_post_meta( $post_id, self::META_AT, true ) );
	}

	/**
	 * 公開終了後の状態。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function get_to( $post_id ) {
		return self::sanitize_to( get_post_meta( $post_id, self::META_TO, true ) );
	}

	/**
	 * GMT の日時を UNIX 時刻へ。
	 *
	 * @param string $gmt 'Y-m-d H:i:s'。
	 */
	private static function timestamp( $gmt ) {
		return (int) strtotime( $gmt . ' UTC' );
	}

	/**
	 * GMT の日時を、サイトの時刻の 'Y-m-d\TH:i:s' へ（REST の date と同じ形）。
	 *
	 * @param string $gmt 'Y-m-d H:i:s'。
	 */
	public static function to_local( $gmt ) {
		return '' === $gmt ? '' : get_date_from_gmt( $gmt, 'Y-m-d\TH:i:s' );
	}

	/**
	 * 公開終了を待っている状態か（公開中・予約中）。
	 *
	 * @param string $status 投稿の状態。
	 */
	private static function is_live( $status ) {
		return in_array( $status, array( 'publish', 'future' ), true );
	}

	/**
	 * 公開終了の予定があれば、その日時（サイトの時刻）。無ければ空文字（ツリー・ホームの表示用）。
	 *
	 * @param \WP_Post $post 投稿。
	 */
	public static function pending_local( $post ) {
		return self::is_live( $post->post_status ) ? self::to_local( self::get_at( $post->ID ) ) : '';
	}

	// ------------------------------------------------------------------
	// REST（編集画面からの読み書き）
	// ------------------------------------------------------------------

	/**
	 * コアの REST API に項目 wpem_unpublish を足す。
	 */
	public static function register_rest() {
		foreach ( self::post_types() as $type ) {
			register_rest_field( $type, self::REST_FIELD, array(
				'get_callback'    => function ( $data ) {
					$id = isset( $data['id'] ) ? (int) $data['id'] : 0;
					return array(
						'at' => self::to_local( self::get_at( $id ) ),
						'to' => self::get_to( $id ),
					);
				},
				'update_callback' => function ( $value, $post ) {
					return self::save( $post->ID, $value );
				},
				'schema'          => array(
					'description' => 'Scheduled unpublishing (WP Evo Manager).',
					'type'        => 'object',
					'context'     => array( 'edit' ),
					'properties'  => array(
						'at' => array(
							'description' => 'Date and time in the site timezone (Y-m-d\TH:i:s). Empty to remove the schedule.',
							'type'        => 'string',
						),
						'to' => array(
							'description' => 'Status after unpublishing.',
							'type'        => 'string',
							'enum'        => self::targets(),
						),
					),
				),
			) );
			// 検証は保存の前に行う（項目の update_callback は本体の保存のあとに呼ばれるため、そこで止めても本体は保存されてしまう）
			add_filter( "rest_pre_insert_{$type}", array( __CLASS__, 'validate_request' ), 10, 2 );
		}
	}

	/**
	 * サイトの時刻の入力（'Y-m-d\TH:i' または 'Y-m-d\TH:i:s'。区切りは空白でもよい）を GMT の 'Y-m-d H:i:s' へ。
	 *
	 * @param mixed $value 入力。
	 * @return string|null 空の入力は ''、読めない入力は null。
	 */
	public static function parse_local( $value ) {
		$value = is_string( $value ) ? trim( $value ) : '';
		if ( '' === $value ) {
			return '';
		}
		if ( ! preg_match( '/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?$/', $value, $m ) ) {
			return null;
		}
		$text = $m[1] . ' ' . $m[2] . ':' . ( isset( $m[3] ) ? $m[3] : '00' );
		$d    = date_create_immutable_from_format( 'Y-m-d H:i:s', $text, wp_timezone() );
		// 実在しない日付（2 月 30 日など）は受け付けない
		if ( ! $d || $d->format( 'Y-m-d H:i:s' ) !== $text ) {
			return null;
		}
		return $d->setTimezone( new \DateTimeZone( 'UTC' ) )->format( 'Y-m-d H:i:s' );
	}

	/**
	 * 保存の前の検証。公開終了日時は、いまより後で、公開日時より後でなければならない。
	 *
	 * 「いまより後」は、日時を変えるときだけ確かめる（期限を過ぎたまま実行を待っている投稿の、ほかの項目の保存を止めない）。
	 *
	 * @param \stdClass|\WP_Error $prepared 保存する投稿。
	 * @param \WP_REST_Request    $request  リクエスト。
	 */
	public static function validate_request( $prepared, $request ) {
		if ( is_wp_error( $prepared ) ) {
			return $prepared;
		}
		$post_id = isset( $prepared->ID ) ? (int) $prepared->ID : 0;
		$stored  = $post_id ? self::get_at( $post_id ) : '';
		$value   = $request[ self::REST_FIELD ];
		$meta    = $request['meta'];
		$sent    = is_array( $value ) && array_key_exists( 'at', $value );
		$at      = $stored;
		$to      = is_array( $value ) && isset( $value['to'] ) ? $value['to'] : null;
		if ( $sent ) {
			$at = self::parse_local( $value['at'] );
			if ( null === $at ) {
				return new \WP_Error( 'wpem_unpublish_invalid', __( 'The unpublish date is not a valid date and time.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
		} elseif ( is_array( $meta ) && array_key_exists( self::META_AT, $meta ) ) {
			// コアの REST API の meta から書く場合（custom-fields に対応する投稿タイプ）も同じ検証をする
			$sent = true;
			$raw  = $meta[ self::META_AT ];
			$at   = self::sanitize_at( $raw );
			// 空でない値が日時として読めないときは、予定の取り消しとは扱わずにエラーにする（2 月 30 日など）
			if ( '' === $at && ! ( is_string( $raw ) && '' === trim( $raw ) ) && null !== $raw ) {
				return new \WP_Error( 'wpem_unpublish_invalid', __( 'The unpublish date is not a valid date and time.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
		}
		if ( null === $to && is_array( $meta ) && isset( $meta[ self::META_TO ] ) ) {
			$to = $meta[ self::META_TO ];
		}
		// 公開終了後の状態は、その操作を自分でもできるユーザーだけが選べる（非公開にする＝公開の権限、ゴミ箱へ移動＝削除の権限）
		$type = get_post_type_object( $post_id ? get_post_type( $post_id ) : ( isset( $prepared->post_type ) ? $prepared->post_type : '' ) );
		if ( $type && 'private' === $to && ! current_user_can( $type->cap->publish_posts ) ) {
			return new \WP_Error( 'wpem_unpublish_forbidden', __( 'You are not allowed to make this content private.', 'wp-evo-manager' ), array( 'status' => rest_authorization_required_code() ) );
		}
		if ( $type && 'trash' === $to && ! ( $post_id ? current_user_can( 'delete_post', $post_id ) : current_user_can( $type->cap->delete_posts ) ) ) {
			return new \WP_Error( 'wpem_unpublish_forbidden', __( 'You are not allowed to move this content to the trash.', 'wp-evo-manager' ), array( 'status' => rest_authorization_required_code() ) );
		}
		if ( '' === $at ) {
			return $prepared;
		}
		$ts = self::timestamp( $at );
		if ( $sent && $at !== $stored && $ts <= time() ) {
			return new \WP_Error( 'wpem_unpublish_past', __( 'The unpublish date must be in the future.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		// 公開日時: このリクエストで変えるならその値、変えないなら保存済みの値（日時が未設定の下書きは比べない）
		$publish = '';
		if ( ! empty( $prepared->post_date_gmt ) ) {
			$publish = $prepared->post_date_gmt;
		} elseif ( $post_id && ! isset( $request['date'] ) && ! isset( $request['date_gmt'] ) ) {
			$publish = get_post( $post_id )->post_date_gmt;
		}
		if ( ( $sent || ! empty( $prepared->post_date_gmt ) ) && $publish && '0000-00-00 00:00:00' !== $publish && $ts <= self::timestamp( $publish ) ) {
			return new \WP_Error( 'wpem_unpublish_before_publish', __( 'The unpublish date must be later than the publish date.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		return $prepared;
	}

	/**
	 * 項目 wpem_unpublish の保存（検証は validate_request で済んでいる）。
	 *
	 * @param int   $post_id 投稿 ID。
	 * @param mixed $value   { at, to }。
	 * @return true|\WP_Error
	 */
	public static function save( $post_id, $value ) {
		if ( ! is_array( $value ) ) {
			return true;
		}
		if ( array_key_exists( 'at', $value ) ) {
			$at = self::parse_local( $value['at'] );
			if ( null === $at ) {
				return new \WP_Error( 'wpem_unpublish_invalid', __( 'The unpublish date is not a valid date and time.', 'wp-evo-manager' ), array( 'status' => 400 ) );
			}
			if ( '' === $at ) {
				// 日時を消したら、公開終了後の状態も消す（予定そのものを無くす）
				delete_post_meta( $post_id, self::META_TO );
				delete_post_meta( $post_id, self::META_AT );
				return true;
			}
			// 公開終了後の状態を先に書く（日時のメタの変更で予定を組み直す）
			if ( isset( $value['to'] ) ) {
				update_post_meta( $post_id, self::META_TO, self::sanitize_to( $value['to'] ) );
			}
			update_post_meta( $post_id, self::META_AT, $at );
			return true;
		}
		if ( isset( $value['to'] ) && '' !== self::get_at( $post_id ) ) {
			update_post_meta( $post_id, self::META_TO, self::sanitize_to( $value['to'] ) );
		}
		return true;
	}

	// ------------------------------------------------------------------
	// 予定（WP-Cron）
	// ------------------------------------------------------------------

	/**
	 * 投稿の公開終了の予定を消す。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function clear( $post_id ) {
		wp_clear_scheduled_hook( self::HOOK, array( (int) $post_id ) );
	}

	/**
	 * 投稿の公開終了の予定を、いまのメタと状態に合わせて組み直す。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function sync( $post_id ) {
		$post_id = (int) $post_id;
		self::clear( $post_id );
		$post = get_post( $post_id );
		$at   = $post ? self::get_at( $post_id ) : '';
		if ( '' === $at || ! self::is_live( $post->post_status ) ) {
			return;
		}
		// 期限を過ぎていても予定にする（次の WP-Cron ですぐ実行される）
		wp_schedule_single_event( self::timestamp( $at ), self::HOOK, array( $post_id ) );
	}

	/**
	 * 公開終了日時のメタが足された・変わった・消えたとき。
	 *
	 * @param int|array $meta_id  メタ ID（削除では配列）。
	 * @param int       $post_id  投稿 ID。
	 * @param string    $meta_key メタキー。
	 */
	public static function on_meta_change( $meta_id, $post_id, $meta_key ) {
		if ( self::META_AT === $meta_key ) {
			self::sync( $post_id );
		}
	}

	/**
	 * 状態が変わったとき。公開中・予約中になったら予定を組み、そうでなくなったら（手動で下書きに戻した・ゴミ箱へ移した）予定を消す。
	 *
	 * 公開したときに公開終了日時がもう過ぎていたら、その日時は消す（公開した直後に公開終了にしない）。
	 *
	 * @param string   $new  新しい状態。
	 * @param string   $old  前の状態。
	 * @param \WP_Post $post 投稿。
	 */
	public static function on_transition( $new, $old, $post ) {
		if ( $new === $old || ! Mode::is_supported_post_type( $post->post_type ) ) {
			return;
		}
		$at = self::get_at( $post->ID );
		if ( '' === $at ) {
			self::clear( $post->ID );
			return;
		}
		if ( self::is_live( $new ) && ! self::is_live( $old ) && self::timestamp( $at ) <= time() ) {
			delete_post_meta( $post->ID, self::META_TO );
			delete_post_meta( $post->ID, self::META_AT );
			return;
		}
		self::sync( $post->ID );
	}

	/**
	 * 公開終了の実行（WP-Cron のフック wpem_unpublish）。
	 *
	 * メタを確かめ直す: 日時が残っていて、その時刻になっていて、まだ公開中のときだけ実行する。
	 *
	 * @param int $post_id 投稿 ID。
	 * @return bool 公開終了にしたか。
	 */
	public static function run( $post_id ) {
		$post_id = (int) $post_id;
		$post    = get_post( $post_id );
		$at      = $post ? self::get_at( $post_id ) : '';
		if ( '' === $at || 'publish' !== $post->post_status ) {
			return false;
		}
		if ( self::timestamp( $at ) > time() ) {
			// 日時が後ろへ変わっていた: 予定を組み直す
			self::sync( $post_id );
			return false;
		}
		$to = self::get_to( $post_id );
		// 先にメタを消す（状態の変更のフックで予定を組み直さないように。実行は 1 回だけ）
		delete_post_meta( $post_id, self::META_TO );
		delete_post_meta( $post_id, self::META_AT );
		self::clear( $post_id );

		// WP-Cron や権限の低いユーザーのリクエストで動くため、本文が KSES で削られないようにする（状態だけを変える）
		$kses = false !== has_filter( 'content_save_pre', 'wp_filter_post_kses' );
		if ( $kses ) {
			kses_remove_filters();
		}
		if ( 'trash' === $to ) {
			$done = (bool) wp_trash_post( $post_id );
		} else {
			$result = wp_update_post( array( 'ID' => $post_id, 'post_status' => $to ), true );
			$done   = ! is_wp_error( $result ) && $result;
		}
		if ( $kses ) {
			kses_init_filters();
		}
		if ( ! $done ) {
			// 状態を変えられなかった（データベースの一時的なエラーなど）: 予定を戻して、次の確認でやり直せるようにする
			update_post_meta( $post_id, self::META_AT, $at );
			update_post_meta( $post_id, self::META_TO, $to );
			self::sync( $post_id );
			return false;
		}
		if ( $done ) {
			/**
			 * 公開終了日時によってコンテンツを公開終了にしたあと。
			 *
			 * @param int    $post_id 投稿 ID。
			 * @param string $to      公開終了後の状態（draft・private・trash）。
			 */
			do_action( 'wpem_unpublished', $post_id, $to );
		}
		return (bool) $done;
	}

	/**
	 * 1 時間ごとの取りこぼしの確認の予定を持たせる。
	 */
	public static function ensure_sweep() {
		if ( ! wp_next_scheduled( self::SWEEP_HOOK ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'hourly', self::SWEEP_HOOK );
		}
	}

	/**
	 * 管理画面のリクエストでの取りこぼしの確認（5 分に 1 回まで）。
	 */
	public static function maybe_sweep() {
		if ( wp_doing_ajax() || get_transient( self::SWEEP_TRANSIENT ) ) {
			return;
		}
		set_transient( self::SWEEP_TRANSIENT, 1, 5 * MINUTE_IN_SECONDS );
		self::sweep();
	}

	/**
	 * 取りこぼしへの備え: 期限を過ぎた公開中の投稿を公開終了にする（WP-Cron が動かなかった・予定が失われた場合）。
	 *
	 * @return int 公開終了にした件数。
	 */
	public static function sweep() {
		$types = self::post_types();
		if ( ! $types ) {
			return 0;
		}
		// get_posts() の既定（ほかのプラグインの絞り込みを通さない）のまま引く。言語などで絞られると、期限を過ぎた投稿を見落とす
		$ids = get_posts( array(
			'post_type'              => $types,
			'post_status'            => 'publish',
			'posts_per_page'         => self::SWEEP_LIMIT,
			'fields'                 => 'ids',
			'orderby'                => 'meta_value',
			'order'                  => 'ASC',
			'no_found_rows'          => true,
			'update_post_term_cache' => false,
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- 件数を絞った、1 時間ごと（管理画面では 5 分に 1 回まで）の確認
			'meta_query'             => array(
				array(
					'key'     => self::META_AT,
					'value'   => gmdate( 'Y-m-d H:i:s' ),
					'compare' => '<=',
					'type'    => 'DATETIME',
				),
			),
		) );
		$count = 0;
		foreach ( $ids as $id ) {
			if ( self::run( $id ) ) {
				++$count;
			}
		}
		return $count;
	}

	/**
	 * 公開終了を待っている投稿（日時の早い順。ホームの「サイトスケジュール」用）。
	 *
	 * @param string[] $types 投稿タイプ。
	 * @param int      $limit 件数。
	 * @return \WP_Post[]
	 */
	public static function upcoming( $types, $limit = 10 ) {
		if ( ! $types ) {
			return array();
		}
		return get_posts( array(
			'post_type'        => $types,
			'post_status'      => array( 'publish', 'future' ),
			'posts_per_page'   => $limit,
			'orderby'          => 'meta_value',
			'order'            => 'ASC',
			'no_found_rows'    => true,
			'suppress_filters' => false,
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- 件数を絞った、ホーム画面の表示用
			'meta_key'         => self::META_AT,
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- 同上
			'meta_query'       => array(
				array(
					'key'     => self::META_AT,
					'value'   => '',
					'compare' => '!=',
				),
			),
		) );
	}

	/**
	 * 無効化のとき: 取りこぼしの確認の予定を消す。投稿ごとの予定とメタは残す
	 * （止めている間に過ぎた分は、有効にし直したあとの確認で公開終了になる）。
	 */
	public static function on_deactivate() {
		wp_unschedule_hook( self::SWEEP_HOOK );
		delete_transient( self::SWEEP_TRANSIENT );
	}
}
