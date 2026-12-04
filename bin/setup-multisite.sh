#!/usr/bin/env bash
# マルチサイト（サブディレクトリ型）の検証環境を作る（何度実行しても安全）。tests/e2e/multisite.spec.mjs 用。
#   ./bin/setup-multisite.sh
# シングルサイトの環境をマルチサイトに変えて戻せないので、共有の環境ではなく、自分用の環境で実行する:
#   COMPOSE_PROJECT_NAME=wpem-ms WP_PORT=8094 ./bin/setup-multisite.sh
#   COMPOSE_PROJECT_NAME=wpem-ms WP_PORT=8094 E2E_MULTISITE=1 npx playwright test
#   COMPOSE_PROJECT_NAME=wpem-ms docker compose down -v
#
# ./bin/setup.sh（サンプルデータなし）のあと、wp core multisite-convert でネットワークにし、次のものを用意する。
#   - サイト: メインサイト（/）・サイト 2（/site2/）・サイト 3（/site3/）。admin（特権管理者）はすべてのサイトの管理者
#   - siteadmin / siteadmin: サイト 2 だけの管理者（特権管理者ではない）
#   - 当プラグインはネットワークで有効化する（サイトごとの有効化は外す）
set -euo pipefail
cd "$(dirname "$0")/.."
# 共有の環境（80 番）を別のチェックアウトから作り直さない（bin/lib/compose-guard.sh）
source bin/lib/compose-guard.sh && wpem_compose_guard

PORT="${WP_PORT:-80}"
# ./bin/setup.sh と同じく、80 番はホストにポートを書かない（ブラウザは :80 を省くため）
if [ "$PORT" = 80 ]; then HOST=localhost; else HOST="localhost:${PORT}"; fi

SKIP_SEED=1 ./bin/setup.sh

# WP-CLI のコンテナを 1 回だけ立てて、続けて実行する（コマンドごとに立てると 1 回に数秒かかる）
docker compose run --rm -T -e HOST="$HOST" cli sh -eu <<'SCRIPT'
if ! wp core is-installed --network >/dev/null 2>&1; then
  # 書き込む定数（MULTISITE・DOMAIN_CURRENT_SITE など）は wp-config.php に入る。ドメインは HOST（80 番以外はポートを含めた localhost:PORT）
  wp core multisite-convert --title="WP Evo Manager ネットワーク"
fi

# サブディレクトリ型の書き換えの規則（wp-admin/includes/network.php が案内するもの）。
# ./bin/setup.sh の --hard で書いたシングルサイト用の規則を置き換える
cat > /var/www/html/.htaccess <<'HTACCESS'
# BEGIN WordPress Multisite
RewriteEngine On
RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]
RewriteBase /
RewriteRule ^index\.php$ - [L]

# add a trailing slash to /wp-admin
RewriteRule ^([_0-9a-zA-Z-]+/)?wp-admin$ $1wp-admin/ [R=301,L]

RewriteCond %{REQUEST_FILENAME} -f [OR]
RewriteCond %{REQUEST_FILENAME} -d
RewriteRule ^ - [L]
RewriteRule ^([_0-9a-zA-Z-]+/)?(wp-(content|admin|includes).*) $2 [L]
RewriteRule ^([_0-9a-zA-Z-]+/)?(.*\.php)$ $2 [L]
RewriteRule . index.php [L]
# END WordPress Multisite
HTACCESS

for n in 2 3; do
  if ! wp site list --field=path | grep -qx "/site${n}/"; then
    wp site create --slug="site${n}" --title="サイト ${n}"
  fi
done

if ! wp user get siteadmin >/dev/null 2>&1; then
  wp user create siteadmin siteadmin@example.com --user_pass=siteadmin --url="${HOST}/site2/" --role=administrator
fi

# サイトごとの有効化（./bin/setup.sh が行ったもの）を外し、ネットワークで有効化する
if ! wp plugin is-active wp-evo-manager --network >/dev/null 2>&1; then
  wp plugin deactivate wp-evo-manager || true
  wp plugin activate wp-evo-manager --network
fi
SCRIPT

echo
echo "準備完了（マルチサイト）: http://${HOST}/wp-admin/  ・ /site2/wp-admin/  (admin / admin, siteadmin / siteadmin)"
