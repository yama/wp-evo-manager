# ホームのカード（ダッシュボードの部品）

Evo 管理画面のホームには、上から順に、ショートカット・お知らせのバナー・カードのグリッドが並びます。カードは、サイトのコード（mu-plugin・テーマの `functions.php`・別のプラグイン）から足せます。問い合わせの件数・閲覧数・人気の記事・「いつもと違う点」など、サイトごとに見たいものを並べるための仕組みです。

組み込みのカード（最近編集したコンテンツ・自分が最近編集したもの・サイトスケジュール・下書きとレビュー待ち・いつものフォルダ・コンテンツの件数・システム情報・エラーの記録）も、同じ仕組みに登録しています（中身は下の「組み込みのカード」）。

## 登録のしかた

`wpem_dashboard_setup` アクションの中で `wpem_register_dashboard_widget()` を呼びます。アクションは Evo 管理画面がカードの一覧を求めたときにだけ実行されるので、当プラグインが止まっていても、サイトのコードはエラーになりません。

```php
<?php
// wp-content/mu-plugins/my-site-dashboard.php
add_action( 'wpem_dashboard_setup', function () {
	wpem_register_dashboard_widget( 'my-site-inquiries', array(
		'title'      => '問い合わせ',
		'note'       => '管理者だけ・この 30 日',
		'icon'       => 'email',
		'capability' => 'manage_options',
		'column'     => 'side',
		'cache'      => HOUR_IN_SECONDS,
		'callback'   => function () {
			$count = (int) get_option( 'my_site_inquiries_30d', 0 ); // 1 日 1 回の集計の結果
			if ( ! $count ) {
				return null; // 何もなければカードを出さない
			}
			return array(
				'kpis' => array(
					array( 'label' => '問い合わせ', 'value' => $count, 'unit' => '件', 'state' => $count > 100 ? 'warn' : 'ok' ),
				),
			);
		},
	) );
} );
```

開発環境のサンプルは [`dev/mu-plugins/wpem-dev-dashboard.php`](../dev/mu-plugins/wpem-dev-dashboard.php) です。

### 引数

