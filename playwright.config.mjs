// E2E テスト設定。事前に `docker compose up -d && ./bin/setup.sh` で検証環境を起動しておく。
import { defineConfig } from '@playwright/test';

const baseURL = process.env.WP_BASE_URL || new URL(`http://localhost:${process.env.WP_PORT || 80}`).origin; // 80 番は :80 を省いた形（ブラウザの URL と比べるため）
// CI（GitHub Actions。.github/workflows/ci.yml）では、一時的な失敗に備えて 1 回だけやり直し、HTML のレポートも残す
const ci = !!process.env.CI;
// マルチサイトの環境（./bin/setup-multisite.sh）では tests/e2e/multisite.spec.mjs だけを、ほかの環境ではそれ以外を流す
const multisite = !!process.env.E2E_MULTISITE;
// 対象の下限（WordPress 7.0）で確かめるとき（CI の e2e-min-wp）は tests/e2e/smoke.spec.mjs だけを流す。
// ほかのファイルと確かめることが重なるので、ふだんの環境では流さない
const smoke = !!process.env.E2E_SMOKE;

export default defineConfig({
  testDir: 'tests/e2e',
  ...(multisite
    ? { testMatch: '**/multisite.spec.mjs' }
    : smoke
      ? { testMatch: '**/smoke.spec.mjs' }
      : {
          // 見た目の比較は、CI では別のジョブで流す（E2E は 6 つに分けて流すため、見た目の比較は 1 か所だけにする）
          testIgnore: ['**/multisite.spec.mjs', '**/smoke.spec.mjs', ...(process.env.E2E_SKIP_VISUAL ? ['**/visual.spec.mjs'] : [])],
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
