#!/usr/bin/env bash
# 開発環境を完全に破棄（DB・WordPress ボリュームを削除）
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose --profile cli down -v
