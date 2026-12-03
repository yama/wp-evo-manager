# Docker を使う bin のスクリプトが、最初に読み込む確認（source bin/lib/compose-guard.sh）。
#
# compose.yml はプロジェクト名を wp-evo-manager に固定している。そのため、変数を付けずに別のチェックアウト
# （ワークツリー）から docker compose を動かすと、共有の環境（8088）の WordPress のコンテナが作り直され、
# そのチェックアウトのプラグインをマウントする形に変わる（2026-12 に 3 回起きた）。
# 自分用の環境は COMPOSE_PROJECT_NAME と WP_PORT を両方指定して作る（docs/development.md）。

# 既定のプロジェクト名（compose.yml の name）での WordPress のコンテナ名
WPEM_SHARED_CONTAINER=wp-evo-manager-wordpress-1
WPEM_PLUGIN_MOUNT=/var/www/html/wp-content/plugins/wp-evo-manager

wpem_compose_guard() {
  local project="${COMPOSE_PROJECT_NAME:-}" port="${WP_PORT:-}"

  # 片方だけの指定は、どちらの環境を書き換えるかが食い違う（ポートは自分用・コンテナは共有、など）
  if { [ -n "$project" ] && [ -z "$port" ]; } || { [ -z "$project" ] && [ -n "$port" ]; }; then
    echo "COMPOSE_PROJECT_NAME と WP_PORT は両方指定してください（片方だけだと共有の環境を書き換えます）。" >&2
    exit 1
  fi
  [ -n "$project" ] && return 0

  # 既定のプロジェクトのコンテナが、ほかのチェックアウトをマウントしていれば止める。
  # コンテナがない（CI・最初の setup）か、このチェックアウトをマウントしているなら、そのまま進める
  local mounted here
  mounted=$(docker inspect "$WPEM_SHARED_CONTAINER" \
    --format "{{range .Mounts}}{{if eq .Destination \"$WPEM_PLUGIN_MOUNT\"}}{{.Source}}{{end}}{{end}}" 2>/dev/null) || return 0
  here="$(pwd -P)/plugin/wp-evo-manager"
  if [ -n "$mounted" ] && [ "$mounted" != "$here" ]; then
    echo "共有の環境（$WPEM_SHARED_CONTAINER）は別のチェックアウトを使っています:" >&2
    echo "  $mounted" >&2
    echo "このまま進めるとコンテナが作り直されます。自分用の環境で動かしてください:" >&2
    echo "  export COMPOSE_PROJECT_NAME=wpem-<作業名> WP_PORT=<8088 以外の番号>" >&2
    exit 1
  fi
}
