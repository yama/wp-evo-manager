#!/usr/bin/env bash
# 開発環境の初期化（何度実行しても安全）
#   ./bin/setup.sh            WordPress をインストールしサンプルデータを投入
#   SKIP_SEED=1 ./bin/setup.sh  サンプルデータを投入しない
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${WP_PORT:-8088}"
URL="http://localhost:${PORT}"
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

if ! $WP core is-installed >/dev/null 2>&1; then
  $WP core install --url="$URL" --title="WP Evo Manager 開発サイト" \
    --admin_user=admin --admin_password=admin --admin_email=admin@example.com --skip-email
  # 日本語化（ネットワークに接続できない場合はスキップ）
  $WP language core install ja --activate || echo "日本語パックの取得をスキップしました"
  $WP option update timezone_string 'Asia/Tokyo'
  $WP rewrite structure '/%postname%/' --hard || true
  # 他プラグインが有効な状態での動作確認用に、同梱プラグインを有効化しておく
  $WP plugin activate akismet hello || true
  $WP user create editor editor@example.com --role=editor --user_pass=editor || true
  # 権限ごとの表示を確かめるためのユーザー（tests/e2e/roles.spec.mjs）
  $WP user create author author@example.com --role=author --user_pass=author || true
  $WP user create contributor contributor@example.com --role=contributor --user_pass=contributor || true
fi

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
fi

echo
echo "準備完了: ${URL}/wp-admin/  (admin / admin, editor / editor, author / author, contributor / contributor)"
