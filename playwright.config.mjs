// E2E テスト設定。事前に `docker compose up -d && ./bin/setup.sh` で検証環境を起動しておく。
import { defineConfig } from '@playwright/test';

const baseURL = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;
// CI（GitHub Actions。.github/workflows/ci.yml）では、一時的な失敗に備えて 1 回だけやり直し、HTML のレポートも残す
const ci = !!process.env.CI;
// マルチサイトの環境（./bin/setup-multisite.sh）では tests/e2e/multisite.spec.mjs だけを、ほかの環境ではそれ以外を流す
const multisite = !!process.env.E2E_MULTISITE;

export default defineConfig({
  testDir: 'tests/e2e',
  ...(multisite
    ? { testMatch: '**/multisite.spec.mjs' }
    : {
        // 見た目の比較は、CI では別のジョブで流す（E2E は 4 つに分けて流すため、見た目の比較は 1 か所だけにする）
        testIgnore: ['**/multisite.spec.mjs', ...(process.env.E2E_SKIP_VISUAL ? ['**/visual.spec.mjs'] : [])],
      }),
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
