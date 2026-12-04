# 設計の全体像

コードの置き場所と、機能を足すときに触る場所をまとめます。なぜそうしたか（判断の理由）は [PLAN.md](PLAN.md) の各章に書いてあり、ここには写しません。ファイルごとの役目の一覧は [開発](development.md#ディレクトリ構成)、パスは `plugin/wp-evo-manager/` からの相対です。

## 全体の構成

```
ブラウザ                                              サーバー（WordPress）
┌──────────────────────────────┐   window.wpemBoot   ┌─────────────────────────────────────┐
│ シェル index.jsx              │ ◀──────────────────  │ Admin_Page（管理画面ページ・起動データ） │
│  上部メニュー・ツリー・右ペイン   │                     ├─────────────────────────────────────┤
│   └ screens/Router.jsx        │                     │ コアの REST（/wp/v2/*）               │
│      └ 各画面（screens/*）      │ ── lib/api.js ────▶ │ 当プラグインの REST（/wpem/v1/*）     │
│         └ components/*・lib/* │   wp.apiFetch       │   class-rest-*・機能のクラス           │
└──────────────────────────────┘                     ├─────────────────────────────────────┤
                                                     │ 機能のクラス（公開ページ・保存・予定のフック）│
                                                     └─────────────────────────────────────┘
```

- 画面は WordPress の管理画面ページ（`admin.php?page=wp-evo-manager`）として描画し、データは WordPress のものをそのまま使います。読み書きはできるだけコアの REST、足りないところだけ `/wpem/v1`（判断は PLAN.md の 2 章「方針」）。

### PHP の層

| 層 | ファイル | 役目 |
|---|---|---|
| 起動 | `wp-evo-manager.php` | クラスを読み込み、`plugins_loaded` で各クラスの `init()` を順に呼ぶ。`Mode::is_disabled()`（`WPEM_DISABLE`）なら `Mode` 以外は動かさない。有効化・無効化は `Network`（マルチサイトでサイトごとに行う） |
| 表示の切り替え | `includes/class-mode.php` | Evo 管理画面と標準の管理画面の切り替え、標準の画面からの振り替え、iframe の中での表示（`Mode::embed_context()`） |
| 画面の入り口 | `includes/class-admin-page.php` | 管理画面ページの登録、JS・CSS の読み込み、起動データ（`boot_data()` → `window.wpemBoot`。サイト・ユーザーの権限・投稿タイプ・分類・管理メニューなど）、起動の見張り |
| REST | `includes/class-rest-*.php`・機能のクラス | `/wpem/v1` のルート。名前空間と共通のエラーは `includes/class-rest-util.php`（`Rest_Util::NS`）。置き場所の基準は下の「REST の置き場所」 |
| 機能 | `includes/class-<機能>.php` | 機能ごとのデータ・フック（公開ページのサイトの停止・リンクだけのページ・メニュー、保存のときの操作の記録、WP-Cron の公開終了など）と、その機能の REST |
| 片付け | `uninstall.php` | アンインストールでオプション・予定・テーブル・ユーザーメタを消す（プラグイン本体は読み込まれないので、名前は定数を持つクラスのファイルだけを読んで取る） |

各クラスはフックを `init()` で付けます（REST だけのクラスも `init()` で `rest_api_init` に登録する）。ブートストラップは `init()` を並べるだけにし、`add_action` を直接書きません。

### 画面の層（`assets/src/`）

| 置き場所 | 役目 |
|---|---|
| `index.jsx` | シェル: 上部メニュー・ツリー・右ペインの枠、ハッシュでの画面の切り替え、未保存の確認、通知・確認ダイアログ、ツリーとの連絡（`treeBus`）。これらを `AppContext` で配る |
| `screens/` | 右ペインの画面（1 つのルートに 1 つ）。`screens/Router.jsx` がハッシュ（`#/resource/12` など。一覧は先頭のコメント）から選ぶ。`resource-edit/` は編集画面（`ResourceEdit.jsx`）の状態を役目ごとに分けたフック（`use-resource-<名前>.js`。ツリーの `components/tree/` と同じ分け方で、画面の隣に置く）: 読み込みと画面の値（`use-resource-load.js`）・未保存の状態（`use-resource-dirty.js`）・編集ロックとのやり取り（`use-resource-lock.js`。ロックそのものは `lib/edit-lock.js`）・外からの操作への追従（`use-resource-external-changes.js`）・親ページの表示名（`use-resource-parent-title.js`）・保存（`use-resource-save.js`。保存中か・「保存後の動作」も持つ）。画面に残るのは、タブなどの表示の状態・保存を使わない操作（複製・ゴミ箱・復元・ツリーから選ぶ）・描画。状態を持たない計算は `lib/resource-<名前>.js`（単体テスト付き。REST の応答 → 画面の値は `resource-form.js`、画面の値 → 保存で送る本体は `resource-payload.js`、外からの操作で合わせる項目は `resource-external.js`、編集ロックの状態から書き込みを止めるか・断った理由は `resource-lock.js`、保存の結果の反映のしかた・保存のあとの行き先は `resource-save.js`） |
| `components/` | 画面をまたいで使う部品。`ui.jsx` は小さな共通部品（`Button`・`Field`・`Modal`・`EmptyState` など）、ほかはツリー・上部メニュー・本文エディタ・カスタムフィールドなどの大きな部品。`dashboard/` はホームのカード、`tree/` はツリー（`Tree.jsx`）の状態を役目ごとに分けたフック（`use-tree-<名前>.js`）: 枝の読み込みと開閉（`use-tree-branches.js`。ほかのフックの土台で、右ペインからの要求 `treeBus` もここで受ける）・検索（`use-tree-search.js`）・ドラッグ＆ドロップ（`use-tree-dnd.js`）・選択と一括操作（`use-tree-selection.js`）・キーボード操作とフォーカス（`use-tree-keyboard.js`）。それぞれの状態を持たない計算は `lib/tree-<名前>.js`（単体テスト付き）、読み込み済みの枝をたどる関数は `lib/tree-cache.js`。`Tree.jsx` は、右クリックメニューと操作・値を選ぶモード・描画を持ち、フックをつなぐ |
| `lib/` | 状態を持たない処理とフック。REST（`api.js`）・ブラウザへの保存（`storage.js`）・アプリの状態（`app-context.js`）・コンテンツの操作（`content-actions.js`）・共通のフック（`hooks.js`）・キー操作（`keys.js`）・編集ロック（`edit-lock.js`）など。各ファイルの先頭のコメントに役目を書いている |

CSS は `assets/css/app.css`（シェルと画面共通の部品。先頭に目次）と `assets/css/screens.css`（画面ごと）。公開ページのクイック編集は `assets/js/quick.js`・`assets/css/quick.css`（ビルドしない）。

### データの流れ

1. `Admin_Page::enqueue()` が起動データを `window.wpemBoot` に書き、`assets/build/app.js` を読み込む
2. `lib/api.js` の `boot` が起動データ。権限による表示の出し分け（`boot.user.caps`）、投稿タイプの REST のパス（`typePath()`）などはここから読む。最終的な権限の判断は REST に任せる
3. シェル（`index.jsx`）がハッシュを `parseHash()` で読み、`Router` が画面を選ぶ
4. 画面は `lib/api.js` の `api()`・`apiList()`・`qs()` で REST を呼ぶ（中身は WordPress 同梱の `wp.apiFetch`。ノンスと URL はそちらに任せる）。コアの投稿・分類は `typePath()`・`taxPath()` で `/wp/v2/...`、当プラグインのものは `/wpem/v1/...`
5. 保存した結果をほかの画面へ伝えるのは `app.refreshTree()`（ツリーの読み直し）と `contentChanged()`（`lib/content-actions.js`。開いている編集画面へ「何がどう変わったか」を知らせる）

### 状態の持ち方

| 状態 | 持ち方 |
|---|---|
| アプリ全体（移動・通知・確認・未保存・ツリーとの連絡・開いているコンテンツ） | `useApp()`（`lib/app-context.js`）。移動は `app.navigate(href(...))`、URL だけを変えるのは `app.replaceHash()` |
| 一覧の条件（検索・絞り込み・ページ） | URL に残す: `useHashQuery()`（`lib/hooks.js`） |
| 一覧の取得 | `useList()`（古い応答を捨てる・取り直すときにエラーを消す）。検索欄は `useSearchPaging()` |
| 一覧でない読み込み | `useLoad()`（画面を離れたあとや条件が変わったあとの応答を反映しない） |
| 編集フォームの値と「未保存」 | `useDirtyForm()`（入力で未保存、読み込み・保存で解除。画面を移るときの確認は `app.setDirty` を通る） |
| ほかの画面での変更 | `contentChanged()` で知らせ、受ける画面は `app.treeBus` を見る（編集画面は、未保存がなければ読み直し、あれば変わった項目だけを取り込む） |
| 画面の表示の好み（ツリーの幅・開閉など） | ブラウザに保存: `lib/storage.js` の `storageGet`・`storageSet` |
| サーバーの設定 | オプション。画面は REST（`/wpem/v1/settings` など）で読み書きし、画面に保存しない |

これらのフックを使わずに個別に持っている画面（コンテンツの一覧・編集画面など）の理由は PLAN.md の 6 章。

## REST の置き場所

| 置き場所 | 使うとき | 例 |
|---|---|---|
| `includes/class-rest-<画面や対象>.php`（クラス `Rest_*`） | WordPress のデータ（投稿・リビジョン・ACF の定義など）を画面のために読み書きするだけで、REST のほかにフックを持たない | `class-rest-tree.php`・`class-rest-revisions.php`・`class-rest-fields.php` |
| 機能のクラスの中（`register_routes()`） | 機能が自分のデータ（オプション・投稿タイプ・テーブル）やフック（公開ページ・保存・予定）を持ち、REST はその一部 | `class-activity-log.php`・`class-custom-shortcodes.php`・`class-dashboard.php` |
| コアの REST に項目を足す（`register_rest_field()`） | 既存の投稿の応答・保存に値を足すだけ | `class-unpublish.php`・`class-weblink.php`・`class-tree-menus.php` |

REST で取れないもの（各プラグインが管理画面の読み込みのときだけ登録するフィルターの結果）だけは、admin-ajax を使います（`class-plugin-rows.php` の `wp_ajax_wpem_plugin_rows`。理由は [PLAN 27 章](PLAN.md)）。画面からは `lib/api.js` の `ajax()` で呼びます。

`class-edit-lock.php` は REST だけですが、機能の名前で置いています（WordPress 標準の `_edit_lock` を扱う 1 つの機能のため）。どちらに置いても、`init()` で `rest_api_init` に登録し、各ルートに `permission_callback` を付けます。投稿の ID を受けるルートは、`permission_callback` で `Rest_Util::post_permission()` を使って権限を確かめます（ないものは 404、あるものは投稿ごとの権限。なければ 403）。

## 足すときに触る場所

| 足すもの | 触る場所 | 手本 |
|---|---|---|
| 設定（設定 → Evo 管理画面） | ① 値を使うクラスにオプション名の定数（`OPTION_<役割>`。定数の名前の型は `.claude/rules/php.md`） ② `Rest_System::manager_setting_fields()` の表に 1 項目（`section: 'manager'` と型。型だけで済まない読み書きは、その項目の `read`・`sanitize`（保存する値か `WP_Error`）・`save`。取得と保存のループは触らない） ③ 画面 `screens/Settings.jsx` の `SECTIONS.manager` ④ `uninstall.php` の消す一覧（足し忘れは `multisite.spec.mjs` のアンインストールのテストが見つける） ⑤ 文字列の翻訳 ⑥ docs/features.md ⑦ E2E（`saveSettings()` で変えて、終わったら戻す） | 並び順の値（`Rest_Tree::OPTION_SPARSE`・`wpem_sparse_order`。E2E は `tree.spec.mjs`） |
| REST のルート | 上の「REST の置き場所」でクラスを決め、`register_routes()` に `register_rest_route( self::NS, ... )`（`permission_callback` 必須）。新しいクラスなら `init()` を持たせ、`wp-evo-manager.php` に `require_once` と `init()` の呼び出しを足す。画面からは `api('/wpem/v1/...')` | `class-rest-revisions.php`（小さい REST だけのクラス） |
| 画面（右ペイン） | `screens/<名前>.jsx`、`screens/Router.jsx` の `case` と先頭のルートの一覧、入り口（`components/TopMenu.jsx` のメニューなど）。スタイルは `assets/css/screens.css` の画面ごとの節。`npm run build` | `screens/Log.jsx` |
| ホームのカード（サイトのコードから） | 当プラグインのコードは変えない。`wpem_dashboard_setup` で `wpem_register_dashboard_widget()`（[ホームのカード](dashboard.md)） | `dev/mu-plugins/wpem-dev-dashboard.php` |
| ホームのカード（組み込み・サーバーでデータを作る） | `Dashboard_Cards::register()` に登録と `callback`。表示は型ごとの共通の表示（`components/dashboard/renderers.jsx`）に任せる | いつものフォルダ（`Dashboard_Cards::usual_folders()`） |
| ホームのカード（組み込み・画面の側で表示する） | `Dashboard::register_builtin()` に `client` を付けて登録、`screens/Dashboard.jsx` の `BUILTIN` に表示、データは `GET /wpem/v1/dashboard`（`Rest_System::dashboard()`） | 予定（`schedule`） |
| ブラウザに保存する値 | キーは `wpem.` で始め、`lib/storage.js` の先頭の一覧に足す。読み書きは `storageGet`・`storageSet`（JSON は `storageGetJSON`・`storageSetJSON`）。キーは使う部品の定数にする | ツリーの「自動開閉」（`components/tree/use-tree-branches.js` の `AUTO_COLLAPSE_KEY`） |
| 翻訳の文字列 | 英語で書き、PHP は `__( '...', 'wp-evo-manager' )`、JS は `window.wp.i18n`。`./bin/i18n.sh` → `.po` の未翻訳に日本語 → もう一度 `./bin/i18n.sh`（[開発の「翻訳」](development.md#翻訳)） | — |

どれも、振る舞いを変えたら E2E を足すか直し、機能の説明（docs/features.md など）を同じ PR で直します（[CLAUDE.md](../CLAUDE.md) の「変更するときに必ずすること」）。
