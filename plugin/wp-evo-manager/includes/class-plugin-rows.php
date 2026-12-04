<?php
/**
 * プラグインの一覧に、標準の画面と同じリンク（各プラグインの「設定」などの操作のリンク・説明の下のリンク・
 * 「詳細を表示」）と、自動更新の状態を出すためのデータ。
 *
 * REST ではなく admin-ajax で返す。各プラグインは、これらのリンクのフィルター（plugin_action_links・plugin_row_meta）を
 * 管理画面の読み込みのとき（is_admin()）にだけ登録することが多く（Contact Form 7 など）、REST の要求では呼ばれないため。
 * 読むだけの action を 1 つだけ持つ。有効化・削除は REST（/wp/v2/plugins）、自動更新の切り替えは本体の admin-ajax
 *（toggle-auto-updates）を使う。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * プラグインの一覧の行の追加の情報。
 */
class Plugin_Rows {

	/**
	 * admin-ajax の action と nonce の名前。
	 */
	const ACTION = 'wpem_plugin_rows';

	/**
	 * フックを付ける。
	 */
	public static function init() {
		add_action( 'wp_ajax_' . self::ACTION, array( __CLASS__, 'ajax' ) );
	}

	/**
	 * 画面の起動データ（プラグインを管理できる人だけ）。
	 *
	 * @return array|null
	 */
	public static function boot_data() {
		if ( ! current_user_can( 'activate_plugins' ) ) {
			return null;
		}
		return array(
			'url'   => admin_url( 'admin-ajax.php' ),
			'nonce' => wp_create_nonce( self::ACTION ),
		);
	}

