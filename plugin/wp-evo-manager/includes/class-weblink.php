<?php
/**
 * リンクだけのページ（MODX のウェブリンクにあたる）。
 *
 * 固定ページに「このページはリンク」の印（メタ）を付ける方式。ツリーの中でほかのページと同じように
 * 並べ替え・親子にでき、メニュー（wp_nav_menu の固定ページ・wp_list_pages など）の順序もそのまま使える。
 *   - get_permalink()（page_link / post_type_link フィルター）は、リンク先の URL を返す
 *   - そのページ自身の URL への要求は、リンク先へ転送する（302。301 も選べる）
 *   - 本文はデータベースに残したまま（リンクをやめれば、元のページに戻る）
 *
 * メタ: _wpem_link（'1' ならリンク）・_wpem_link_url（URL）・_wpem_link_post（サイト内のページの ID）・
 *       _wpem_link_status（301。無ければ 302）
 * 読み書きは、コアの REST の投稿に足した項目 wpem_link で行う（権限・保存の流れはコアのまま）。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * リンクだけのページ。
 */
class Weblink {

	const META_ENABLED = '_wpem_link';
	const META_URL     = '_wpem_link_url';
	const META_POST    = '_wpem_link_post';
	const META_STATUS  = '_wpem_link_status';
	const FIELD        = 'wpem_link';

	/**
	 * 0 より大きい間は、パーマリンクをリンク先に差し替えない（ページ自身の URL を得るため）。
	 *
	 * @var int
	 */
	private static $bypass = 0;

	/**
	 * リンク先を解決している途中の投稿（リンク同士が互いを指す場合の打ち切り）。
	 *
	 * @var array<int,bool>
	 */
	private static $resolving = array();

	/**
	 * フック登録。
	 */
	public static function init() {
		add_filter( 'page_link', array( __CLASS__, 'filter_page_link' ), 10, 3 );
		add_filter( 'post_type_link', array( __CLASS__, 'filter_post_type_link' ), 10, 4 );
		// 投稿（post）は post_type_link ではなく post_link を通る（wpem_link_post_types で投稿を足した場合）
		add_filter( 'post_link', array( __CLASS__, 'filter_post_type_link' ), 10, 3 );
		// redirect_canonical（優先度 10）より先に転送する
		add_action( 'template_redirect', array( __CLASS__, 'redirect' ), 1 );
		add_action( 'rest_api_init', array( __CLASS__, 'register_field' ) );
	}

	/**
	 * リンクにできる投稿タイプ（既定は固定ページ）。
	 *
	 * @return string[]
	 */
	public static function post_types() {
		/**
		 * リンクにできる投稿タイプを変える。
		 *
		 * @param string[] $types 投稿タイプ。
		 */
		$types = (array) apply_filters( 'wpem_link_post_types', array( 'page' ) );
		return array_values( array_filter( $types, 'post_type_exists' ) );
	}

	/**
	 * 投稿がリンクか。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function is_link( $post_id ) {
		return '1' === get_post_meta( $post_id, self::META_ENABLED, true ) && in_array( get_post_type( $post_id ), self::post_types(), true );
	}

	/**
	 * 転送の種類（301 / 302）。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function status( $post_id ) {
		return 301 === (int) get_post_meta( $post_id, self::META_STATUS, true ) ? 301 : 302;
	}

	/**
	 * 入力された URL を検証して無害化する。受け付けるのは http:// ・ https:// の URL と、/ で始まるサイト内のパスだけ
	 * （javascript: などのスキームや、// で始まる URL は受け付けない）。受け付けられなければ空文字。
	 *
	 * @param mixed $url 入力値。
	 */
	public static function sanitize_url( $url ) {
		$url = is_string( $url ) ? trim( $url ) : '';
		if ( '' === $url || preg_match( '/[\s<>"\\\\]/', $url ) ) {
			return '';
		}
		if ( preg_match( '#^/(?!/)#', $url ) ) {
			return esc_url_raw( $url );
		}
		if ( preg_match( '#^https?://#i', $url ) ) {
			$clean = esc_url_raw( $url, array( 'http', 'https' ) );
			return $clean && wp_parse_url( $clean, PHP_URL_HOST ) ? $clean : '';
		}
		return '';
	}

