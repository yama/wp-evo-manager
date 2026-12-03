# サンプル環境で試す（Docker）

リポジトリに含まれる Docker の環境で、WordPress とこのプラグイン、サンプルサイトをまとめて起動できます。既存のサイトに導入する手順は [README](../README.md#インストール) を参照してください。

## 起動する

必要なもの: Docker（Docker Compose v2）

```sh
git clone https://github.com/yama/wp-evo-manager.git
cd wp-evo-manager
./bin/setup.sh
```

<http://localhost:8088/wp-admin/> を開き、`admin` / `admin` でログインします（編集者: `editor` / `editor`、投稿者: `author` / `author`、寄稿者: `contributor` / `contributor`）。
ポートを変える場合は `WP_PORT=8090 ./bin/setup.sh`。

`setup.sh` は次を行います（何度実行しても安全）。

- WordPress（7.x / PHP 8.3）と MySQL 8.0 のコンテナを起動し、WordPress をインストール（日本語化・パーマリンク設定）
- このプラグインと開発用テーマ（Twenty Twenty-Five の子テーマ。`dev/themes/wpem-dev-theme`。本文の中身のスタイル `editor-style.css` をエディタ用スタイルとしても登録し、設定で足す確認用の `editor-extra.css` を含む）を有効化し、架空の Web 制作会社「みなとウェブワークス」のサンプルサイトを投入（下記）
- ACF を導入済み（`./bin/install-plugins.sh`）なら、`dev/mu-plugins/wpem-dev-acf-fields.php` が固定ページと投稿にサンプルのフィールドグループをコードで登録する（DB には保存しない。固定ページのグループは対応する種類を 1 つずつと、見出し・説明・未対応の種類を含む）
- `dev/mu-plugins/wpem-dev-dashboard.php` が、ホームにサンプルのカード（編集者以上に表示）とお知らせのバナーを足す（[ホームのカード](dashboard.md) の例）

### サンプルサイトの内容

管理画面のツリーや一覧、公開ページを、実際の会社サイトに近い内容で確かめられます。

| 種類 | 内容 |
| --- | --- |
| 固定ページ（約 35 件・最大 4 階層） | ホーム、会社案内（代表挨拶・沿革・アクセス〈下書き。地図はサンプル画像〉・スタッフ紹介）、サービス（Web制作〈コーポレートサイト・ECサイト〈レビュー待ち〉・採用サイト〉・CMS導入・運用設計・保守・運用・アクセス解析・改善）、制作実績（事例 5 件）、採用情報（働く環境・募集職種〈3 職種。1 つは下書き〉）、よくあるご質問、お問い合わせ、お知らせ（投稿ページ）、プライバシーポリシー、社内向け資料（非公開）、キャンペーン（予約） |
| お知らせ（投稿。約 180 件） | 最近のお知らせ 15 件、見出し・表・画像つきの読みもの 12 件（カテゴリー・タグ・アイキャッチ画像つき）、ページ送りを確かめるための過去のお知らせ 150 件 |
| マニュアル（階層型 CPT。12 件） | はじめに・使い方・困ったときは の 3 章 |
| 製品（非階層型 CPT。7 件） | 画像・仕様の表・製品カテゴリー・カスタムフィールド（`price`・`model_number`） |
| メディア（28 件） | `dev/sample-media/` の PNG（このリポジトリで描いたイラスト。外部の素材は使っていない）。サービス・制作実績・読みもの・製品のアイキャッチ画像と、本文の中の画像に使う |
| 部品 | 自作のショートコード `[cta_button]`・`[note]` を本文で使用。同期パターン「お問い合わせ先（共通）」を会社案内とお問い合わせから参照 |

CPT は `dev/mu-plugins/` の開発用プラグインで登録しています。サンプルデータは次の順に投入します（どれも何度実行しても増えません）。

| スクリプト | 内容 |
| --- | --- |
| `dev/seed.php` | 最小限のページ・お知らせ 15 件・マニュアル・製品（E2E テストが前提にするタイトル・階層・状態） |
| `dev/seed-patterns.php` / `dev/seed-shortcodes.php` | パターン、自作のショートコード |
| `dev/seed-posts.php` | 過去のお知らせ 150 件 |
| `dev/seed-content.php` | 本文の肉付け、追加のページ、画像の取り込み、読みもの、マニュアル・製品の追加 |

```sh
./bin/setup.sh                                      # まだ投入していないものだけを投入する
./bin/wp eval-file /dev-scripts/seed-content.php    # 1 つだけ実行する場合
./bin/wp option delete wpem_dev_content_seeded      # サンプルの本文を入れ直したいとき（このあと上を実行。
                                                    #   既存のページの本文・並び順をサンプルの内容に戻す。画面から足したページには触れない）
node dev/sample-media/build.mjs                     # 画像を描き直す（PNG を作り直してコミットする）
```

開発用テーマは `theme.json`（色・フォント・幅）とブロックテンプレート（トップ・固定ページ・記事・一覧・検索・404・製品・マニュアル）で構成しています。本文の中身のスタイル（見出し・表・`.dev-○○` の部品）は `editor-style.css`、ヘッダーなどの枠組みは `style.css` です。子ページのカード（`[wpem_dev_child_pages]`）・パンくず・同じ階層のメニューはテーマのショートコードで、ツリーでの並べ替えや公開・下書きの切り替えがそのまま公開ページに反映されます。

その他のコマンド:

```sh
./bin/wp plugin list      # WP-CLI
./bin/reset.sh            # 環境を完全に破棄（DB も削除）
./bin/install-plugins.sh  # 互換性検証用に主要プラグイン 13 個（CF7・Yoast・ACF・SiteGuard・WooCommerce・Elementor など）を導入
                          # SiteGuard がログイン URL を変更するので、ログインは /wp-admin/ から（リダイレクトされる）
```
