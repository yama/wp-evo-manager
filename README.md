# WP Evo Manager

WordPress の管理画面を、[MODX Evolution 日本版](https://github.com/modxcms-jp/evolution-jp) の操作思想（**左にリソースツリー、右に編集・一覧ペイン**）で再設計した管理画面に置き換えるプラグインです（PoC）。

WordPress 本体のコードは変更しません。データの読み書きは WordPress コアの REST API と既存の権限管理をそのまま使うので、プラグインを止めれば標準の管理画面がそのまま使えます。

## できること

| 機能 | 内容 |
| --- | --- |
| リソースツリー | 固定ページを親子関係のとおりに表示（子は展開時に読み込み）。投稿は仮想ノード「ブログ」、カスタム投稿タイプは階層型ならツリー、非階層型なら仮想ノード（クリックで一覧、展開で新しい順） |
| 状態の区別 | 公開・下書き（斜体の薄赤）・レビュー待ち（橙）・予約（青＋時計）・非公開（紫）・ゴミ箱（赤の取り消し線）・パスワード保護（鍵）・フロントページ／投稿ページ（専用アイコン） |
| ドラッグ＆ドロップ | ノードの上端／下端で前後へ並び替え、中央で子にする。見出しへのドロップでルート直下へ。`menu_order` を振り直す |
| 右クリックメニュー | 編集、子リソースの一覧、ここに子リソースを作成、複製（子を含む複製も）、公開／下書きへ、ゴミ箱へ、復元、完全に削除、サイトで表示、フロントページに設定 |
| ツリーの操作 | 新規作成、すべて折りたたむ、再読み込み、ゴミ箱の表示切替、並び順（並び順・タイトル・日付・ID）、タイトル／ID 検索、幅の変更（ドラッグ）・折りたたみ |
| 編集画面 | MODX 風のタブ（一般／公開設定／分類）。親は「ツリーから選択」→ ツリーのクリックで指定。保存 ＋ 保存後の動作（続けて編集・新規作成・一覧へ）、複製、削除、表示／プレビュー、Ctrl+S、未保存の確認 |
| 本文 | **リッチテキスト（WordPress 同梱 TinyMCE）と HTML 直接編集（同梱 CodeMirror）を切り替え**。HTML モードは自動整形なしで保存。メディア挿入対応 |
| その他の管理 | ホーム（最近の編集・サイトスケジュール・下書き・件数・システム情報）、一覧（絞り込み・検索・一括操作）、メディア、ユーザー、カテゴリー・タグ・カスタムタクソノミー、プラグイン、テーマ、各種設定（一般・投稿・表示・ディスカッション・メディア・パーマリンク） |
| 標準画面との共存 | 専用画面がない機能（コメント、ツール、他プラグインの設定画面など）は上部メニュー「WordPress」から右ペインの iframe で標準画面を表示（管理メニュー・管理バーは隠す） |
| 導入時の案内と自動の逃げ道 | 有効化直後の通知と初回の「はじめに」画面で、困ったときの戻し方を案内。JS が起動しないときは標準画面へ戻るリンクを必ず表示（起動の見張り） |

## すぐに試す

必要なもの: Docker（Docker Compose v2）

```sh
git clone https://github.com/yama/wp-evo-manager.git
cd wp-evo-manager
./bin/setup.sh
```

<http://localhost:8088/wp-admin/> を開き、`admin` / `admin` でログインします（編集者: `editor` / `editor`）。
ポートを変える場合は `WP_PORT=8090 ./bin/setup.sh`。

`setup.sh` は次を行います（何度実行しても安全）。

- WordPress（7.x / PHP 8.3）と MySQL 8.0 のコンテナを起動し、WordPress をインストール（日本語化・パーマリンク設定）
- このプラグインと開発用テーマ（Twenty Twenty-Five の子テーマ。`dev/themes/wpem-dev-theme`）を有効化し、架空の Web 制作会社「みなとウェブワークス」のサンプルサイトを投入（階層のある固定ページと各状態、お知らせ 15 件、階層型 CPT「マニュアル」、非階層型 CPT「製品」とカスタムタクソノミー。CPT は `dev/mu-plugins/` の開発用プラグインで登録）

その他のコマンド:

```sh
./bin/wp plugin list      # WP-CLI
./bin/reset.sh            # 環境を完全に破棄（DB も削除）
./bin/install-plugins.sh  # 互換性検証用に主要プラグイン 13 個（CF7・Yoast・ACF・SiteGuard・WooCommerce・Elementor など）を導入
                          # SiteGuard がログイン URL を変更するので、ログインは /wp-admin/ から（リダイレクトされる）
```

## 標準の管理画面に戻す

| 方法 | 範囲 |
| --- | --- |
| 右上のユーザーメニュー「標準の管理画面に切り替える」、または管理バーのメニュー | ログイン中のユーザー |
| `/wp-admin/?wpem=classic` を開く（ノンス不要。画面が壊れていても戻せる） | ログイン中のユーザー |
| 設定 → Evo 管理画面 →「サイト既定の管理画面」 | 切替をしていない全ユーザーの既定 |
| `wp-config.php` に `define( 'WPEM_DISABLE', true );` | 全ユーザー（プラグインの機能を停止） |
| `wp-content/plugins/wp-evo-manager` のフォルダー名を変更、または削除 | プラグインそのものを停止（失われるのは当プラグインの表示設定だけ） |

標準画面の URL（`edit.php`、`post.php?action=edit` など）は Evo 管理画面の対応する画面へ振り替えます。`?wpem_classic=1` を付けるとその画面だけ標準のまま開けます。

## 既存サイトに導入する場合

当プラグインは管理画面の表示だけを置き換え、公開サイト・コンテンツ・他のプラグインの有効化状態には手を加えません。そのため導入時に他のプラグインを止める必要はありません。

1. 有効化すると、プラグイン画面に「困ったときの戻し方」の通知が表示されます（復帰 URL とフォルダー名を控えておいてください）。
2. 初回は「はじめに・困ったとき」画面が開き、操作の要点と戻し方を案内します。この画面は上部メニュー「サイト」からいつでも開けます。
3. 他のプラグインの JavaScript との競合などで Evo 管理画面が起動しないときは、真っ白な画面の代わりに「標準の管理画面に切り替える／今回だけ標準画面で開く」を自動で表示します。画面の一部だけが壊れた場合も、その画面にエラーと戻し方を表示します。
4. 利用をやめるときは、プラグイン画面で無効化・削除してください。削除時は当プラグインのオプションとユーザーメタだけを消去します。

## 開発

```sh
npm install
npm run build      # JSX をビルド（plugin/wp-evo-manager/assets/build/app.js。ビルド済みファイルもコミットする）
npm run watch      # 変更を監視してビルド
npm run lint:php   # PHP 構文チェック（Docker）
npx playwright install chromium   # 初回のみ
npm run test:e2e   # E2E テスト（./bin/setup.sh 済みの環境に対して実行）
./bin/wp eval-file /dev-scripts/cleanup-e2e.php   # テストが途中で失敗して残った一時データを削除
```

E2E テストは、ツリー（表示・状態・D&D・循環の拒否・右クリック操作・検索）、編集（HTML の無加工保存・エディタ切替・親の選択・公開設定と分類・保存後の動作・未保存の確認）、標準画面との共存（振り替え・切替と復帰・iframe・入れ子防止・編集者の権限）、はじめに画面と起動の見張り（JS が読めないときの代替表示）、各管理画面の表示と代表操作を確認します。

### ディレクトリ構成

```
compose.yml                    WordPress + MySQL + WP-CLI
bin/                           setup.sh / reset.sh / wp
dev/                           開発用 mu-plugin（サンプル CPT）、開発用テーマ、サンプルデータ
plugin/wp-evo-manager/         プラグイン本体（このディレクトリを wp-content/plugins に配置）
  wp-evo-manager.php           エントリーポイント
  includes/class-mode.php      表示モード（Evo/標準）、標準画面からの振り替え、復帰手段
  includes/class-admin-page.php 管理画面ページ、アセット、起動データ
  includes/class-rest-tree.php ツリー API（子の取得・移動・複製・復元・検索）
  includes/class-rest-system.php ダッシュボード・設定・テーマ・はじめに API
  includes/class-welcome.php   有効化直後の通知、初回の「はじめに」
  assets/src/                  画面（React / wp.element、JSX）
  assets/css/                  スタイル
tests/e2e/                     Playwright による E2E テスト
tests/compat/                  他プラグインとの互換性チェック（手動実行）
docs/                          設計・計画
```

設計と判断の記録は [docs/PLAN.md](docs/PLAN.md) を参照してください。

## ライセンス

GPL-2.0-or-later。MODX Evolution 日本版（GPL v2）から取り入れた部分は [CREDITS.md](plugin/wp-evo-manager/CREDITS.md) に記載しています。
