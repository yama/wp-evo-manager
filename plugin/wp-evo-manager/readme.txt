=== WP Evo Manager ===
Contributors: wp-evo-manager
Tags: admin, tree, cms, modx, page tree
Requires at least: 6.4
Tested up to: 7.1
Requires PHP: 7.4
Stable tag: 0.1.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/old-licenses/gpl-2.0.html

MODX Evolution 日本版の操作思想（リソースツリー＋編集ペイン）を取り入れた管理画面に、WordPress の管理画面を置き換えます。

== Description ==

* 左にリソースツリー、右に編集・一覧画面
* 固定ページは親子関係のとおりにツリー表示。投稿は「ブログ」、カスタム投稿タイプもツリーに配置
* ドラッグ＆ドロップで階層変更・並び替え、右クリックメニューで作成・編集・複製・削除など
* 本文はリッチテキスト（TinyMCE）と HTML 直接編集（CodeMirror）を切り替え
* メディア・ユーザー・分類・プラグイン・テーマ・各種設定も同じ UI で操作
* いつでも WordPress 標準の管理画面に切り替え可能

PoC（概念実証）版です。

== 緊急時の復帰方法 ==

1. /wp-admin/?wpem=classic を開く（ログイン中のユーザーの表示を標準画面へ）
2. wp-config.php に define( 'WPEM_DISABLE', true ); を追加（全ユーザーで無効化）
3. 管理画面に入れないときは、wp-content/plugins/wp-evo-manager のフォルダー名を変更するか削除する（当プラグインはコンテンツや他プラグインの設定に手を加えないため、失われるのは表示設定だけ）

Evo 管理画面が起動しないときは、標準の管理画面へ戻るリンクを自動で表示します。

== Changelog ==

= 0.1.0 =
* PoC 版
