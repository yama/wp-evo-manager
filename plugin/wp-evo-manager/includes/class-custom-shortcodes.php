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
 *   - 値は、差し込む位置（ひな形を頭から読んで判定する。context_at）に合わせて必ずエスケープしてから差し込む
 *   - 登録・編集はテーマを編集できるユーザー（edit_theme_options）に限る
 * なお、このプラグインを外すと、本文中の [名前] は展開されずにそのまま表示される（画面でも案内する）。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

class Custom_Shortcodes {

	const POST_TYPE = 'wpem_shortcode';
	const NS        = Rest_Util::NS;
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
			'numberposts'      => 500, // phpcs:ignore WordPress.WP.PostsPerPage.posts_per_page_numberposts -- 自作のショートコードの定義をすべて読む（登録と画面の一覧に使う。数十件を想定した上限）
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

		$masked = self::mask( $template, self::VAR_RE );
		$html   = preg_replace_callback(
			self::VAR_RE,
			function ( $m ) use ( $atts, $content, $masked, $token ) {
				$name = strtolower( $m[1][0] );
				$ctx  = self::context_at( $masked, $m[0][1] );
				if ( 'content' === $name ) {
					if ( null === $content || '' === $content ) {
						return isset( $m[2] ) ? esc_html( $m[2][0] ) : '';
					}
					if ( $ctx['in_tag'] ) {
						// タグの中（属性値の中）では HTML として差し込まず、タグを除いた文字列としてエスケープする
						// （囲んだ中身に " などがあっても属性の外に出られないように）
						return self::escape_at( wp_strip_all_tags( (string) $content ), $ctx, false );
					}
					return $token;
				}
				$value = isset( $atts[ $name ] ) ? (string) $atts[ $name ] : ( isset( $m[2] ) ? $m[2][0] : '' );
				return self::escape_at( $value, $ctx, false );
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

	/** 中身が HTML として解釈される属性（値を差し込むと要素やスクリプトを作れる） */
	const HTML_ATTRIBUTES = array( 'srcdoc' );

	/** 中身が文字列として読まれる要素（タグとしては解釈されない。<script>・<style> は別に扱う） */
	const RAW_ELEMENTS = array( 'script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext' );

	/** mask() で差し込みを置き換える文字（ひな形にふつうは現れない制御文字。タグ名・属性名の中の差し込みを見分けられるように） */
	const MASK = "\x01";

	/**
	 * ひな形の中の差し込み（{名前}）を、同じ長さの MASK に置き換える。
	 * 既定値（{名前|既定値}）に書かれた引用符や < > で、位置の判定が狂わないように。
	 *
	 * @param string $template ひな形。
	 * @param string $re       差し込みの正規表現。
	 */
	private static function mask( $template, $re ) {
		return preg_replace_callback(
			$re,
			function ( $m ) {
				return str_repeat( self::MASK, strlen( $m[0] ) );
			},
			$template
		);
	}

	/**
	 * ひな形の offset の位置が、HTML のどこにあたるかを、ひな形を頭から読んで判定する
	 * （HTML の字句解析を簡単にしたもの。属性値の引用符は、実際に開いた引用符で閉じる）。
	 *
	 * @param string $masked ひな形（差し込みは mask() で置き換え済み）。
	 * @param int    $offset 位置（バイト）。
	 * @return array{in_tag:bool,element:string,attribute:string,quote:string|null,prefix:string,dynamic:bool}
	 *   in_tag: タグの中か。element: 中身が文字列として読まれる要素（<script> など）の中ならその名前（コメントの中は '!--'）。
	 *   attribute: 属性値の中ならその属性名（小文字）。quote: 属性値を囲む引用符（" か '。引用符のない値なら空文字、属性値でなければ null）。
	 *   prefix: 属性値のうち、この位置より前に書かれている部分。
	 *   dynamic: これより前に、差し込みで名前が決まるタグ（<{tag}>）があったか（そのあとの構造は判定できない）。
	 */
	private static function context_at( $masked, $offset ) {
		$dynamic = false;
		$state   = 'text';
		$tag     = '';
		$closing = false;
		$attr    = '';
		$quote   = '';
		$prefix  = '';
		$raw     = '';
		$i       = 0;
		while ( $i < $offset ) {
			$c = $masked[ $i ];
			switch ( $state ) {
				case 'text':
					if ( 0 === substr_compare( $masked, '<!--', $i, 4 ) ) {
						$end = strpos( $masked, '-->', $i + 4 );
						if ( false === $end || $end + 3 > $offset ) {
							// コメントの中
							return self::context( false, '!--', '', null, '', $dynamic );
						}
						$i = $end + 3;
						continue 2;
					}
					if ( '<' === $c && $i + 1 < strlen( $masked ) && preg_match( '/[A-Za-z\/\x01]/', $masked[ $i + 1 ] ) ) {
						$closing = '/' === $masked[ $i + 1 ];
						$tag     = '';
						$state   = 'tag_name';
						$i      += $closing ? 2 : 1;
						continue 2;
					}
					break;
				case 'raw':
					$end = self::raw_end( $masked, $raw, $i );
					// <script> の中に <!-- があると、ブラウザは「エスケープされたスクリプト」の状態に入り、
					// 中の <script>…</script> の組で、どの </script> が要素の終わりかが変わる。
					// この状態までは再現せず、そこから後ろは構造が分からないものとして扱う（fill() では何も差し込まない）。
					// <style>・<textarea>・<title> などにはこの状態がなく、最初の閉じタグで必ず終わるので対象外。
					if ( 'script' === $raw ) {
						$comment = strpos( $masked, '<!--', $i );
						if ( false !== $comment && $comment < $offset && ( false === $end || $comment < $end ) ) {
							return self::context( false, $raw, '', null, '', true );
						}
					}
					if ( false === $end || $end >= $offset ) {
						return self::context( false, $raw, '', null, '', $dynamic );
					}
					$i     = $end;
					$state = 'text';
					continue 2;
				case 'tag_name':
					if ( false !== strpos( $tag, self::MASK ) ) {
						$dynamic = true;
					}
					if ( self::is_space( $c ) || '/' === $c ) {
						$state = 'before_attr';
					} elseif ( '>' === $c ) {
						$state = self::after_tag( $tag, $closing, $raw );
					} else {
						$tag .= strtolower( $c );
					}
					break;
				case 'before_attr':
					if ( '>' === $c ) {
						$state = self::after_tag( $tag, $closing, $raw );
					} elseif ( ! self::is_space( $c ) && '/' !== $c ) {
						$attr  = strtolower( $c );
						$state = 'attr_name';
					}
					break;
				case 'attr_name':
					if ( self::is_space( $c ) ) {
						$state = 'after_attr';
					} elseif ( '=' === $c ) {
						$state = 'before_value';
					} elseif ( '>' === $c ) {
						$state = self::after_tag( $tag, $closing, $raw );
					} elseif ( '/' === $c ) {
						$state = 'before_attr';
					} else {
						$attr .= strtolower( $c );
					}
					break;
				case 'after_attr':
					if ( '=' === $c ) {
						$state = 'before_value';
					} elseif ( '>' === $c ) {
						$state = self::after_tag( $tag, $closing, $raw );
					} elseif ( '/' === $c ) {
						$state = 'before_attr';
					} elseif ( ! self::is_space( $c ) ) {
						$attr  = strtolower( $c );
						$state = 'attr_name';
					}
					break;
				case 'before_value':
					$prefix = '';
					if ( '"' === $c || "'" === $c ) {
						$quote = $c;
						$state = 'quoted';
					} elseif ( '>' === $c ) {
						$state = self::after_tag( $tag, $closing, $raw );
					} elseif ( ! self::is_space( $c ) ) {
						$prefix = $c;
						$state  = 'unquoted';
					}
					break;
				case 'quoted':
					if ( $c === $quote ) {
						$state = 'before_attr';
					} else {
						$prefix .= $c;
					}
					break;
				case 'unquoted':
					if ( self::is_space( $c ) ) {
						$state = 'before_attr';
					} elseif ( '>' === $c ) {
						$state = self::after_tag( $tag, $closing, $raw );
					} else {
						$prefix .= $c;
					}
					break;
			}
			++$i;
		}
		if ( 'tag_name' === $state && false !== strpos( $tag, self::MASK ) ) {
			$dynamic = true;
		}
		switch ( $state ) {
			case 'text':
				return self::context( false, '', '', null, '', $dynamic );
			case 'raw':
				return self::context( false, $raw, '', null, '', $dynamic );
			case 'before_value':
				return self::context( true, '', $attr, '', '', $dynamic );
			case 'unquoted':
				return self::context( true, '', $attr, '', $prefix, $dynamic );
			case 'quoted':
				return self::context( true, '', $attr, $quote, $prefix, $dynamic );
			default:
				// タグ名・属性名の位置（引用符のない位置）
				return self::context( true, '', '', '', '', $dynamic );
		}
	}

	/**
	 * 中身が文字列として読まれる要素（<script> など）の閉じタグの位置。
	 * 「</要素名」の直後が HTML の空白・/・> か文字列の終わりのときだけ閉じタグとみなす
	 * （</scripture> のように名前が長いものは閉じタグではない。ブラウザと同じ判定）。
	 *
	 * @param string $masked ひな形。
	 * @param string $raw    要素名（小文字）。
	 * @param int    $from   探し始める位置。
	 * @return int|false
	 */
	private static function raw_end( $masked, $raw, $from ) {
		$needle = '</' . $raw;
		$len    = strlen( $masked );
		while ( false !== ( $end = stripos( $masked, $needle, $from ) ) ) { // phpcs:ignore Generic.CodeAnalysis.AssignmentInCondition.FoundInWhileCondition -- 見つけた位置を順に進める、よくある形の while
			$after = $end + strlen( $needle );
			if ( $after >= $len || self::is_space( $masked[ $after ] ) || '/' === $masked[ $after ] || '>' === $masked[ $after ] ) {
				return $end;
			}
			$from = $end + 1;
		}
		return false;
	}

	/**
	 * HTML の空白（タブ・改行・改ページ・復帰・スペース）か。ctype_space と違い、垂直タブは含めない。
	 *
	 * @param string $c 1 文字。
	 */
	private static function is_space( $c ) {
		return false !== strpos( " \t\n\f\r", $c );
	}

	/**
	 * タグを閉じたあとの状態（中身が文字列として読まれる要素なら raw）。
	 *
	 * @param string $tag     タグ名（小文字）。
	 * @param bool   $closing 閉じタグか。
	 * @param string $raw     （出力）raw のときの要素名。
	 */
	private static function after_tag( $tag, $closing, &$raw ) {
		if ( ! $closing && in_array( $tag, self::RAW_ELEMENTS, true ) ) {
			$raw = $tag;
			return 'raw';
		}
		return 'text';
	}

	/**
	 * context_at() の結果を組み立てる。
	 *
	 * @param bool        $in_tag    タグの中か。
	 * @param string      $element   中身が文字列として読まれる要素の名前。
	 * @param string      $attribute 属性名。
	 * @param string|null $quote     引用符。
	 * @param string      $prefix    属性値のうち、前に書かれている部分。
	 * @param bool        $dynamic   これより前に、名前が差し込みで決まるタグがあったか。
	 */
	private static function context( $in_tag, $element, $attribute, $quote, $prefix, $dynamic ) {
		return array(
			'in_tag'    => $in_tag,
			'element'   => $element,
			'attribute' => $attribute,
			'quote'     => $quote,
			'prefix'    => $prefix,
			'dynamic'   => $dynamic,
		);
	}

	/**
	 * 差し込む位置（context_at() の結果）に合わせて、値をエスケープする。
	 *
	 * @param string $value  値。
	 * @param array  $ctx    差し込む位置。
	 * @param bool   $strict 値がひな形を書いた人とは別の人の入力か（[wpem_menu]・[wpem_list] の項目）。
	 *                       そのときは escape_allowed() の許可リストで扱う。
	 */
	private static function escape_at( $value, $ctx, $strict ) {
		if ( $strict ) {
			return self::escape_allowed( $value, $ctx );
		}
		$attribute = $ctx['attribute'];
		if ( 'script' === $ctx['element'] ) {
			return esc_js( $value );
		}
		if ( 'style' === $ctx['element'] || 'style' === $attribute ) {
			// CSS の区切りになる文字を除く
			$out = esc_attr( preg_replace( '/[\x00-\x1f"\'()\\\\;{}<>]/', '', $value ) );
		} elseif ( 0 === strpos( $attribute, 'on' ) ) {
			// イベント属性（onclick など）の中は JavaScript として解釈される
			$out = esc_attr( esc_js( $value ) );
		} elseif ( in_array( $attribute, self::URL_ATTRIBUTES, true ) ) {
			$out = self::escape_url_part( $value, $ctx['prefix'], false );
		} else {
			$out = esc_attr( $value );
		}
		return '' === $ctx['quote'] ? self::guard_unquoted( $out ) : $out;
	}

	/**
	 * 別の人が入力した値（[wpem_menu]・[wpem_list] の項目）を、許可した位置にだけ差し込む。
	 * 差し込むのは次の 2 か所だけで、それ以外（タグ名・属性名・引用符のない属性値・イベント属性・srcdoc・style・
	 * <script>・<style>・<textarea>・<title> などの中・コメントの中・名前が差し込みで決まるタグの後ろ）は空にする:
	 *   - 本文（タグの外）: esc_attr（esc_html と同じく < > & " ' を文字参照にする）
	 *   - 引用符で囲んだ属性値（属性名が固定のもの）: URL の属性は先頭なら esc_url、そのほかは esc_attr
	 *
	 * @param string $value 値。
	 * @param array  $ctx   差し込む位置（context_at() の結果）。
	 */
	private static function escape_allowed( $value, $ctx ) {
		if ( $ctx['dynamic'] || '' !== $ctx['element'] ) {
			return '';
		}
		if ( ! $ctx['in_tag'] ) {
			return esc_attr( $value );
		}
		$attribute = $ctx['attribute'];
		if ( '"' !== $ctx['quote'] && "'" !== $ctx['quote'] ) {
			// 引用符のない属性値は "" にして、後ろの属性が値として読まれないようにする。タグ名・属性名の位置は空
			return '' !== $attribute && '' === $ctx['quote'] ? '""' : '';
		}
		if ( '' === $attribute
			|| false !== strpos( $attribute, self::MASK )
			|| 0 === strpos( $attribute, 'on' )
			|| 'style' === $attribute
			|| in_array( $attribute, self::HTML_ATTRIBUTES, true ) ) {
			return '';
		}
		if ( in_array( $attribute, self::URL_ATTRIBUTES, true ) ) {
			return self::escape_url_part( $value, $ctx['prefix'], true );
		}
		return esc_attr( $value );
	}

	/**
	 * URL の属性に差し込む値。
	 * 値が URL の先頭（スキームを決める位置）なら esc_url で許可されたプロトコルと相対 URL だけを通す。
	 * ひな形に javascript: などのスキームが書かれた後ろなら、別の人の入力は差し込まない。
	 *
	 * @param string $value  値。
	 * @param string $prefix 属性値のうち、前に書かれている部分。
	 * @param bool   $strict 値がひな形を書いた人とは別の人の入力か。
	 */
	private static function escape_url_part( $value, $prefix, $strict ) {
		$head = ltrim( html_entity_decode( $prefix, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
		if ( preg_match( '/^([a-z][a-z0-9+.\-]*):/i', $head, $m ) ) {
			if ( ! in_array( strtolower( $m[1] ), wp_allowed_protocols(), true ) ) {
				return $strict ? '' : esc_attr( $value );
			}
			// スキームが決まった後ろ（https://example.com/?q={title} など）は、属性値としてエスケープする
			return esc_attr( $value );
		}
		if ( '' !== $head && preg_match( '/[\/?#]/', $head ) ) {
			// 相対 URL のパス・クエリの途中
			return esc_attr( $value );
		}
		// URL の先頭（またはスキームがまだ決まっていない位置）
		return esc_url( $value );
	}

	/**
	 * タグの中で引用符に囲まれていない位置（<li data-x={title}>・<li {title}>）に差し込む値の、
	 * 空白・= などを文字参照にして、値が属性の区切りを越えて別の属性（onclick など）を作れないようにする。
	 * 空の値は "" にする（後ろの属性が値として読まれないように）。
	 *
	 * @param string $escaped エスケープ済みの値。
	 */
	private static function guard_unquoted( $escaped ) {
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
	 * 項目のひな形に値を差し込む（[wpem_menu]・[wpem_list] 用）。
	 *
	 * 値は投稿のタイトルやカスタムフィールドなど、ひな形を書いた人とは別の人が入力したものなので、
	 * 許可した位置にだけ差し込み、それ以外は空にする（escape_allowed）:
	 *   - 本文（タグの外。<script>・<style>・<textarea>・<title> などの中とコメントの中は除く）: esc_attr
	 *   - 引用符で囲んだ属性値（イベント属性・srcdoc・style と、名前が差し込みで決まる属性を除く）:
	 *     URL の属性（href・src など）は先頭なら esc_url（javascript: などのスキームの後ろは空）、そのほかは esc_attr
	 * 位置は、ひな形を頭から読んで判定する（context_at）。
	 * $html の値（組み立て済みの HTML。子のメニューや項目の並び）だけは、本文の位置ならそのまま差し込む。
	 * 値が空で {名前|既定値} の既定値があれば、既定値を使う。知らない名前は空にする。
	 *
	 * @param string   $template ひな形。
	 * @param callable $lookup   名前（小文字。field:○○ のキーはそのまま）を受け取り、値（文字列）か null を返す。
	 * @param array    $html     名前 => 組み立て済みの HTML。
	 */
	public static function fill( $template, $lookup, $html = array() ) {
		$template = (string) $template;
		$masked   = self::mask( $template, self::ITEM_VAR_RE );
		return preg_replace_callback(
			self::ITEM_VAR_RE,
			function ( $m ) use ( $masked, $lookup, $html ) {
				$name = 0 === stripos( $m[1][0], 'field:' ) ? 'field:' . substr( $m[1][0], 6 ) : strtolower( $m[1][0] );
				$ctx  = self::context_at( $masked, $m[0][1] );
				if ( isset( $html[ $name ] ) ) {
					if ( ! $ctx['in_tag'] && '' === $ctx['element'] && ! $ctx['dynamic'] ) {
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
				return self::escape_at( $value, $ctx, true );
			},
			$template,
			-1,
			$count,
			PREG_OFFSET_CAPTURE
		);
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
