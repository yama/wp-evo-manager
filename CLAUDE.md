# WP Evo Manager

WordPress の管理画面を、MODX Evolution のようなツリー中心の画面（Evo 管理画面）に置き換えるプラグイン。データは WordPress のものをそのまま使い、保存も WordPress の仕組み（権限・REST API・各プラグインの保存処理）で行う。公開サイトの表示や、ほかのプラグインの有効・無効には手を加えない。

<!-- このファイルは毎回の会話に読み込まれる。200 行以下に保ち、手順の詳細は docs/ に書いてリンクする（公式: https://code.claude.com/docs/ja/memory）。
     特定のファイルにだけ関係する決まりは .claude/rules/ に paths 付きで置く。 -->

## 対象のバージョン

- WordPress 7.0 以上・PHP 8.3 以上（どちらもセキュリティサポートが続いているもの。2026-12 に決めた）。これより古いバージョンのための互換の処理は書かない。
- 対象の見直しは、WordPress の新しいブランチ（7.2 など）が出たときと、PHP のブランチのサポートが終わるとき（毎年 12 月 31 日）に行う。

## 言葉

- ユーザーへの返事・コミットメッセージ・PR の本文・docs は日本語で書く。コードの識別子は英語のまま。
- 画面の文字列は英語で書き、日本語は翻訳（`plugin/wp-evo-manager/languages/wp-evo-manager-ja.po`）として持つ。英語の用語の対応は docs/development.md の「翻訳」の表に従う。
- 画面の用語: ホームに並ぶ箱は「カード」と呼ぶ（「部品」は Elements の訳語なので使わない）。WordPress の標準の画面は「標準の管理画面」。

## コマンド

- ビルド: `npm run build`（`plugin/wp-evo-manager/assets/build/app.js` を作る。ビルド済みのファイルもコミットする。CI の lint がソースとの一致を確かめる）
- 画面の JS の規約（未定義・使わない変数、フックの決まりと依存の配列、JSX の基本）: `npm run lint:js`（`eslint.config.mjs`）
- PHP の構文: `npm run lint:php`、規約（エスケープ・prepare・テキストドメイン・接頭辞・PHP の互換）: `npm run lint:phpcs`（`phpcs.xml.dist`）
- 翻訳: `./bin/i18n.sh` → `node scripts/check-translations.mjs`（未翻訳・fuzzy・.pot との食い違いがないこと）
- 単体テスト: `npm run test:unit`（`tests/unit/`。node だけで動く。`assets/src/lib` の、画面の状態を持たない関数を確かめる）
- E2E: `npx playwright test tests/e2e/<変更に関係するファイル>.spec.mjs`（全体は CI に任せる）
- WP-CLI: `./bin/wp ...`（`compose.yml` の環境に対して動く）

## 開発環境（Docker）

- 80 番（<http://localhost/>）はユーザーと共有の環境で、リポジトリの元のディレクトリ（main）をマウントしている。**80 番の環境を止めない・作り直さない・テストを流さない**。PR をマージしたら、元のディレクトリを `git pull --ff-only` で main に合わせる。
- 自分の環境は、`COMPOSE_PROJECT_NAME=wpem-<作業名>` と `WP_PORT=<80 以外の空いている番号>` を**両方**指定して `./bin/setup.sh` で作る。片方だけだと、共有の環境のコンテナやデータベースを書き換える（`compose.yml` のプロジェクト名が固定のため）。
- 終わったら、同じ 2 つの変数を付けて `docker compose down -v` で消す。
- 手元の E2E が `net::ERR_NETWORK_CHANGED` や `openManager` の `.wpem-shell` が見つからないで落ちるのは、ほかの作業の Docker ネットワークの作成・削除による。流し直し、テストの待ち時間をいじって「直さない」。

## 変更するときに必ずすること

- 画面の JS（`assets/src/**`）を変えたら `npm run build` し、`assets/build/app.js` も一緒にコミットする。
- 画面や PHP の文字列を足したり変えたりしたら、`./bin/i18n.sh` → `.po` の未翻訳に日本語を書く → もう一度 `./bin/i18n.sh`。
- 機能を足したり変えたりしたら、docs/features.md と、関係する docs（docs/dashboard.md・docs/keyboard.md など）を同じ PR で更新する。設計の判断は docs/PLAN.md に章を足して残す。
- 振る舞いを変えたら、tests/e2e に、その振る舞いを確かめるテストを足すか直す。
- 見た目の比較の基準画像（`tests/e2e/visual.spec.mjs-snapshots/`）は手元で作り直さない。CI を `update_snapshots` 付きで流して作り直す（手順は `tests/e2e/visual.spec.mjs` の先頭のコメント）。

## プログラミングの原則

どれも「迷ったときにどちらを選ぶか」の基準。原則どうしがぶつかったら、読む人にとって分かりやすいほうを選び、理由をコメントか PR に書く。

### SSOT（Single Source of Truth: 正しい情報は 1 か所に）

