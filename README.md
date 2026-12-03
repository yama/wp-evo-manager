# WP Evo Manager

WordPress の管理画面を、MODX Evolution のような「左にコンテンツツリー、右に編集画面」の形に置き換えるプラグインです。

[![CI](https://github.com/yama/wp-evo-manager/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yama/wp-evo-manager/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yama/wp-evo-manager?include_prereleases)](https://github.com/yama/wp-evo-manager/releases)
[![License: GPL-2.0-or-later](https://img.shields.io/badge/license-GPL--2.0--or--later-blue)](LICENSE)
[![WordPress 7.0+](https://img.shields.io/badge/WordPress-7.0%2B%20(tested%207.1)-21759b?logo=wordpress)](plugin/wp-evo-manager/readme.txt)
[![PHP 8.3+](https://img.shields.io/badge/PHP-8.3%2B-777bb4?logo=php&logoColor=white)](plugin/wp-evo-manager/readme.txt)

<img src="docs/images/screenshot.png" alt="Evo 管理画面: 左にコンテンツツリー、右に固定ページの編集画面" width="78%"> <img src="docs/images/screenshot-mobile.png" alt="スマホ幅の固定ページ一覧" width="20%">

[MODX Evolution 日本版](https://github.com/modxcms-jp/evolution-jp) の操作思想（**左にコンテンツツリー、右に編集・一覧ペイン**）で再設計した管理画面です。WordPress 本体のコードは変更しません。データの読み書きは WordPress コアの REST API と既存の権限管理をそのまま使うので、プラグインを止めれば標準の管理画面がそのまま使えます。

1.0 より前のベータ版です（0.1.0 は試作として公開しました）。版が上がるときに、設定の項目や画面の動きが変わることがあります。変わった点は [readme.txt の Changelog](plugin/wp-evo-manager/readme.txt) に書きます。

- [主な機能](#主な機能)
- [動作要件](#動作要件)
- [インストール](#インストール)
- [一緒に使うと便利なプラグイン](#一緒に使うと便利なプラグイン)
- [最初に開いたとき](#最初に開いたとき)
- [標準の管理画面に戻す](#標準の管理画面に戻す)
- [更新とアンインストール](#更新とアンインストール)
- [ドキュメント](#ドキュメント)

## 主な機能

- **コンテンツツリー**: 固定ページを親子関係のとおりに表示し、ドラッグ＆ドロップで並べ替え・親の変更。右クリックメニュー、複数選択と一括操作（「元に戻す」付き）
- **編集画面**: MODX 風のタブ。本文はリッチテキスト（TinyMCE）と HTML 直接編集を切り替え。公開終了日時、リビジョン
- **編集ロック**: ほかの人が編集中のコンテンツは、誰が編集中かを表示し、引き継ぐか閲覧だけかを選べる。標準の編集画面・ブロックエディタとの間でも効き、ツリーと一覧に「編集中」の印を出す
- **ホーム**: 最近の編集・下書き・いつものフォルダなどのカードを並べる。表示と並びは設定画面で変えられ、サイトのコードからカードやお知らせを足せる（[ホームのカード](docs/dashboard.md)）
- **カスタムフィールド**: ACF のフィールドと登録済みのメタを編集画面で編集。フィールドグループの作成・編集も ACF の画面を開かずに行える
- **部品**: ショートコード・パターン・フォームの一覧と挿入。HTML の断片を自作のショートコードとして登録できる
- **ツリーからのメニュー・一覧**: ツリーの並びをそのまま出力するショートコード `[wpem_menu]`・`[wpem_list]`（MODX の Wayfinder・Ditto にあたる）
- **クイック編集**: 公開ページから、ページを離れずに右のパネルで編集
- **サイトの停止・リンクだけのページ・操作の記録**: MODX のサイトのオフライン・ウェブリンク・管理操作ログにあたる
- **キーボード操作・アクセシビリティ**: ツリーと画面全体をキーボードだけで操作できる。主な画面を axe-core（WCAG 2.1 AA）で点検している
- **標準画面との共存**: 専用画面がない機能は標準の画面を右ペインで開く。いつでも標準の管理画面に戻せる

詳しくは [機能の一覧](docs/features.md) を参照してください。

## 動作要件

- WordPress 7.0 以上
- PHP 8.3 以上
- マルチサイトでも使えます（サブディレクトリ型で、サイトごとの有効化・ネットワークでの有効化を確認。ユーザーをサイトから外す操作などは標準の画面で行います）
- 固定ページ・投稿それぞれ 1 万件の環境で、ツリー・一覧・検索の速さを確かめています

## インストール

WordPress.org のプラグインディレクトリには、まだ登録していません。GitHub で配布している ZIP を、管理画面からアップロードして導入します。

1. [Releases](https://github.com/yama/wp-evo-manager/releases) の最新版から `wp-evo-manager.zip` をダウンロードします（展開しないでください）。
2. WordPress の管理画面で「プラグイン → 新規プラグインを追加」を開いて上部の「プラグインのアップロード」を押し、ダウンロードした ZIP を選んで「今すぐインストール」を押します。
3. インストールが終わったら「プラグインを有効化」を押します。

FTP などでファイルを置く場合は、ZIP を展開してできた `wp-evo-manager` フォルダーを `wp-content/plugins/` に置き、プラグイン画面で有効化します。

当プラグインは管理画面の表示だけを置き換え、公開サイト・コンテンツ・他のプラグインの有効化状態には手を加えません。そのため導入時に他のプラグインを止める必要はありません。

## 一緒に使うと便利なプラグイン

どれも必須ではありません。入っていれば、関係する機能が使えるようになります。

- [Advanced Custom Fields（ACF）](https://wordpress.org/plugins/advanced-custom-fields/): 編集画面の「カスタムフィールド」タブで ACF のフィールドを編集でき、「部品 → カスタムフィールド」でフィールドグループの一覧と作成・編集ができるようになります。ACF がなくても、登録済みのメタ（`register_post_meta()`）と標準の「カスタムフィールド」欄の名前と値は編集でき、定義の一覧には登録済みのメタが並びます（フィールドグループの作成・編集は使えません）。
- [Contact Form 7](https://wordpress.org/plugins/contact-form-7/): 「部品」の「フォーム」にフォームが並び、本文エディタの「部品を挿入」から本文に挿入できるようになります。ない場合は「フォーム」が空になるだけです。

ほかに、[Yoast SEO](https://wordpress.org/plugins/wordpress-seo/)・[WooCommerce](https://wordpress.org/plugins/woocommerce/)・[Elementor](https://wordpress.org/plugins/elementor/)・[SiteGuard WP Plugin](https://wordpress.org/plugins/siteguard/) など 13 個のプラグインを入れた状態で、動作を確認しています（[動作を確認しているプラグイン](docs/development.md#動作を確認しているプラグイン)）。

## 最初に開いたとき

1. 有効化すると、プラグイン画面に「困ったときの戻し方」の通知が表示されます（復帰 URL とフォルダー名を控えておいてください）。
2. 初回は「はじめに・困ったとき」画面が開き、操作の要点と戻し方を案内します。この画面は上部メニュー「サイト」からいつでも開けます。
3. 他のプラグインの JavaScript との競合などで Evo 管理画面が起動しないときは、真っ白な画面の代わりに「標準の管理画面に切り替える／今回だけ標準画面で開く」を自動で表示します。画面の一部だけが壊れた場合も、その画面にエラーと戻し方を表示します。

画面の中で `?` を押すと、キーボード操作の一覧が開きます（[キーボード操作](docs/keyboard.md)）。

## 標準の管理画面に戻す

| 方法 | 範囲 |
| --- | --- |
| 右上のユーザーメニュー「標準の管理画面に切り替える」、または管理バーのメニュー | ログイン中のユーザー |
| `/wp-admin/?wpem=classic` を開く（ノンス不要。画面が壊れていても戻せる） | ログイン中のユーザー |
| 設定 → Evo 管理画面 →「サイト既定の管理画面」 | 切替をしていない全ユーザーの既定 |
| `wp-config.php` に `define( 'WPEM_DISABLE', true );` | 全ユーザー（プラグインの機能を停止。サイトの停止も解除される） |
| `wp-content/plugins/wp-evo-manager` のフォルダー名を変更、または削除 | プラグインそのものを停止（失われるのは当プラグインの表示設定だけ。操作の記録のテーブルは、プラグイン画面から削除したときに消える） |

標準画面の URL（`edit.php`、`post.php?action=edit` など）は Evo 管理画面の対応する画面へ振り替えます。`?wpem_classic=1` を付けるとその画面だけ標準のまま開けます。

## 更新とアンインストール

- **更新**: 新しい版の ZIP を、インストールと同じ手順でアップロードし、「現在のものをアップロードしたもので置き換える」を選びます。WordPress.org に未登録のため、管理画面の自動更新・更新の通知は届きません。新しい版は [Releases](https://github.com/yama/wp-evo-manager/releases) で確かめてください。
- **アンインストール**: 利用をやめるときは、プラグイン画面で無効化・削除してください。削除時は当プラグインのオプションとユーザーメタ、公開終了の予定（WP-Cron）と、操作の記録（専用のテーブル `{接頭辞}wpem_log`）だけを消去します（公開終了日時そのものは投稿メタとして残ります。プラグインを止めている間は、公開終了は実行されません）。

## ドキュメント

| ドキュメント | 内容 |
| --- | --- |
| [機能の一覧](docs/features.md) | 各機能の詳しい説明 |
| [キーボード操作](docs/keyboard.md) | ツリー・画面全体・上部メニューのキーの一覧 |
| [ツリーからのメニュー・一覧（ショートコード）](docs/shortcodes.md) | `[wpem_menu]`・`[wpem_list]` の属性、項目のひな形、出すもの・キャッシュ |
| [ホームのカード](docs/dashboard.md) | サイトのコードからホームにカード・お知らせのバナーを足す方法、返すデータの型、権限とキャッシュ |
| [サンプル環境で試す（Docker）](docs/demo.md) | WordPress とサンプルサイトをまとめて起動する手順と、サンプルの内容 |
| [設計の全体像](docs/architecture.md) | 層の分け方・データの流れ・機能を足すときに触る場所 |
| [開発](docs/development.md) | ビルド・テスト・翻訳・CI・リリースの手順、ディレクトリ構成 |
| [設計・計画](docs/PLAN.md) | 設計と判断の記録 |

## 開発に参加する

コードの全体像は [設計の全体像](docs/architecture.md)、ソースからのビルドやテストの実行は [開発](docs/development.md)、手元で動かす環境は [サンプル環境で試す](docs/demo.md) を参照してください。

## ライセンス

GPL-2.0-or-later。MODX Evolution 日本版（GPL v2）から取り入れた部分は [CREDITS.md](plugin/wp-evo-manager/CREDITS.md) に記載しています。
