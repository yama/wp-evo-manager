<?php
/**
 * リッチテキストエディタ（TinyMCE）の本文に当てるスタイルシートと、スタイルの選択肢。
 *
 * MODX の editor_css_path（エディタに読み込む CSS）と editor_css_selectors（エディタで選べるスタイル）にあたる。
 * 当プラグインの本文エディタは wp.editor.initialize()（JS）で TinyMCE を作る。この経路の既定の設定は
 * WordPress の既定の CSS（dashicons と wp-content.css）しか読み込まず、標準のクラシックエディタと違って
 * テーマのエディタ用スタイル（add_editor_style()）が当たらない。そこで、標準のエディタ（_WP_Editors::editor_settings()）と
 * 同じ組み立ての content_css を起動データで渡す。
 *
 * 設定（設定 → Evo 管理画面）:
 *   wpem_editor_css           追加のスタイルシート。1 行に 1 つ。同じサイトの URL だけ
 *   wpem_editor_css_mode      theme: テーマのスタイル + 追加（既定） / custom: 追加だけ / none: WordPress の既定だけ
 *   wpem_editor_style_formats スタイルの選択肢。1 行に「ラベル=クラス」または「ラベル=タグ.クラス」
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * エディタのスタイル。
 */
class Editor_Styles {

	const OPTION_CSS     = 'wpem_editor_css';
	const OPTION_MODE    = 'wpem_editor_css_mode';
	const OPTION_FORMATS = 'wpem_editor_style_formats';

	/** テーマのスタイルの扱い */
	const MODES = array( 'theme', 'custom', 'none' );

	/** 行数の上限（スタイルシート・スタイルの選択肢） */
	const MAX_LINES = 30;

	/**
	 * テーマのスタイルの扱い（保存値が無い・不正なら theme）。
	 */
	public static function mode() {
		$mode = get_option( self::OPTION_MODE, 'theme' );
		return in_array( $mode, self::MODES, true ) ? $mode : 'theme';
	}

	/**
	 * 入力を行に分ける（空行は除く）。
	 *
	 * @param string $text 入力。
	 * @return string[]
	 */
	private static function lines( $text ) {
		$lines = preg_split( '/\r\n|\r|\n/', (string) $text );
		return array_values( array_filter( array_map( 'trim', $lines ), 'strlen' ) );
	}

	/**
	 * スタイルシートの指定 1 つを、絶対 URL にする。
	 *
	 *   {theme}/css/editor.css   有効なテーマ（子テーマならその子テーマ）のフォルダー
	 *   /wp-content/…            サイトのホストの直下から
	 *   wp-content/…             サイトの URL（site_url()）から
	 *   https://…                そのまま
	 *
	 * @param string $entry 指定。
	 * @return string 同じサイトの http(s) の URL。そうでなければ空文字列。
	 */
	public static function resolve( $entry ) {
		$entry = trim( (string) $entry );
		if ( '' === $entry || preg_match( '/[\s<>"\'\\\\]/', $entry ) ) {
			return '';
		}
		if ( 0 === strpos( $entry, '{theme}' ) ) {
			$url = get_stylesheet_directory_uri() . '/' . ltrim( substr( $entry, 7 ), '/' );
		} elseif ( preg_match( '#^[a-z][a-z0-9+.-]*:#i', $entry ) ) {
			$url = $entry;
		} elseif ( 0 === strpos( $entry, '//' ) ) {
			$url = ( is_ssl() ? 'https:' : 'http:' ) . $entry;
		} elseif ( 0 === strpos( $entry, '/' ) ) {
			$site = wp_parse_url( site_url( '/' ) );
			$url  = $site['scheme'] . '://' . $site['host'] . ( isset( $site['port'] ) ? ':' . $site['port'] : '' ) . $entry;
		} else {
			$url = site_url( '/' ) . $entry;
		}
		$url = esc_url_raw( $url, array( 'http', 'https' ) );
		return '' !== $url && self::is_same_site( $url ) ? $url : '';
	}

