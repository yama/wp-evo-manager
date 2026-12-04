# 開発

開発環境の起動（Docker）は [サンプル環境で試す](demo.md) を参照してください。

Claude Code で作業するときの決まり（言葉・環境・プログラミングの原則・レビュー）は、リポジトリの直下の [CLAUDE.md](../CLAUDE.md) と、ファイルの種類ごとの `.claude/rules/`（PHP・画面・E2E）に書いています。

## コマンド


```sh
npm install
npm run build      # JSX をビルド（plugin/wp-evo-manager/assets/build/app.js。ビルド済みファイルもコミットする）
npm run watch      # 変更を監視してビルド
npm run lint:js    # ESLint（eslint.config.mjs。画面の JS・テスト・スクリプト。未定義・使わない変数、フックの決まりと依存の配列、JSX の基本）
npm run lint:php   # PHP 構文チェック（Docker）
npm run lint:phpcs # phpcs（phpcs.xml.dist。エスケープ・prepare・テキストドメイン・接頭辞・PHP の互換。Docker の composer で vendor/ に入れて流す）
npm run test:unit  # 単体テスト（tests/unit。node だけで動く。画面の状態を持たない関数を確かめる）
npx playwright install chromium   # 初回のみ
npm run test:e2e   # E2E テスト（./bin/setup.sh 済みの環境に対して実行）
./bin/wp eval-file /dev-scripts/cleanup-e2e.php   # テストが途中で失敗して残った一時データを削除
./bin/i18n.sh      # 翻訳ファイルを作り直す（下記）
```

`./bin/setup.sh`・`./bin/wp`・`./bin/i18n.sh`・`./bin/reset.sh`・`./bin/setup-multisite.sh` は Docker を使います。ワークツリーなど別のチェックアウトで作業するときは、`COMPOSE_PROJECT_NAME` と `WP_PORT` を両方 export したシェルで流します。`compose.yml` のプロジェクト名が固定のため、変数がないと共有の環境のコンテナを、そのチェックアウトをマウントする形に作り直してしまうからです。片方だけの指定や、共有の環境が別のチェックアウトを使っているときは、スクリプトが最初に止まります（`bin/lib/compose-guard.sh`）。

## 翻訳

画面の文字列は英語で書き、日本語は翻訳（`plugin/wp-evo-manager/languages/wp-evo-manager-ja.po`）として持ちます。WordPress の言語（サイトまたはユーザーの言語）が日本語なら、これまでどおり日本語で表示されます。

- PHP は `__( 'Text', 'wp-evo-manager' )`、画面の JS は `const { __, _n, _x, sprintf } = window.wp.i18n;` を使い、どの呼び出しにもテキストドメイン `'wp-evo-manager'` を書きます（文字列の抽出が読み取るため）。
- 文の一部だけを訳して組み立てない。差し込む値は `sprintf` と `%s`（複数なら `%1$s`）、文中のタグは `createInterpolateElement` を使います。
- 値を差し込む文字列には、直前に `/* translators: %s: 投稿のタイトル */` のような説明を書きます（JSX の `{/* */}` の形は抽出に拾われないため、呼び出しの直前に書く）。

英語の用語は次のように揃えます。

| 日本語 | 英語 |
|---|---|
| Evo 管理画面 | Evo Manager |
| 標準の管理画面・標準画面 | the standard admin（括弧書きは `(standard admin)`）|
| 部品 | Elements（「部品を挿入」は Insert element）|
| ゴミ箱へ移動 | Move to trash |
| ホーム | Home |
| 種類 | Type |

文字列を足したり変えたりしたら:

```sh
npm run build
./bin/i18n.sh      # .pot を作り直し、.po を更新し、.mo と JS 用の .json を作る
```

`.po` に未翻訳（`msgstr ""`）で追加された項目に日本語を書き、もう一度 `./bin/i18n.sh` を実行します。画面の JS は 1 つのファイルにビルドするため、JS 用の翻訳はビルド後の `assets/build/app.js` 向けに出力します。

## E2E テストが確かめること

ファイル（`tests/e2e/*.spec.mjs`）は機能ごとに分けています。何を確かめるかは各ファイルの先頭のコメントとテストの名前（確かめる振る舞いを文で書く）が正本で、ここでは入り口だけを並べます。

