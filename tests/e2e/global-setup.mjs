// 管理者・編集者でログインし、セッションを保存する。
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const baseURL = process.env.WP_BASE_URL || `http://localhost:${process.env.WP_PORT || 8088}`;

async function login(browser, user, pass, file) {
  const page = await browser.newPage();
  await page.goto(`${baseURL}/wp-login.php`);
  await page.fill('#user_login', user);
  await page.fill('#user_pass', pass);
  await page.click('#wp-submit');
  await page.waitForURL(/wp-admin/);
  await page.context().storageState({ path: file });
  await page.close();
}

export default async function globalSetup() {
  fs.mkdirSync('test-results/.auth', { recursive: true });
  const browser = await chromium.launch();
  await login(browser, 'admin', 'admin', 'test-results/.auth/admin.json');
  await login(browser, 'editor', 'editor', 'test-results/.auth/editor.json');
  await browser.close();
}
