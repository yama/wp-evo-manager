#!/usr/bin/env bash
# 互換性検証用: Web 制作でよく使われるプラグインを WordPress.org から導入して有効化する。
#   ./bin/install-plugins.sh            すべて導入
#   ./bin/install-plugins.sh light      重いもの（WooCommerce・Elementor）を除く
# 当プラグインの「導入前の状態」は有効化時に記録済みのため、ここで有効化したものは「導入後に有効化」として扱われる。
set -euo pipefail
cd "$(dirname "$0")/.."

PLUGINS=(
  contact-form-7           # フォーム
  wordpress-seo            # Yoast SEO
  advanced-custom-fields   # ACF
  custom-post-type-ui      # CPT UI
  wp-multibyte-patch       # 日本語環境の定番
  siteguard                # SiteGuard WP Plugin（国産セキュリティ）
  all-in-one-wp-migration  # 移行
  updraftplus              # バックアップ
  duplicate-post           # Yoast Duplicate Post
  redirection              # リダイレクト管理
  classic-editor           # クラシックエディター
)
if [ "${1:-}" != "light" ]; then
  PLUGINS+=(woocommerce elementor)
fi

./bin/wp plugin install "${PLUGINS[@]}" --activate
# プラグインに合わせたサンプル（お問い合わせフォームの設置、ショップの公開、商品など）
./bin/wp eval-file /dev-scripts/seed-plugins.php
./bin/wp plugin list --fields=name,status,version
