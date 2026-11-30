# クレジット

WP Evo Manager は GNU General Public License v2 またはそれ以降（GPL-2.0-or-later）で配布されます。

## MODX Evolution 日本版（Evolution CMS JP Edition）

- リポジトリ: https://github.com/modxcms-jp/evolution-jp
- ライセンス: GNU General Public License v2（同リポジトリ `install/license.txt`）
- 著作権: MODX Evolution / Evolution CMS JP Edition の各コントリビューター

当プラグインは、MODX Evolution 日本版の管理画面（1.4 系のシェル構成）の操作思想と、次の実装を参考・流用しています。

| 当プラグイン | 参考・流用元（evolution-jp） | 内容 |
| --- | --- | --- |
| `assets/css/app.css` のデザイントークン | `manager/media/style/AuroraFlow/style.css` | 配色（primary・accent・背景・見出し色など） |
| ツリーの状態色・ボタン | `manager/media/style/common/tree.css` | 未公開・削除済み等の色分け、透明枠のツリーボタン |
| 右クリックメニュー | `manager/media/style/common/context-menu.css`、`manager/includes/controls/document_menu.class.php` | 見出し付きメニューの見た目、項目の構成（編集／子の一覧／ここに作成／複製／公開・非公開／削除・復元・完全削除／表示） |
| 操作ボタン帯・保存後の動作 | `manager/media/style/common/action-buttons.css`、`manager/includes/form_flow.class.inc.php` | 「保存 ＋ 続けて編集／新規作成／閉じる」 |
| 画面構成 | `manager/actions/header.inc.php`、`manager/media/style/common/shell.css`、`manager/media/script/shell.js` | 上部メニュー＋幅を変えられるツリー＋右ペインのグリッド、右ペインのみの切り替え |
| 編集画面のタブ・項目構成 | `manager/actions/document/mutate_content/` | 一般／設定タブ、ツリーのクリックで親を選ぶ方式 |
| ホーム画面 | `manager/media/style/common/welcome.php`、`manager/actions/report/site_schedule.static.php` | ショートカット、最近編集したリソース、サイトスケジュール |

MODX のアイコン画像（`manager/media/style/common/images/`）はライセンス表記が確認できなかったため流用していません。アイコンには WordPress 同梱の Dashicons（GPL v2）を使用しています。

## WordPress

- https://wordpress.org/ （GPL v2 またはそれ以降）
- WordPress 同梱の React（`wp-element`）、`wp-api-fetch`、TinyMCE、CodeMirror、メディアライブラリ、Dashicons を利用しています（当プラグインには同梱していません）。
