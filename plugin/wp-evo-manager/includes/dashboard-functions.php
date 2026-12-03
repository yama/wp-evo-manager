<?php
/**
 * ホームの部品を登録する関数（サイトのコードから呼ぶ。本体は includes/class-dashboard.php）。
 *
 * @package WpEvoManager
 */

defined( 'ABSPATH' ) || exit;

if ( ! function_exists( 'wpem_register_dashboard_widget' ) ) {
	/**
	 * ホームに部品（カード）を登録する。wpem_dashboard_setup アクションの中で呼ぶ。引数は docs/dashboard.md。
	 *
	 * @param string $id   部品の ID（英小文字・数字・-・_。ほかのプラグインと重ならない接頭辞を付ける）。
	 * @param array  $args title・note・icon・capability・column・priority・cache・per_user・callback。
	 * @return bool 登録できたか。
	 */
	function wpem_register_dashboard_widget( $id, $args ) {
		return WpEvoManager\Dashboard::register( $id, $args );
	}
}

if ( ! function_exists( 'wpem_unregister_dashboard_widget' ) ) {
	/**
	 * 部品の登録を取り消す（組み込みの部品を出さないときなど）。wpem_dashboard_setup アクションの中で呼ぶ。
	 *
	 * @param string $id 部品の ID。
	 */
	function wpem_unregister_dashboard_widget( $id ) {
		WpEvoManager\Dashboard::unregister( $id );
	}
}

if ( ! function_exists( 'wpem_flush_dashboard_widget_cache' ) ) {
	/**
	 * 部品のキャッシュ（cache を指定した部品）を消す。データの元が変わったときに呼ぶ。
	 * 省略すると、すべてのユーザー・すべての表示の言語の分を消す。
	 *
	 * @param string   $id      部品の ID。
	 * @param int|null $user_id per_user の部品で、1 人の分だけを消すときのユーザー。
	 */
	function wpem_flush_dashboard_widget_cache( $id, $user_id = null ) {
		WpEvoManager\Dashboard::flush_cache( $id, $user_id );
	}
}
