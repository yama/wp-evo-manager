<?php
/**
 * クイック編集（MODX の QuickManager にあたる）。
 *
 * 公開ページの管理バーの「Evo 管理画面」に「このページを編集」などを加え、
 * ページを離れずに、右から引き出すパネルの中で Evo 管理画面の編集画面を開く。
 * パネルの中身は Evo 管理画面そのもの（wpem_quick=1 でツリーと上部メニューを隠した表示）なので、
 * 権限・保存処理・リビジョンなどはすべて管理画面と共通。保存後にパネルを閉じるとページを再読み込みして反映する。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

class Quick_Edit {

	public static function init() {
		add_action( 'admin_bar_menu', array( __CLASS__, 'admin_bar_nodes' ), 99 );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
	}

	/**
	 * クイック編集を使える状況か（公開ページ・管理バーあり・Evo 管理画面を使用中）。
	 */
	private static function available() {
		return ! is_admin() && is_admin_bar_showing() && Mode::user_can_use() && 'evo' === Mode::get_mode();
	}

	/**
	 * いま表示しているページに対応するコンテンツ（編集できるもの）。
	 *
	 * @return \WP_Post|null
	 */
	private static function target() {
		$id = 0;
		if ( is_singular() ) {
			$id = get_queried_object_id();
		} elseif ( is_home() && 'page' === get_option( 'show_on_front' ) ) {
			// 投稿ページ（ブログの一覧）に割り当てた固定ページ
			$id = (int) get_option( 'page_for_posts' );
		}
		$post = $id ? get_post( $id ) : null;
		if ( ! $post || ! Mode::is_supported_post_type( $post->post_type ) || ! current_user_can( 'edit_post', $post->ID ) ) {
			return null;
		}
		return $post;
	}

	/**
	 * 管理バーの「Evo 管理画面」の下に、このページの操作を加える。
	 *
	 * @param \WP_Admin_Bar $bar 管理バー。
	 */
	public static function admin_bar_nodes( $bar ) {
		if ( ! self::available() ) {
			return;
		}
		$post = self::target();
		if ( ! $post ) {
			return;
		}
		$type  = get_post_type_object( $post->post_type );
		$label = $type && ! empty( $type->labels->singular_name ) ? $type->labels->singular_name : _x( 'page', 'fallback post type name', 'wp-evo-manager' );

		// 管理バーにもともとある「○○を編集」（鉛筆）を、クイック編集のパネルで開くようにする。
		// リンク先は Evo 管理画面の編集画面にしておき、Ctrl/Cmd+クリックや JS なしでは管理画面で開く。
		if ( $bar->get_node( 'edit' ) ) {
			$bar->add_node( array(
				'id'   => 'edit',
				'href' => Mode::manager_url( 'resource/' . $post->ID ),
				'meta' => array(
					'class' => 'wpem-quick-link',
					'title' => __( 'Edit without leaving this page (Quick edit)', 'wp-evo-manager' ),
				),
			) );
		}
		// 「＋ 新規」に、このページの子ページを加える
		if ( $type && $type->hierarchical && current_user_can( $type->cap->create_posts ) && $bar->get_node( 'new-content' ) ) {
			$bar->add_node( array(
				'id'     => 'wpem-quick-new-child',
				'parent' => 'new-content',
				/* translators: %s: post type name (e.g. Page) */
				'title'  => sprintf( esc_html__( 'Child page of this %s', 'wp-evo-manager' ), esc_html( $label ) ),
				'href'   => Mode::manager_url( 'new/' . $post->post_type . '?parent=' . $post->ID ),
				'meta'   => array( 'class' => 'wpem-quick-link' ),
			) );
		}

		$bar->add_node( array(
			'id'     => 'wpem-quick-edit',
			'parent' => 'wpem-manager',
			/* translators: %s: post type name (e.g. Page) */
			'title'  => sprintf( esc_html__( 'Edit this %s', 'wp-evo-manager' ), esc_html( $label ) ),
			'href'   => Mode::manager_url( 'resource/' . $post->ID ),
			'meta'   => array( 'class' => 'wpem-quick-link' ),
		) );
		if ( $type && $type->hierarchical && current_user_can( $type->cap->create_posts ) ) {
			$bar->add_node( array(
				'id'     => 'wpem-quick-child',
				'parent' => 'wpem-manager',
				'title'  => esc_html__( 'Create a child page here', 'wp-evo-manager' ),
				'href'   => Mode::manager_url( 'new/' . $post->post_type . '?parent=' . $post->ID ),
				'meta'   => array( 'class' => 'wpem-quick-link' ),
			) );
		}
		$bar->add_node( array(
			'id'     => 'wpem-quick-tree',
			'parent' => 'wpem-manager',
			'title'  => esc_html__( 'Open in the admin tree', 'wp-evo-manager' ),
			'href'   => Mode::manager_url( 'resource/' . $post->ID ),
		) );
	}

	public static function enqueue() {
		if ( ! self::available() ) {
			return;
		}
		$post = self::target();
		if ( ! $post ) {
			return;
		}
		wp_enqueue_style( 'wpem-quick', WPEM_URL . 'assets/css/quick.css', array(), WPEM_VERSION );
		wp_enqueue_script( 'wpem-quick', WPEM_URL . 'assets/js/quick.js', array( 'wp-i18n' ), WPEM_VERSION, true );
		wp_set_script_translations( 'wpem-quick', 'wp-evo-manager', WPEM_DIR . 'languages' );
		wp_localize_script( 'wpem-quick', 'wpemQuick', array(
			'id'          => $post->ID,
			'home'        => home_url( '/' ),
			'adminOrigin' => Admin_Page::origin( admin_url() ),
		) );
	}
}
