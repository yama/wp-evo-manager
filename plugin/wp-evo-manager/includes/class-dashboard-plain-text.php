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
	 * 出す文字: 正しくない UTF-8 のバイトを除き（WordPress の版によっては U+FFFD に置き換える）、改行・タブは空白に、ほかの制御文字は除く。
	 *
	 * @return string
	 */
	public function clean() {
		$s = wp_check_invalid_utf8( $this->text, true );
		$s = (string) preg_replace( '/[\t\n\r]+/', ' ', $s );
		$s = (string) preg_replace( '/[\x00-\x1F\x7F]/', '', $s );
		return trim( $s );
	}
}
