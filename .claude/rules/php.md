---
paths:
  - "plugin/**/*.php"
  - "dev/**/*.php"
---

# PHP（プラグイン本体・開発用のスクリプト）

- ファイルの先頭は `namespace WpEvoManager;` と `defined( 'ABSPATH' ) || exit;`。クラスは `includes/class-<名前>.php` に 1 つ。
- ファイルとクラスの先頭の docblock に、何を受け持つかと、持つデータ（オプション名・メタのキー・テーブル）を日本語で書く。
- 文字列は `__( 'English text', 'wp-evo-manager' )`。テキストドメインは必ず書く（抽出が読み取るため）。値を差し込むなら `sprintf` と、直前に `/* translators: ... */`。
- SQL の値はすべて `$wpdb->prepare()`、テーブル名は `%i`。当プラグインのテーブルを直接読み書きするときだけ、その行に理由を書いて phpcs の検査を外す（`// phpcs:ignore <規則> -- <理由>`）。理由のない ignore は書かない。
- REST のルートは `permission_callback` で権限を確かめる。投稿ごとの権限は `current_user_can( 'edit_post', $id )`、作成は投稿タイプの `cap->create_posts`。
- マルチサイトでも動くようにする（サイトをまたぐ情報はネットワークの管理者だけに見せる）。
- 変えたら `npm run lint:php`。文字列を変えたら `./bin/i18n.sh`。
- フックは各クラスの `init()` で付ける（REST のルートも `init()` で `rest_api_init` に）。REST・設定を足すときに触る場所と、REST をどのクラスに置くかは docs/architecture.md。
