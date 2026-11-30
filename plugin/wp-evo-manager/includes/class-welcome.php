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
	const DONE_META = 'wpem_welcome_done';

	/** 有効化直後の通知を出すか（オプション） */
	const NOTICE_OPTION = 'wpem_activation_notice';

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
		update_option( self::NOTICE_OPTION, 1, false );
	}

	/**
	 * 初回の「はじめに」画面を表示すべきか。
	 *
	 * @param int $user_id ユーザー ID（0 なら現在のユーザー）。
	 */
	public static function needed( $user_id = 0 ) {
		$user_id = $user_id ? $user_id : get_current_user_id();
		return $user_id && ! get_user_meta( $user_id, self::DONE_META, true );
	}

	/**
	 * 初回の「はじめに」画面を完了にする。
	 */
	public static function complete() {
		update_user_meta( get_current_user_id(), self::DONE_META, time() );
	}

	/**
	 * 有効化直後の通知（標準の管理画面、特にプラグイン画面に表示される）。
	 */
	public static function activation_notice() {
		if ( ! get_option( self::NOTICE_OPTION ) || ! current_user_can( 'activate_plugins' ) ) {
			return;
		}
		$dismiss = wp_nonce_url( add_query_arg( 'wpem_dismiss_notice', '1' ), 'wpem_dismiss_notice' );
		?>
<div class="notice notice-info">
	<p><strong>WP Evo Manager を有効化しました。</strong>管理画面が MODX 風の画面（Evo 管理画面）に切り替わります。公開サイトの表示や他のプラグインには影響しません。</p>
	<p>表示や操作に問題が起きたときは、次の方法で WordPress 標準の管理画面に戻せます。</p>
	<ol>
		<li>表示がおかしいとき: <a href="<?php echo esc_url( Mode::switch_url( 'classic' ) ); ?>"><code><?php echo esc_html( admin_url( '?wpem=classic' ) ); ?></code></a> を開く（そのユーザーの表示が標準の管理画面に戻ります）</li>
		<li>管理画面に入れないとき: FTP やファイルマネージャーで <code>wp-content/plugins/<?php echo esc_html( dirname( plugin_basename( WPEM_FILE ) ) ); ?></code> のフォルダー名を変更するか削除する（WordPress がプラグインを無効として扱い、標準の管理画面に戻ります）</li>
		<li>サイト全体で止めたいとき: <code>wp-config.php</code> に <code>define( 'WPEM_DISABLE', true );</code> を追加する</li>
	</ol>
	<p>この URL とフォルダー名を控えておいてください。<a href="<?php echo esc_url( Mode::manager_url() ); ?>">Evo 管理画面を開く</a> ／ <a href="<?php echo esc_url( $dismiss ); ?>">この通知を閉じる</a></p>
</div>
		<?php
	}

	/**
	 * 通知を閉じる。
	 */
	public static function handle_dismiss() {
		if ( empty( $_GET['wpem_dismiss_notice'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended
			return;
		}
		check_admin_referer( 'wpem_dismiss_notice' );
		if ( current_user_can( 'activate_plugins' ) ) {
			delete_option( self::NOTICE_OPTION );
		}
		wp_safe_redirect( remove_query_arg( array( 'wpem_dismiss_notice', '_wpnonce' ) ) );
		exit;
	}
}