	/**
	 * サイト内のパス（/ で始まる）を絶対 URL にする。
	 *
	 * @param string $url URL。
	 */
	private static function absolute( $url ) {
		return 0 === strpos( $url, '/' ) ? Admin_Page::origin( home_url( '/' ) ) . $url : $url;
	}

	/**
	 * ページ自身の URL（リンク先に差し替える前のパーマリンク）。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function own_permalink( $post_id ) {
		++self::$bypass;
		$url = get_permalink( $post_id );
		--self::$bypass;
		return $url ? $url : '';
	}

	/**
	 * リンク先の URL。リンクでない・リンク先が無い・自分自身を指す場合は空文字（通常のページとして扱う）。
	 *
	 * @param int $post_id 投稿 ID。
	 */
	public static function target_url( $post_id ) {
		$post_id = (int) $post_id;
		if ( ! $post_id || isset( self::$resolving[ $post_id ] ) || ! self::is_link( $post_id ) ) {
			return '';
		}
		self::$resolving[ $post_id ] = true;
		$target = (int) get_post_meta( $post_id, self::META_POST, true );
		if ( $target ) {
			$post = $target !== $post_id ? get_post( $target ) : null;
			// リンク先もリンクなら、その先の URL になる（get_permalink がたどる）
			$url = $post && 'trash' !== $post->post_status ? (string) get_permalink( $post ) : '';
		} else {
			$url = self::absolute( self::sanitize_url( get_post_meta( $post_id, self::META_URL, true ) ) );
			// サイト内の URL がリンクのページを指すなら、そのページのリンク先までたどる
			// （URL で互いを指すリンク /a/ → /b/ → /a/ でも、ページで指す場合と同じく、たどって戻ってきたところで止まる）
			$via = '' !== $url ? url_to_postid( $url ) : 0;
			if ( $via && $via !== $post_id && self::is_link( $via ) ) {
				$url = (string) get_permalink( $via );
			}
		}
		unset( self::$resolving[ $post_id ] );
		// 自分自身へのリンク（互いを指すリンクをたどって戻ってきた場合を含む）は転送を繰り返すので、リンクとして扱わない
		if ( self::points_to_self( $url, $post_id ) ) {
			return '';
		}
		return $url;
	}

	/**
	 * URL がこのページ自身を指すか。クエリ文字列・フラグメント付き（/contact/?ref=link など）や
	 * ?page_id= の形も、同じページに着くなら自分自身とみなす（転送を繰り返すため）。
	 *
	 * @param string $url     絶対 URL。
	 * @param int    $post_id 投稿 ID。
	 */
	public static function points_to_self( $url, $post_id ) {
		if ( '' === $url ) {
			return false;
		}
		$strip = static function ( $u ) {
			return untrailingslashit( preg_replace( '/#.*$/s', '', (string) $u ) );
		};
		if ( $strip( $url ) === $strip( self::own_permalink( $post_id ) ) ) {
			return true;
		}
		return url_to_postid( $url ) === (int) $post_id;
	}

	/**
	 * 固定ページのパーマリンクをリンク先にする。
	 *
	 * @param string $link    パーマリンク。
	 * @param int    $post_id 投稿 ID。
	 * @param bool   $sample  見本（スラッグの編集用）か。
	 */
	public static function filter_page_link( $link, $post_id, $sample = false ) {
		if ( self::$bypass || $sample ) {
			return $link;
		}
		$target = self::target_url( $post_id );
		return '' !== $target ? $target : $link;
	}

