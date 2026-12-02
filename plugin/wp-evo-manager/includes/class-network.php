<?php
/**
 * 有効化・無効化と、マルチサイトでのサイトごとの準備。
 *
 * 単一サイトでは、有効化で「困ったときの戻し方」の通知と操作の記録のテーブル・予定を用意し、無効化で予定を外す。
 * マルチサイトでは、サイトごとに次のものを持つ（テーブル名は各サイトの接頭辞。オプション・WP-Cron の予定もサイトごと）。
 *   - ネットワークで有効化: すべてのサイトで用意する（サイトが多いネットワークでは、各サイトの最初の読み込みで用意する。
 *     Activity_Log::maybe_install()）。あとから足したサイトは、作成されたときに用意する（wp_initialize_site）
 *   - サイトごとに有効化: そのサイトだけ
 * 表示モード（ユーザーメタ wpem_mode）と「はじめに」を見たか（wpem_welcome_done）はユーザーごとで、ネットワークのすべてのサイトで共通。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 有効化・無効化とサイトごとの準備。
 */
class Network {

	/** ネットワークで有効化したとき、その場ですべてのサイトを用意する上限（超えたら各サイトの最初の読み込みで用意する） */
	const ACTIVATE_LIMIT = 100;

	/**
	 * フック登録（plugins_loaded）。
	 */
	public static function init() {
		// ネットワークで有効化しているとき、新しいサイトにも操作の記録のテーブルを作る
		add_action( 'wp_initialize_site', array( __CLASS__, 'on_initialize_site' ), 100 );
	}

	/**
	 * 有効化フック。
	 *
	 * @param bool $network_wide ネットワークで有効化したか。
	 */
	public static function on_activate( $network_wide = false ) {
		self::each_site( $network_wide, array( __CLASS__, 'activate_site' ) );
	}

	/**
	 * 無効化フック（予約したイベントを外す。記録・設定は残す）。
	 *
	 * @param bool $network_wide ネットワークで無効化したか。
	 */
	public static function on_deactivate( $network_wide = false ) {
		self::each_site( $network_wide, array( __CLASS__, 'deactivate_site' ) );
	}

	/**
	 * いまのサイトの準備。
	 */
	public static function activate_site() {
		Welcome::on_activate();
		Activity_Log::on_activate();
	}

	/**
	 * いまのサイトの予約の解除。
	 */
	public static function deactivate_site() {
		Unpublish::on_deactivate();
		Activity_Log::on_deactivate();
	}

	/**
	 * 新しいサイトが作られたとき（ネットワークで有効化しているときだけ、そのサイトを用意する）。
	 *
	 * @param \WP_Site $site サイト。
	 */
	public static function on_initialize_site( $site ) {
		if ( ! self::is_network_active() ) {
			return;
		}
		switch_to_blog( (int) $site->blog_id );
		Activity_Log::on_activate();
		restore_current_blog();
	}

	/**
	 * ネットワークで有効化しているか。
	 */
	public static function is_network_active() {
		if ( ! is_multisite() ) {
			return false;
		}
		if ( ! function_exists( 'is_plugin_active_for_network' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		return is_plugin_active_for_network( plugin_basename( WPEM_FILE ) );
	}

	/**
	 * 対象のサイトごとに $fn を呼ぶ。単一サイト・サイトごとの有効化では、いまのサイトだけ。
	 *
	 * @param bool     $network_wide ネットワーク全体か。
	 * @param callable $fn           いまのサイトで呼ぶ処理。
	 */
	private static function each_site( $network_wide, $fn ) {
		if ( ! is_multisite() || ! $network_wide ) {
			call_user_func( $fn );
			return;
		}
		$ids = get_sites( array(
			'fields'     => 'ids',
			'number'     => self::ACTIVATE_LIMIT + 1,
			'network_id' => get_current_network_id(),
		) );
		if ( count( $ids ) > self::ACTIVATE_LIMIT ) {
			// サイトが多いと 1 回の要求では終わらないので、いまのサイトだけ用意し、ほかは各サイトの最初の読み込みに任せる
			call_user_func( $fn );
			return;
		}
		foreach ( $ids as $id ) {
			switch_to_blog( (int) $id );
			call_user_func( $fn );
			restore_current_blog();
		}
	}
}
