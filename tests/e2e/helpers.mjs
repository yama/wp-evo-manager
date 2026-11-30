// テスト用ヘルパー
import { expect } from '@playwright/test';

export const MANAGER = '/wp-admin/admin.php?page=wp-evo-manager';

/** Evo 管理画面を開いてアプリの起動を待つ */
export async function openManager(page, route = '') {
  // ハッシュだけが違う URL への goto は再読み込みにならないため、一度ページを離れる
  if (page.url().includes('page=wp-evo-manager')) await page.goto('about:blank');
  await page.goto(`${MANAGER}#/${route}`);
  await expect(page.locator('.wpem-shell')).toBeVisible();
  await expect(page.locator('.wpem-tree .wpem-node--root').first()).toBeVisible();
}

/** 画面内の wp.apiFetch（ノンス付き）で REST API を呼ぶ */
export function rest(page, options) {
  return page.evaluate((o) => window.wp.apiFetch(o), options);
}

/** 失敗が期待される REST 呼び出し。エラーオブジェクト（code など）を返す */
export function restError(page, options) {
  return page.evaluate((o) => window.wp.apiFetch(o).then(() => null, (e) => ({ code: e.code, message: e.message, status: e.data && e.data.status })), options);
}

/** テスト用の固定ページを作る */
export async function createPage(page, title, extra = {}) {
  return rest(page, { path: '/wp/v2/pages', method: 'POST', data: { title, status: 'publish', ...extra } });
}

export async function deletePages(page, ids) {
  for (const id of ids) {
    // eslint-disable-next-line no-await-in-loop
    await rest(page, { path: `/wp/v2/pages/${id}?force=true`, method: 'DELETE' }).catch(() => {});
  }
}

export function treeNode(page, title) {
  return page.locator('.wpem-tree .wpem-node', { has: page.locator('.wpem-node__title', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
}

/** ツリーで固定ページのルートを展開しておく */
export async function ensurePagesExpanded(page) {
  const root = page.locator('.wpem-tree__root', { hasText: '固定ページ' }).first();
  if ((await root.getAttribute('aria-expanded')) !== 'true') {
    await root.locator('.wpem-node--root .wpem-node__toggle').click();
  }
}

export const unique = (prefix) => `${prefix}-${Date.now().toString(36)}`;

/** スラッグから固定ページの ID を引く（環境によって ID が変わるため） */
export async function pageIdBySlug(page, slug) {
  const list = await rest(page, { path: `/wp/v2/pages?slug=${encodeURIComponent(slug)}&context=edit&_fields=id` });
  if (!list.length) throw new Error(`固定ページが見つかりません: ${slug}`);
  return list[0].id;
}