	/**
	 * カスタム投稿タイプのパーマリンクをリンク先にする（wpem_link_post_types で対象にした場合）。
	 *
	 * @param string   $link      パーマリンク。
	 * @param \WP_Post $post      投稿。
	 * @param bool     $leavename スラッグを置き換えずに残すか。
	 * @param bool     $sample    見本か。
	 */
	public static function filter_post_type_link( $link, $post, $leavename = false, $sample = false ) {
		if ( self::$bypass || $sample || $leavename || ! $post instanceof \WP_Post ) {
			return $link;
		}
		$target = self::target_url( $post->ID );
		return '' !== $target ? $target : $link;
	}

	/**
	 * リンクのページ自身の URL への要求を、リンク先へ転送する。
	 */
	public static function redirect() {
		if ( is_customize_preview() ) {
			return;
		}
		if ( is_singular( self::post_types() ) ) {
			$post = get_queried_object();
		} elseif ( is_home() && 'page' === get_option( 'show_on_front' ) && get_option( 'page_for_posts' ) ) {
			// 投稿ページ（ブログの一覧）に割り当てた固定ページ。パーマリンクはリンク先になるので、転送もそろえる
			$post = get_post( (int) get_option( 'page_for_posts' ) );
		} else {
			return;
		}
		if ( ! $post instanceof \WP_Post ) {
			return;
		}
		$target = self::target_url( $post->ID );
		if ( '' === $target ) {
			return;
		}
		// 外部サイトへのリンクも転送できるよう、このリンク先のホストだけを許可する
		$host = wp_parse_url( $target, PHP_URL_HOST );
		if ( $host ) {
			add_filter( 'allowed_redirect_hosts', function ( $hosts ) use ( $host ) {
				$hosts[] = $host;
				return $hosts;
			} );
		}
		wp_safe_redirect( $target, self::status( $post->ID ), 'WP Evo Manager' );
		exit;
	}