| ファイル | 対象 |
|---|---|
| `tree.spec.mjs` | ツリー（表示・D&D・並び順の値・右クリック操作・検索・自動開閉・ゴミ箱を空にする） |
| `tree-bulk.spec.mjs` | ツリーの複数選択と一括操作 |
| `editor.spec.mjs` | 編集画面（新規作成・保存・エディタの切り替え・親の選択・保存後の動作） |
| `edit-lock.spec.mjs` | 編集ロック |
| `editor-css.spec.mjs` | 本文エディタのスタイル |
| `flows.spec.mjs` | 操作の流れ（公開ボタン・未保存の表示・元に戻す・一覧のページ保持） |
| `revisions.spec.mjs` | リビジョン |
| `unpublish.spec.mjs` | 公開終了日時 |
| `weblink.spec.mjs` | リンクだけのページ |
| `tree-menus.spec.mjs` | ツリーからのメニュー・一覧（`[wpem_menu]`・`[wpem_list]`） |
| `elements.spec.mjs` | 部品（ショートコード・パターン・フォーム）と自作のショートコード |
| `fields.spec.mjs`・`fields-overview.spec.mjs`・`field-groups.spec.mjs` | カスタムフィールド（編集画面・定義の一覧と ACF のメニュー・フィールドグループの作成と編集） |
| `dashboard.spec.mjs`・`dashboard-settings.spec.mjs` | ホームのカード（登録・表示・キャッシュ・組み込みのカード）と、その設定（表示・非表示・並び・お知らせ） |
| `log.spec.mjs` | 操作の記録 |
| `maintenance.spec.mjs` | サイトの停止 |
| `quick.spec.mjs` | 公開ページからのクイック編集 |
| `coexistence.spec.mjs` | 標準の管理画面との共存（振り替え・切り替えと復帰・iframe） |
| `welcome.spec.mjs` | はじめに画面と起動の見張り |
| `ai.spec.mjs` | 編集画面の AI アシスタント（AI の返事は差し替える） |
| `roles.spec.mjs` | 権限ごとの表示（編集者・投稿者・寄稿者） |
| `rest-not-found.spec.mjs` | 投稿の ID を受ける当プラグインの REST の、存在しない ID（404）と権限のない ID（403） |
| `keyboard.spec.mjs` | キーボード操作 |
| `plugin-list.spec.mjs` | プラグインの一覧の各プラグインのリンク・詳細を表示・自動更新・一括操作（確かめ用のリンクは `dev/mu-plugins/wpem-dev-plugin-rows.php`） |
| `screens.spec.mjs` | そのほかの管理画面の表示と代表的な操作 |
| `settings-api.spec.mjs` | 設定の REST（応答の形・項目ごとの検証とエラー・保存する値の形・取得の既定値・権限） |
| `design.spec.mjs`・`usability.spec.mjs` | デザインとユーザビリティの修正の回帰 |
| `a11y.spec.mjs` | アクセシビリティの自動点検（axe-core） |
| `large-data.spec.mjs` | 大量データでの移動・複製・ページの選び方 |
| `compat.spec.mjs` | 他プラグインとの共存（`./bin/install-plugins.sh` で入れたときだけ） |
| `visual.spec.mjs` | 見た目の比較（下の「見た目の比較」） |
| `smoke.spec.mjs` | 対象の下限での短い確認（下の「対象の下限での確認」） |
| `multisite.spec.mjs` | マルチサイト（下記） |

マルチサイト（サブディレクトリ型）の `tests/e2e/multisite.spec.mjs` は、ネットワーク管理・サイトの管理者の権限・ネットワークでの有効化と無効化・アンインストール（すべてのサイトに `wpem_` で始まる設定・一時的なキャッシュ・予定が残らないこと）を確かめます。シングルサイトの環境では流さず、マルチサイトの環境ではほかの spec を流しません（環境変数 `E2E_MULTISITE` で分ける。`playwright.config.mjs`）。

```sh
export COMPOSE_PROJECT_NAME=wpem-ms WP_PORT=8094   # 自分用の環境（共有の環境はマルチサイトにしない）
./bin/setup-multisite.sh                           # ./bin/setup.sh（サンプルなし）→ multisite-convert・.htaccess・サイト 2 つ・サイトの管理者 siteadmin・ネットワークで有効化
E2E_MULTISITE=1 npx playwright test                # multisite.spec.mjs だけを流す
docker compose down -v
```

## 大量データでの確認

