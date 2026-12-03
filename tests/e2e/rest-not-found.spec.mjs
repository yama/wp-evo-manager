// 投稿の ID を受ける当プラグインの REST（/wpem/v1）: 存在しない ID は 404（wpem_not_found）、権限のない既存の ID は 403。
// 存在の有無は権限より先に返す（コアの /wp/v2/posts/<id> と同じ方針。Rest_Util::post_permission()）
import { test, expect } from '@playwright/test';
import { MANAGER, rest, restError, createPage, deletePages, unique, asRole } from './helpers.mjs';

// 対象のルート。post は投稿の ID、rev はリビジョンの ID（restore だけが受ける）
const ROUTES = [
  ['GET /fields/{id}', (post) => ({ path: `/wpem/v1/fields/${post}` })],
  ['POST /fields/{id}', (post) => ({ path: `/wpem/v1/fields/${post}`, method: 'POST', data: {} })],
  ['GET /tree/path/{id}', (post) => ({ path: `/wpem/v1/tree/path/${post}` })],
  ['POST /tree/move', (post) => ({ path: '/wpem/v1/tree/move', method: 'POST', data: { id: post, target: 0, position: 'inside' } })],
  ['POST /tree/duplicate', (post) => ({ path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: post } })],
  ['POST /tree/untrash', (post) => ({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: post } })],
  ['GET /revisions', (post) => ({ path: `/wpem/v1/revisions?post=${post}` })],
  ['POST /revisions/restore', (post, rev) => ({ path: '/wpem/v1/revisions/restore', method: 'POST', data: { id: rev } })],
  ['GET /lock/{id}', (post) => ({ path: `/wpem/v1/lock/${post}` })],
  ['POST /lock/{id}', (post) => ({ path: `/wpem/v1/lock/${post}`, method: 'POST' })],
  ['DELETE /lock/{id}', (post) => ({ path: `/wpem/v1/lock/${post}`, method: 'DELETE' })],
];

/** ルートごとに呼んで、[ルート名, 状態コード, エラーのコード] の一覧を返す */
async function statuses(page, post, rev) {
  const out = [];
  for (const [name, build] of ROUTES) {
    // eslint-disable-next-line no-await-in-loop
    const e = await restError(page, build(post, rev));
    out.push([name, e && e.status, e && e.code]);
  }
  return out;
}

test.describe('REST: 存在しない ID と権限のない ID', () => {
  let existing = 0; // 管理者のページ（寄稿者は編集できない）
  let revision = 0; // そのページのリビジョン
  let gone = 0; // 作って完全に削除したページの ID（確実に存在しない）

  test.beforeAll(async ({ browser }) => {
    await asRole(browser, 'admin', async (page) => {
      const p = await createPage(page, unique('NotFound'), { content: '<p>最初</p>' });
      existing = p.id;
      await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>リビジョンを作る</p>' } });
      revision = (await rest(page, { path: `/wp/v2/pages/${p.id}/revisions?_fields=id` }))[0].id;
      gone = (await createPage(page, unique('NotFoundGone'))).id;
      await deletePages(page, [gone]);
    });
  });

  test.afterAll(async ({ browser }) => {
    await asRole(browser, 'admin', (page) => deletePages(page, [existing]));
  });

  test('管理者が存在しない ID を渡すと、どのルートも 404（wpem_not_found）を返す', async ({ page }) => {
    await page.goto(MANAGER);
    await page.waitForFunction(() => window.wp && window.wp.apiFetch);
    // restore は投稿の ID もリビジョンでない ID として 404 になる
    expect(await statuses(page, gone, gone)).toEqual(ROUTES.map(([name]) => [name, 404, 'wpem_not_found']));
    // リビジョンでない既存の投稿の ID も、restore では「リビジョンがない」の 404
    expect(await restError(page, { path: '/wpem/v1/revisions/restore', method: 'POST', data: { id: existing } })).toMatchObject({ status: 404, code: 'wpem_not_found' });
  });

  test('寄稿者が他人のページの ID を渡すと 403 を返し、存在しない ID はコアの REST と同じく 404 を返す', async ({ browser }) => {
    await asRole(browser, 'contributor', async (page) => {
      expect(await statuses(page, existing, revision)).toEqual(ROUTES.map(([name]) => [name, 403, 'rest_forbidden']));
      expect(await statuses(page, gone, gone)).toEqual(ROUTES.map(([name]) => [name, 404, 'wpem_not_found']));
      // コアの REST も、権限のないユーザーに存在しない ID を 404 で返す（同じ方針）
      expect((await restError(page, { path: `/wp/v2/pages/${gone}?context=edit` })).status).toBe(404);
    });
  });
});
