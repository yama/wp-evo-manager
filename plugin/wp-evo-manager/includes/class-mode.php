<?php
/**
 * 管理画面モード（Evo / 標準）の判定・切替と、標準画面からのリダイレクト。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * ユーザーごとの表示モードを管理する。
 *
 * 優先順位:
 *   1. 定数 WPEM_DISABLE（true なら常に標準）
 *   2. ユーザーメタ wpem_mode（evo / classic）
 *   3. サイト既定 option wpem_default_mode（既定: evo）
 */
class Mode {

	const META_MODE           = 'wpem_mode';
	const OPTION_DEFAULT_MODE = 'wpem_default_mode';
	const PAGE                = 'wp-evo-manager';
	const MIN_CAPABILITY      = 'edit_posts';

	/**
	 * フック登録。
	 */
	public static function init() {
		// 復帰用 URL（?wpem=classic）は無効化定数が有効な場合でも受け付ける。
		add_action( 'admin_init', array( __CLASS__, 'handle_switch_request' ), 1 );

		if ( self::is_disabled() ) {
			add_action( 'admin_notices', array( __CLASS__, 'disabled_notice' ) );
			return;
		}

		add_action( 'admin_init', array( __CLASS__, 'maybe_redirect' ), 5 );
		add_action( 'admin_bar_menu', array( __CLASS__, 'admin_bar_node' ), 100 );
		add_action( 'admin_head', array( __CLASS__, 'print_embed_support' ), 1 );
	}

	/**
	 * プラグイン全体が無効化されているか。
	 */
	public static function is_disabled() {
		return defined( 'WPEM_DISABLE' ) && WPEM_DISABLE;
	}

	/**
	 * ユーザーが Evo 管理画面を使える権限を持つか。
	 *
	 * @param int $user_id ユーザー ID（0 なら現在のユーザー）。
	 */
	public static function user_can_use( $user_id = 0 ) {
		$user_id = $user_id ? $user_id : get_current_user_id();
		return $user_id && user_can( $user_id, self::MIN_CAPABILITY );
	}

	/**
	 * ユーザーの有効なモードを返す（evo / classic）。
	 *
	 * @param int $user_id ユーザー ID（0 なら現在のユーザー）。
	 */
	public static function get_mode( $user_id = 0 ) {
		if ( self::is_disabled() ) {
			return 'classic';
		}
		$user_id = $user_id ? $user_id : get_current_user_id();
		if ( ! self::user_can_use( $user_id ) ) {
			return 'classic';
		}
		$mode = get_user_meta( $user_id, self::META_MODE, true );
		if ( in_array( $mode, array( 'evo', 'classic' ), true ) ) {
			return $mode;
		}
		return self::get_default_mode();
	}

	/**
	 * サイト既定モード。
	 */
	public static function get_default_mode() {
		return 'classic' === get_option( self::OPTION_DEFAULT_MODE, 'evo' ) ? 'classic' : 'evo';
	}

	/**
	 * ユーザーのモードを設定する。
	 *
	 * @param string $mode    evo / classic。
	 * @param int    $user_id ユーザー ID（0 なら現在のユーザー）。
	 */
	public static function set_mode( $mode, $user_id = 0 ) {
		$user_id = $user_id ? $user_id : get_current_user_id();
		if ( ! $user_id || ! in_array( $mode, array( 'evo', 'classic' ), true ) ) {
			return false;
		}
		update_user_meta( $user_id, self::META_MODE, $mode );
		return true;
	}

	/**
	 * Evo 管理画面の URL。
	 *
	 * @param string $route ハッシュルート（例: "resource/12"）。
	 */
	public static function manager_url( $route = '' ) {
		$url = admin_url( 'admin.php?page=' . self::PAGE );
		return '' !== $route ? $url . '#/' . ltrim( $route, '/' ) : $url;
	}

	/**
	 * 切替 URL。標準画面への切替はノンス不要（障害時の復帰手段のため）。
	 *
	 * @param string $mode evo / classic。
	 */
	public static function switch_url( $mode ) {
		if ( 'classic' === $mode ) {
			return admin_url( '?wpem=classic' );
		}
		return wp_nonce_url( admin_url( '?wpem=evo' ), 'wpem_switch' );
	}

	/**
	 * ?wpem=classic / ?wpem=evo の処理。
	 */
	public static function handle_switch_request() {
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- 表示の切り替えの値を読むだけ（Evo への切り替えは下で check_admin_referer() する）
		if ( empty( $_GET['wpem'] ) || ! is_user_logged_in() ) {
			return;
		}
		$mode = sanitize_key( wp_unslash( $_GET['wpem'] ) );
		// phpcs:enable

		if ( 'classic' === $mode ) {
			// 表示を標準に戻すだけの安全な操作なので、ノンスは要求しない（障害時でも確実に戻れるように）。
			self::set_mode( 'classic' );
			wp_safe_redirect( admin_url( 'index.php' ) );
			exit;
		}
		if ( 'evo' === $mode && ! self::is_disabled() ) {
			check_admin_referer( 'wpem_switch' );
			if ( self::user_can_use() ) {
				self::set_mode( 'evo' );
				wp_safe_redirect( self::manager_url() );
				exit;
			}
		}
	}

