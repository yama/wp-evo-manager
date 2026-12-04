<?php
/**
 * Evo 管理画面のページ登録・アセット読み込み・起動データ。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 管理画面ページ。
 *
 * WordPress の管理画面ページ（admin.php?page=wp-evo-manager）として登録し、
 * 標準の管理メニュー・管理バーを CSS で隠して全画面のアプリとして描画する。
 * 通常の管理画面リクエストとして処理されるため、権限・ノンス・各種フックは WordPress 標準のまま動く。
 */
class Admin_Page {

	/**
	 * 登録した管理画面のフック名。
	 *
	 * @var string
	 */
	private static $hook = '';

	/**
	 * フック登録。
	 */
	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'register_page' ), 1 );
	}

	/**
	 * メニュー登録。
	 */
	public static function register_page() {
		self::$hook = add_menu_page(
			__( 'Evo Manager', 'wp-evo-manager' ),
			__( 'Evo Manager', 'wp-evo-manager' ),
			Mode::MIN_CAPABILITY,
			Mode::PAGE,
			array( __CLASS__, 'render' ),
			'dashicons-networking',
			1
		);
		add_action( 'load-' . self::$hook, array( __CLASS__, 'on_load' ) );
	}

	/**
	 * 自画面の読み込み時。
	 */
	public static function on_load() {
		// 他プラグインの通知は自画面のレイアウトを崩すため表示しない（標準画面では通常どおり表示される）。
		remove_all_actions( 'admin_notices' );
		remove_all_actions( 'all_admin_notices' );
		remove_all_actions( 'network_admin_notices' );
		remove_all_actions( 'user_admin_notices' );

		add_filter( 'admin_body_class', function ( $classes ) {
			return $classes . ' wpem-app';
		} );
		add_action( 'admin_head', array( __CLASS__, 'print_fullscreen_css' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_filter( 'admin_footer_text', '__return_empty_string', 99 );
		add_filter( 'update_footer', '__return_empty_string', 99 );
	}

	/**
	 * 標準の管理メニュー・管理バーを隠す。
	 */
	public static function print_fullscreen_css() {
		?>
<style>
html.wp-toolbar{padding-top:0!important}
body.wpem-app #wpadminbar,body.wpem-app #adminmenumain,body.wpem-app #wpfooter,body.wpem-app #screen-meta,body.wpem-app #screen-meta-links{display:none!important}
body.wpem-app #wpcontent{margin-left:0!important;padding-left:0!important}
body.wpem-app #wpbody-content{padding-bottom:0!important;float:none}
body.wpem-app{overflow:hidden;background:#f3f5f7}
</style>
		<?php
	}

	/**
	 * アセット読み込み。
	 */
	public static function enqueue() {
		$js  = 'assets/build/app.js';
		$css = 'assets/css/app.css';

		wp_enqueue_style( 'dashicons' );
		wp_enqueue_style( 'wpem-app', WPEM_URL . $css, array( 'dashicons' ), self::asset_version( $css ) );
		wp_enqueue_style( 'wpem-screens', WPEM_URL . 'assets/css/screens.css', array( 'wpem-app' ), self::asset_version( 'assets/css/screens.css' ) );

		// 本文編集: リッチテキスト（WordPress 同梱 TinyMCE）と HTML 直接編集（同梱 CodeMirror）。
		wp_enqueue_editor();
		wp_enqueue_media();
		$code_editor = wp_enqueue_code_editor( array( 'type' => 'text/html' ) );

		wp_enqueue_script(
			'wpem-app',
			WPEM_URL . $js,
			array( 'wp-element', 'wp-api-fetch', 'wp-dom-ready', 'wp-url', 'wp-i18n', 'jquery', 'editor', 'media-editor' ),
			self::asset_version( $js ),
			true
		);
		// 画面の文字列の翻訳（languages/wp-evo-manager-{locale}-{md5}.json。wp.i18n で使う）
		wp_set_script_translations( 'wpem-app', 'wp-evo-manager', WPEM_DIR . 'languages' );
		$boot                = self::boot_data();
		$boot['codeEditor']  = $code_editor ? $code_editor : null;
		// リッチテキストエディタの本文に当てるスタイルシートと、スタイルの選択肢（class-editor-styles.php）
		$boot['editor']      = Editor_Styles::config();
		wp_add_inline_script( 'wpem-app', 'window.wpemManager = true; window.wpemBoot = ' . wp_json_encode( $boot ) . ';', 'before' );
	}

	/**
	 * アセットのバージョン文字列（更新日時でキャッシュを破棄）。
	 *
	 * @param string $rel プラグイン内の相対パス。
	 */
	private static function asset_version( $rel ) {
		$path = WPEM_DIR . $rel;
		return file_exists( $path ) ? WPEM_VERSION . '.' . filemtime( $path ) : WPEM_VERSION;
	}

	/**
	 * 描画。
	 */
	public static function render() {
		echo '<div id="wpem-root"><div class="wpem-boot">' . esc_html__( 'Loading…', 'wp-evo-manager' ) . '</div></div>';
		printf(
			/* translators: 1: opening link tag, 2: closing link tag */
			'<noscript><p>' . esc_html__( 'Evo Manager requires JavaScript. %1$sSwitch to the standard admin%2$s', 'wp-evo-manager' ) . '</p></noscript>',
			'<a href="' . esc_url( Mode::switch_url( 'classic' ) ) . '">',
			'</a>'
		);
		self::render_fallback();
	}

	/**
	 * 起動の見張り。
	 *
	 * ビルド済みの JS（app.js）に依存しないインラインのスクリプトで、アプリが一定時間内に起動しない、
	 * アプリの JS を読み込めない、起動前にエラーが起きた、のいずれかの場合に、標準の管理画面へ戻る
	 * 手段を必ず表示する。他プラグインの JS によって画面が真っ白になっても、利用者が自力で戻れるようにする。
	 * 当プラグインの CSS が読めない場合でも表示できるよう、スタイルはインラインで指定する。
	 */
	private static function render_fallback() {
		$classic = Mode::switch_url( 'classic' );
		$once    = admin_url( 'index.php?wpem_classic=1' );
		$dir     = 'wp-content/plugins/' . dirname( plugin_basename( WPEM_FILE ) );
		/* translators: %s: URL of the script that failed to load */
		$msg_load    = __( 'Could not load: %s', 'wp-evo-manager' );
		$msg_timeout = __( 'The screen did not start within the expected time.', 'wp-evo-manager' );
		?>
<div id="wpem-fallback" hidden style="position:fixed;inset:0;z-index:100000;align-items:center;justify-content:center;padding:20px;background:rgba(243,245,247,.97);font:14px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI','Hiragino Sans',Meiryo,sans-serif;color:#2b3640">
	<div role="alertdialog" aria-labelledby="wpem-fallback-title" style="max-width:640px;width:100%;padding:24px 28px;background:#fff;border:1px solid #dcdfe4;border-radius:8px;box-shadow:0 8px 28px rgba(16,24,40,.18)">
		<h1 id="wpem-fallback-title" style="margin:0 0 8px;font-size:18px;color:#1f3445"><?php esc_html_e( 'Evo Manager could not be displayed', 'wp-evo-manager' ); ?></h1>
		<p style="margin:0 0 12px"><?php esc_html_e( 'This may be caused by a conflict with another plugin\'s JavaScript or by a network problem. You can use the standard WordPress admin in the following ways.', 'wp-evo-manager' ); ?></p>
		<p style="margin:0 0 16px;display:flex;flex-wrap:wrap;gap:8px">
			<a href="<?php echo esc_url( $classic ); ?>" style="display:inline-block;padding:8px 14px;border-radius:4px;background:#1d5f8a;color:#fff;text-decoration:none;font-weight:600"><?php esc_html_e( 'Switch to the standard admin', 'wp-evo-manager' ); ?></a>
			<a href="<?php echo esc_url( $once ); ?>" style="display:inline-block;padding:8px 14px;border-radius:4px;border:1px solid #c3c9d0;color:#2b3640;text-decoration:none"><?php esc_html_e( 'Open in the standard admin just this once', 'wp-evo-manager' ); ?></a>
			<a href="#" onclick="location.reload();return false;" style="display:inline-block;padding:8px 14px;border-radius:4px;border:1px solid #c3c9d0;color:#2b3640;text-decoration:none"><?php esc_html_e( 'Reload', 'wp-evo-manager' ); ?></a>
		</p>
		<p id="wpem-fallback-detail" style="margin:0 0 12px;padding:8px 10px;background:#fdf1f0;color:#b42318;border-radius:4px;font-size:12px;word-break:break-all" hidden></p>
		<p style="margin:0;font-size:12px;color:#6b7680">
		<?php
		printf(
			/* translators: %s: plugin folder path */
			esc_html__( 'If you cannot get into the admin screen at all, rename or delete the %s folder using FTP or a file manager. WordPress will automatically treat the plugin as deactivated.', 'wp-evo-manager' ),
			'<code>' . esc_html( $dir ) . '</code>'
		);
		?>
		</p>
	</div>
</div>
<script>
(function () {
	var shown = false;
	var firstError = '';
	function show(reason) {
		if (shown || window.wpemMounted) { return; }
		shown = true;
		var el = document.getElementById('wpem-fallback');
		var detail = document.getElementById('wpem-fallback-detail');
		if (reason || firstError) { detail.textContent = reason || firstError; detail.hidden = false; }
		el.hidden = false;
		el.style.display = 'flex';
	}
	window.wpemShowFallback = function (reason) { window.wpemMounted = false; show(reason); };
	// アプリの JS 自体を読み込めない
	window.addEventListener('error', function (e) {
		var t = e.target;
		if (t && t.tagName === 'SCRIPT' && t.src && t.src.indexOf('/wp-evo-manager/') !== -1) {
			show(<?php echo wp_json_encode( $msg_load ); ?>.replace('%s', t.src.split('?')[0]));
			return;
		}
		// 起動前のエラーは、少し待っても起動しなければ表示する（他プラグインの無害なエラーで誤表示しないため）
		if (!window.wpemMounted && e.message) {
			if (!firstError) { firstError = e.message + (e.filename ? ' (' + e.filename.split('?')[0] + ')' : ''); }
			setTimeout(function () { show(); }, 3000);
		}
	}, true);
	setTimeout(function () { show(<?php echo wp_json_encode( $msg_timeout ); ?>); }, <?php echo (int) apply_filters( 'wpem_boot_timeout', 15000 ); ?>);
})();
</script>
		<?php
	}

	/**
	 * URL のオリジン（scheme://host[:port]）。postMessage の送り先・送り元の確認に使う。
	 *
	 * @param string $url URL。
	 */
	public static function origin( $url ) {
		$p = wp_parse_url( $url );
		if ( empty( $p['scheme'] ) || empty( $p['host'] ) ) {
			return '';
		}
		return $p['scheme'] . '://' . $p['host'] . ( isset( $p['port'] ) ? ':' . $p['port'] : '' );
	}

	/**
	 * JavaScript アプリへ渡す起動データ。
	 */
	public static function boot_data() {
		$user = wp_get_current_user();

		return array(
			'version'    => WPEM_VERSION,
			'site'       => array(
				'name'       => get_bloginfo( 'name' ),
				'home'       => home_url( '/' ),
				'admin'      => admin_url(),
				'wpVersion'  => get_bloginfo( 'version' ),
				'locale'     => get_locale(),
				'frontPage'  => 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_on_front' ) : 0,
				'postsPage'  => 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_for_posts' ) : 0,
				'dateFormat' => get_option( 'date_format' ),
				'timeFormat' => get_option( 'time_format' ),
				// サイトの時刻と UTC の差（時間）。公開終了日時が「いまより後」かを、ブラウザの時刻帯によらず確かめるため
				'gmtOffset'  => (float) get_option( 'gmt_offset' ),
				// サイトを停止中か（上部の「サイト停止中」の表示。class-maintenance.php）
				'offline'    => Maintenance::is_offline(),
				// 並び順を間隔のある値で持つか（編集画面の「順序」の説明を切り替える。class-rest-tree.php）
				'sparseOrder' => Rest_Tree::sparse_order(),
				// マルチサイトか（ユーザーの削除はコアの REST ではできず、サイトの管理者はほかのユーザーを編集できない）
				'multisite'  => is_multisite(),
			),
			'user'       => array(
				'id'          => $user->ID,
				'name'        => $user->display_name,
				'login'       => $user->user_login,
				'avatar'      => get_avatar_url( $user->ID, array( 'size' => 48 ) ),
				'caps'        => array(
					'manage_options'   => current_user_can( 'manage_options' ),
					'activate_plugins' => current_user_can( 'activate_plugins' ),
					'install_plugins'  => current_user_can( 'install_plugins' ),
					'delete_plugins'   => current_user_can( 'delete_plugins' ),
					'switch_themes'    => current_user_can( 'switch_themes' ),
					// 自作のショートコードの登録・編集（class-custom-shortcodes.php）
					'edit_theme_options' => current_user_can( 'edit_theme_options' ),
					// 他人のメディアを編集できるか（できなければ一覧は閲覧用で取得し、詳細は読むだけ）
					'edit_others_posts'  => current_user_can( 'edit_others_posts' ),
					'list_users'       => current_user_can( 'list_users' ),
					'create_users'     => current_user_can( 'create_users' ),
					'delete_users'     => current_user_can( 'delete_users' ),
					'promote_users'    => current_user_can( 'promote_users' ),
					// マルチサイトで、ほかのユーザーを編集できるか（特権管理者。単一サイトでは管理者も true）
					'manage_network_users' => ! is_multisite() || current_user_can( 'manage_network_users' ),
					'upload_files'     => current_user_can( 'upload_files' ),
					'manage_categories' => current_user_can( 'manage_categories' ),
					'unfiltered_html'  => current_user_can( 'unfiltered_html' ),
				),
			),
			'urls'       => array(
				'classic'   => Mode::switch_url( 'classic' ),
				// wp_logout_url() は HTML 用に & を &amp; にして返すため、JS で使う前に戻す
				'logout'    => html_entity_decode( wp_logout_url( admin_url() ), ENT_QUOTES, 'UTF-8' ),
				'profile'   => admin_url( 'profile.php' ),
				'customize' => current_user_can( 'customize' ) ? admin_url( 'customize.php' ) : '',
				// マルチサイトのネットワーク管理（特権管理者だけ）
				'network'   => is_multisite() && current_user_can( 'manage_network' ) ? network_admin_url() : '',
			),
			// マルチサイトで、ユーザーが属するサイト（Evo 管理画面では管理バーを隠すので、「参加サイト」の代わりに右上のメニューに出す）
			'sites'      => self::user_sites( $user->ID ),
			'postTypes'  => self::post_types(),
			'taxonomies' => self::taxonomies(),
			'roles'      => current_user_can( 'list_users' ) ? wp_roles()->get_names() : array(),
			'menu'       => self::admin_menu(),
			'welcome'    => array(
				'needed' => Welcome::needed(),
			),
			// クイック編集（公開ページのパネル内）での表示。ツリーと上部メニューを隠す（class-quick-edit.php）
			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- 表示の切り替えのみ
			'quick'      => ! empty( $_GET['wpem_quick'] ),
			'homeOrigin' => self::origin( home_url( '/' ) ),
			'recovery'   => array(
				'classicUrl'  => admin_url( '?wpem=classic' ),
				'pluginDir'   => 'wp-content/plugins/' . dirname( plugin_basename( WPEM_FILE ) ),
				'onceUrl'     => admin_url( 'index.php?wpem_classic=1' ),
			),
			'defaultMode' => Mode::get_default_mode(),
			// 編集画面の AI アシスタント（class-ai-assistant.php）
			'ai'          => Ai_Assistant::boot_data(),
			// プラグインの一覧の、各プラグインのリンクと自動更新（class-plugin-rows.php。admin-ajax）
			'pluginRows'  => Plugin_Rows::boot_data(),
		);
	}

	/**
	 * Evo 管理画面で扱う投稿タイプ。
	 */
	public static function post_types() {
		$out   = array();
		$theme = wp_get_theme();
		foreach ( Mode::editable_post_types() as $type => $obj ) {
			$supports = array_keys( array_filter( (array) get_all_post_type_supports( $type ) ) );
			$taxes    = array();
			foreach ( get_object_taxonomies( $type, 'objects' ) as $tax ) {
				if ( $tax->show_ui && $tax->show_in_rest && 'post_format' !== $tax->name ) {
					$taxes[] = $tax->name;
				}
			}
			$templates = array();
			foreach ( $theme->get_page_templates( null, $type ) as $file => $name ) {
				$templates[] = array( 'file' => $file, 'name' => $name );
			}
			$out[] = array(
				'name'          => $type,
				'label'         => 'post' === $type ? __( 'Blog', 'wp-evo-manager' ) : $obj->labels->name,
				'singular'      => self::singular_label( $obj ),
				'hierarchical'  => (bool) $obj->hierarchical,
				'restBase'      => $obj->rest_base ? $obj->rest_base : $type,
				'restNamespace' => $obj->rest_namespace ? $obj->rest_namespace : 'wp/v2',
				'supports'      => $supports,
				'taxonomies'    => $taxes,
				'templates'     => $templates,
				'icon'          => is_string( $obj->menu_icon ) && 0 === strpos( $obj->menu_icon, 'dashicons-' ) ? $obj->menu_icon : ( 'page' === $type ? 'dashicons-admin-page' : 'dashicons-admin-post' ),
				'public'        => (bool) $obj->public,
				'classicEditor' => Mode::uses_classic_editor( $type ),
				// 編集画面に「カスタムフィールド」タブを出すか（ACF・登録済みのメタ・カスタムフィールド欄のどれかがある）
				'customFields'  => Rest_Fields::type_has_fields( $type ),
				// リンクだけのページ（MODX のウェブリンク）にできるか（class-weblink.php）
				'link'          => in_array( $type, Weblink::post_types(), true ),
				// 公開側の一覧のページ（ツリーの見出しの右クリックの「公開ページを表示」）。ないときは null
				'archiveLink'   => self::archive_link( $type ),
				'caps'          => array(
					'create'      => current_user_can( $obj->cap->create_posts ),
					'publish'     => current_user_can( $obj->cap->publish_posts ),
					'edit_others' => current_user_can( $obj->cap->edit_others_posts ),
					'delete'      => current_user_can( $obj->cap->delete_posts ),
				),
			);
		}
		// 並び順: 固定ページ → 投稿（ブログ） → その他。
		usort( $out, function ( $a, $b ) {
			$rank = function ( $t ) {
				return 'page' === $t['name'] ? 0 : ( 'post' === $t['name'] ? 1 : 2 );
			};
			return $rank( $a ) - $rank( $b );
		} );
		return $out;
	}

	/**
	 * 投稿タイプの、公開側の一覧のページの URL（ツリーの見出しの右クリックの「公開ページを表示」）。
	 *
	 * - 投稿: 「投稿ページ」を指定していればその固定ページ。ホームに最新の投稿を表示する設定ならサイトのホーム。
	 *   ホームに固定ページを表示する設定で投稿ページがない（未指定・ゴミ箱）ときは null
	 * - そのほか: get_post_type_archive_link() が返すもの（has_archive のもの）。固定ページなどアーカイブのない種類は null
	 *
	 * パーマリンクの設定によらず、WordPress の関数で作る。
	 *
	 * @param string $type 投稿タイプ。
	 * @return string|null
	 */
	public static function archive_link( $type ) {
		if ( 'post' === $type ) {
			if ( 'page' !== get_option( 'show_on_front' ) ) {
				return home_url( '/' );
			}
			$id = (int) get_option( 'page_for_posts' );
			// 投稿ページが下書き・非公開でも、その URL には投稿の一覧が表示される（WordPress は投稿ページ自体の状態を見ない）ので出す。
			// 下書きの URL は ?page_id= の形になる。ゴミ箱へ移すと WordPress が設定を外すが、念のため確かめる
			if ( ! $id || ! in_array( get_post_status( $id ), array( 'publish', 'private', 'draft', 'pending', 'future' ), true ) ) {
				return null;
			}
			$link = get_permalink( $id );
			return $link ? $link : null;
		}
		if ( 'page' === $type ) {
			return null;
		}
		$link = get_post_type_archive_link( $type );
		return $link ? $link : null;
	}

	/**
	 * Evo 管理画面で扱う投稿タイプごとの、公開側の一覧のページの URL（archive_link()）。
	 *
	 * @return array 投稿タイプ => URL または null
	 */
	public static function archive_links() {
		$out = array();
		foreach ( array_keys( Mode::editable_post_types() ) as $type ) {
			$out[ $type ] = self::archive_link( $type );
		}
		return $out;
	}

	/**
	 * 投稿タイプの単数形の名前。
	 *
	 * labels を指定せずに登録された投稿タイプは、WordPress が固定ページ（階層型）や投稿（非階層型）の
	 * 文言を既定値として使うため「固定ページ」などと表示されてしまう。その場合は投稿タイプ名（label）を使う。
	 *
	 * @param \WP_Post_Type $obj 投稿タイプ。
	 */
	private static function singular_label( $obj ) {
		if ( in_array( $obj->name, array( 'page', 'post' ), true ) ) {
			return $obj->labels->singular_name;
		}
		// ラベルを指定していない投稿タイプは、単数形が「投稿」「固定ページ」（既定値）のままになる。その場合は名前を使う
		$base = get_post_type_object( $obj->hierarchical ? 'page' : 'post' );
		return $base && $obj->labels->singular_name === $base->labels->singular_name ? $obj->label : $obj->labels->singular_name;
	}

	/**
	 * REST 対応のタクソノミー。
	 */
	public static function taxonomies() {
		$out = array();
		foreach ( get_taxonomies( array( 'show_ui' => true ), 'objects' ) as $name => $tax ) {
			if ( ! $tax->show_in_rest || 'post_format' === $name || ! current_user_can( $tax->cap->assign_terms ) ) {
				continue;
			}
			$out[] = array(
				'name'          => $name,
				'label'         => $tax->labels->name,
				'singular'      => $tax->labels->singular_name,
				'hierarchical'  => (bool) $tax->hierarchical,
				'restBase'      => $tax->rest_base ? $tax->rest_base : $name,
				'restNamespace' => $tax->rest_namespace ? $tax->rest_namespace : 'wp/v2',
				'objectTypes'   => array_values( (array) $tax->object_type ),
				'caps'          => array(
					'manage' => current_user_can( $tax->cap->manage_terms ),
					'edit'   => current_user_can( $tax->cap->edit_terms ),
					'delete' => current_user_can( $tax->cap->delete_terms ),
				),
			);
		}
		return $out;
	}

	/**
	 * 訳されたメニューの名前から、元の英語（複数あればすべて）を引く関数を返す。
	 * 「WordPress」メニューを英語でも絞り込めるようにするため。メニューの名前は登録のときに __() で訳されているので、
	 * 読み込み済みの翻訳（本体・各プラグイン）を逆に引く。同じ訳に元の英語が複数ある（「投稿」← Posts・Writing など）ので、
	 * どれが元かは決めずにすべてを返す（絞り込みの言葉なので、余分に当たっても困らない）。英語の画面では引かない。
	 *
	 * @return callable(string): string[]
	 */
	private static function english_lookup() {
		if ( 0 === strpos( determine_locale(), 'en' ) ) {
			return function () {
				return array();
			};
		}
		$map = array();
		foreach ( (array) ( $GLOBALS['l10n'] ?? array() ) as $translations ) {
			if ( ! is_object( $translations ) ) {
				continue;
			}
			foreach ( (array) $translations->entries as $entry ) {
				$text = $entry->translations[0] ?? '';
				if ( '' !== $text && $text !== $entry->singular ) {
					$map[ $text ][ $entry->singular ] = true;
				}
			}
		}
		return function ( $title ) use ( $map ) {
			return isset( $map[ $title ] ) ? array_keys( $map[ $title ] ) : array();
		};
	}

	/** 右上のメニューに出す参加サイトの数（超えたら「すべての参加サイト」で標準の画面を開く） */
	const SITES_LIMIT = 20;

	/**
	 * ユーザーが属するサイト（マルチサイトだけ。単一サイトでは空）。
	 *
	 * @param int $user_id ユーザー ID。
	 * @return array{items: array<int,array{id:int,name:string,admin:string,current:bool}>, more: bool}
	 */
	public static function user_sites( $user_id ) {
		if ( ! is_multisite() ) {
			return array( 'items' => array(), 'more' => false );
		}
		$blogs = array_values( get_blogs_of_user( $user_id ) );
		$items = array();
		foreach ( array_slice( $blogs, 0, self::SITES_LIMIT ) as $blog ) {
			$items[] = array(
				'id'      => (int) $blog->userblog_id,
				'name'    => '' !== (string) $blog->blogname ? (string) $blog->blogname : (string) $blog->domain . (string) $blog->path,
				'admin'   => get_admin_url( (int) $blog->userblog_id ),
				'current' => (int) $blog->userblog_id === get_current_blog_id(),
			);
		}
		return array( 'items' => $items, 'more' => count( $blogs ) > self::SITES_LIMIT );
	}

	/**
	 * WordPress 標準の管理メニュー（他プラグインが追加したものを含む）。
	 * Evo 管理画面に専用画面がない機能は、右ペインの iframe で標準画面を開く。
	 */
	public static function admin_menu() {
		global $menu, $submenu;
		$out = array();
		if ( ! is_array( $menu ) ) {
			return $out;
		}
		// wp-admin/menu-header.php と同じ規則で URL を組み立てる。
		$url_for = function ( $slug, $parent = '' ) {
			if ( preg_match( '#^https?://#i', $slug ) ) {
				return $slug; // 絶対 URL（外部サイトへのリンクなど）
			}
			$is_plugin_page = get_plugin_page_hook( $slug, $parent ? $parent : 'admin.php' )
				|| ( 'index.php' !== $slug && file_exists( WP_PLUGIN_DIR . '/' . $slug ) && ! file_exists( ABSPATH . 'wp-admin/' . $slug ) );
			if ( ! $is_plugin_page ) {
				return admin_url( $slug );
			}
			if ( $parent && ( file_exists( ABSPATH . 'wp-admin/' . $parent ) || false !== strpos( $parent, '?' ) ) && 'admin.php' !== $parent ) {
				return admin_url( add_query_arg( 'page', $slug, $parent ) );
			}
			return admin_url( 'admin.php?page=' . $slug );
		};
		$admin_host = wp_parse_url( admin_url(), PHP_URL_HOST );
		$is_external = function ( $url ) use ( $admin_host ) {
			$host = wp_parse_url( $url, PHP_URL_HOST );
			return $host && $host !== $admin_host;
		};
		$clean = function ( $title ) {
			// 件数バッジ等の HTML を除去する。
			// 先にバッジの中の読み上げ用の文（コメントの「0件のコメントが承認待ちです」など）を消す。入れ子のため、下の 1 段の除去では残るので
			$title = preg_replace( '#<span[^>]*class="[^"]*screen-reader-text[^"]*"[^>]*>.*?</span>#s', '', (string) $title );
			$title = preg_replace( '#<span[^>]*class="[^"]*(count|awaiting|update-plugins|plugin-count|pending)[^"]*"[^>]*>.*?</span>(\s*</span>)?#s', '', (string) $title );
			return trim( html_entity_decode( wp_strip_all_tags( $title ), ENT_QUOTES, 'UTF-8' ) );
		};

		$english = self::english_lookup();

		ksort( $menu );
		foreach ( $menu as $item ) {
			if ( empty( $item[0] ) || empty( $item[2] ) || Mode::PAGE === $item[2] || ( isset( $item[4] ) && false !== strpos( $item[4], 'wp-menu-separator' ) ) ) {
				continue;
			}
			if ( ! current_user_can( $item[1] ) ) {
				continue;
			}
			$slug     = $item[2];
			$children = array();
			if ( ! empty( $submenu[ $slug ] ) ) {
				foreach ( $submenu[ $slug ] as $sub ) {
					if ( empty( $sub[2] ) || ! current_user_can( $sub[1] ) ) {
						continue;
					}
					$title      = $clean( $sub[0] );
					$children[] = array(
						'title'    => $title,
						'en'       => $english( $title ),
						'url'      => $url_for( $sub[2], $slug ),
						'external' => $is_external( $url_for( $sub[2], $slug ) ),
					);
				}
			}
			$title = $clean( $item[0] );
			$out[] = array(
				'title'    => $title,
				'en'       => $english( $title ),
				'url'      => $children ? $children[0]['url'] : $url_for( $slug ),
				'external' => $children ? $children[0]['external'] : $is_external( $url_for( $slug ) ),
				'icon'     => isset( $item[6] ) && is_string( $item[6] ) && 0 === strpos( $item[6], 'dashicons-' ) ? $item[6] : 'dashicons-admin-generic',
				'children' => $children,
			);
		}
		return $out;
	}
}
