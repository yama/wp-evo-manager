# WP Evo Manager

WordPress の管理画面を、[MODX Evolution 日本版](https://github.com/modxcms-jp/evolution-jp) の操作思想（**左にコンテンツツリー、右に編集・一覧ペイン**）で再設計した管理画面に置き換えるプラグインです（PoC）。

WordPress 本体のコードは変更しません。データの読み書きは WordPress コアの REST API と既存の権限管理をそのまま使うので、プラグインを止めれば標準の管理画面がそのまま使えます。

## できること

| 機能 | 内容 |
| --- | --- |
| コンテンツツリー | 固定ページを親子関係のとおりに表示（子は展開時に読み込み）。投稿は仮想ノード「ブログ」、カスタム投稿タイプは階層型ならツリー、非階層型なら仮想ノード（クリックで一覧、展開で新しい順）。件数が多い階層は一部だけ表示し「さらに表示」「一覧で見る」で続きへ。ノードの開閉はアニメーションし、別のノードを開くとほかの枝は自動で閉じる（MODX 1.3 にならう） |
| 状態の区別 | 公開・下書き（斜体の薄赤）・レビュー待ち（橙）・予約（青＋時計）・公開終了の予定あり（砂時計）・非公開（紫）・ゴミ箱（赤の取り消し線）・パスワード保護（鍵）・フロントページ／投稿ページ（専用アイコン） |
| ドラッグ＆ドロップ | ノードの上端／下端で前後へ並び替え、中央で子にする。見出しへのドロップでルート直下へ。`menu_order` を振り直す |
| 右クリックメニュー | 編集、子ページの一覧、ここに子ページを作成、複製（子を含む複製も）、公開／下書きへ、ゴミ箱へ、復元、完全に削除、サイトで表示、フロントページに設定 |
| ツリーの複数選択と一括操作 | Ctrl（Cmd）+クリックで 1 件ずつ、Shift+クリックで範囲を選択（同じ種類の中だけ。Esc で解除）。スマホなどでは右クリック（長押し）メニューの「選択」で選択モードに入り、タップで切り替える。選択中はツリーの上の帯から、公開・下書きへ・ゴミ箱へ・別の親への移動（移動先はツリーのクリックで選ぶ）をまとめて行える。どれも「元に戻す」付きで、できなかったものは理由を表示する。親と子の両方を選んだ場合、ゴミ箱と移動は親だけが対象 |
| ツリーの操作 | 新規作成（選んでいる種類で作る）、再読み込み、ゴミ箱の表示切替、並び順（並び順・タイトル・日付・ID）、タイトル／ID 検索、幅の変更（ドラッグ）・ツリー欄の表示切替（アニメーション）。移動・ゴミ箱は「元に戻す」付き |
| 編集画面 | MODX 風のタブ（一般／公開設定／分類／カスタムフィールド／リビジョン）。下書きは「公開」「下書き保存」、公開済みは「更新」。親は「ツリーから選択」→ ツリーのクリックで指定。保存 ＋ 保存後の動作（続けて編集・新規作成・一覧へ）、複製、削除、表示／プレビュー、Ctrl+S、未保存の表示と確認。スラッグなど頻繁に変えない項目は畳める |
| 本文 | **リッチテキスト（WordPress 同梱 TinyMCE）と HTML 直接編集（同梱 CodeMirror）を切り替え**。HTML モードは自動整形なしで保存。メディア挿入対応 |
| 本文エディタのスタイル | MODX の `editor_css_path`・`editor_css_selectors` にあたる。リッチテキストの本文に、テーマのエディタ用スタイル（`add_editor_style()`）を当てる（既定）。「設定 → Evo 管理画面」で、追加のスタイルシート（1 行に 1 つ。このサイトの URL だけ。`/wp-content/…` のパスや `{theme}/editor.css` の形も可）、テーマのスタイルの扱い（テーマ + 追加／追加だけ／なし）、スタイルの選択肢（`ラベル=クラス`。ツールバーの「スタイル」に並び、選択した文字を `<span class>` で囲む。`ラベル=タグ.クラス` はその要素にクラスを付ける）を設定できる |
| 公開終了日時 | MODX の公開終了日時（unpub_date）にあたる。編集画面の「公開設定」タブで日時と「公開終了後」（下書きに戻す・非公開にする・ゴミ箱へ移動）を指定すると、その日時に自動で公開を終える（WP-Cron。実行されなかった分は、1 時間ごとの確認と管理画面を開いたときに拾う）。現在より後・公開日時より後の日時だけを受け付ける。予定があるコンテンツは、ツリーに砂時計の印（ツールチップに日時）、編集画面の見出しの下に「○○ に公開終了」、ホームのサイトスケジュールに予約公開と並べて表示 |
| カスタムフィールド | MODX のテンプレート変数にあたる。編集画面の「カスタムフィールド」タブで、ACF（Advanced Custom Fields）のフィールドグループ、登録済みのメタ（`register_post_meta()` で REST に公開されたもの）、標準の「カスタムフィールド」欄と同じ名前と値の行（追加・変更・削除）を編集し、本体と一緒に保存。ACF はテキスト・テキストエリア・数値・メール・URL・セレクト・チェックボックス・ラジオ・ボタングループ・真偽・日付・日時・時刻・色・リッチテキスト（HTML で入力）・画像・ファイルに対応し、タブ・アコーディオンは見出し、メッセージは説明として表示。繰り返しなど未対応の種類は読み取り専用にして標準の編集画面へ案内 |
| 一覧 | 状態の絞り込み・検索・一括操作（公開・下書きへ・ゴミ箱へは「元に戻す」付き）。列名のクリックで並べ替え（日付は新しい順から）と「並び順を戻す」。行のどこをクリックしても編集画面を開く。ページ送りは画面下部に固定し、ページ・並べ替え・検索は URL に残す |
| その他の管理 | ホーム（最近の編集・サイトスケジュール・下書き・件数・システム情報）、メディア、ユーザー、カテゴリー・タグ・カスタムタクソノミー、プラグイン、テーマ、各種設定（一般・投稿・表示・ディスカッション・メディア・パーマリンク） |
| 標準画面との共存 | 専用画面がない機能（コメント、ツール、他プラグインの設定画面など）は上部メニュー「WordPress」から右ペインの iframe で標準画面を表示（管理メニュー・管理バーは隠す） |
| 部品 | MODX のエレメント管理にならい、ショートコード（スニペット相当。提供元ごと）・パターン（同期パターンはチャンク相当）・Contact Form 7 のフォームを一覧。使用箇所の表示と、本文エディタへの挿入。他のプラグイン等の部品は閲覧と挿入のみ |
| 自作のショートコード | 「部品」で HTML の断片をショートコードとして作成・編集・削除（`{属性名}`・`{属性名\|既定値}`・`{content}` を差し込める）。PHP は実行せず、属性の値はエスケープして差し込む。プラグインを外すと本文の `[名前]` はそのまま表示される |
| リビジョン | 編集画面の「リビジョン」タブで一覧・比較（WordPress 標準の比較画面をモーダルで表示）・復元 |
| クイック編集 | MODX の QuickManager にあたる。公開ページの管理バーの「○○を編集」（鉛筆）・「＋ 新規」の子ページ・「Evo 管理画面」の項目から、ページを離れずに右から引き出すパネルで編集。「保存して閉じる」でページを再読み込みして反映。未保存のまま閉じるときは確認 |
| 権限 | WordPress の権限をそのまま使う。使えない画面はメニューに出さず、投稿者・寄稿者は他人の記事・メディアを一覧で見られるが開けない（読むだけ） |
| スマホ幅 | 上部メニューは「メニュー」ボタンで開く縦並び。ツリーは本文に重なる引き出しで、ヘッダーの空いた部分を左右にスワイプしても開閉できる |
| 導入時の案内と自動の逃げ道 | 有効化直後の通知と初回の「はじめに」画面で、困ったときの戻し方を案内。JS が起動しないときは標準画面へ戻るリンクを必ず表示（起動の見張り） |

## すぐに試す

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
- このプラグインと開発用テーマ（Twenty Twenty-Five の子テーマ。`dev/themes/wpem-dev-theme`。エディタ用スタイルの確認用に `editor-style.css` を登録し、設定で足す確認用の `editor-extra.css` を含む）を有効化し、架空の Web 制作会社「みなとウェブワークス」のサンプルサイトを投入（階層のある固定ページと各状態、お知らせ 15 件、階層型 CPT「マニュアル」、非階層型 CPT「製品」とカスタムタクソノミー。CPT は `dev/mu-plugins/` の開発用プラグインで登録）
- ACF を導入済み（`./bin/install-plugins.sh`）なら、`dev/mu-plugins/wpem-dev-acf-fields.php` が固定ページと投稿にサンプルのフィールドグループをコードで登録する（DB には保存しない。固定ページのグループは対応する種類を 1 つずつと、見出し・説明・未対応の種類を含む）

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
4. 利用をやめるときは、プラグイン画面で無効化・削除してください。削除時は当プラグインのオプションとユーザーメタ、公開終了の予定（WP-Cron）だけを消去します（公開終了日時そのものは投稿メタとして残ります。プラグインを止めている間は、公開終了は実行されません）。

## 開発

```sh
npm install
npm run build      # JSX をビルド（plugin/wp-evo-manager/assets/build/app.js。ビルド済みファイルもコミットする）
npm run watch      # 変更を監視してビルド
npm run lint:php   # PHP 構文チェック（Docker）
npx playwright install chromium   # 初回のみ
npm run test:e2e   # E2E テスト（./bin/setup.sh 済みの環境に対して実行）
./bin/wp eval-file /dev-scripts/cleanup-e2e.php   # テストが途中で失敗して残った一時データを削除
./bin/i18n.sh      # 翻訳ファイルを作り直す（下記）
```

### 翻訳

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

E2E テストは、ツリー（表示・状態・D&D・循環の拒否・右クリック操作・検索・自動の折りたたみ・複数選択と一括操作）、編集（HTML の無加工保存・エディタ切替・親の選択・公開設定と分類・保存後の動作・未保存の確認）、本文エディタのスタイル（テーマのスタイル・追加のスタイルシート・外部 URL の拒否・スタイルの選択肢）、操作の流れ（公開ボタン・元に戻す・一覧の並べ替えとページ送り）、標準画面との共存（振り替え・切替と復帰・iframe・入れ子防止）、権限（編集者・投稿者・寄稿者）、部品と自作のショートコード（展開とエスケープ）、リビジョン、公開終了日時（設定・検証・解除・実行・取りこぼしへの備え）、クイック編集、デザイン（固定見出し・フォーカス・スマホ幅）、はじめに画面と起動の見張り、各管理画面の表示と代表操作を確認します。

### WordPress.org 向けの確認

公式の [Plugin Check](https://wordpress.org/plugins/plugin-check/) で確認しています。

```sh
./bin/wp plugin install plugin-check --activate
./bin/wp plugin check wp-evo-manager
```

エラーはありません。残っている警告は、プラグイン名・スラッグの「WP」（公式ディレクトリでは使えないため、公開前に改名が必要）、配布物の CREDITS.md、件数を絞って使っている `post__not_in` / `exclude`、同梱の翻訳を読み込む `load_plugin_textdomain()` です。

### CI

プルリクエストと main への push で、GitHub Actions（`.github/workflows/ci.yml`）が次の 3 つを実行します。同じプルリクエストに新しいコミットを積むと、古い実行は止まります。

| ジョブ | 確かめること |
|---|---|
| lint | PHP の構文（`npm run lint:php`）、ビルド済みの `assets/build/app.js` がソースと合っていること（`npm run build` で差分が出ない）、日本語の翻訳に漏れがないこと（`node scripts/check-translations.mjs`。未翻訳・fuzzy・`.pot` との食い違いを検出。訳さないプラグインのヘッダー 3 つは除く） |
| e2e | `./bin/setup.sh` と `./bin/install-plugins.sh`（主要プラグイン 13 個）で作った環境に対する E2E テスト。CI では失敗したテストを 1 回だけやり直す |
| plugin-check | Plugin Check。エラーがあれば失敗（警告は Summary に一覧を出すだけ。`scripts/plugin-check-report.mjs`） |

失敗したときは、実行結果のページ（Summary）の下にある成果物（Artifacts）を見ます。

- `e2e-report`: E2E テストが失敗したときだけ残る。`playwright-report/index.html` をブラウザで開くと、失敗したテストの手順・スクリーンショット・トレースを確認できる（トレースは `npx playwright show-trace test-results/…/trace.zip` でも開ける）
- `visual-report`: 見た目の比較が一致しなかったときだけ残る。`playwright-report-visual/index.html` で、基準・実際・差分の画像を見比べられる

見た目の比較（`tests/e2e/visual.spec.mjs`）は、CI ではほかのテストと分けて実行し、**一致しなくてもジョブを失敗にしません**（Summary と警告に結果を出します）。基準画像は開発環境で作ったもので、フォントの描画やサンプルデータの ID が違うだけでも差が出るためです。見た目を変えた覚えがないのに一致しないときは、手元で `npx playwright test tests/e2e/visual.spec.mjs` を実行して確かめてください。フォントは、基準画像を作った環境と同じ組み合わせ（`npx playwright install --with-deps chromium` が入れるものと DejaVu）にそろえています。CI の環境で基準画像を作り直したいときは、Actions の画面から CI を手動で実行し（`update_snapshots` にチェック）、成果物 `visual-snapshots` を取り出します。

### ディレクトリ構成

```
compose.yml                    WordPress + MySQL + WP-CLI
bin/                           setup.sh / reset.sh / wp / i18n.sh / install-plugins.sh
dev/                           開発用 mu-plugin（サンプル CPT・ACF のサンプル項目）、開発用テーマ、サンプルデータ
plugin/wp-evo-manager/         プラグイン本体（このディレクトリを wp-content/plugins に配置）
  wp-evo-manager.php           エントリーポイント
  includes/class-mode.php      表示モード（Evo/標準）、標準画面からの振り替え、復帰手段
  includes/class-admin-page.php 管理画面ページ、アセット、起動データ
  includes/class-rest-tree.php ツリー API（子の取得・移動・複製・復元・検索）
  includes/class-rest-system.php ダッシュボード・設定・テーマ・はじめに API
  includes/class-rest-revisions.php リビジョンの一覧・復元 API
  includes/class-rest-elements.php 部品（ショートコード・パターン・フォーム）の一覧と使用箇所 API
  includes/class-rest-fields.php カスタムフィールド（ACF・登録済みのメタ・名前と値の行）の取得・保存 API
  includes/class-custom-shortcodes.php 自作のショートコード（HTML の断片）の登録・展開・API
  includes/class-unpublish.php 公開終了日時（投稿メタ・REST の項目・WP-Cron の予定と実行）
  includes/class-editor-styles.php 本文エディタ（TinyMCE）に当てるスタイルシートと、スタイルの選択肢
  includes/class-quick-edit.php 公開ページからのクイック編集（管理バーの項目・パネル）
  includes/class-welcome.php   有効化直後の通知、初回の「はじめに」
  assets/src/                  画面（React / wp.element、JSX）。lib/ に共通処理（API・画面幅・クイック編集の連携など）
  assets/js/quick.js           公開ページ側のクイック編集（ビルド不要の JS）
  assets/css/                  スタイル
  languages/                   翻訳（.pot・日本語の .po / .mo / JS 用の .json）
scripts/                       ビルド（build.mjs）、CI の確認（翻訳の漏れ・Plugin Check の結果の判定）
.github/workflows/ci.yml       CI（lint・E2E・Plugin Check）
tests/e2e/                     Playwright による E2E テスト
tests/compat/                  他プラグインとの互換性チェック（手動実行）
docs/                          設計・計画
```

設計と判断の記録は [docs/PLAN.md](docs/PLAN.md) を参照してください。

## ライセンス

GPL-2.0-or-later。MODX Evolution 日本版（GPL v2）から取り入れた部分は [CREDITS.md](plugin/wp-evo-manager/CREDITS.md) に記載しています。
