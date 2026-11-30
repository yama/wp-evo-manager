<?php
/**
 * 既存サイトへの導入支援: 導入前状態の記録、他プラグインの一括無効化、個別再有効化、復元。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * セットアップと導入前状態への復元。
 *
 * 導入前の状態は有効化時に一度だけ記録する（再有効化しても上書きしない）。
 * 記録を取り直したい場合は take_snapshot( true ) を使う。
 */
class Setup {

	const SNAPSHOT_OPTION    = 'wpem_snapshot';
	const SETUP_DONE_OPTION  = 'wpem_setup_done';
	const DEACTIVATED_OPTION = 'wpem_deactivated_by_us';
	const LOG_OPTION         = 'wpem_setup_log';

	/**
	 * 有効化フック。
	 */
	public static function on_activate() {
		self::take_snapshot( false );
	}

	/**
	 * このプラグイン自身のベース名。
	 */
	public static function self_basename() {
		return plugin_basename( WPEM_FILE );
	}

	/**
	 * 導入前状態を記録する。
	 *
	 * @param bool $overwrite 既存の記録を上書きするか。
	 * @return array 記録内容。
	 */
	public static function take_snapshot( $overwrite = false ) {
		$existing = get_option( self::SNAPSHOT_OPTION );
		if ( $existing && ! $overwrite ) {
			return $existing;
		}
		$active   = (array) get_option( 'active_plugins', array() );
		$active   = array_values( array_diff( $active, array( self::self_basename() ) ) );
		$snapshot = array(
			'time'           => time(),
			'active_plugins' => $active,
			'stylesheet'     => get_stylesheet(),
			'template'       => get_template(),
			'wp_version'     => get_bloginfo( 'version' ),
			'user_id'        => get_current_user_id(),
		);
		update_option( self::SNAPSHOT_OPTION, $snapshot, false );
		self::log( $overwrite ? 'snapshot_retaken' : 'snapshot_taken', $active );
		return $snapshot;
	}

	/**
	 * 操作ログ（直近 50 件）。
	 *
	 * @param string $action  操作名。
	 * @param array  $plugins 対象プラグイン。
	 */
	public static function log( $action, $plugins = array() ) {
		$log   = (array) get_option( self::LOG_OPTION, array() );
		$log[] = array(
			'time'    => time(),
			'action'  => $action,
			'plugins' => array_values( (array) $plugins ),
			'user_id' => get_current_user_id(),
		);
		update_option( self::LOG_OPTION, array_slice( $log, -50 ), false );
	}

