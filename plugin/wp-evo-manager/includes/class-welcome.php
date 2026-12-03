<?php
/**
 * 導入時の案内: 有効化直後の通知と、初回の「はじめに」画面の完了状態。
 *
 * 当プラグインは管理画面の表示だけを置き換え、コンテンツや他プラグインの状態には触れない。
 * そのため導入時に他プラグインを無効化する必要はなく、代わりに「困ったときの戻し方」を確実に伝える。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 導入時の案内。
 */
class Welcome {

	/** 初回の「はじめに」画面を閉じたか（ユーザーメタ） */
	const META_DONE = 'wpem_welcome_done';

	/** 有効化直後の通知を出すか（オプション） */
	const OPTION_ACTIVATION_NOTICE = 'wpem_activation_notice';

	/**
	 * フック登録。
	 */
	public static function init() {
		add_action( 'admin_notices', array( __CLASS__, 'activation_notice' ) );
		add_action( 'admin_init', array( __CLASS__, 'handle_dismiss' ) );
	}

	/**
	 * 有効化フック。
	 */
	public static function on_activate() {
		update_option( self::OPTION_ACTIVATION_NOTICE, 1, false );
	}

	/**
	 * 初回の「はじめに」画面を表示すべきか。
	 *
	 * @param int $user_id ユーザー ID（0 なら現在のユーザー）。
	 */
	public static function needed( $user_id = 0 ) {
		$user_id = $user_id ? $user_id : get_current_user_id();
		return $user_id && ! get_user_meta( $user_id, self::META_DONE, true );
	}

	/**
	 * 初回の「はじめに」画面を完了にする。
	 */
	public static function complete() {
		update_user_meta( get_current_user_id(), self::META_DONE, time() );
	}

	/**
	 * 有効化直後の通知（標準の管理画面、特にプラグイン画面に表示される）。
	 */
	public static function activation_notice() {
		if ( ! get_option( self::OPTION_ACTIVATION_NOTICE ) || ! current_user_can( 'activate_plugins' ) ) {
			return;
		}
		$dismiss = wp_nonce_url( add_query_arg( 'wpem_dismiss_notice', '1' ), 'wpem_dismiss_notice' );
		?>
<div class="notice notice-info">
	<p>
	<?php
	printf(
		/* translators: 1: opening strong tag, 2: closing strong tag */
		esc_html__( '%1$sWP Evo Manager has been activated.%2$s The admin screen switches to a MODX-style screen (Evo Manager). The public site and other plugins are not affected.', 'wp-evo-manager' ),
		'<strong>',
		'</strong>'
	);
	?>
	</p>
	<p><?php esc_html_e( 'If you run into display or operation problems, you can return to the standard WordPress admin in the following ways.', 'wp-evo-manager' ); ?></p>
	<ol>
		<li>
		<?php
		printf(
			/* translators: %s: link showing the URL that switches to the standard admin */
			esc_html__( 'If the display looks wrong: open %s (that user\'s view returns to the standard admin)', 'wp-evo-manager' ),
			'<a href="' . esc_url( Mode::switch_url( 'classic' ) ) . '"><code>' . esc_html( admin_url( '?wpem=classic' ) ) . '</code></a>'
		);
		?>
		</li>
		<li>
		<?php
		printf(
			/* translators: %s: plugin folder path */
			esc_html__( 'If you cannot get into the admin screen: rename or delete the %s folder using FTP or a file manager (WordPress treats the plugin as deactivated and returns to the standard admin)', 'wp-evo-manager' ),
			'<code>wp-content/plugins/' . esc_html( dirname( plugin_basename( WPEM_FILE ) ) ) . '</code>'
		);
		?>
		</li>
		<li>
		<?php
		printf(
			/* translators: 1: file name (wp-config.php), 2: PHP code to add */
			esc_html__( 'If you want to turn it off for the whole site: add %2$s to %1$s', 'wp-evo-manager' ),
			'<code>wp-config.php</code>',
			'<code>define( \'WPEM_DISABLE\', true );</code>'
		);
		?>
		</li>
	</ol>
	<p>
	<?php
	printf(
		/* translators: 1: opening link tag (open Evo Manager), 2: closing link tag, 3: opening link tag (dismiss), 4: closing link tag */
		esc_html__( 'Please keep a note of this URL and folder name. %1$sOpen Evo Manager%2$s | %3$sDismiss this notice%4$s', 'wp-evo-manager' ),
		'<a href="' . esc_url( Mode::manager_url() ) . '">',
		'</a>',
		'<a href="' . esc_url( $dismiss ) . '">',
		'</a>'
	);
	?>
	</p>
</div>
		<?php
	}

	/**
	 * 通知を閉じる。
	 */
	public static function handle_dismiss() {
		if ( empty( $_GET['wpem_dismiss_notice'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- 値があるかを見るだけ（直後に check_admin_referer() する）
			return;
		}
		check_admin_referer( 'wpem_dismiss_notice' );
		if ( current_user_can( 'activate_plugins' ) ) {
			delete_option( self::OPTION_ACTIVATION_NOTICE );
		}
		wp_safe_redirect( remove_query_arg( array( 'wpem_dismiss_notice', '_wpnonce' ) ) );
		exit;
	}
}