	/**
	 * REST の投稿に項目 wpem_link を足す。
	 */
	public static function register_field() {
		foreach ( self::post_types() as $type ) {
			register_rest_field( $type, self::FIELD, array(
				'get_callback'    => array( __CLASS__, 'rest_get' ),
				'update_callback' => array( __CLASS__, 'rest_update' ),
				'schema'          => array(
					'description' => __( 'Link settings (redirect this page to another URL).', 'wp-evo-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
					'properties'  => array(
						'enabled'    => array( 'type' => 'boolean' ),
						'url'        => array( 'type' => 'string' ),
						'post_id'    => array( 'type' => 'integer' ),
						'status'     => array( 'type' => 'integer', 'enum' => array( 301, 302 ) ),
						'post_title' => array( 'type' => 'string', 'readonly' => true ),
						'target'     => array( 'type' => 'string', 'readonly' => true ),
						'permalink'  => array( 'type' => 'string', 'readonly' => true ),
					),
				),
			) );
			// 保存の前に検証する（項目の更新は投稿の保存のあとに行われるので、そこで止めると投稿だけが保存されてしまう）
			add_filter( 'rest_pre_insert_' . $type, array( __CLASS__, 'rest_validate' ), 10, 2 );
		}
	}

	/**
	 * REST: 項目の取得。
	 *
	 * @param array $obj 投稿（REST の形）。
	 */
	public static function rest_get( $obj ) {
		$id     = (int) $obj['id'];
		$target = (int) get_post_meta( $id, self::META_POST, true );
		$post   = $target ? get_post( $target ) : null;
		// リンク先のページのタイトルは、そのページを読める人にだけ出す（下書き・非公開のページのタイトルを訪問者に見せない）
		$title = $post && ( is_post_publicly_viewable( $post ) || current_user_can( 'read_post', $target ) ) ? $post->post_title : '';
		return array(
			'enabled'    => self::is_link( $id ),
			'url'        => (string) get_post_meta( $id, self::META_URL, true ),
			'post_id'    => $post ? $target : 0,
			'post_title' => $title,
			'status'     => self::status( $id ),
			// 実際の転送先（リンクでない・リンク先が無いときは空）
			'target'     => self::target_url( $id ),
			// ページ自身の URL（ここへの要求を転送する）
			'permalink'  => self::own_permalink( $id ),
		);
	}

	/**
	 * REST: 保存の前の検証。リンクにするなら、リンク先（URL かサイト内のページ）が要る。
	 *
	 * @param \stdClass|\WP_Error $prepared 保存する投稿。
	 * @param \WP_REST_Request    $request  リクエスト。
	 */
	public static function rest_validate( $prepared, $request ) {
		$value = $request[ self::FIELD ];
		if ( is_wp_error( $prepared ) || ! is_array( $value ) || empty( $value['enabled'] ) ) {
			return $prepared;
		}
		$self   = isset( $request['id'] ) ? (int) $request['id'] : 0;
		$target = isset( $value['post_id'] ) ? (int) $value['post_id'] : 0;
		$error  = '';
		if ( $target ) {
			$post = get_post( $target );
			if ( ! $post || 'trash' === $post->post_status || ! is_post_type_viewable( $post->post_type ) ) {
				$error = __( 'The page to link to was not found.', 'wp-evo-manager' );
			} elseif ( $target === $self ) {
				$error = __( 'A link cannot point to itself.', 'wp-evo-manager' );
			}
		} else {
			$raw = isset( $value['url'] ) && is_string( $value['url'] ) ? trim( $value['url'] ) : '';
			$url = self::sanitize_url( $raw );
			if ( '' === $raw ) {
				$error = __( 'Enter the URL to link to, or choose a page.', 'wp-evo-manager' );
			} elseif ( '' === $url ) {
				$error = __( 'The link URL must start with http:// or https://, or be a path on this site starting with /.', 'wp-evo-manager' );
			} elseif ( $self && self::points_to_self( self::absolute( $url ), $self ) ) {
				$error = __( 'A link cannot point to itself.', 'wp-evo-manager' );
			}
		}
		return '' !== $error ? new \WP_Error( 'wpem_invalid_link', $error, array( 'status' => 400 ) ) : $prepared;
	}

	/**
	 * REST: 項目の保存（投稿の保存のあと。検証は rest_validate で済んでいる）。
	 * リンクをやめても URL などは残す（もう一度リンクにしたときに使える）。
	 *
	 * @param mixed    $value 値。
	 * @param \WP_Post $post  投稿。
	 */
	public static function rest_update( $value, $post ) {
		if ( ! is_array( $value ) || ! $post instanceof \WP_Post ) {
			return true;
		}
		$id = $post->ID;
		if ( isset( $value['enabled'] ) ) {
			if ( $value['enabled'] ) {
				update_post_meta( $id, self::META_ENABLED, '1' );
			} else {
				delete_post_meta( $id, self::META_ENABLED );
			}
		}
		if ( isset( $value['post_id'] ) ) {
			$target = (int) $value['post_id'];
			if ( $target && $target !== $id && get_post( $target ) ) {
				update_post_meta( $id, self::META_POST, $target );
			} else {
				delete_post_meta( $id, self::META_POST );
			}
		}
		if ( isset( $value['url'] ) ) {
			$url = self::sanitize_url( $value['url'] );
			if ( '' !== $url ) {
				update_post_meta( $id, self::META_URL, wp_slash( $url ) );
			} elseif ( is_string( $value['url'] ) && '' === trim( $value['url'] ) ) {
				delete_post_meta( $id, self::META_URL );
			}
		}
		if ( isset( $value['status'] ) ) {
			if ( 301 === (int) $value['status'] ) {
				update_post_meta( $id, self::META_STATUS, 301 );
			} else {
				delete_post_meta( $id, self::META_STATUS );
			}
		}
		return true;
	}
}