	/**
	 * 状態一覧（画面表示用）。
	 */
	public static function get_state() {
		if ( ! function_exists( 'get_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		$snapshot    = get_option( self::SNAPSHOT_OPTION );
		$snap_active = $snapshot ? (array) $snapshot['active_plugins'] : array();
		$by_us       = (array) get_option( self::DEACTIVATED_OPTION, array() );
		$plugins     = array();

		foreach ( get_plugins() as $file => $data ) {
			if ( self::self_basename() === $file ) {
				continue;
			}
			$plugins[] = array(
				'plugin'            => $file,
				'name'              => $data['Name'],
				'version'           => $data['Version'],
				'description'       => wp_strip_all_tags( $data['Description'] ),
				'active'            => is_plugin_active( $file ),
				'network_active'    => is_multisite() && is_plugin_active_for_network( $file ),
				'active_before'     => in_array( $file, $snap_active, true ),
				'deactivated_by_us' => in_array( $file, $by_us, true ),
			);
		}
		// 記録時に有効だったが現在は存在しないプラグイン。
		$installed = array_keys( get_plugins() );
		$missing   = array_values( array_diff( $snap_active, $installed ) );

		return array(
			'snapshot'   => $snapshot ? array(
				'time'           => (int) $snapshot['time'],
				'active_plugins' => $snap_active,
				'stylesheet'     => $snapshot['stylesheet'],
				'theme_name'     => wp_get_theme( $snapshot['stylesheet'] )->get( 'Name' ),
			) : null,
			'current_theme' => get_stylesheet(),
			'setup_done' => (bool) get_option( self::SETUP_DONE_OPTION ),
			'plugins'    => $plugins,
			'missing'    => $missing,
			'multisite'  => is_multisite(),
			'log'        => array_reverse( (array) get_option( self::LOG_OPTION, array() ) ),
		);
	}

	/**
	 * 指定プラグインを無効化する（自身・ネットワーク有効化は除外）。
	 *
	 * @param string[] $plugins プラグインファイル。
	 * @return array 結果（plugin => ok|skipped）。
	 */
	public static function deactivate( array $plugins ) {
		if ( ! function_exists( 'deactivate_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		$results = array();
		$targets = array();
		foreach ( $plugins as $plugin ) {
			$plugin = (string) $plugin;
			if ( self::self_basename() === $plugin || ! is_plugin_active( $plugin ) || ( is_multisite() && is_plugin_active_for_network( $plugin ) ) ) {
				$results[ $plugin ] = 'skipped';
				continue;
			}
			$targets[] = $plugin;
		}
		if ( $targets ) {
			deactivate_plugins( $targets, false, false );
			foreach ( $targets as $plugin ) {
				$results[ $plugin ] = is_plugin_active( $plugin ) ? 'failed' : 'ok';
			}
			$by_us = array_values( array_unique( array_merge( (array) get_option( self::DEACTIVATED_OPTION, array() ), $targets ) ) );
			update_option( self::DEACTIVATED_OPTION, $by_us, false );
			self::log( 'deactivate', $targets );
		}
		return $results;
	}

	/**
	 * 指定プラグインを有効化する。
	 *
	 * @param string[] $plugins プラグインファイル。
	 * @return array 結果（plugin => ok|エラーメッセージ）。
	 */
	public static function activate( array $plugins ) {
		if ( ! function_exists( 'activate_plugin' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		$installed = get_plugins();
		$results   = array();
		$done      = array();
		foreach ( $plugins as $plugin ) {
			$plugin = (string) $plugin;
			if ( ! isset( $installed[ $plugin ] ) ) {
				$results[ $plugin ] = 'プラグインが見つかりません';
				continue;
			}
			if ( is_plugin_active( $plugin ) ) {
				$results[ $plugin ] = 'ok';
				continue;
			}
			$r = activate_plugin( $plugin );
			if ( is_wp_error( $r ) ) {
				$results[ $plugin ] = $r->get_error_message();
			} else {
				$results[ $plugin ] = 'ok';
				$done[]             = $plugin;
			}
		}
		if ( $done ) {
			$by_us = array_values( array_diff( (array) get_option( self::DEACTIVATED_OPTION, array() ), $done ) );
			update_option( self::DEACTIVATED_OPTION, $by_us, false );
			self::log( 'activate', $done );
		}
		return $results;
	}

	/**
	 * 導入前のプラグイン有効化状態との差分。
	 */
	public static function restore_plan() {
		if ( ! function_exists( 'get_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		$snapshot = get_option( self::SNAPSHOT_OPTION );
		if ( ! $snapshot ) {
			return null;
		}
		$before    = (array) $snapshot['active_plugins'];
		$current   = array_values( array_diff( (array) get_option( 'active_plugins', array() ), array( self::self_basename() ) ) );
		$installed = array_keys( get_plugins() );
		return array(
			'activate'   => array_values( array_intersect( array_diff( $before, $current ), $installed ) ),
			'deactivate' => array_values( array_diff( $current, $before ) ),
			'missing'    => array_values( array_diff( $before, $installed ) ),
			'theme'      => $snapshot['stylesheet'] !== get_stylesheet() ? $snapshot['stylesheet'] : null,
		);
	}

	/**
	 * 導入前の状態へ復元する。
	 *
	 * @param bool $deactivate_added 導入後に有効化されたプラグインを無効化するか。
	 * @param bool $restore_theme    テーマも導入前に戻すか。
	 */
	public static function restore( $deactivate_added = true, $restore_theme = false ) {
		$plan = self::restore_plan();
		if ( ! $plan ) {
			return new \WP_Error( 'wpem_no_snapshot', '導入前の状態が記録されていません。' );
		}
		$result = array(
			'activated'   => self::activate( $plan['activate'] ),
			'deactivated' => $deactivate_added && $plan['deactivate'] ? self::deactivate( $plan['deactivate'] ) : array(),
			'missing'     => $plan['missing'],
			'theme'       => null,
		);
		if ( $restore_theme && $plan['theme'] ) {
			$theme = wp_get_theme( $plan['theme'] );
			if ( $theme->exists() && $theme->is_allowed() ) {
				switch_theme( $plan['theme'] );
				$result['theme'] = $plan['theme'];
			}
		}
		delete_option( self::DEACTIVATED_OPTION );
		self::log( 'restore', array_keys( $result['activated'] ) );
		return $result;
	}

	/**
	 * 利用終了: 導入前状態への復元、全ユーザーの表示モード設定の削除、自身の無効化。
	 *
	 * @param bool $restore_plugins プラグインの有効化状態を復元するか。
	 * @param bool $restore_theme   テーマを復元するか。
	 */
	public static function finish_usage( $restore_plugins = true, $restore_theme = false ) {
		$result = array( 'restore' => null );
		if ( $restore_plugins && get_option( self::SNAPSHOT_OPTION ) ) {
			$result['restore'] = self::restore( true, $restore_theme );
		}
		delete_metadata( 'user', 0, Mode::META, '', true );
		self::log( 'finish_usage' );
		deactivate_plugins( self::self_basename(), false, false );
		$result['redirect'] = admin_url( 'plugins.php' );
		return $result;
	}
}
