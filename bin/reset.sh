#!/usr/bin/env bash
# 開発環境を完全に破棄（DB・WordPress ボリュームを削除）
set -euo pipefail
cd "$(dirname "$0")/.."
# 共有の環境（80 番）を別のチェックアウトから作り直さない（bin/lib/compose-guard.sh）
source bin/lib/compose-guard.sh && wpem_compose_guard
docker compose --profile cli down -v
