# ツリーからのメニュー・一覧（ショートコード）


MODX では、リソースツリーがそのままサイトの構造で、Wayfinder（メニュー）や Ditto（一覧）がツリーから出力を作ります。同じことを 2 つのショートコードで行えます。本文のほか、テーマのテンプレート（`do_shortcode()`、ブロックテーマならショートコードブロック）でも使えます。

項目ごとの設定は、編集画面の「公開設定」タブにあります（MODX の「メニューに表示」「メニュータイトル」）。

| 設定 | 内容 | 保存先（投稿メタ） |
| --- | --- | --- |
| メニューに表示 | 外すと、その項目と子を `[wpem_menu]` に出さない。ツリーには印が付く | `_wpem_hide_in_menu` |
| メニューでの表示名 | メニューに出す名前。空ならタイトル | `_wpem_menu_title` |

### `[wpem_menu]`（Wayfinder にあたる）

ツリーの親子と並び順（`menu_order`）のとおりに、入れ子の `<ul>` を出力します。

```
[wpem_menu]
[wpem_menu parent="current" depth="1"]
[wpem_menu parent="about" include_parent="1" class="side-nav"]
```

| 属性 | 既定値 | 内容 |
| --- | --- | --- |
| `parent` | `0` | 起点。ID、スラッグのパス（`about/history`）、`current`（表示中のページ）、`root` |
| `depth` | `2` | 表示する階層の数（10 まで） |
| `type` | `page` | 投稿タイプ（公開されているもの） |
| `exclude` | | 除く ID（カンマ区切り） |
| `include_parent` | | `1` で、親そのものを先頭の項目として出す |
| `class` | | 外側の `<ul>` に足すクラス名 |
| `current_class` | `is-current` | 表示中のページの項目に付けるクラス名 |
| `ancestor_class` | `is-ancestor` | 表示中のページの祖先の項目に付けるクラス名 |
| `item_tpl` | | 項目のひな形にする、自作のショートコードの名前。子のメニューを入れる位置に `{children}` を書く（書かなければ子は出ない） |

既定の出力:

```html
<ul class="wpem-menu">
  <li class="wpem-menu__item level-1 has-children is-ancestor"><a href="…">会社案内</a>
    <ul class="wpem-menu__sub">
      <li class="wpem-menu__item level-2 is-current"><a href="…" aria-current="page">沿革</a></li>
    </ul>
  </li>
</ul>
```

### `[wpem_list]`（Ditto / DocLister にあたる）

子・子孫のページや、投稿の一覧を出力します。

```
[wpem_list type="post" limit="5"]
[wpem_list parent="current"]
[wpem_list type="post" taxonomy="category" terms="news" limit="10" paginate="1"]
```

| 属性 | 既定値 | 内容 |
| --- | --- | --- |
| `parent` | | このページの子を一覧にする（ID、スラッグのパス、`current`、`root`）。空なら、その投稿タイプのすべて |
| `type` | | 投稿タイプ。省略時は、親を指定していれば `page`（`current` なら表示中のページの種類）、なければ `post` |
| `depth` | `1` | 1 は子だけ。2 以上で子孫も含める |
| `limit` | `10` | 件数（1 ページあたり。100 まで） |
| `orderby` | | `menu_order`・`date`・`title`・`modified`。既定は、階層型なら `menu_order`、それ以外は `date` |
| `order` | | `ASC`・`DESC`。既定は、日付なら `DESC`、それ以外は `ASC` |
| `taxonomy`・`terms` | | 分類で絞り込む（タームはスラッグか ID のカンマ区切り） |
| `tpl` | | 項目のひな形にする、自作のショートコードの名前。既定は `<li class="{classes}"><a href="{url}">{title}</a></li>` |
| `wrap_tpl` | | 外側のひな形にする、自作のショートコードの名前（項目を入れる位置に `{items}`、クラス名は `{classes}`）。既定は `<ul class="wpem-list">{items}</ul>` |
| `paginate` | | `1` で、前へ・次へのリンクを付ける（URL は `?wpem_page=N`。同じページの複数の一覧で共通） |
| `empty` | | 項目がないときに出す文 |
| `class` | | 外側の要素に足すクラス名 |
| `image_size` | `medium` | `{thumbnail}` の画像サイズ（`[wpem_menu]` でも使える） |

### 項目のひな形

「部品」で作る自作のショートコード（HTML の断片）を、`item_tpl`・`tpl`・`wrap_tpl` に名前で指定します。例: `news_item` を `<li class="{classes}"><time>{date}</time> <a href="{url}">{title}</a></li>` として作り、`[wpem_list type="post" tpl="news_item"]`。

| 差し込み | 内容 |
| --- | --- |
| `{title}` | タイトル（タグは取り除く。`[wpem_menu]` ではメニューでの表示名があればそちら） |
| `{url}`・`{id}` | パーマリンク・ID |
| `{classes}` | クラス名（`wpem-menu__item level-1 has-children is-current` など。一覧では `wpem-list__item`） |
| `{excerpt}`・`{date}` | 抜粋（なければ本文の冒頭。タグなし）・公開日（サイトの日付の書式） |
| `{thumbnail}` | アイキャッチ画像の URL |
| `{field:名前}` | カスタムフィールドの値（投稿メタ。ACF があれば `get_field()` の整形前の値。配列は「, 」でつなぐ。アンダースコア始まりなどの保護されたメタは出さない） |
| `{children}`・`{items}` | 子のメニュー（`item_tpl`）・項目の並び（`wrap_tpl`） |

`{名前|既定値}` と書くと、値が空のときに既定値を出します。

- **出すもの**: 公開済みでパスワード保護のないものだけ。非公開・パスワード保護のものは、それを読める（編集できる）人がログインしているときだけ出します。
- **差し込める位置**: タイトルやカスタムフィールドの値は、ひな形を書いた人とは別の人が入力するため、次の 2 か所にだけ差し込みます。①本文（タグの外）: 文字としてエスケープ。②引用符で囲んだ属性値（`class="{title}"` など）: `href`・`src` などの URL の属性は先頭なら `esc_url`（`javascript:` などは空になる）、ほかは `esc_attr`。それ以外の位置（タグ名・属性名・引用符のない属性値・イベント属性（`onclick` など）・`srcdoc`・`style`・`<script>`・`<style>`・`<textarea>`・`<title>` の中・コメントの中・名前を差し込みで決めるタグの後ろ）は空になります。ひな形の中のショートコードは展開しません。
- **キャッシュ**: 取得した項目（HTML ではなくデータ）を transient に置きます（6 時間）。キーは属性と「ツリーの版」で、版は保存・ツリーでの移動・ゴミ箱・削除・メタ（メニューの設定、アイキャッチ画像、ログイン中の人が変えたカスタムフィールド）・分類・パーマリンク設定の変更で進みます。表示中のページを表すクラスはリクエストごとに付けるので、キャッシュはページごとには増えません。非公開のものを読める人（編集者など）にはキャッシュを使いません。
- **上限**: 深さは 10、メニュー 1 つの項目は 500、一覧の 1 ページは 100 件まで。
