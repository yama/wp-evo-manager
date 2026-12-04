#!/usr/bin/env bash
# 開発環境の初期化（何度実行しても安全）
#   ./bin/setup.sh            WordPress をインストールしサンプルデータを投入
#   SKIP_SEED=1 ./bin/setup.sh  サンプルデータを投入しない
set -euo pipefail
cd "$(dirname "$0")/.."
# 共有の環境（80 番）を別のチェックアウトから作り直さない（bin/lib/compose-guard.sh）
source bin/lib/compose-guard.sh && wpem_compose_guard

PORT="${WP_PORT:-80}"
# 80 番は URL にポートを書かない。ブラウザは :80 を省くので、書くと公開ページで正規の URL への転送が繰り返し、
# クイック編集の通信元（origin）の確認も食い違う
if [ "$PORT" = 80 ]; then HOST=localhost; else HOST="localhost:${PORT}"; fi
URL="http://${HOST}"
WP="docker compose run --rm -T cli wp"

docker compose up -d db wordpress

echo "WordPress ファイルの展開を待機中..."
# 初回は MySQL の初期化を待ってから WordPress コンテナが起動するため、数分かかることがある
ready=0
for _ in $(seq 1 150); do
  if docker compose exec -T wordpress test -f /var/www/html/wp-config.php 2>/dev/null \
    && docker compose exec -T wordpress test -f /var/www/html/wp-includes/version.php 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" != "1" ]; then
  echo "WordPress コンテナの準備ができませんでした。docker compose logs wordpress を確認してください。" >&2
  exit 1
fi
# 初回のファイル展開が中断されると、読めないディレクトリが残ったまま再利用される（イメージは展開済みと判断する）
if ! docker compose run --rm -T cli test -r /var/www/html/wp-includes/version.php 2>/dev/null; then
  echo "WordPress のファイルが不完全です（初回の展開が中断された可能性があります）。./bin/reset.sh で破棄してから再実行してください。" >&2
  exit 1
fi

# 対象の下限など、イメージと違う版の WordPress で確かめるとき（CI の e2e-min-wp）。本体のファイルだけを入れ替える
# （wp-content には触れない）。前の版にしかないファイルは、WP-CLI が前の版のチェックサムと比べて消す
if [ -n "${WP_CORE_VERSION:-}" ]; then
  $WP core download --version="$WP_CORE_VERSION" --skip-content --force
  actual=$($WP core version)
  if [ "$actual" != "$WP_CORE_VERSION" ]; then
    echo "WordPress を ${WP_CORE_VERSION} にできませんでした（${actual}）" >&2
    exit 1
  fi
  echo "WordPress ${actual} にしました"
fi

if ! $WP core is-installed >/dev/null 2>&1; then
  $WP core install --url="$URL" --title="WP Evo Manager 開発サイト" \
    --admin_user=admin --admin_password=admin --admin_email=admin@example.com --skip-email
  # 日本語化（ネットワークに接続できない場合はスキップ）
  $WP language core install ja --activate || echo "日本語パックの取得をスキップしました"
  $WP option update timezone_string 'Asia/Tokyo'
  $WP rewrite structure '/%postname%/' --hard || true
  # 他プラグインが有効な状態での動作確認用に、同梱プラグインを有効化しておく
  $WP plugin activate akismet hello || true
fi
# すでにある環境でも、サイトの URL をいまのポートに合わせる（別のポートで作った環境を流し直したとき。
# URL は core install のときにしか入らないため）
$WP option update home "$URL" >/dev/null
$WP option update siteurl "$URL" >/dev/null

# 権限ごとの表示を確かめるためのユーザー（tests/e2e/roles.spec.mjs など）。
# 既存の開発環境にも足りないユーザーを作れるよう、インストール済みかどうかにかかわらず毎回確かめる
for wpem_user in editor author contributor; do
  if ! $WP user get "$wpem_user" >/dev/null 2>&1; then
    $WP user create "$wpem_user" "$wpem_user@example.com" --role="$wpem_user" --user_pass="$wpem_user"
  fi
done

$WP plugin activate wp-evo-manager
# 開発用テーマ（Twenty Twenty-Five の子テーマ。架空の会社サイトの見た目）
$WP theme activate wpem-dev-theme

if [ "${SKIP_SEED:-0}" != "1" ]; then
  $WP eval-file /dev-scripts/seed.php
  $WP eval-file /dev-scripts/seed-patterns.php
  # 「部品」で作るショートコード（HTML の断片）の例
  $WP eval-file /dev-scripts/seed-shortcodes.php
  # 一覧のページ送りなどを確かめるための過去のお知らせ（約 150 件）
  $WP eval-file /dev-scripts/seed-posts.php
  # サンプルサイトの肉付け（本文・追加のページ・画像・読みもの・マニュアル・製品）。dev/sample-media/ の画像を取り込む
  $WP eval-file /dev-scripts/seed-content.php
fi

echo
echo "準備完了: ${URL}/wp-admin/  (admin / admin, editor / editor, author / author, contributor / contributor)"