	/**
	 * 行ごとの情報を返す。キーは REST の識別子（プラグインのファイルから .php を除いたもの。/wp/v2/plugins の plugin と同じ）。
	 */
	public static function ajax() {
		check_ajax_referer( self::ACTION );
		if ( ! current_user_can( 'activate_plugins' ) ) {
			wp_send_json_error( array( 'error' => __( 'You do not have permission to manage plugins.', 'wp-evo-manager' ) ), 403 );
		}
		require_once ABSPATH . 'wp-admin/includes/plugin.php';
		// 「設定」のリンクの URL を menu_page_url() で作るプラグイン（Contact Form 7 など）のために、管理画面のメニューを登録させる。
		// admin-ajax では admin_menu が呼ばれず、URL が空になってリンクが消えるため。
		// wp-admin/menu.php は読み込まない（ページを開けるかの判定で止めることがあるため）
		do_action( 'admin_menu', '' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのアクション（各プラグインの管理画面のページを登録させる）

		$show_auto_updates = self::show_auto_updates();
		$auto_updates      = (array) get_site_option( 'auto_update_plugins', array() );
		$info              = get_site_transient( 'update_plugins' );
		$rows              = array();
		/** This filter is documented in wp-admin/includes/class-wp-plugins-list-table.php */
		foreach ( apply_filters( 'all_plugins', get_plugins() ) as $file => $data ) { // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準のプラグインの一覧と同じ値にする）
			// 本体の REST（WP_REST_Plugins_Controller::check_read_permission()）と同じく、
			// 止まっているネットワーク専用のプラグインは、ネットワークの管理者にだけ見せる
			if ( is_multisite() && is_network_only_plugin( $file ) && ! is_plugin_active( $file ) && ! current_user_can( 'manage_network_plugins' ) ) {
				continue;
			}
			$data = self::with_update_info( $file, $data, $info );

			/** This filter is documented in wp-admin/includes/class-wp-plugins-list-table.php */
			$actions = apply_filters( 'plugin_action_links', array(), $file, $data, 'all' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準のプラグインの一覧と同じ値にする）
			/** This filter is documented in wp-admin/includes/class-wp-plugins-list-table.php */
			$actions = apply_filters( "plugin_action_links_{$file}", $actions, $file, $data, 'all' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準のプラグインの一覧と同じ値にする）
			/** This filter is documented in wp-admin/includes/class-wp-plugins-list-table.php */
			$meta = apply_filters( 'plugin_row_meta', array(), $file, $data, 'all' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- コアのフィルター（標準のプラグインの一覧と同じ値にする）

			// 「詳細を表示」は、標準の画面と同じく、更新の情報にスラッグがあるもの（WordPress.org などの更新元を持つもの）だけ
			$details = isset( $data['slug'] ) && current_user_can( 'install_plugins' )
				? network_admin_url( 'plugin-install.php?tab=plugin-information&plugin=' . rawurlencode( $data['slug'] ) )
				: '';

			$rows[ preg_replace( '/\.php$/', '', $file ) ] = array(
				'actions'    => self::links( (array) $actions ),
				'meta'       => self::links( (array) $meta ),
				'details'    => $details,
				'autoUpdate' => $show_auto_updates ? self::auto_update_state( $file, $data, $auto_updates ) : '',
			);
		}

		wp_send_json_success(
			array(
				'plugins'      => $rows,
				'autoUpdates'  => $show_auto_updates,
				// 自動更新の切り替え（本体の toggle-auto-updates）に要る nonce
				'updatesNonce' => $show_auto_updates ? wp_create_nonce( 'updates' ) : '',
			)
		);
	}

	/**
	 * 標準の一覧と同じく、自動更新の列を出すか（サイトの管理画面では、マルチサイトでは出さない）。
	 *
	 * @return bool
	 */
	private static function show_auto_updates() {
		return wp_is_auto_update_enabled_for_type( 'plugin' ) && current_user_can( 'update_plugins' ) && ! is_multisite();
	}

	/**
	 * 標準の一覧（WP_Plugins_List_Table::prepare_items()）と同じく、更新の情報（スラッグなど）を足す。
	 * prepare_items() は「最近まで使用」のオプションも書き換えるので、呼ばずに同じ足し方をする。
	 *
	 * @param string      $file プラグインのファイル。
	 * @param array       $data プラグインの見出しの情報。
	 * @param object|bool $info update_plugins の transient。
	 * @return array
	 */
	private static function with_update_info( $file, $data, $info ) {
		if ( isset( $info->response[ $file ] ) ) {
			$data = array_merge( (array) $info->response[ $file ], array( 'update-supported' => true ), $data );
		} elseif ( isset( $info->no_update[ $file ] ) ) {
			$data = array_merge( (array) $info->no_update[ $file ], array( 'update-supported' => true ), $data );
		} elseif ( empty( $data['update-supported'] ) ) {
			$data['update-supported'] = false;
		}
		return $data;
	}

	/**
	 * 自動更新の状態。enabled・disabled は切り替えられる。forced-on・forced-off はサイトのコードで決まっている。
	 * unsupported は更新元がない（標準の画面でも何も出さない）。
	 *
	 * @param string $file         プラグインのファイル。
	 * @param array  $data         更新の情報を足したプラグインの情報。
	 * @param array  $auto_updates 自動更新をオンにしたプラグインのファイル。
	 * @return string
	 */
	private static function auto_update_state( $file, $data, $auto_updates ) {
		$payload = (object) wp_parse_args(
			$data,
			array(
				'id'            => $file,
				'slug'          => '',
				'plugin'        => $file,
				'new_version'   => '',
				'url'           => '',
				'package'       => '',
				'icons'         => array(),
				'banners'       => array(),
				'banners_rtl'   => array(),
				'tested'        => '',
				'requires_php'  => '',
				'compatibility' => new \stdClass(),
			)
		);
		$forced  = wp_is_auto_update_forced_for_item( 'plugin', null, $payload );
		if ( null !== $forced ) {
			return $forced ? 'forced-on' : 'forced-off';
		}
		if ( empty( $data['update-supported'] ) ) {
			return 'unsupported';
		}
		return in_array( $file, $auto_updates, true ) ? 'enabled' : 'disabled';
	}

	/**
	 * プラグインが返した HTML のリンクを、文字と URL の組にする（画面は HTML として描画しない）。
	 * 相対の URL（Akismet の "?page=…" など）は、標準の画面（plugins.php）から見た URL にする。
	 *
	 * @param array $items HTML の文字列の配列。
	 * @return array<int, array{text: string, url: string}>
	 */
	private static function links( $items ) {
		$base  = admin_url( 'plugins.php' );
		$links = array();
		foreach ( $items as $html ) {
			if ( ! is_string( $html ) ) {
				continue;
			}
			// 1 つの項目に複数のリンクがあれば（「設定 | ヘルプ」など）、リンクごとに分ける（標準の画面ではどれも押せるため）
			$parts = preg_match_all( '#<a\b[^>]*>.*?</a>#is', $html, $anchors ) > 1 ? $anchors[0] : array( $html );
			foreach ( $parts as $part ) {
				$link = self::link( $part, $base );
				if ( $link ) {
					$links[] = $link;
				}
			}
		}
		return $links;
	}

	/**
	 * 1 つのリンクの HTML を、文字（タグを除いた本文）と URL（最初の <a> の href）にする。文字がなければ null。
	 *
	 * @param string $html リンクの HTML。
	 * @param string $base 相対の URL の基準。
	 * @return array{text: string, url: string}|null
	 */
	private static function link( $html, $base ) {
		$text = trim( html_entity_decode( wp_strip_all_tags( $html ), ENT_QUOTES, 'UTF-8' ) );
		if ( '' === $text ) {
			return null;
		}
		$url = '';
		$tag = new \WP_HTML_Tag_Processor( $html );
		if ( $tag->next_tag( 'a' ) ) {
			$href = $tag->get_attribute( 'href' );
			if ( is_string( $href ) && '' !== $href && '#' !== $href[0] ) {
				$url = esc_url_raw( \WP_Http::make_absolute_url( $href, $base ) );
			}
		}
		return array(
			'text' => $text,
			'url'  => $url,
		);
	}
}
