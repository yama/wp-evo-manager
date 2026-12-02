<?php
/**
 * REST API の共通処理（名前空間・エラーの応答）。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * REST API の共通処理。
 */
class Rest_Util {

	/**
	 * Evo 管理画面の REST API の名前空間（各クラスの NS はこれを指す）。
	 */
	const NS = 'wpem/v1';

	/**
	 * 「コンテンツが見つからない」（404）。
	 *
	 * @return \WP_Error
	 */
	public static function content_not_found() {
		return new \WP_Error( 'wpem_not_found', __( 'Content not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
	}
}