- 同じ値・同じ決まりを 2 か所に書かない。設定は 1 つのオプション（例: `wpem_dashboard_layout`）に持ち、画面と REST はそこから読む。
- 生成するファイルは手で直さない。`assets/build/app.js` は `assets/src/`、`.pot`・`.mo`・JS 用の `.json` は `./bin/i18n.sh` から作る。日本語の訳の正本は `.po`。
- ブラウザに保存する値のキーは `assets/src/lib/storage.js` の一覧に足す。E2E の時間の表は `tests/e2e/shard-durations.json` だけが正本（`scripts/e2e-shard.mjs --update` で作る）。
- docs も、1 つの事柄の説明は 1 つのファイルに書き、ほかからはリンクする。このファイルにも docs の中身を写さない。

### DRY（Don't Repeat Yourself: 同じことを繰り返さない）

- 書く前に、すでにある関数を探す。画面の JS は `lib/api.js`（`api`・`qs`・`typePath`）、`lib/storage.js`、`lib/app-context.js`（`href`・`useApp`）、`components/ui.jsx` の部品。E2E は `tests/e2e/helpers.mjs`（`openManager`・`createPage`・`unique`・`wpPhp`・`asRole` など）。
- 同じ処理が 3 か所目に出てきたら、1 つにまとめる。2 か所までなら、無理に共通化しない（似ているだけのものをまとめると、片方の変更がもう片方を壊す）。
- 場当たりの修正が同じ箇所に重なってきたら、関係する PR がマージされた区切りで、振る舞いを変えない整理の PR を挟む。

### KISS（Keep It Simple, Stupid: 単純に保つ）

- いちばん小さい変更で直す。依頼にない書き換え・整形・名前の変更を混ぜない。
- WordPress がすでに持つ仕組みを使う: 権限は `current_user_can()`、SQL は `$wpdb->prepare()`、一時的なキャッシュは transient、翻訳は `__()`・`wp.i18n`。
- 1 つの関数・コンポーネントには 1 つの役目。条件分岐が入れ子になってきたら、早めに return するか関数に分ける。

### YAGNI（You Aren't Gonna Need It: 今いらないものは作らない）

- 頼まれていない設定項目・フック・オプション・抽象化を足さない。「あとで使うかも」の引数や分岐を残さない。
- 新しい機能は、まず既定でオフ、または今の動きを変えない形で入れる。保存済みのデータを書き換える変更は、ユーザーの確認を待つ。
- 使われなくなったコード・翻訳・CSS は、その PR で消す。

### PIE（Program Intently and Expressively: 意図をはっきり、表現豊かに書く）

- 名前で意図が分かるようにする（`autoCollapse`・`openBranches` のように、何をするか・何を表すかを名前にする）。
- 数値や決まった文字列は、名前を付けた定数にする（例: `Activity_Log::KEEP_DAYS`・`KEEP_ROWS`、画面の `AUTO_COLLAPSE_KEY`）。
- コメントには「なぜそうするか」を日本語で書く。「何をしているか」はコードで分かるように書く。
- テストの名前は、確かめる振る舞いを文で書く（例:「『自動開閉』をオフにすると、ほかの枝を閉じない」）。

## セキュリティ（WordPress）

- REST の各ルートで権限を確かめる（`permission_callback`）。投稿ごとの権限は `current_user_can( 'edit_post', $id )`。
- SQL の値はすべて `$wpdb->prepare()` で渡し、テーブル名は `%i`。
- 入力は sanitize、出力は escape。画面（React）は文字をエスケープして出すので、HTML を出すのは `wp_kses_post` を通したものだけ。
- 管理者向けの情報でも、サーバーの絶対パスや、ほかのユーザーのデータを出さない。

## PR とレビュー

- 作業は origin/main から切ったブランチで行い、main に直接 push しない。コミットは `feat:`・`fix:`・`docs:`・`test:`・`chore:` などの接頭辞と、日本語の要約で書く。
- PR を作ったら `@codex review` を頼む。PR の中のコードが変わったら頼み直す（main の取り込みやテストだけの変更では頼み直さない）。
- マージの条件: Codex の指摘がない、必須のチェック（`lint（PHP 構文・ビルド・翻訳）`・`Plugin Check`・`e2e（Playwright）`）が通る、レビューのスレッドがすべて解決済み。
- CodeRabbit は使えるときに使う。無料枠の上限で `skipping` のときは、長く待たずに、Codex と CI の結果で判断してよい（レビューされていないことは PR に書いておく）。
- レビューの指摘を直したら、そのスレッドに「直したコミットと直し方」を返信して解決済みにする。直さないものは理由を返信する。

## 詳しい説明

- 設計の全体像（層・データの流れ・足すときに触る場所）: [docs/architecture.md](docs/architecture.md)
- 開発の手順・翻訳・CI・E2E の分け方: [docs/development.md](docs/development.md)
- サンプル環境で試す: [docs/demo.md](docs/demo.md)
- 機能の一覧: [docs/features.md](docs/features.md)
- 設計の判断の記録: [docs/PLAN.md](docs/PLAN.md)
- ホームのカードの登録: [docs/dashboard.md](docs/dashboard.md)
