# ホームのカード（ダッシュボードの部品）

Evo 管理画面のホームには、上から順に、ショートカット・お知らせのバナー・カードのグリッドが並びます。カードは、サイトのコード（mu-plugin・テーマの `functions.php`・別のプラグイン）から足せます。問い合わせの件数・閲覧数・人気の記事・「いつもと違う点」など、サイトごとに見たいものを並べるための仕組みです。

組み込みのカード（最近編集したコンテンツ・自分が最近編集したもの・サイトスケジュール・下書きとレビュー待ち・コンテンツの件数・システム情報）も、同じ仕組みに登録しています。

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
| `priority` | `100` | 並び（小さいほど上）。組み込みのカードは 10〜60 |
| `cache` | `0` | データを持っておく秒数（transient）。`0` なら毎回 `callback` を呼ぶ |
| `per_user` | `false` | キャッシュをユーザーごとに分けるか（中身がユーザーによって変わるときに `true`） |
| `callback` | （必須） | データを返す関数（下の「返すデータ」） |

- ID は英小文字・数字・`-`・`_` だけ。ほかのプラグインと重ならない接頭辞を付けてください。同じ ID を登録し直すと置き換えます。
- 組み込みのカードを出さないときは、同じアクションの中で `wpem_unregister_dashboard_widget( 'system' )` のように取り消します（ID は `recent`・`my-recent`・`schedule`・`drafts`・`counts`・`system`）。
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

## お知らせのバナー

カードのグリッドの上に出すバナーは、`wpem_dashboard_notices` フィルターで足します。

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
| `GET /wpem/v1/dashboard/widgets` | `{ widgets: [ { id, title, note, icon, column, client } ] }`（並びは `priority` の順。`client` は組み込みのカードの表示の名前で、サイトのカードは空） |
| `GET /wpem/v1/dashboard/widgets/{id}` | `{ id, blocks: [ { type, title?, … } ], cached, time }`。`?refresh=1` でキャッシュを使わずに作り直す |
| `GET /wpem/v1/dashboard/notices` | `{ notices: [ { level, title, text, href } ] }` |