	/**
	 * 同じサイトの URL か（ホストとポートが、サイトの URL か WordPress の URL と同じ）。
	 * 外部の CSS は、エディタの中の表示を外から書き換えられるようになるので読み込まない。
	 *
	 * @param string $url 絶対 URL。
	 */
	private static function is_same_site( $url ) {
		$parts = wp_parse_url( $url );
		if ( empty( $parts['host'] ) || empty( $parts['scheme'] ) || ! in_array( strtolower( $parts['scheme'] ), array( 'http', 'https' ), true ) || isset( $parts['user'] ) || isset( $parts['pass'] ) ) {
			return false;
		}
		$origin = function ( $p ) {
			return strtolower( $p['host'] ) . ':' . ( isset( $p['port'] ) ? (int) $p['port'] : '' );
		};
		foreach ( array( home_url( '/' ), site_url( '/' ) ) as $base ) {
			$b = wp_parse_url( $base );
			if ( ! empty( $b['host'] ) && $origin( $b ) === $origin( $parts ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * 追加のスタイルシートの入力を確かめて、保存する形にする。
	 * 相対の指定と {theme} は、そのままの形で保存する（テーマを替えたりサイトの URL が変わったりしても追従するように）。
	 * 絶対 URL は esc_url_raw() を通した形で保存する。読み込むときにも、もう一度同じ検査を通す（urls()）。
	 *
	 * @param string $text 入力（1 行に 1 つ）。
	 * @return array|\WP_Error 保存する文字列（value）。同じサイトでない URL などがあれば WP_Error。
	 */
	public static function sanitize_css( $text ) {
		$lines = self::lines( $text );
		if ( count( $lines ) > self::MAX_LINES ) {
			/* translators: %d: maximum number of lines */
			return new \WP_Error( 'wpem_editor_css', sprintf( __( 'Too many lines (up to %d).', 'wp-evo-manager' ), self::MAX_LINES ) );
		}
		$out = array();
		foreach ( $lines as $line ) {
			$url = self::resolve( $line );
			if ( '' === $url ) {
				/* translators: %s: the line the user entered */
				return new \WP_Error( 'wpem_editor_css', sprintf( __( 'Only stylesheets on this site can be used: %s', 'wp-evo-manager' ), $line ) );
			}
			$out[] = preg_match( '#^[a-z][a-z0-9+.-]*:#i', $line ) || 0 === strpos( $line, '//' ) ? $url : $line;
		}
		return array( 'value' => implode( "\n", array_unique( $out ) ) );
	}

	/**
	 * スタイルの選択肢の入力を解釈する。
	 *
	 * @param string $text 入力（1 行に「ラベル=クラス」または「ラベル=タグ.クラス」。クラスは空白区切りで複数可）。
	 * @return array|\WP_Error formats（title・classes・tag の配列）と value（保存する文字列）。
	 */
	public static function parse_formats( $text ) {
		$lines = self::lines( $text );
		if ( count( $lines ) > self::MAX_LINES ) {
			/* translators: %d: maximum number of lines */
			return new \WP_Error( 'wpem_editor_style_formats', sprintf( __( 'Too many lines (up to %d).', 'wp-evo-manager' ), self::MAX_LINES ) );
		}
		$formats = array();
		$value   = array();
		foreach ( $lines as $line ) {
			$pos   = strrpos( $line, '=' );
			$label = false === $pos ? '' : sanitize_text_field( substr( $line, 0, $pos ) );
			$spec  = false === $pos ? '' : trim( substr( $line, $pos + 1 ) );
			if ( '' === $label || ! preg_match( '/^(?:([a-z][a-z0-9]*)\.)?([A-Za-z0-9_-]+(?: +[A-Za-z0-9_-]+)*)$/', $spec, $m ) ) {
				/* translators: %s: the line the user entered */
				return new \WP_Error( 'wpem_editor_style_formats', sprintf( __( 'Write each line as “Label=class” (letters, digits, hyphens and underscores): %s', 'wp-evo-manager' ), $line ) );
			}
			$classes   = preg_replace( '/ +/', ' ', $m[2] );
			$formats[] = array( 'title' => $label, 'classes' => $classes, 'tag' => $m[1] );
			$value[]   = $label . '=' . ( '' !== $m[1] ? $m[1] . '.' : '' ) . $classes;
		}
		return array( 'formats' => $formats, 'value' => implode( "\n", $value ) );
	}

	/**
	 * 追加のスタイルシートの URL（保存値を、読み込むときにもう一度確かめる）。
	 *
	 * @return string[]
	 */
	private static function extra_urls() {
		$out = array();
		foreach ( self::lines( get_option( self::OPTION_CSS, '' ) ) as $line ) {
			$url = self::resolve( $line );
			if ( '' !== $url ) {
				$out[] = $url;
			}
		}
		return array_values( array_unique( $out ) );
	}

	/**
	 * TinyMCE の content_css（カンマ区切り）。
	 *
	 * WordPress の既定（dashicons・wp-content.css。_WP_Editors::default_settings() と同じ）を先頭に置き、
	 * theme のときは、標準のエディタ（_WP_Editors::editor_settings()）と同じくテーマのエディタ用スタイル
	 * （get_editor_stylesheets()）を足して mce_css フィルターを通す。そのあとに追加のスタイルシートを置く（あとの指定が勝つ）。
	 * custom・none のときは、テーマのスタイルも mce_css フィルター（他のプラグインが足すスタイル）も使わない。
	 */
	public static function content_css() {
		$suffix  = SCRIPT_DEBUG ? '' : '.min';
		$version = 'ver=' . get_bloginfo( 'version' );
		$css     = includes_url( "css/dashicons$suffix.css?$version" ) . ',' . includes_url( "js/tinymce/skins/wordpress/wp-content.css?$version" );
		$mode    = self::mode();
		// URL の中のカンマは、区切りと紛れないよう符号化する（コアと同じ）
		$encode = function ( $url ) {
			return str_replace( ',', '%2C', $url );
		};
		if ( 'theme' === $mode ) {
			$theme = array_map( $encode, get_editor_stylesheets() );
			if ( $theme ) {
				$css .= ',' . implode( ',', $theme );
			}
			/** This filter is documented in wp-includes/class-wp-editor.php */
			$css = trim( (string) apply_filters( 'mce_css', $css ), ' ,' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター
		}
		if ( 'none' !== $mode ) {
			$extra = array_map( $encode, self::extra_urls() );
			if ( $extra ) {
				$css = trim( $css . ',' . implode( ',', $extra ), ' ,' );
			}
		}
		return $css;
	}

	/**
	 * 起動データ（本文エディタに渡す設定）。
	 */
	public static function config() {
		$parsed = self::parse_formats( get_option( self::OPTION_FORMATS, '' ) );
		return array(
			'contentCss'   => self::content_css(),
			'styleFormats' => is_wp_error( $parsed ) ? array() : $parsed['formats'],
			// コアのエディタが本文の body に付けるクラスのうち、投稿に依らないもの（投稿タイプ・状態は画面側で足す）
			'bodyClass'    => 'locale-' . sanitize_html_class( strtolower( str_replace( '_', '-', get_user_locale() ) ) ),
		);
	}
}