固定ページ・投稿それぞれ 1 万件での速さは、`dev/seed-large.php` で確かめます（計測の結果は [開発方針と実装計画](PLAN.md) の 20 章）。CI では実行しません。共有の環境を重くしないよう、自分用の環境（`COMPOSE_PROJECT_NAME` と `WP_PORT` の両方を指定）で行います。

```sh
export COMPOSE_PROJECT_NAME=wpem-perf WP_PORT=8093
./bin/setup.sh                                            # サンプルの入った環境を作る
./bin/wp eval-file /dev-scripts/seed-large.php            # 固定ページ 1 万・投稿 1 万・メディア 1,000・ユーザー 500 を足す（30 秒ほど）
./bin/wp eval-file /dev-scripts/seed-large.php delete     # 足したものだけを消す
docker compose down -v                                    # 終わったら環境ごと消す
```

固定ページは、広く浅い枝（ルート直下 100 件 × 子 20 件）、1 つの親に 5,000 件の子（「大量の子」）、深い枝（50 階層の一本道と、4 分岐 × 5 階層）、ルート直下の子を持たないページを混ぜています。速さのため行をまとめて `INSERT` するので、保存のフックは通りません（操作の記録・キャッシュ系のプラグインには残らない）。投入したものはスラッグ・ユーザー名の接頭辞 `wpem-large-` で見分けます。ユーザーのパスワードは `wpem-large` です。メディアは添付ごとに小さな画像のファイル（アップロードのフォルダーの `wpem-large/`）を置きます（ファイルを共有しないので、1 件を完全に削除してもほかは残ります。`delete` でフォルダーごと消します）。書き込みやカテゴリー・タグの作成に失敗したときは、完了の印を付けずに止まります。`delete` で消してからやり直してください。

マルチサイトは、別の環境を `./bin/setup-multisite.sh` で作って確かめます（上の「E2E テストが確かめること」。手で確かめた結果は PLAN.md の 20 章）。

## WordPress.org 向けの確認

