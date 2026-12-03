<?php
/**
 * ホームのカードの文字のうち、タグを除かずにそのまま出すもの（組み込みのカードだけが使う、内部の印）。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 文字としてそのまま出す値。
 *
 * 表のセルなどの文字は、ふつうは sanitize_text_field() でタグを除く（サイトのコードのカードの契約。docs/dashboard.md）。
 * ただ、エラーの記録の文面（SQL の `a<'x' AND b>3`・`x < y`・URL の `%E3%81%82` など）はそれで壊れるので、
 * 組み込みのカードはこの印を付けて返し、正しい UTF-8 にして制御文字を除くだけにする。
 * 画面（React）は文字をエスケープして出すので、タグを除かなくても HTML にはならない。
 * 印を受け付けるのは、組み込みのカード（Dashboard_Cards が登録したもの）のデータを検証しているときだけ
 * （Dashboard::normalize() の $builtin）。ほかで渡されたら、ふつうの文字と同じくタグを除く。
 *
 * @internal サイトのコードからは使わない（公開の契約ではない）。
 */
final class Dashboard_Plain_Text {

	/**
	 * 文字。
	 *
	 * @var string
	 */
	private $text;

	/**
	 * @param string $text 文字。
	 */
	public function __construct( $text ) {
		$this->text = (string) $text;
	}

	/**
	 * もとの文字（印を受け付けないところで、ふつうの文字として扱うため）。
	 *
	 * @return string
	 */
	public function __toString() {
		return $this->text;
	}

	/**
	 * 出す文字: 正しい UTF-8 にし、改行・タブは空白に、ほかの制御文字（C0・DEL・C1）と双方向の制御文字
	 * （U+202A〜U+202E・U+2066〜U+2069。文字の並びを見かけ上入れ替える）は除く。
	 *
	 * @return string
	 */
	public function clean() {
		$s = self::to_utf8( $this->text );
		$s = (string) preg_replace( '/[\t\n\r]+/', ' ', $s );
		$s = (string) preg_replace( '/[\x00-\x1F\x7F]|[\x{80}-\x{9F}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', '', $s );
		return trim( $s );
	}

	/**
	 * 正しい UTF-8 にする（正しくないバイトは U+FFFD に置き換える。WordPress 6.9 以降の wp_scrub_utf8()）。
	 * wp_check_invalid_utf8( $s, true ) は使わない: サイトの文字コード（blog_charset）が UTF-8 でないと何もせずに返すので、
	 * そのあとの /u の置き換えが null を返して行が消える。
	 *
	 * @param string $s 文字。
	 * @return string
	 */
	public static function to_utf8( $s ) {
		$s = (string) $s;
		return wp_is_valid_utf8( $s ) ? $s : wp_scrub_utf8( $s );
	}
}
