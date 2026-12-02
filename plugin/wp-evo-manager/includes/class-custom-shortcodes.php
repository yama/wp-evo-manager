<?php
/**
 * 自作のショートコード（MODX のチャンクにあたる、HTML の断片）。
 *
 * 「部品」画面から、名前と HTML のひな形を登録すると、ショートコードとして使える。
 *   ひな形の書式: {属性名} / {属性名|既定値} / {content}（[名前]…[/名前] で囲んだ中身）
 *   例: <a class="button" href="{url|/contact/}">{label|お問い合わせ}</a>  →  [cta_button label="資料請求" url="/docs/"]
 *
 * 安全のための方針:
 *   - 中身はただの HTML として扱い、PHP などのコードは実行しない
 *   - 保存時、unfiltered_html 権限がないユーザーの入力は wp_kses_post で無害化する
 *   - 属性の値は必ず esc_attr でエスケープしてから差し込む（本文・属性のどちらの位置でも安全）
 *   - 登録・編集はテーマを編集できるユーザー（edit_theme_options）に限る
 * なお、このプラグインを外すと、本文中の [名前] は展開されずにそのまま表示される（画面でも案内する）。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

class Custom_Shortcodes {

	const POST_TYPE = 'wpem_shortcode';
	const NS        = 'wpem/v1';
	const TAG_RE    = '/^[a-z0-9_-]{1,50}$/';
	const VAR_RE    = '/\{([a-z0-9_-]+)(?:\|([^{}]*))?\}/i';
	const MAX_DEPTH = 5;

	/** 登録したショートコード: tag => ひな形 */
	private static $templates = array();

	/** 入れ子の深さ（ひな形の中で自分自身を呼んだ場合の無限ループを防ぐ） */
	private static $depth = 0;

	public static function init() {
		add_action( 'init', array( __CLASS__, 'register_post_type' ), 5 );
		// 他のプラグイン・テーマのショートコードを上書きしないよう、それらより後に登録する
		add_action( 'init', array( __CLASS__, 'register_shortcodes' ), 99 );
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	public static function register_post_type() {
		register_post_type( self::POST_TYPE, array(
			'label'           => __( 'Shortcodes (WP Evo Manager)', 'wp-evo-manager' ),
			'public'          => false,
			'show_ui'         => false,
			'show_in_rest'    => false,
			'rewrite'         => false,
			'query_var'       => false,
			'can_export'      => true,
			'supports'        => array( 'title', 'editor', 'excerpt', 'revisions' ),
			'capability_type' => 'post',
			'map_meta_cap'    => true,
		) );
	}

	/**
	 * 保存済みの定義。
	 *
	 * @return \WP_Post[]
	 */
	public static function definitions() {
		return get_posts( array(
			'post_type'        => self::POST_TYPE,
			'post_status'      => 'publish',
			'numberposts'      => 500,
			'orderby'          => 'title',
			'order'            => 'ASC',
		) );
	}

	public static function register_shortcodes() {
		foreach ( self::definitions() as $def ) {
			$tag = $def->post_title;
			if ( ! preg_match( self::TAG_RE, $tag ) || shortcode_exists( $tag ) ) {
				continue; // 既存のショートコードと重なる場合は登録しない（保存時にも確認している）
			}
			self::$templates[ $tag ] = $def->post_content;
			add_shortcode( $tag, array( __CLASS__, 'render' ) );
		}
	}

	/** このプラグインが登録したショートコード名。 */
	public static function tags() {
		return array_keys( self::$templates );
	}

	/**
	 * ショートコードの展開。
	 *
	 * @param array|string $atts    属性。
	 * @param string|null  $content 囲んだ中身。
	 * @param string       $tag     名前。
	 */
	public static function render( $atts, $content = null, $tag = '' ) {
		if ( ! isset( self::$templates[ $tag ] ) || self::$depth >= self::MAX_DEPTH ) {
			return '';
		}
		$atts     = is_array( $atts ) ? array_change_key_case( $atts, CASE_LOWER ) : array();
		$template = self::$templates[ $tag ];
		// 囲んだ中身は、無害化のあとで差し込むため目印にしておく（中のフォームなどの入力欄を消さないように）
		$token = '%%WPEM_CONTENT_' . wp_generate_password( 12, false ) . '%%';

		$html = preg_replace_callback(
			self::VAR_RE,
			function ( $m ) use ( $atts, $content, $template, $token ) {
				$name = strtolower( $m[1][0] );
				if ( 'content' === $name ) {
					if ( null === $content || '' === $content ) {
						return isset( $m[2] ) ? esc_html( $m[2][0] ) : '';
					}
					$attribute = self::attribute_at( $template, $m[0][1] );
					if ( '' !== $attribute || self::in_tag( $template, $m[0][1] ) ) {
						// タグの中（属性値の中）では HTML として差し込まず、タグを除いた文字列としてエスケープする
						// （囲んだ中身に " などがあっても属性の外に出られないように）
						return self::guard_unquoted( self::escape_for_context( wp_strip_all_tags( (string) $content ), $attribute ), $template, $m[0][1] );
					}
					return $token;
				}
				$value = isset( $atts[ $name ] ) ? (string) $atts[ $name ] : ( isset( $m[2] ) ? $m[2][0] : '' );
				return self::guard_unquoted( self::escape_for_context( $value, self::attribute_at( $template, $m[0][1] ) ), $template, $m[0][1] );
			},
			$template,
			-1,
			$count,
			PREG_OFFSET_CAPTURE
		);

		// HTML をそのまま書く権限（unfiltered_html）がない人の記事で展開したときは、展開結果も無害化する
		// （WordPress が投稿本文に行うのと同じ扱い。javascript: などの危険なプロトコルもここで除かれる）
		if ( ! self::trusted_context() ) {
			$html = wp_kses_post( $html );
		}
		++self::$depth;
		$html = do_shortcode( $html );
		if ( false !== strpos( $html, $token ) ) {
			// 囲んだ中身は投稿本文の一部（保存時に WordPress が無害化済み）。中のショートコードも展開する
			$html = str_replace( $token, do_shortcode( (string) $content ), $html );
		}
		--self::$depth;
		return $html;
	}

	/** 値を差し込むと URL として扱われる属性（javascript: などを入れさせない） */
	const URL_ATTRIBUTES = array( 'href', 'src', 'action', 'formaction', 'poster', 'cite', 'background', 'data', 'srcset', 'xlink:href', 'ping' );

	/**
	 * ひな形の offset の位置が、どのタグの属性値の中か（タグの外なら空文字）。
	 *
	 * @param string $template ひな形。
	 * @param int    $offset   位置（バイト）。
	 */
	private static function attribute_at( $template, $offset ) {
		$before = substr( $template, 0, $offset );
		$open   = strrpos( $before, '<' );
		$close  = strrpos( $before, '>' );
		if ( false === $open || ( false !== $close && $close > $open ) ) {
			return '';
		}
		// タグの中: 直前の「属性名=」を探す
		if ( preg_match( '/([a-z][a-z0-9:_-]*)\s*=\s*["\']?[^"\'<>=]*$/i', substr( $before, $open ), $m ) ) {
			return strtolower( $m[1] );
		}
		return '';
	}

	/**
	 * ひな形の offset の位置がタグの中か（属性値の中も含む）。
	 *
	 * @param string $template ひな形。
	 * @param int    $offset   位置（バイト）。
	 */
	private static function in_tag( $template, $offset ) {
		return null !== self::quote_at( $template, $offset );
	}

	/**
	 * ひな形の offset の位置が、タグの中のどの引用符の中か。
	 * タグの外なら null、タグの中で引用符の外（引用符のない属性値・属性名の位置）なら空文字。
	 *
	 * @param string $template ひな形。
	 * @param int    $offset   位置（バイト）。
	 */
	private static function quote_at( $template, $offset ) {
		$before = substr( $template, 0, $offset );
		$open   = strrpos( $before, '<' );
		$close  = strrpos( $before, '>' );
		if ( false === $open || ( false !== $close && $close > $open ) ) {
			return null;
		}
		$quote = '';
		$tag   = substr( $before, $open );
		$len   = strlen( $tag );
		for ( $i = 0; $i < $len; $i++ ) {
			$c = $tag[ $i ];
			if ( '' === $quote ) {
				if ( '"' === $c || "'" === $c ) {
					$quote = $c;
				}
			} elseif ( $c === $quote ) {
				$quote = '';
			}
		}
		return $quote;
	}

	/**
	 * タグの中で引用符に囲まれていない位置（<li data-x={title}>・<li {title}>）に差し込むときは、
	 * 空白・= などを文字参照にして、値が属性の区切りを越えて別の属性（onclick など）を作れないようにする。
	 * 空の値は "" にする（後ろの属性が値として読まれないように）。
	 *
	 * @param string $escaped  エスケープ済みの値。
	 * @param string $template ひな形。
	 * @param int    $offset   位置（バイト）。
	 */
	private static function guard_unquoted( $escaped, $template, $offset ) {
		if ( '' !== self::quote_at( $template, $offset ) ) {
			// タグの外（null）・引用符の中は、そのままで安全
			return $escaped;
		}
		if ( '' === $escaped ) {
			return '""';
		}
		return preg_replace_callback(
			'/[\s=`\/]/',
			function ( $c ) {
				return '&#' . ord( $c[0] ) . ';';
			},
			$escaped
		);
	}

	/**
	 * 差し込む位置に合わせてエスケープする。
	 *
	 * @param string $value     値。
	 * @param string $attribute 属性名（タグの外なら空文字）。
	 */
	private static function escape_for_context( $value, $attribute ) {
		if ( in_array( $attribute, self::URL_ATTRIBUTES, true ) ) {
			// 許可されたプロトコル（http・https・mailto など）と相対 URL だけを通す
			return esc_url( $value );
		}
		if ( 0 === strpos( $attribute, 'on' ) ) {
			// イベント属性（onclick など）の中は JavaScript として解釈されるため、文字列としてエスケープする
			return esc_attr( esc_js( $value ) );
		}
		return esc_attr( $value );
	}

	/** 項目のひな形の差し込み（{名前}・{名前|既定値}・{field:メタのキー}） */
	const ITEM_VAR_RE = '/\{(field:[A-Za-z0-9_-]+|[a-z0-9_-]+)(?:\|([^{}]*))?\}/i';

	/**
	 * 登録済み（有効）のショートコードのひな形。[wpem_menu]・[wpem_list] の項目のひな形として使う。
	 *
	 * @param string $tag 名前。
	 * @return string|null
	 */
	public static function template( $tag ) {
		$tag = strtolower( trim( (string) $tag ) );
		return isset( self::$templates[ $tag ] ) ? self::$templates[ $tag ] : null;
	}

	/**
	 * ひな形が使っている差し込みの名前（小文字。field:○○ のキーはそのまま）。
	 *
	 * @param string $template ひな形。
	 * @return string[]
	 */
	public static function template_vars( $template ) {
		preg_match_all( self::ITEM_VAR_RE, (string) $template, $m );
		$out = array();
		foreach ( $m[1] as $name ) {
			$out[] = 0 === stripos( $name, 'field:' ) ? 'field:' . substr( $name, 6 ) : strtolower( $name );
		}
		return array_values( array_unique( $out ) );
	}

	/**
	 * 項目のひな形に値を差し込む（[wpem_menu]・[wpem_list] 用。ショートコードの展開と同じエスケープの規則）。
	 *
	 * 値は投稿のタイトルやカスタムフィールドなど、ひな形を書いた人とは別の人が入力したものなので、
	 * 差し込む位置に合わせて必ずエスケープする:
	 *   - URL として扱われる属性（href・src など）: esc_url
	 *   - イベント属性（onclick など）・<script> の中: JavaScript の文字列としてエスケープ
	 *   - style 属性・<style> の中: CSS の区切りになる文字を除いてからエスケープ
	 *   - そのほか（本文・ふつうの属性）: esc_attr
	 *   - 引用符のない属性値・タグの中: さらに空白・= などを文字参照にする（guard_unquoted）
	 * $html の値（組み立て済みの HTML。子のメニューや項目の並び）だけは、タグの外ならそのまま差し込む。
	 * 値が空で {名前|既定値} の既定値があれば、既定値を使う。知らない名前は空にする。
	 *
	 * @param string   $template ひな形。
	 * @param callable $lookup   名前（小文字。field:○○ のキーはそのまま）を受け取り、値（文字列）か null を返す。
	 * @param array    $html     名前 => 組み立て済みの HTML。
	 */
	public static function fill( $template, $lookup, $html = array() ) {
		$template = (string) $template;
		return preg_replace_callback(
			self::ITEM_VAR_RE,
			function ( $m ) use ( $template, $lookup, $html ) {
				$name      = 0 === stripos( $m[1][0], 'field:' ) ? 'field:' . substr( $m[1][0], 6 ) : strtolower( $m[1][0] );
				$offset    = $m[0][1];
				$attribute = self::attribute_at( $template, $offset );
				$element   = self::raw_text_element_at( $template, $offset );
				if ( isset( $html[ $name ] ) ) {
					if ( '' === $attribute && '' === $element && ! self::in_tag( $template, $offset ) ) {
						return $html[ $name ];
					}
					$value = wp_strip_all_tags( (string) $html[ $name ] );
				} else {
					$value = $lookup( $name );
					$value = null === $value ? '' : (string) $value;
				}
				if ( '' === $value && isset( $m[2] ) ) {
					$value = $m[2][0];
				}
				if ( 'script' === $element ) {
					return esc_js( $value );
				}
				if ( 'style' === $element || 'style' === $attribute ) {
					return self::guard_unquoted( esc_attr( preg_replace( '/[\x00-\x1f"\'()\\\\;{}<>]/', '', $value ) ), $template, $offset );
				}
				return self::guard_unquoted( self::escape_for_context( $value, $attribute ), $template, $offset );
			},
			$template,
			-1,
			$count,
			PREG_OFFSET_CAPTURE
		);
	}

	/**
	 * ひな形の offset の位置が <script>・<style> の中か（中ならその要素名、外なら空文字）。
	 *
	 * @param string $template ひな形。
	 * @param int    $offset   位置（バイト）。
	 */
	private static function raw_text_element_at( $template, $offset ) {
		$before = strtolower( substr( $template, 0, $offset ) );
		foreach ( array( 'script', 'style' ) as $element ) {
			$open = strrpos( $before, '<' . $element );
			if ( false !== $open && false === strpos( $before, '</' . $element, $open ) ) {
				return $element;
			}
		}
		return '';
	}

	/**
	 * いま展開しているのが、HTML をそのまま書ける人のコンテンツか。
	 * 投稿本文の中ならその作成者の権限で判断する。判断できないときは安全側（信頼しない）。
	 */
	private static function trusted_context() {
		$post = get_post();
		return $post && $post->post_author && user_can( (int) $post->post_author, 'unfiltered_html' );
	}

	/**
	 * ひな形から、挿入用のコード例を作る（属性は既定値を入れておく）。
	 *
	 * @param string $tag      名前。
	 * @param string $template ひな形。
	 */
	public static function sample_code( $tag, $template ) {
		preg_match_all( self::VAR_RE, $template, $m, PREG_SET_ORDER );
		$attrs   = array();
		$enclose = false;
		foreach ( $m as $v ) {
			$name = strtolower( $v[1] );
			if ( 'content' === $name ) {
				$enclose = true;
				continue;
			}
			if ( ! isset( $attrs[ $name ] ) ) {
				$attrs[ $name ] = isset( $v[2] ) ? $v[2] : '';
			}
		}
		$code = '[' . $tag;
		foreach ( $attrs as $name => $default ) {
			$code .= ' ' . $name . '="' . str_replace( '"', '&quot;', $default ) . '"';
		}
		$code .= ']';
		return $enclose ? $code . '…[/' . $tag . ']' : $code;
	}

	/**
	 * 一覧・画面用の形。
	 *
	 * @param \WP_Post $post 定義。
	 */
	public static function to_array( $post ) {
		return array(
			'id'          => $post->ID,
			'tag'         => $post->post_title,
			'description' => $post->post_excerpt,
			'template'    => $post->post_content,
			'code'        => self::sample_code( $post->post_title, $post->post_content ),
			'modified'    => mysql_to_rfc3339( $post->post_modified ),
			// 既存のショートコードと重なって登録できなかったもの
			'active'      => isset( self::$templates[ $post->post_title ] ),
		);
	}

	// ---- REST ----

	public static function register_routes() {
		$can = function () {
			return current_user_can( 'edit_theme_options' );
		};
		$args = array(
			'tag'         => array( 'type' => 'string' ),
			'description' => array( 'type' => 'string' ),
			'template'    => array( 'type' => 'string' ),
		);
		register_rest_route( self::NS, '/shortcodes', array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'rest_list' ),
				'permission_callback' => $can,
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'rest_save' ),
				'permission_callback' => $can,
				'args'                => $args,
			),
		) );
		register_rest_route( self::NS, '/shortcodes/(?P<id>\d+)', array(
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'rest_save' ),
				'permission_callback' => $can,
				'args'                => $args,
			),
			array(
				'methods'             => 'DELETE',
				'callback'            => array( __CLASS__, 'rest_delete' ),
				'permission_callback' => $can,
			),
		) );
	}

	public static function rest_list() {
		return rest_ensure_response( array_map( array( __CLASS__, 'to_array' ), self::definitions() ) );
	}

	/**
	 * 作成・更新。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function rest_save( $req ) {
		$id   = (int) $req['id'];
		$post = $id ? get_post( $id ) : null;
		if ( $id && ( ! $post || self::POST_TYPE !== $post->post_type ) ) {
			return new \WP_Error( 'wpem_not_found', __( 'Shortcode not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
		}

		$tag = strtolower( trim( (string) ( null !== $req['tag'] ? $req['tag'] : ( $post ? $post->post_title : '' ) ) ) );
		if ( ! preg_match( self::TAG_RE, $tag ) ) {
			return new \WP_Error( 'wpem_invalid_tag', __( 'The name must use only lowercase letters, digits, hyphens and underscores, and be at most 50 characters long.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		// 自分以外の同名（自作の別定義・他のプラグインやテーマ・WordPress 本体）は使えない
		$own = $post && $post->post_title === $tag;
		if ( ! $own ) {
			$dup = get_posts( array(
				'post_type'        => self::POST_TYPE,
				'post_status'      => 'any',
				'title'            => $tag,
				'numberposts'      => 1,
				'fields'           => 'ids',
			) );
			if ( $dup || shortcode_exists( $tag ) ) {
				/* translators: %s: shortcode name */
				return new \WP_Error( 'wpem_tag_exists', sprintf( __( '[%s] is already in use. Please choose a different name.', 'wp-evo-manager' ), $tag ), array( 'status' => 400 ) );
			}
		}

		$template = null !== $req['template'] ? (string) $req['template'] : ( $post ? $post->post_content : '' );
		if ( ! current_user_can( 'unfiltered_html' ) ) {
			$template = wp_kses_post( $template );
		}
		$data = array(
			'post_type'    => self::POST_TYPE,
			'post_status'  => 'publish',
			'post_title'   => $tag,
			'post_name'    => $tag,
			'post_excerpt' => sanitize_text_field( (string) ( null !== $req['description'] ? $req['description'] : ( $post ? $post->post_excerpt : '' ) ) ),
			// wp_insert_post は slashed のデータを受け取る
			'post_content' => $template,
		);
		// 保存処理（wp_insert_post）自体の kses は、上で権限に応じて済ませているので二重にかけない
		$kses = has_filter( 'content_save_pre', 'wp_filter_post_kses' );
		if ( $kses ) {
			kses_remove_filters();
		}
		if ( $post ) {
			$data['ID'] = $post->ID;
			$result     = wp_update_post( wp_slash( $data ), true );
		} else {
			$result = wp_insert_post( wp_slash( $data ), true );
		}
		if ( $kses ) {
			kses_init_filters();
		}
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$saved = get_post( $result );
		// この後の一覧で「有効」と表示できるよう、このリクエスト内でも登録しておく
		if ( ! isset( self::$templates[ $tag ] ) && ! shortcode_exists( $tag ) ) {
			add_shortcode( $tag, array( __CLASS__, 'render' ) );
		}
		if ( $post && $post->post_title !== $tag && isset( self::$templates[ $post->post_title ] ) ) {
			remove_shortcode( $post->post_title );
			unset( self::$templates[ $post->post_title ] );
		}
		self::$templates[ $tag ] = $saved->post_content;
		return rest_ensure_response( self::to_array( $saved ) );
	}

	/**
	 * 削除。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function rest_delete( $req ) {
		$post = get_post( (int) $req['id'] );
		if ( ! $post || self::POST_TYPE !== $post->post_type ) {
			return new \WP_Error( 'wpem_not_found', __( 'Shortcode not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
		}
		wp_delete_post( $post->ID, true );
		return rest_ensure_response( array( 'deleted' => true, 'id' => $post->ID ) );
	}
}