	/**
	 * 現在のリクエストが iframe 内の読み込みか（Sec-Fetch-Dest ヘッダーで判定）。
	 *
	 * Evo 管理画面の右ペイン（iframe）に標準画面を読み込むときの判定は、次の手がかりを組み合わせる。
	 *   1. Sec-Fetch-Dest: iframe … ブラウザが付けるヘッダー。振り替えをせず、管理メニュー・管理バーを隠す
	 *   2. ?wpem_classic=1        … iframe の URL に必ず付ける。ヘッダーを送らない環境でも振り替えを止める
	 *                                （「新しいタブで開く」にも付くため、これだけでは隠さない）
	 *   3. ?wpem_embed=compact    … モーダルで開く画面（リビジョンの比較）。見出し・通知も隠す
	 *   4. 読み込まれたページの JS … window.top が Evo 管理画面なら隠す（1 が使えない環境の予備）
	 * 振り替えの判定は maybe_redirect()、表示の判定は embed_context() と print_embed_support() を参照。
	 */
	public static function is_iframe_request() {
		$dest = isset( $_SERVER['HTTP_SEC_FETCH_DEST'] ) ? sanitize_key( wp_unslash( $_SERVER['HTTP_SEC_FETCH_DEST'] ) ) : '';
		return 'iframe' === $dest;
	}

	/**
	 * 標準画面の主要ページへのアクセスを Evo 管理画面へ振り替える。
	 */
	public static function maybe_redirect() {
		$method = isset( $_SERVER['REQUEST_METHOD'] ) ? sanitize_key( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) : '';
		// マルチサイトのネットワーク管理（network/）・ユーザー管理（user/）は、サイトの画面ではないので振り替えない
		// （同じ名前の画面 index.php・plugins.php・users.php・themes.php が、サイトの Evo 管理画面に飛ばないように）
		if ( wp_doing_ajax() || 'get' !== $method || is_network_admin() || is_user_admin() ) {
			return;
		}
		if ( 'evo' !== self::get_mode() || self::is_iframe_request() ) {
			return;
		}
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- 表示の振り替えのために、開いた画面の URL の値を読むだけ（何も変更しない）
		// ?wpem_classic=1 を付けると、その画面だけ標準表示で開ける。
		if ( ! empty( $_GET['wpem_classic'] ) ) {
			return;
		}
		global $pagenow;
		$route = self::route_for_request( (string) $pagenow, wp_unslash( $_GET ) );
		// phpcs:enable
		if ( null === $route ) {
			return;
		}
		wp_safe_redirect( self::manager_url( $route ) );
		exit;
	}

	/**
	 * 標準画面の URL から Evo 管理画面のルートへ変換する。対象外は null。
	 *
	 * @param string $pagenow 現在の管理画面ファイル名。
	 * @param array  $query   クエリ文字列（unslash 済み）。
	 * @return string|null
	 */
	public static function route_for_request( $pagenow, $query ) {
		$get = function ( $key ) use ( $query ) {
			return isset( $query[ $key ] ) && is_scalar( $query[ $key ] ) ? sanitize_text_field( (string) $query[ $key ] ) : '';
		};
		$keys = array_keys( (array) $query );

		switch ( $pagenow ) {
			case 'index.php':
				return empty( $keys ) ? '' : null;

			case 'post.php':
				$post_id = absint( $get( 'post' ) );
				if ( 'edit' === $get( 'action' ) && $post_id && self::is_supported_post_type( get_post_type( $post_id ) )
					&& ! self::uses_classic_editor( get_post_type( $post_id ) ) && ! self::page_builder( $post_id ) ) {
					return 'resource/' . $post_id;
				}
				return null;

			case 'post-new.php':
				$type = $get( 'post_type' ) ? sanitize_key( $get( 'post_type' ) ) : 'post';
				return ( self::is_supported_post_type( $type ) && ! self::uses_classic_editor( $type ) ) ? 'new/' . $type : null;

			case 'edit.php':
				$type = $get( 'post_type' ) ? sanitize_key( $get( 'post_type' ) ) : 'post';
				// 絞り込み等のパラメータ付きは標準画面のまま（独自のフィルタ UI を持つプラグイン向け）。
				$extra = array_diff( $keys, array( 'post_type' ) );
				return ( empty( $extra ) && self::is_supported_post_type( $type ) ) ? 'list/' . $type : null;

			case 'upload.php':
				return empty( $keys ) ? 'media' : null;
			case 'users.php':
				return empty( $keys ) ? 'users' : null;
			case 'profile.php':
				// 管理バーの「プロフィールを編集」など。更新後の表示（?updated=1 など）は標準画面のまま
				return empty( $keys ) ? 'user/' . get_current_user_id() : null;
			case 'user-edit.php':
				$user_id = absint( $get( 'user_id' ) );
				return ( $user_id && array( 'user_id' ) === $keys ) ? 'user/' . $user_id : null;
			case 'plugins.php':
				return empty( $keys ) ? 'plugins' : null;
			case 'themes.php':
				return empty( $keys ) ? 'themes' : null;
			case 'edit-tags.php':
				$tax = $get( 'taxonomy' ) ? sanitize_key( $get( 'taxonomy' ) ) : 'post_tag';
				$extra = array_diff( $keys, array( 'taxonomy', 'post_type' ) );
				return ( empty( $extra ) && taxonomy_exists( $tax ) && get_taxonomy( $tax )->show_in_rest ) ? 'terms/' . $tax : null;
			case 'options-general.php':
				return empty( $keys ) ? 'settings/general' : null;
			case 'options-writing.php':
				return 'settings/writing';
			case 'options-reading.php':
				return 'settings/reading';
			case 'options-discussion.php':
				return 'settings/discussion';
			case 'options-media.php':
				return 'settings/media';
			case 'options-permalink.php':
				return 'settings/permalink';
		}
		return null;
	}

