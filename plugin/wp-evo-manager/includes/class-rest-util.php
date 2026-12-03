<?php
/**
 * REST API の共通処理（名前空間・エラーの応答・投稿ごとの権限の確認）。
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

	/**
	 * 投稿の ID を受けるルートの権限の確認（permission_callback から呼ぶ）。
	 * 投稿がなければ 404、あれば $cap（投稿ごとの権限）を確かめる。false は REST が 403（未ログインなら 401）にする。
	 *
	 * 存在の有無は、権限を確かめる前に返す。コアの REST（WP_REST_Posts_Controller の get_post()）も
	 * 権限より先に rest_post_invalid_id（404）を返すので、同じ方針に揃える（投稿の ID は連番で、コアの REST からも分かる）。
	 * コードはコアの rest_post_invalid_id ではなく、当プラグインのほかの 404 と同じ wpem_not_found にする（画面はどちらも「見つからない」として扱う）。
	 *
	 * @param \WP_Post|int|null $post 対象の投稿か ID。ID が 0 以下・null は「ない」として扱う（get_post() がグローバルの投稿を返さないように）。
	 * @param string            $cap  投稿ごとの権限（edit_post・delete_post など）。
	 * @return bool|\WP_Error
	 */
	public static function post_permission( $post, $cap = 'edit_post' ) {
		if ( is_int( $post ) ) {
			$post = $post > 0 ? get_post( $post ) : null;
		}
		if ( ! $post instanceof \WP_Post ) {
			return self::content_not_found();
		}
		return current_user_can( $cap, $post->ID );
	}
}
