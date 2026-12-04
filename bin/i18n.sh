#!/usr/bin/env bash
# 翻訳ファイルを作り直す（開発用。Docker の WP-CLI を使う）。
#
#   ./bin/i18n.sh
#
# 1. ソース（PHP・JSX・assets/js）から翻訳のひな形 languages/wp-evo-manager.pot を作る
# 2. 日本語の翻訳 languages/wp-evo-manager-ja.po をひな形に合わせて更新する（新しい文字列は未翻訳で追加される）
# 3. PHP 用の .mo と、JavaScript 用の .json を作る
#    画面の JS はビルドして 1 つのファイル（assets/build/app.js）にまとめるため、ソース（assets/src/**）の文字列は
#    ビルド後のファイルの翻訳として出力する（--use-map）。WordPress は wp_set_script_translations() で読み込む。
set -euo pipefail
cd "$(dirname "$0")/.."
# 共有の環境（80 番）を別のチェックアウトから作り直さない（bin/lib/compose-guard.sh）
source bin/lib/compose-guard.sh && wpem_compose_guard

PLUGIN=/var/www/html/wp-content/plugins/wp-evo-manager
LANG_DIR=plugin/wp-evo-manager/languages
mkdir -p "$LANG_DIR"

# ホストのフォルダに書き込めるよう、ホストのユーザーで WP-CLI を動かす（データベースは使わない）
wp_host() {
  docker compose --profile cli run --rm -T --user "$(id -u):$(id -g)" -e HOME=/tmp cli wp "$@"
}

wp_host i18n make-pot "$PLUGIN" "$PLUGIN/languages/wp-evo-manager.pot" \
  --domain=wp-evo-manager --exclude=assets/build,languages,node_modules \
  --headers='{"Report-Msgid-Bugs-To":"https://github.com/yama/wp-evo-manager/issues"}'

if [ -f "$LANG_DIR/wp-evo-manager-ja.po" ]; then
  wp_host i18n update-po "$PLUGIN/languages/wp-evo-manager.pot" "$PLUGIN/languages/wp-evo-manager-ja.po"
fi

wp_host i18n make-mo "$PLUGIN/languages"

# ソースのファイル → ビルド後のファイルの対応表（make-json --use-map 用）
map="$LANG_DIR/.build-map.json"
{
  echo '{'
  first=1
  while IFS= read -r f; do
    rel="${f#plugin/wp-evo-manager/}"
    [ $first -eq 1 ] || echo ','
    printf '  "%s": "assets/build/app.js"' "$rel"
    first=0
  done < <(find plugin/wp-evo-manager/assets/src -type f \( -name '*.js' -o -name '*.jsx' \) | sort)
  # ビルドしない JS（公開ページのクイック編集など）は、そのファイル自身の翻訳として出力する
  # （対応表に載っていないファイルの文字列は出力されないため、自分自身に対応させる）
  while IFS= read -r f; do
    rel="${f#plugin/wp-evo-manager/}"
    printf ',\n  "%s": "%s"' "$rel" "$rel"
  done < <(find plugin/wp-evo-manager/assets/js -type f -name '*.js' | sort)
  echo
  echo '}'
} > "$map"

rm -f "$LANG_DIR"/wp-evo-manager-*-*.json
wp_host i18n make-json "$PLUGIN/languages" --no-purge --use-map="$PLUGIN/languages/.build-map.json"
rm -f "$map"
echo "翻訳ファイルを作りました: $LANG_DIR"
ls "$LANG_DIR"