	/**
	 * 独自の編集画面を持つため、編集は WordPress 標準（プラグイン側）の画面で行う投稿タイプか。
	 *
	 * ツリーと一覧には表示するが、編集画面は振り替えずに標準画面（右ペインの iframe）を使う。
	 * 例: WooCommerce の商品（価格・在庫などの入力欄）、Elementor のテンプレート。
	 * フィルター wpem_classic_editor_post_types で追加・変更できる。
	 *
	 * @param string|false $type 投稿タイプ。
	 */
	public static function uses_classic_editor( $type ) {
		$types = apply_filters(
			'wpem_classic_editor_post_types',
			array( 'product', 'product_variation', 'shop_order', 'shop_coupon', 'elementor_library', 'e-floating-buttons', 'e-landing-page' )
		);
		return in_array( $type, (array) $types, true );
	}

	/**
	 * ページビルダーで作られたページなら、そのビルダー名（現在は elementor のみ判定）。
	 * ビルダーのページは本文（post_content）を編集しても表示に反映されないため、ビルダーで編集してもらう。
	 *
	 * @param int $post_id 投稿 ID。
	 * @return string 'elementor' または ''。
	 */
	public static function page_builder( $post_id ) {
		$builder = 'builder' === get_post_meta( $post_id, '_elementor_edit_mode', true ) ? 'elementor' : '';
		return (string) apply_filters( 'wpem_page_builder', $builder, $post_id );
	}

	/**
	 * Evo 管理画面で編集できる投稿タイプか。
	 *
	 * @param string|false $type 投稿タイプ。
	 */
	public static function is_supported_post_type( $type ) {
		if ( ! $type || ! post_type_exists( $type ) ) {
			return false;
		}
		$obj = get_post_type_object( $type );
		return $obj->show_ui && $obj->show_in_rest && ! in_array( $type, array( 'attachment', 'wp_block', 'wp_navigation', 'wp_template', 'wp_template_part' ), true );
	}

	/**
	 * Evo 管理画面で扱える投稿タイプ（管理画面を持つもの。ユーザーの権限は見ない）。
	 *
	 * 投稿タイプごとのメタ・設定の登録（公開終了日時・ツリーからのメニュー）に使う。
	 *
	 * @return string[]
	 */
	public static function supported_post_types() {
		$out = array();
		foreach ( get_post_types( array( 'show_ui' => true ) ) as $name ) {
			if ( self::is_supported_post_type( $name ) ) {
				$out[] = $name;
			}
		}
		return $out;
	}

	/**
	 * Evo 管理画面で扱えて、いまのユーザーが編集できる投稿タイプ（ツリー・検索・使用箇所・起動データで共通）。
	 *
	 * @return \WP_Post_Type[] 名前 => 投稿タイプ。
	 */
	public static function editable_post_types() {
		$out = array();
		foreach ( get_post_types( array( 'show_ui' => true ), 'objects' ) as $name => $obj ) {
			if ( self::is_supported_post_type( $name ) && current_user_can( $obj->cap->edit_posts ) ) {
				$out[ $name ] = $obj;
			}
		}
		return $out;
	}

