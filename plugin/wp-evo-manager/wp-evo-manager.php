<?php
/**
 * Plugin Name:       WP Evo Manager
 * Plugin URI:        https://github.com/yama/wp-evo-manager
 * Description:       Replaces the WordPress admin with a tree-based admin screen inspired by MODX Evolution (Japanese edition): a content tree and an edit pane. You can switch back to the standard admin at any time.
 * Version:           0.1.0
 * Requires at least: 7.0
 * Requires PHP:      8.3
 * Author:            WP Evo Manager contributors
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 * Text Domain:       wp-evo-manager
 * Domain Path:       /languages
 *
 * 緊急時に標準管理画面へ戻すには:
 *   - URL: /wp-admin/?wpem=classic を開く（ログインユーザーの表示を標準画面へ切替）
 *   - wp-config.php に define( 'WPEM_DISABLE', true ); を追加（全ユーザーで無効化）
 *   - wp-content/plugins/wp-evo-manager ディレクトリの名前を変更するか削除する（設定と操作の記録以外のデータは持たない）
 *
 * @package WpEvoManager
 */

defined( 'ABSPATH' ) || exit;

define( 'WPEM_VERSION', '0.1.0' );
define( 'WPEM_FILE', __FILE__ );
define( 'WPEM_DIR', plugin_dir_path( __FILE__ ) );
define( 'WPEM_URL', plugin_dir_url( __FILE__ ) );
define( 'WPEM_SLUG', 'wp-evo-manager' );

require_once WPEM_DIR . 'includes/class-mode.php';
require_once WPEM_DIR . 'includes/class-rest-util.php';
require_once WPEM_DIR . 'includes/class-acf.php';
require_once WPEM_DIR . 'includes/class-welcome.php';
require_once WPEM_DIR . 'includes/class-admin-page.php';
require_once WPEM_DIR . 'includes/class-rest-tree.php';
require_once WPEM_DIR . 'includes/class-rest-system.php';
require_once WPEM_DIR . 'includes/class-rest-revisions.php';
require_once WPEM_DIR . 'includes/class-edit-lock.php';
require_once WPEM_DIR . 'includes/class-rest-elements.php';
require_once WPEM_DIR . 'includes/class-rest-fields.php';
require_once WPEM_DIR . 'includes/class-rest-fields-overview.php';
require_once WPEM_DIR . 'includes/class-rest-field-groups.php';
require_once WPEM_DIR . 'includes/class-quick-edit.php';
require_once WPEM_DIR . 'includes/class-custom-shortcodes.php';
require_once WPEM_DIR . 'includes/class-unpublish.php';
require_once WPEM_DIR . 'includes/class-activity-log.php';
require_once WPEM_DIR . 'includes/class-maintenance.php';
require_once WPEM_DIR . 'includes/class-weblink.php';
require_once WPEM_DIR . 'includes/class-editor-styles.php';
require_once WPEM_DIR . 'includes/class-tree-menus.php';
require_once WPEM_DIR . 'includes/class-network.php';
require_once WPEM_DIR . 'includes/class-dashboard-plain-text.php';
require_once WPEM_DIR . 'includes/class-dashboard.php';
require_once WPEM_DIR . 'includes/class-dashboard-cards.php';
require_once WPEM_DIR . 'includes/dashboard-functions.php';

// 有効化: 戻し方の通知・操作の記録のテーブルと予定。無効化: 予定の解除。マルチサイトでネットワークで有効化したときは、すべてのサイトで行う
register_activation_hook( __FILE__, array( 'WpEvoManager\\Network', 'on_activate' ) );
register_deactivation_hook( __FILE__, array( 'WpEvoManager\\Network', 'on_deactivate' ) );

add_action( 'plugins_loaded', function () {
	// 翻訳（languages/ の wp-evo-manager-{locale}.mo）。WordPress.org から配布される翻訳があればそちらが優先される
	load_plugin_textdomain( 'wp-evo-manager', false, dirname( plugin_basename( WPEM_FILE ) ) . '/languages' );
	WpEvoManager\Mode::init();
	if ( WpEvoManager\Mode::is_disabled() ) {
		return;
	}
	WpEvoManager\Welcome::init();
	WpEvoManager\Admin_Page::init();
	WpEvoManager\Quick_Edit::init();
	WpEvoManager\Custom_Shortcodes::init();
	WpEvoManager\Unpublish::init();
	WpEvoManager\Activity_Log::init();
	WpEvoManager\Maintenance::init();
	WpEvoManager\Weblink::init();
	WpEvoManager\Tree_Menus::init();
	WpEvoManager\Network::init();
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_Tree', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_System', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_Revisions', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Edit_Lock', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_Elements', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_Fields', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_Fields_Overview', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Rest_Field_Groups', 'register_routes' ) );
	add_action( 'rest_api_init', array( 'WpEvoManager\\Dashboard', 'register_routes' ) );
} );