公式の [Plugin Check](https://wordpress.org/plugins/plugin-check/) で確認しています。

```sh
./bin/wp plugin install plugin-check --activate
./bin/wp plugin check wp-evo-manager
```

エラーはありません。残っている警告は、プラグイン名・スラッグの「WP」（公式ディレクトリでは使えないため、公開前に改名が必要）、配布物の CREDITS.md、件数を絞って使っている `post__not_in` / `exclude`、同梱の翻訳を読み込む `load_plugin_textdomain()` です。編集ロックで WordPress 本体のフィルター `wp_check_post_lock_window` と `override_post_lock` をそのまま呼んでいる行（`includes/class-edit-lock.php`。標準の編集画面と同じ設定で動かすため、接頭辞は付けない）は、理由を書いて `WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound` の検査から外しています。操作の記録は専用のテーブルを直接読み書きするため、該当の行に理由を書いて検査の対象から外しています（値はすべて `$wpdb->prepare()` で渡し、テーブル名は `%i`）。

## CI

プルリクエストと main への push で、GitHub Actions（`.github/workflows/ci.yml`）が次のものを実行します。同じプルリクエストに新しいコミットを積むと、古い実行は止まります。

| ジョブ | 確かめること |
|---|---|
| lint | ESLint（`npm run lint:js`。規則は `eslint.config.mjs`。対象は画面の JS・公開ページ用の JS・テスト・スクリプト）、PHP の構文（`npm run lint:php`）、phpcs（`npm run lint:phpcs`。規則は `phpcs.xml.dist`。Composer の `vendor/` は `composer.lock` をキーにキャッシュする）、ビルド済みの `assets/build/app.js` がソースと合っていること（`npm run build` で差分が出ない）、日本語の翻訳に漏れがないこと（`node scripts/check-translations.mjs`。未翻訳・fuzzy・`.pot` との食い違いを検出。訳さないプラグインのヘッダー 3 つは除く）、単体テスト（`npm run test:unit`。`tests/unit/` の、node だけで動くテスト） |
| e2e | `./bin/setup.sh` と `./bin/install-plugins.sh`（主要プラグイン 13 個）で作った環境に対する E2E テスト。CI では失敗したテストを 1 回だけやり直す。6 つのジョブ（`e2e（分けて流す） (1)`〜`(6)`。割り当ては下の「E2E の分け方」）と見た目の比較（`見た目の比較`）、マルチサイトの E2E（`e2e（マルチサイト）`。`./bin/setup-multisite.sh` で作った環境で `tests/e2e/multisite.spec.mjs` だけを流す。互換性検証用のプラグインとサンプルデータは入れない）に分けて並行して流し、結果をまとめのジョブ `e2e（Playwright）` で 1 つにする（必須のチェックはこのジョブ）。各ジョブは自分の WordPress を用意する（共通の手順は `.github/actions/setup-e2e`。Chromium と apt で入れるフォントなどはキャッシュから戻す。プラグインは毎回 WordPress.org から最新版を取得する） |
| e2e-min-wp | 対象の下限での短い E2E（`e2e（WordPress 7.0・PHP 8.3）`）。下の「対象の下限での確認」 |
| plugin-check | Plugin Check。エラーがあれば失敗（警告は Summary に一覧を出すだけ。`scripts/plugin-check-report.mjs`） |

失敗したときは、実行結果のページ（Summary）の下にある成果物（Artifacts）を見ます。

- `e2e-report`: E2E テストが失敗したときだけ残る（6 つのジョブの結果をまとめたもの）。`playwright-report/index.html` をブラウザで開くと、失敗したテストの手順・スクリーンショット・トレースを確認できる
- `blob-report-1`〜`blob-report-6`: 各ジョブのレポートの素（3 日で消える）。`e2e-report` を作るためのもので、ふだんは見なくてよい
- `e2e-multisite-report`: マルチサイトの E2E が失敗したときだけ残る。`playwright-report-multisite/index.html` で見る
- `e2e-min-wp-report`: 対象の下限での E2E（`e2e（WordPress 7.0・PHP 8.3）`）が失敗したときだけ残る。`playwright-report-min-wp/index.html` で見る
- `visual-report`: 見た目の比較が一致しなかったときだけ残る。`playwright-report-visual/index.html` で、基準・実際・差分の画像を見比べられる
- `visual-snapshots`: CI を `update_snapshots` 付きで手動実行したときだけ残る。CI の環境で作り直した基準画像

### E2E の分け方

E2E は、6 つのジョブがそれぞれ自分の WordPress を用意して並行して流します。1 つのジョブの中では、テストは 1 つずつ流します（`workers: 1`・`fullyParallel: false`。テストは同じデータベースを使い、投稿やロックなどを作っては消すため、同時に流すと互いに影響する）。

どのジョブでどのファイルを流すかは、`scripts/e2e-shard.mjs` が決めます。Playwright の `--shard` はファイル名の順に「テストの件数」が等しくなるよう区切るため、1 件が長いファイル（`edit-lock.spec.mjs` など）が集まったジョブだけが長くなっていました（4 つに分けていたとき、いちばん長いジョブが 11 分 50 秒、ほかは 7 分前後）。そこで、ファイルごとにかかった時間（`tests/e2e/shard-durations.json`）を使い、長いものから順に、その時点でいちばん短いジョブへ割り当てます。

- ファイルは `tests/e2e/*.spec.mjs` をその場で集める（見た目の比較とマルチサイトは除く）。表にないファイル（新しく足したもの）は 60 秒かかるものとして割り当てるので、表を直し忘れても流れないファイルはできない
- 割り当ての見込みは `node scripts/e2e-shard.mjs --plan 6` で見られる
- ファイルを足したり、時間が大きく変わったりして、ジョブの長さがばらついてきたら、CI の結果から表を測り直す（手順は `scripts/e2e-shard.mjs` の先頭のコメント）
- ジョブの数を変えるときは、`.github/workflows/ci.yml` の `matrix.shard` と、`node scripts/e2e-shard.mjs` に渡す数をそろえる

E2E の環境の準備（`.github/actions/setup-e2e`）では、WordPress のコンテナの起動（イメージの取得と MySQL の初期化）を最初に裏で始め、Node・Chromium の準備と並行して進めます。

### 対象の下限での確認

ジョブ `e2e（WordPress 7.0・PHP 8.3）`（`e2e-min-wp`）は、対象の下限（WordPress 7.0・PHP 8.3）で、主な動きがこわれていないことを短く確かめます（2〜3 分ほど。E2E のほかのジョブと並行して流す）。

- WordPress は 7.0 系の最新（実行のたびに WordPress.org の `https://api.wordpress.org/core/stable-check/1.0/` から調べる）。コンテナのイメージ（`wordpress:7-php8.3-apache`）は 7 系の最新なので、`./bin/setup.sh` の `WP_CORE_VERSION` で本体のファイルだけを入れ替えてからインストールする（7.0 のイメージのタグは 7.1 が出たあと更新されず、7.0 系のセキュリティリリースが入らないため、タグは使わない）。PHP はイメージの 8.3
- 流すのは `tests/e2e/smoke.spec.mjs` だけ（`E2E_SMOKE=1`）。主な画面がエラーなく開く・ツリーが出る・固定ページを作って保存できる・ホームのカードが出る、を確かめる。このファイルはほかのジョブでは流さない（`playwright.config.mjs` の `testIgnore` と `scripts/e2e-shard.mjs` の `EXCLUDE`）
- サンプルデータは入れ、互換性検証用のプラグインは入れない（プラグインの最新版が 7.0 を対象から外したときに、当プラグインの不具合でなくても落ちないように）
- まとめのジョブ `e2e（Playwright）` には含めず、必須のチェックにもしていない（様子を見て決める）。失敗したときは成果物 `e2e-min-wp-report` を見る
- 手元で確かめるとき: `export COMPOSE_PROJECT_NAME=<プロジェクト名> WP_PORT=<ポート>` で書き出してから、`WP_CORE_VERSION=7.0.x ./bin/setup.sh` で自分用の環境を作り、同じシェルで `E2E_SMOKE=1 npx playwright test` を流す（テストも同じ環境を開くように）
- 対象の下限を上げたら、`.github/workflows/ci.yml` の `WP_MIN_BRANCH` も合わせる

### ドキュメントだけの変更

プルリクエストの変更が**ドキュメントだけ**（`docs/` の下と、どこかの `.md` のファイル）のときは、最初のジョブ（`変更の種類を調べる`）がそれを見分け、E2E（分けて流すもの・見た目の比較・マルチサイト・対象の下限）を省きます。省いたジョブは skipped になり、まとめのジョブ `e2e（Playwright）` は成功になるので、そのままマージできます。lint と Plugin Check は、いつもどおり流します。

- それ以外のファイル（プラグイン・テスト・`dev/`・`bin/`・`scripts/`・ワークフロー・`package.json` など）が 1 つでも含まれていれば、すべて流す
- main への push と手動の実行（`workflow_dispatch`）では、いつもすべて流す
- 差分を取れなかったときも、すべて流す
- ワークフロー全体の `paths-ignore` は使わない（必須のチェックが「待ち」のまま残り、マージできなくなるため）

### 見た目の比較

見た目の比較（`tests/e2e/visual.spec.mjs`）は、CI ではほかのテストと別のジョブで実行し、**一致しなければ失敗にします**（Summary とエラーの注釈にも結果を出します）。基準画像は、CI の環境（`./bin/setup.sh` と `./bin/install-plugins.sh` で作った環境）で作ったものです。手元の環境では入っているプラグインやフォントの描画が違うと一致しないので、基準画像は手元では作り直しません。フォントは `npx playwright install --with-deps chromium` が入れるものと DejaVu にそろえています。

意図して見た目を変えたときは、次の手順で基準画像を作り直します。

1. 変更をブランチに push する
2. CI を手動で実行する（Actions の画面で `update_snapshots` にチェック、または `gh workflow run ci.yml --ref <ブランチ> -f update_snapshots=true`）
3. 成果物 `visual-snapshots` を取り込む（`gh run download <実行の ID> -n visual-snapshots -D tests/e2e/visual.spec.mjs-snapshots`）
4. 差分の画像を目で確かめてからコミットし、push する（この push の CI で一致することを確かめる）

## 動作を確認しているプラグイン

CI の E2E テストは、`./bin/install-plugins.sh` で次の 13 個を入れた環境で実行しています（互換性の確認のため。どれも当プラグインの動作に必須ではありません）。

| プラグイン | 用途 |
| --- | --- |
| [Contact Form 7](https://wordpress.org/plugins/contact-form-7/) | フォーム（「部品」のフォームに並ぶ） |
| [Yoast SEO](https://wordpress.org/plugins/wordpress-seo/) | SEO |
| [Advanced Custom Fields](https://wordpress.org/plugins/advanced-custom-fields/) | カスタムフィールド（編集画面・フィールドグループの作成・編集） |
| [Custom Post Type UI](https://wordpress.org/plugins/custom-post-type-ui/) | カスタム投稿タイプ |
| [WP Multibyte Patch](https://wordpress.org/plugins/wp-multibyte-patch/) | 日本語環境の定番 |
| [SiteGuard WP Plugin](https://wordpress.org/plugins/siteguard/) | セキュリティ（ログイン URL の変更） |
| [All-in-One WP Migration](https://wordpress.org/plugins/all-in-one-wp-migration/) | 移行 |
| [UpdraftPlus](https://wordpress.org/plugins/updraftplus/) | バックアップ |
| [Yoast Duplicate Post](https://wordpress.org/plugins/duplicate-post/) | 複製 |
| [Redirection](https://wordpress.org/plugins/redirection/) | リダイレクト管理 |
| [Classic Editor](https://wordpress.org/plugins/classic-editor/) | クラシックエディター |
| [WooCommerce](https://wordpress.org/plugins/woocommerce/) | EC |
| [Elementor](https://wordpress.org/plugins/elementor/) | ページビルダー |

## ディレクトリ構成

層の分け方・データの流れ・機能を足すときに触る場所は [設計の全体像](architecture.md) にまとめています。

```
compose.yml                    WordPress + MySQL + WP-CLI
bin/                           setup.sh / reset.sh / wp / i18n.sh / install-plugins.sh / zip.sh（配布用 ZIP）・lib/compose-guard.sh（共有の環境を守る確認）
dev/                           開発用 mu-plugin（サンプル CPT・ACF のサンプル項目・ホームのカードとバナーのサンプル）、開発用テーマ、サンプルデータ（seed-*.php）、サンプルの画像（sample-media/）
plugin/wp-evo-manager/         プラグイン本体（このディレクトリを wp-content/plugins に配置）
  wp-evo-manager.php           エントリーポイント
  includes/class-mode.php      表示モード（Evo/標準）、標準画面からの振り替え、復帰手段
  includes/class-rest-util.php REST API の共通処理（名前空間・エラーの応答）
  includes/class-acf.php       ACF を扱う共通処理（使えるかの確認・管理の権限・種類の表示名・区切りの項目）
  includes/class-admin-page.php 管理画面ページ、アセット、起動データ
  includes/class-rest-tree.php ツリー API（子の取得・移動・複製・復元・検索）
  includes/class-rest-system.php ダッシュボード・設定・テーマ・はじめに API
  includes/class-rest-revisions.php リビジョンの一覧・復元 API
  includes/class-edit-lock.php 編集ロック API（標準の _edit_lock の取得・更新・引き継ぎ・解除）
  includes/class-rest-elements.php 部品（ショートコード・パターン・フォーム）の一覧と使用箇所 API
  includes/class-rest-fields.php カスタムフィールド（ACF・登録済みのメタ・名前と値の行）の取得・保存 API
  includes/class-rest-fields-overview.php カスタムフィールドの定義の一覧 API（部品 → カスタムフィールド）
  includes/class-rest-field-groups.php フィールドグループの作成・編集・複製・ゴミ箱 API（ACF の PHP API で保存）
  includes/class-custom-shortcodes.php 自作のショートコード（HTML の断片）の登録・展開・API
  includes/class-unpublish.php 公開終了日時（投稿メタ・REST の項目・WP-Cron の予定と実行）
  includes/class-editor-styles.php 本文エディタ（TinyMCE）に当てるスタイルシートと、スタイルの選択肢
  includes/class-tree-menus.php ツリーからのメニュー・一覧（[wpem_menu]・[wpem_list]）、項目ごとのメニューの設定（投稿メタ）、キャッシュ
  includes/class-quick-edit.php 公開ページからのクイック編集（管理バーの項目・パネル）
  includes/class-maintenance.php サイトの停止（訪問者への 503・停止中のページ・管理バーの表示）
  includes/class-weblink.php   リンクだけのページ（リンク先への転送・パーマリンクの差し替え・REST の項目）
  includes/class-welcome.php   有効化直後の通知、初回の「はじめに」
  includes/class-activity-log.php 操作の記録（専用テーブル・フックでの記録・古い記録の整理・一覧 API）
  includes/class-network.php   有効化・無効化と、マルチサイトでのサイトごとの準備（操作の記録のテーブル・予定）
  includes/class-dashboard.php ホームのカードの登録（wpem_dashboard_setup）・検証・キャッシュと API、バナー（wpem_dashboard_notices）。登録の関数は dashboard-functions.php
  includes/class-dashboard-cards.php 組み込みのカードのうち、サーバーでデータを作るもの（いつものフォルダ・エラーの記録）
  includes/class-dashboard-plain-text.php ホームのカードの文字のうち、タグを除かずにそのまま出すもの（組み込みのカードだけが使う印）
  uninstall.php                アンインストールでの片付け（設定・予定・操作の記録のテーブル・ユーザーメタ。コンテンツは残す）
  assets/src/                  画面（React / wp.element、JSX）。index.jsx（シェル）・screens/（右ペインの画面）・components/（部品）・lib/（共通の処理とフック）。分け方と状態の持ち方は architecture.md
  assets/js/quick.js           公開ページ側のクイック編集（ビルド不要の JS）
  assets/css/                  スタイル
  languages/                   翻訳（.pot・日本語の .po / .mo / JS 用の .json）
eslint.config.mjs              ESLint の規則（画面の JS・テスト・スクリプト。入れなかった規則と理由もここ）
phpcs.xml.dist・composer.json  phpcs の規則と、それを入れる Composer の dev 依存（vendor/ はコミットしない。配布用 ZIP にも入らない）
scripts/                       ビルド（build.mjs）、CI の確認（翻訳の漏れ・Plugin Check の結果の判定）
.github/workflows/ci.yml       CI（lint・E2E・Plugin Check）
.github/workflows/release.yml  リリース（v* のタグで配布用 ZIP を作り、GitHub Releases に置く）
.github/actions/setup-e2e/     CI の E2E の環境の用意（分けて流す各ジョブと見た目の比較で共通）
tests/e2e/                     Playwright による E2E テスト
tests/unit/                    単体テスト（node --test。assets/src/lib の、画面の状態を持たない関数）
tests/compat/                  他プラグインとの互換性チェック（手動実行）
docs/                          機能・キーボード操作・ショートコードの説明、サンプル環境、開発、設計・計画（PLAN.md）、README の画像（images/）
dist/                          配布用 ZIP の出力先（./bin/zip.sh。コミットしない）
```

## リリース

配布用の ZIP（`wp-evo-manager.zip`）は、タグを push すると GitHub Actions（`.github/workflows/release.yml`）が作り、GitHub Releases に置きます。WordPress.org には未登録のため、利用者はこの ZIP を管理画面からアップロードして導入します（[README](../README.md#インストール)）。

1. バージョンを 3 か所で上げる（3 つがそろっていないとリリースは失敗する）
   - `plugin/wp-evo-manager/wp-evo-manager.php` のヘッダーの `Version`
   - 同じファイルの定数 `WPEM_VERSION`（画面の JS・CSS とクイック編集の `quick.js`・`quick.css` の `ver` に使う。上げないと、更新後もブラウザーが古いファイルを使い続けることがある）
   - `plugin/wp-evo-manager/readme.txt` の `Stable tag`

   あわせて、`readme.txt` の `== Changelog ==` に新しい版の項目を足す
2. main にマージしたあと、`v` を付けたタグを push する（例: `git tag v0.1.0 && git push origin v0.1.0`）
3. ワークフローが次を行い、リリースを作る
   - ビルド済みの `assets/build/app.js` がソースと合っていること、タグとヘッダーの `Version`・`WPEM_VERSION`・`Stable tag` が一致することを確かめる
   - `./bin/zip.sh` で ZIP を作り、中身（`wp-evo-manager/wp-evo-manager.php`・`assets/build/app.js`・翻訳の `.mo`）を確かめる
   - リリースを作り、ZIP を添付する（リリースノートはマージされたプルリクエストから自動で作る）。1.0 より前の版（`v0.x`）と、`-beta` などの付いたタグ（例: `v1.0.0-beta.1`）はプレリリースにする

手元で ZIP を作るには `npm run zip`（出力は `dist/wp-evo-manager.zip`）。リリースを作らずにワークフローを試すときは、Actions の画面か `gh workflow run release.yml --ref <ブランチ> -f dry_run=true` で手動実行します（ZIP は成果物 `wp-evo-manager-zip` として残ります）。`release.yml` や `bin/zip.sh` を変えるプルリクエストでも、同じ確認が自動で走ります（リリースは作りません）。

プラグイン名・スラッグの「WP」は WordPress.org では使えないため、公式ディレクトリに登録する前に改名が必要です（[WordPress.org 向けの確認](#wordpressorg-向けの確認)）。

設計と判断の記録は [PLAN.md](PLAN.md) を参照してください。
