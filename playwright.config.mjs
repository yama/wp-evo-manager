// E2E テスト設定。事前に `docker compose up -d && ./bin/setup.sh` で検証環境を起動しておく。
import { defineConfig } from '@playwright/test';

const baseURL = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './tests/e2e/global-setup.mjs',
  use: {
    baseURL,
    storageState: 'test-results/.auth/admin.json',
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
    locale: 'ja-JP',
  },
});