	/**
	 * 管理バーに切替リンクを追加する。
	 *
	 * @param \WP_Admin_Bar $bar 管理バー。
	 */
	public static function admin_bar_node( $bar ) {
		if ( ! self::user_can_use() ) {
			return;
		}
		if ( 'evo' === self::get_mode() ) {
			$bar->add_node( array(
				'id'    => 'wpem-manager',
				'title' => esc_html__( 'Evo Manager', 'wp-evo-manager' ),
				'href'  => self::manager_url(),
			) );
			$bar->add_node( array(
				'id'     => 'wpem-classic',
				'parent' => 'wpem-manager',
				'title'  => esc_html__( 'Switch to the standard admin', 'wp-evo-manager' ),
				'href'   => self::switch_url( 'classic' ),
			) );
		} else {
			$bar->add_node( array(
				'id'    => 'wpem-manager',
				'title' => esc_html__( 'Switch to Evo Manager', 'wp-evo-manager' ),
				'href'  => self::switch_url( 'evo' ),
			) );
		}
	}

	/**
	 * 標準画面を Evo 管理画面に埋め込んで表示するか（判定の手がかりは is_iframe_request() の説明を参照）。
	 *
	 * @return array{embedded: bool, compact: bool} embedded: 管理メニュー・管理バーを隠す。compact: 見出し・通知も隠す（モーダル用）。
	 */
	public static function embed_context() {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- 表示の切り替えのみ
		$embed = isset( $_GET['wpem_embed'] ) ? sanitize_key( wp_unslash( $_GET['wpem_embed'] ) ) : '';
		return array(
			'embedded' => (bool) $embed || ( 'evo' === self::get_mode() && self::is_iframe_request() ),
			'compact'  => 'compact' === $embed,
		);
	}

	/**
	 * Evo 管理画面の iframe に読み込まれた標準画面から、管理メニュー・管理バーを隠す。
	 */
	public static function print_embed_support() {
		$context = self::embed_context();
		$classes = array();
		if ( $context['embedded'] ) {
			$classes[] = 'wpem-embedded';
		}
		if ( $context['compact'] ) {
			$classes[] = 'wpem-compact';
		}
		?>
<script>
(function(){var c=<?php echo wp_json_encode( $classes ); ?>;try{if(window.top!==window.self&&window.top.wpemManager&&c.indexOf('wpem-embedded')<0){c.push('wpem-embedded');}}catch(e){}if(c.length){document.documentElement.className+=' '+c.join(' ');}
<?php /* 埋め込まれているときは、本文の入力欄ができる前（head）から、保存用フォームへの入力を記録し、Evo 管理画面（Classic.jsx の wpemEmbedInput）へすぐ知らせる。画面を移るときの確認に使う */ ?>
if(c.indexOf('wpem-embedded')>-1){var m=function(e){var f=e.target&&e.target.closest&&e.target.closest('form');if(f&&(f.getAttribute('method')||'').toLowerCase()==='post'){window.wpemEmbedDirty=true;try{if(window.parent.wpemEmbedInput){window.parent.wpemEmbedInput(document);}}catch(x){}}};document.addEventListener('input',m,true);document.addEventListener('change',m,true);}})();
</script>
<style>
html.wpem-embedded #wpadminbar,html.wpem-embedded #adminmenumain,html.wpem-embedded #wpfooter,html.wpem-embedded #screen-meta-links,html.wpem-embedded #dolly{display:none!important}
html.wpem-embedded #wpcontent,html.wpem-embedded #wpfooter{margin-left:0!important}
html.wpem-embedded.wp-toolbar{padding-top:0!important}
html.wpem-compact #wpbody-content .notice,html.wpem-compact #wpbody-content .update-nag,html.wpem-compact #wpbody-content .error,html.wpem-compact #wpbody-content .updated,html.wpem-compact .wrap>h1,html.wpem-compact .wrap>a{display:none!important}
html.wpem-compact #wpcontent{padding-left:16px!important;padding-right:16px}
html.wpem-compact #wpbody-content{padding-top:0}
html.wpem-compact .wrap{margin-top:4px}
html.wpem-compact .revisions-control-frame{margin-top:0}
</style>
		<?php
	}

	/**
	 * WPEM_DISABLE が有効な場合の通知。
	 */
	public static function disabled_notice() {
		if ( current_user_can( 'activate_plugins' ) ) {
			printf(
				/* translators: %s: name of the PHP constant (WPEM_DISABLE) */
				'<div class="notice notice-warning"><p>' . esc_html__( 'WP Evo Manager is disabled by the %s constant. The standard admin is in use.', 'wp-evo-manager' ) . '</p></div>',
				'<code>WPEM_DISABLE</code>'
			);
		}
	}
}
