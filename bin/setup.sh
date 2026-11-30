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
for _ in $(seq 1 60); do
  if docker compose exec -T wordpress test -f /var/www/html/wp-config.php; then break; fi
  sleep 2
done

if ! $WP core is-installed >/dev/null 2>&1; then
  $WP core install --url="$URL" --title="WP Evo Manager 開発サイト" \
    --admin_user=admin --admin_password=admin --admin_email=admin@example.com --skip-email
  # 日本語化（ネットワークに接続できない場合はスキップ）
  $WP language core install ja --activate || echo "日本語パックの取得をスキップしました"
  $WP option update timezone_string 'Asia/Tokyo'
  $WP rewrite structure '/%postname%/' --hard || true
  # セットアップウィザード検証用に同梱プラグインを有効化しておく
  $WP plugin activate akismet hello || true
  $WP user create editor editor@example.com --role=editor --user_pass=editor || true
fi

$WP plugin activate wp-evo-manager

if [ "${SKIP_SEED:-0}" != "1" ]; then
  $WP eval-file /dev-scripts/seed.php
fi

echo
echo "準備完了: ${URL}/wp-admin/  (admin / admin, editor / editor)"
