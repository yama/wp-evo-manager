// E2E テスト設定。事前に `docker compose up -d && ./bin/setup.sh` で検証環境を起動しておく。
import { defineConfig } from '@playwright/test';

const baseURL = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;
// CI（GitHub Actions。.github/workflows/ci.yml）では、一時的な失敗に備えて 1 回だけやり直し、HTML のレポートも残す
const ci = !!process.env.CI;

export default defineConfig({
  testDir: 'tests/e2e',
  // 見た目の比較は、CI では別のステップで流す（基準画像と環境が違って一致しないことがあるため、失敗の扱いを分ける）
  testIgnore: process.env.E2E_SKIP_VISUAL ? ['**/visual.spec.mjs'] : [],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: ci ? 1 : 0,
  forbidOnly: ci,
  reporter: ci ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './tests/e2e/global-setup.mjs',
  use: {
    baseURL,
    storageState: 'test-results/.auth/admin.json',
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
    locale: 'ja-JP',
  },
});