| 引数 | 既定 | 内容 |
| --- | --- | --- |
| `title` | （空） | 見出し |
| `note` | （空） | 見出しの右に出す注記（「管理者だけ・この 30 日」など、範囲や対象） |
| `icon` | （なし） | 見出しのアイコン（[Dashicons](https://developer.wordpress.org/resource/dashicons/) の名前。`dashicons-` は付けない） |
| `capability` | `edit_posts` | 見せるユーザーの権限。文字列なら `current_user_can()` で確かめる。関数（クロージャー・`array( $obj, 'method' )`）なら、`true` を返したユーザーにだけ見せる |
| `column` | `main` | 置く列。`main`（左）・`side`（右）・`wide`（2 列ぶんの幅） |
| `priority` | `100` | 並び（小さいほど上）。組み込みのカードは 10〜65。管理者が設定画面で並びを保存したあとは、その並びが先に立つ（下の「設定画面での表示・非表示と並び」） |
| `cache` | `0` | データを持っておく秒数（transient）。`0` なら毎回 `callback` を呼ぶ |
| `per_user` | `false` | キャッシュをユーザーごとに分けるか（中身がユーザーによって変わるときに `true`） |
| `callback` | （必須） | データを返す関数（下の「返すデータ」） |

- ID は英小文字・数字・`-`・`_` だけ。ほかのプラグインと重ならない接頭辞を付けてください。同じ ID を登録し直すと置き換えます。
- 組み込みのカードを出さないときは、同じアクションの中で `wpem_unregister_dashboard_widget( 'system' )` のように取り消します（ID は `recent`・`my-recent`・`schedule`・`drafts`・`usual-folders`・`counts`・`system`・`error-log`）。
- 元のデータが変わったときにキャッシュを消すには `wpem_flush_dashboard_widget_cache( 'my-site-inquiries' )`。すべてのユーザー・すべての表示の言語の分を消します（WP-Cron の集計のあとなど、だれの要求の中から呼んでもよい）。`per_user` のカードで 1 人の分だけを消すときは、第 2 引数にユーザーの ID を渡します。

## 返すデータ

`callback` は、型の名前をキーにした配列を返します。キーを複数書くと、書いた順に縦に並べます。`null`・空の配列・中身のない型だけを返したときは、カードを出しません。

| 型 | 形 | 表示 |
| --- | --- | --- |
| `kpis` | `[ { label, value, unit, state, href } ]` | 大きな数字。`state`（`ok`・`warn`・`ng`）で色の印と枠の色が付く |
| `bars` | `[ { label, value, href } ]` | 棒の一覧。いちばん大きい値を幅いっぱいにする（`value` は数） |
| `table` | `{ columns: [ 見出し ], rows: [ [ セル ] ] }` | 表。セルは文字・数か `{ text, href, state }`。数だけの列は右に寄せる |
| `list` | `[ { title, href, meta, badge, state } ]` | 項目の一覧。`badge` は `state` の色のバッジ、`meta` は右に小さく出す補足 |
| `html` | 文字列 | HTML の断片。`wp_kses_post()` を通す（投稿の本文と同じタグだけが残る。`script` などは消える） |
| `blocks` | `[ { 型: 中身, title: 小見出し } ]` | 上の型をいくつか縦に並べる。同じ型を 2 回使うときや、まとまりに小見出しを付けるときに使う |

```php
return array(
	'blocks' => array(
		array( 'kpis' => array( array( 'label' => '閲覧数', 'value' => 12345 ), array( 'label' => 'エラー', 'value' => 3, 'state' => 'ng' ) ) ),
		array( 'title' => '人気の記事', 'bars' => array( array( 'label' => '会社概要', 'value' => 640, 'href' => home_url( '/company/' ) ) ) ),
		array( 'title' => '流入元', 'table' => array( 'columns' => array( '参照元', '件数' ), 'rows' => array( array( 'google', 820 ), array( 'yahoo', 120 ) ) ) ),
	),
);
```

- 文字はタグを除いて表示します（`html` を除く）。数は桁区切りで表示します。
- `href` は `http`・`https` の URL か、Evo 管理画面の中の移動（`#/resource/12`・`#/list/page` など）。ほかの形（`javascript:` など）は捨てます。Evo 管理画面の中の移動はそのタブで、ほかは新しいタブで開きます。
- 1 つの型に入れる行は 100 件まで（超えた分は捨てます）。

## 権限・キャッシュ・失敗したとき

- カードの一覧（`GET /wpem/v1/dashboard/widgets`）には、いまのユーザーに見せるカードの見出しなどだけが入ります。データは画面がカードごとに `GET /wpem/v1/dashboard/widgets/{id}` で並行して読むので、重いカードがあっても、ほかのカードは先に出ます。データの要求でも権限を確かめます（見せないカードは 403）。
- 重い集計（アクセスログなど）は、WP-Cron で 1 日 1 回集計してオプションに入れておき、`callback` ではその結果を読むだけにしてください。そのうえで `cache` を指定すると、画面を開くたびに `callback` を呼びません。キャッシュは表示の言語ごとに分けます。
- `callback` が例外（`Throwable`）を投げたときは、そのカードにだけ「このカードを読み込めませんでした。」と出し、ほかのカードは表示します（管理者には例外のメッセージも見せます）。失敗はキャッシュしません。

## 組み込みのカード

| ID | 見出し | 列・priority | 見せる相手 | 中身 |
| --- | --- | --- | --- | --- |
| `recent` | 最近編集したコンテンツ | 2 列ぶん・10 | `edit_posts` | だれかが最近編集したもの |
| `my-recent` | 自分が最近編集したもの | 左・20 | `edit_posts` | 操作の記録から、自分が最近編集したもの |
| `schedule` | サイトスケジュール | 右・30 | `edit_posts` | 予約公開・公開終了の予定 |
| `drafts` | 下書き・レビュー待ち | 左・40 | `edit_posts` | 自分の下書きとレビュー待ち |
| `usual-folders` | いつものフォルダ | 左・45 | `edit_posts` | 下の「いつものフォルダ」 |
| `counts` | コンテンツ | 右・50 | `edit_posts` | 種類ごとの件数 |
| `system` | システム情報 | 左・60 | `edit_posts` | WordPress・PHP の版など |
| `error-log` | エラーの記録 | 右・65 | `manage_options`（マルチサイトでは `manage_network_options`） | 下の「エラーの記録」 |

`usual-folders` と `error-log` は、サイトのコードのカードと同じく `callback` でデータを作り（`includes/class-dashboard-cards.php`）、表（`table`）の型で返します。

### いつものフォルダ

ログイン中のユーザーが、この 90 日に作成・編集・公開したコンテンツ（操作の記録 `wpem_log` の `created`・`updated`・`published`）を、（種類, 親）ごとに数えて多い順に 6 件出します。親のタイトル・種類・件数と、「新規作成」（`#/new/{種類}?parent={親の ID}`）・「一覧」（`#/list/{種類}?parent={親の ID}`）のリンクを並べます。

- 数えるのは、いまもあってゴミ箱にないコンテンツ（数えるのは記録の数ではなく、コンテンツの数）。親はいまの親で数えます（移動したものは移動先で数える）。
- 親が消えた・ゴミ箱にある・自分では編集できない（`current_user_can( 'edit_post', 親 )`）ものは出しません。「新規作成」は、その種類を作れるユーザーにだけ出します。
- 親がトップ（0）のものは、ツリーの種類の見出しの右クリックメニューと同じく、リンクに `parent` を付けません（一覧はその種類のすべて、新規作成はトップに作る）。名前は、階層のある種類（固定ページなど）は「（ルート）」、ない種類（投稿など）は種類の名前です。階層のない種類は親を持たないものとして、種類ごとに 1 行にまとめます。
- キャッシュは 10 分で、ユーザーごと（`per_user`）。数える操作（作成・編集・公開）と、フォルダの並びや件数が変わる操作（移動・ゴミ箱・復元・削除）を記録したときは、そのユーザーの分を消します（編集してホームに戻ると、すぐに出る。一括の操作でも、消すのは 1 回のリクエストでユーザーごとに 1 回）。操作の記録を止めている、または数えるものがないときは、カードを出しません。

### エラーの記録

PHP のエラーログの末尾（最大 2MB）から、この 7 日の分を、メッセージの形ごとに数えて多い順に 20 件出します。件数と、最後に起きた日時（サイトのタイムゾーン）を並べます。件数は、ログの末尾 2MB の中の数です（大きいログでは、7 日のうち古い分は数えないことがある）。

- 読むファイルは、WordPress（`wp_debug_mode()`）と同じ決め方です。`WP_DEBUG` がオンで、`WP_DEBUG_LOG` が `true`（か `'1'`）なら `wp-content/debug.log`、ファイルのパスならそのファイル。それ以外（`WP_DEBUG` がオフのときも）は PHP の `error_log` の設定。ファイルがない・読めない（`syslog` など、ファイルでないもの）・この 7 日の分がないときは、カードを出しません。
- 数えるのは、先頭に日時（`[03-Dec-2026 01:02:03 UTC]`。タイムゾーンは `America/Argentina/Buenos_Aires` のような名前でもよい）のある行だけです（スタックトレースの続きの行は数えない。正しくない UTF-8 のバイトは � に置き換えて数える。サイトの文字コード（`blog_charset`）が UTF-8 でなくても同じ）。形は、日時を除き、数・16 進（`0x…`・長い英数字）をならし、大文字・小文字の違いと続いた空白（1 つにする）もならしたものです。サイトの中のパスはフォルダごと形に残すので、別のプラグインの `index.php` などで起きた同じ文面のエラーは別に数えます。サイトの外のパスはファイルの名前だけ（下）になるので、ファイルの名前でまとまります。出すのは、その形のうちいちばん新しいメッセージです（300 文字まで）。
- 出しすぎないように、メッセージの中のパスを伏せます（`Dashboard_Cards::redact_paths()`。決まりはここだけに書きます。テストは `tests/e2e/dashboard.spec.mjs` の「パスの伏せ方」の表）。
  1. `phar://`・`file://` は、スキームを外してパスとして扱います（`file:///C:/…` は `C:/…`）。`https://…`・`http://localhost:8080/…`・`//cdn…` などの URL の中のパスは変えません。
  2. サイトのパスで始まるものは、サイトのルートからの相対（`wp-content/plugins/…`）にします。サイトのパスは、`ABSPATH`・`WP_CONTENT_DIR`（ルートの外にあっても `wp-content/` に）と、それぞれの実際のパス（`realpath()`。シンボリックリンクで公開しているサイト）です。区切りは `/` と `\` のどちらでもよく（混ざっていてもよい）、Windows のドライブのパス（`C:\Users\Taro Yamada\Local Sites\…`）は大文字・小文字を区別しません。相対にした残りの区切りは `/` にそろえます。
  3. 残った絶対パス（`/a/b…`・`C:\…` の形）は伏せます。最後の部分が拡張子のあるファイルなら名前だけ（`…/name.php`）、フォルダ（拡張子がない・末尾が区切り。`/home/taro`・`/home/taro/`・`include_path='.:/usr/share/php'` の中）なら `…/` だけです。途中のフォルダの名前は空白を含んでもよい（`C:\Users\Hanako Sato\AppData\x.php` は `…/x.php`）。`/tmp` のような 1 段だけのものは変えません。
  - パスとして扱うのは、行頭か、直前が空白・引用符・括弧・`:`・`=`・`,`・`;` のところから始まるものだけです（`/backup/var/www/html/q.php` の途中にサイトのパスがあっても相対にせず、外のパスとして `…/q.php` に。`and/or` や名前空間の `Foo\Bar` は変えない）。
- 文面はタグを除かずに、そのまま出します（SQL の `a<'2026-12-01' AND b>3`・URL の `%E3%81%82` などが消えないように）。REST（`GET /wpem/v1/dashboard/widgets/error-log`）の応答の文面もタグを除いていません。画面が文字としてエスケープして出します（HTML にはしない）。上の「文字はタグを除いて表示します」はサイトのコードのカードの決まりで、このカードだけは組み込みの印（内部のもの。組み込みのカードのデータを検証するときだけ受け付け、サイトのコードのカードやバナーで渡されたらタグを除く）で、正しい UTF-8 にして、改行・タブを空白にし、ほかの制御文字（C0・C1）と双方向の制御文字（U+202A〜U+202E・U+2066〜U+2069）を除くだけにしています。
- `Fatal error`・`Parse error`・`Uncaught` を含むものは赤（`ng`）、`Warning` は黄（`warn`）の印を付けます。
- キャッシュは 10 分（全員で共通）。
- マルチサイトでは、ログがサイトをまたぐので、見えるのはネットワークの管理者だけです（注記も「ネットワーク管理者だけ・この 7 日」）。

## 設定画面での表示・非表示と並び

管理者（`manage_options`）は、「設定 → Evo 管理画面 → ダッシュボード」で、登録されているすべてのカード（自分に見えないカードも含む）について、表示する・しないと並び（「上へ」「下へ」のボタン）を変えられます。保存先はサイトのオプション `wpem_dashboard_layout`（`{ order: [ ID ], hidden: [ ID ] }`）です。

- 非表示にしたカードは、だれのホームにも出ません（一覧から除き、データの要求も 404 にするので `callback` も呼びません）。表示するカードも、これまでどおり `capability` の相手にだけ見せます。
- 並びは、列（左・右・2 列ぶん）をまたいだ 1 本の順です。ホームでは列ごとにこの順で積み、2 列ぶんのカードは前後を区切ります。列は登録したとおりで、設定画面では変えません。
- 並びを保存したあとに登録されたカード（プラグインを入れた・サイトのコードを足したなど）は、`priority` の順で 1 つ前に来るカードのすぐ後ろに入ります（`priority` がいちばん小さければ先頭）。保存した並びはそのまま残ります。
  例: 保存した並びが `system, recent, my-recent, schedule, …` のときに `priority` 25 のカードを登録すると、20 の `my-recent` のすぐ後ろ（`system, recent, my-recent, 新しいカード, schedule, …`）。
- 保存した ID のうち、いま登録されていないもの（登録を取り消したカードなど）は無視します。そのカードを登録し直すと、保存した位置・非表示に戻ります（保存し直すまでは ID が残るため）。
- 設定を使わない（オプションがない）あいだは、`priority` の順です。

## お知らせのバナー

カードのグリッドの上に出すバナーは、管理者が設定画面で書くか、サイトのコードから `wpem_dashboard_notices` フィルターで足します。

### 設定画面で書く

「設定 → Evo 管理画面 → ダッシュボード」の「お知らせ」で、10 件まで書けます。保存先はサイトのオプション `wpem_dashboard_notices` です。

| 項目 | 内容 |
| --- | --- |
| タイトル・メッセージ | タグを除いた文字だけ（HTML は使えません）。メッセージの改行はそのまま出します。どちらかは必須 |
| 重要度 | お知らせ（`info`）・注意（`warn`）・至急（`urgent`） |
| リンク | 任意。`http://`・`https://` で始まる URL（新しいタブで開く）か、`#/log` のような Evo 管理画面の中の画面。ほかの形（`/wp-admin/` のような相対のパス・`javascript:` など）は保存できず、オプションに直接書かれていても表示しません。リンクはタイトルに付け、タイトルがなければメッセージに付けます |
| 期限 | 任意。サイトのタイムゾーンの日時で、その時刻から出しません（期限を過ぎたお知らせは消さずに残し、設定画面に「期限切れ」と出します） |
| 表示する相手 | ホームを開ける全員か、管理者（`manage_options`）だけか |

期限と相手はサーバーで確かめ、出してよいものだけを `wpem_dashboard_notices` フィルターの最初の値として渡します。サイトのコードが足すバナーはその後に続きます（フィルターの中で、設定のお知らせを並べ替えたり除いたりもできます）。

設定画面で書いたものも、サイトのコードが足したものも、同じ場所（ショートカットとカードの間）に同じ形で出します。

### サイトのコードから足す

```php
add_filter( 'wpem_dashboard_notices', function ( $notices ) {
	if ( current_user_can( 'manage_options' ) && get_option( 'my_site_backup_failed' ) ) {
		$notices[] = array(
			'level' => 'urgent', // info・warn・urgent
			'title' => 'バックアップに失敗しています',
			'text'  => '昨夜のバックアップが完了していません。',
			'href'  => admin_url( 'admin.php?page=my-backup' ),
		);
	}
	return $notices;
} );
```

見せる相手は、フィルターの中で `current_user_can()` などで決めます。`title` と `text` のどちらもないものは出しません。

## REST API

| 要求 | 返すもの |
| --- | --- |
| `GET /wpem/v1/dashboard/widgets` | `{ widgets: [ { id, title, note, icon, column, client } ] }`（並びは設定の並び、なければ `priority` の順。非表示のカードは含めない。`client` は組み込みのカードの表示の名前で、サイトのカードは空） |
| `GET /wpem/v1/dashboard/widgets/{id}` | `{ id, blocks: [ { type, title?, … } ], cached, time }`。`?refresh=1` でキャッシュを使わずに作り直す |
| `GET /wpem/v1/dashboard/notices` | `{ notices: [ { level, title, text, href } ] }`（設定のお知らせのうち、期限内でいまのユーザーが相手のもの → フィルターで足されたもの） |
| `GET /wpem/v1/dashboard/settings` | 管理者だけ。`{ widgets: [ { id, title, note, icon, column, priority, hidden, visible, audience } ], notices: [ { title, text, level, href, expires, audience, expired } ], max_notices, timezone }`（カードは非表示のもの・自分に見えないものも含めて、設定の並びで） |
| `POST /wpem/v1/dashboard/settings` | 管理者だけ。`{ layout: { order, hidden }, notices: [ … ] }` のうち送ったものを保存し、GET と同じものを返す。お知らせに直せない値（空・リンク先・期限の形・11 件以上）があれば、どれも保存せずに 400 |
