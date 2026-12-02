// 公開終了日時（MODX の unpub_date にあたる。includes/class-unpublish.php）:
// 編集画面での設定・検証・解除、ツリーの印、ホームのサイトスケジュール、WP-Cron の予定と実行、取りこぼしへの備え。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { openManager, rest, restError, createPage, deletePages, treeNode, ensurePagesExpanded, unique } from './helpers.mjs';

/** WP-CLI で PHP を実行し、出力を返す（メタ・WP-Cron の予定の確認と、公開終了の実行のため） */
const wpEval = (code) => execFileSync('./bin/wp', ['eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
/** WP-CLI のコマンド。失敗しても止めない（WP-Cron が先に実行して、予定がもう無い場合がある） */
const wpTry = (...args) => {
  try {
    execFileSync('./bin/wp', args, { stdio: 'ignore' });
  } catch (e) {
    /* 予定が無いときは失敗する */
  }
};

/** サイトの時刻（datetime-local と同じ "YYYY-MM-DDTHH:MM"）。minutes 分後 */
const siteTime = (page, minutes) => page.evaluate((m) => new Date(Date.now() + (window.wpemBoot.site.gmtOffset || 0) * 3600000 + m * 60000).toISOString().slice(0, 16), minutes);
/** 同じ時刻の GMT（メタの形 "YYYY-MM-DD HH:MM:SS"） */
const toGmt = (page, local) => page.evaluate((v) => new Date(new Date(`${v}:00Z`).getTime() - (window.wpemBoot.site.gmtOffset || 0) * 3600000).toISOString().slice(0, 19).replace('T', ' '), local);

const DAY = 24 * 60;
const getPage = (page, id) => rest(page, { path: `/wp/v2/pages/${id}?context=edit` });
const setUnpublish = (page, id, at, to = 'draft') => rest(page, { path: `/wp/v2/pages/${id}`, method: 'POST', data: { wpem_unpublish: { at: at ? `${at}:00` : '', to } } });
/** メタ（日時|公開終了後）と、WP-Cron の予定の時刻（無ければ 0） */
const state = (id) => {
  const [at, to, next] = wpEval(`echo get_post_meta(${id}, "_wpem_unpublish_at", true), "|", (metadata_exists("post", ${id}, "_wpem_unpublish_to") ? get_post_meta(${id}, "_wpem_unpublish_to", true) : ""), "|", (int) wp_next_scheduled("wpem_unpublish", array(${id}));`).split('|');
  return { at, to, next: parseInt(next, 10) };
};
/** 公開終了日時を過去にする（期限が来た状態を作る）。WP-Cron に先に実行されないよう、予定は消しておく */
const makeOverdue = (id) => wpEval(`update_post_meta(${id}, "_wpem_unpublish_at", gmdate("Y-m-d H:i:s", time() - 600)); wp_clear_scheduled_hook("wpem_unpublish", array(${id}));`);

const openSettings = async (page, id) => {
  await openManager(page, `resource/${id}`);
  await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
  await expect(page.locator('#wpem-unpublish-at')).toBeVisible();
};
const saveButton = (page) => page.locator('.wpem-btn--primary', { hasText: '更新' });

test.describe('公開終了日時', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('編集画面で設定すると、メタと予定ができ、ツリーの印とホームのサイトスケジュールに出る', async ({ page }) => {
    await openManager(page);
    const title = unique('Unpub');
    const p = await createPage(page, title);
    created.push(p.id);
    await openSettings(page, p.id);
    // 日時を入れるまで「公開終了後」は出さない
    await expect(page.locator('#wpem-unpublish-to')).toHaveCount(0);
    const at = await siteTime(page, 2 * DAY);
    await page.locator('#wpem-unpublish-at').fill(at);
    await expect(page.locator('#wpem-unpublish-to')).toHaveValue('draft');
    await expect(page.locator('#wpem-unpublish-to option')).toHaveText(['下書きに戻す', '非公開にする', 'ゴミ箱へ移動']);
    await page.locator('#wpem-unpublish-to').selectOption('private');
    await saveButton(page).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();

    // REST の項目（サイトの時刻）と、メタ（GMT）・WP-Cron の予定
    const saved = await getPage(page, p.id);
    expect(saved.wpem_unpublish).toEqual({ at: `${at}:00`, to: 'private' });
    expect(saved.status).toBe('publish');
    const gmt = await toGmt(page, at);
    const s = state(p.id);
    expect(s.at).toBe(gmt);
    expect(s.to).toBe('private');
    expect(s.next).toBe(Date.parse(`${gmt.replace(' ', 'T')}Z`) / 1000);

    // 編集画面の概要と、読み込み直したあとの入力欄
    await expect(page.locator('.wpem-unpublish-summary')).toContainText('に公開終了');
    await openSettings(page, p.id);
    await expect(page.locator('#wpem-unpublish-at')).toHaveValue(at);
    await expect(page.locator('#wpem-unpublish-to')).toHaveValue('private');

    // ツリーの印（砂時計。ツールチップに日時）
    await ensurePagesExpanded(page);
    const flag = treeNode(page, title).locator('.wpem-node__flag--unpublish');
    await expect(flag).toBeVisible();
    await expect(flag).toHaveAttribute('title', /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2} に公開終了$/);

    // ホームのサイトスケジュール（予約公開と同じ表に、種類を付けて出す）
    await openManager(page);
    const row = page.locator('.wpem-schedule__row.is-unpublish', { hasText: title });
    await expect(row).toBeVisible();
    await expect(row.locator('.wpem-badge--unpublish')).toHaveText('公開終了');
    await expect(page.locator('.wpem-panel__title', { hasText: 'サイトスケジュール（予約公開・公開終了）' })).toBeVisible();
  });

  test('ホームのサイトスケジュールは、予約公開と公開終了を日時の早い順に並べる', async ({ page }) => {
    await openManager(page);
    const first = unique('Unpub');
    const a = await createPage(page, first);
    created.push(a.id);
    // 予約公開（1 時間後）で、公開終了日時（2 時間後）もあるページ: 2 行になる
    const publishAt = await siteTime(page, 60);
    const unpublishAt = await siteTime(page, 120);
    await rest(page, { path: `/wp/v2/pages/${a.id}`, method: 'POST', data: { date: `${publishAt}:00`, status: 'publish', wpem_unpublish: { at: `${unpublishAt}:00`, to: 'draft' } } });
    expect((await getPage(page, a.id)).status).toBe('future');
    expect(state(a.id).next).toBeGreaterThan(0);
    await openManager(page);
    const rows = page.locator('.wpem-schedule__row', { hasText: first });
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveClass(/is-publish/);
    await expect(rows.nth(0).locator('.wpem-badge')).toHaveText('公開');
    await expect(rows.nth(1)).toHaveClass(/is-unpublish/);
    // ツリーでは、予約の印（時計）と公開終了の印（砂時計）の両方が付く
    await ensurePagesExpanded(page);
    await expect(treeNode(page, first).locator('.wpem-node__flag')).toHaveCount(2);
  });

  test('過去の日時・公開日時より前の日時は保存できない', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Unpub'));
    created.push(p.id);
    await openSettings(page, p.id);

    // 過去の日時
    await page.locator('#wpem-unpublish-at').fill(await siteTime(page, -60));
    await expect(page.locator('#wpem-unpublish-error')).toHaveText('公開終了日時には、現在より後の日時を指定してください。');
    await saveButton(page).click();
    await expect(page.locator('.wpem-toast--error', { hasText: '現在より後の日時' })).toBeVisible();
    expect((await getPage(page, p.id)).wpem_unpublish.at).toBe('');

    // 公開日時（5 日後の予約）より前の日時
    await page.locator('#wpem-date').fill(await siteTime(page, 5 * DAY));
    await page.locator('#wpem-unpublish-at').fill(await siteTime(page, 3 * DAY));
    await expect(page.locator('#wpem-unpublish-error')).toHaveText('公開終了日時には、公開日時より後の日時を指定してください。');
    await saveButton(page).click();
    await expect(page.locator('.wpem-toast--error', { hasText: '公開日時より後の日時' })).toBeVisible();
    const after = await getPage(page, p.id);
    expect(after.wpem_unpublish.at).toBe('');
    expect(after.status).toBe('publish');
    expect(state(p.id)).toEqual({ at: '', to: '', next: 0 });

    // 公開日時より後にすれば保存できる
    await page.locator('#wpem-unpublish-at').fill(await siteTime(page, 6 * DAY));
    await expect(page.locator('#wpem-unpublish-error')).toHaveCount(0);
    await saveButton(page).click();
    await expect(page.locator('.wpem-toast', { hasText: '予約しました' }).first()).toBeVisible();
    expect((await getPage(page, p.id)).wpem_unpublish.at).not.toBe('');
  });

  test('サーバーでも検証する（過去・公開日時より前・不正な形式・本体は保存されない）', async ({ page }) => {
    await openManager(page);
    const title = unique('Unpub');
    const p = await createPage(page, title);
    created.push(p.id);
    const post = (data) => restError(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data });
    expect((await post({ title: `${title} 改`, wpem_unpublish: { at: `${await siteTime(page, -5)}:00`, to: 'draft' } })).code).toBe('wpem_unpublish_past');
    expect((await post({ wpem_unpublish: { at: '2099-02-30T10:00:00', to: 'draft' } })).code).toBe('wpem_unpublish_invalid');
    expect((await post({ wpem_unpublish: { at: 'tomorrow', to: 'draft' } })).code).toBe('wpem_unpublish_invalid');
    expect((await post({ date: `${await siteTime(page, 5 * DAY)}:00`, wpem_unpublish: { at: `${await siteTime(page, 3 * DAY)}:00`, to: 'draft' } })).code).toBe('wpem_unpublish_before_publish');
    expect((await post({ wpem_unpublish: { at: `${await siteTime(page, DAY)}:00`, to: 'delete' } })).status).toBe(400);
    // どれも、本体（タイトル・公開日時）は変わっていない
    const cur = await getPage(page, p.id);
    expect(cur.title.raw).toBe(title);
    expect(cur.status).toBe('publish');
    expect(cur.wpem_unpublish.at).toBe('');

    // 公開終了日時があるページの公開日時だけを、その日時より後へ変えることもできない
    await setUnpublish(page, p.id, await siteTime(page, 3 * DAY));
    expect((await post({ date: `${await siteTime(page, 5 * DAY)}:00` })).code).toBe('wpem_unpublish_before_publish');
    // コアの REST API の meta（GMT）から書く場合も同じ
    expect((await post({ meta: { _wpem_unpublish_at: '2020-01-01 00:00:00' } })).code).toBe('wpem_unpublish_past');
    // 日時として読めない値は、予定の取り消しとは扱わずにエラーにする（予定もほかの項目も変わらない）
    const before = state(p.id);
    expect((await post({ title: `${title} 改`, meta: { _wpem_unpublish_at: '2099-02-30 10:00:00' } })).code).toBe('wpem_unpublish_invalid');
    expect(state(p.id)).toEqual(before);
    expect((await getPage(page, p.id)).title.raw).toBe(title);
  });

  test('状態の変更に失敗したときは、公開終了日時と予定を残す（次の確認でやり直せる）', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Unpub'));
    created.push(p.id);
    await setUnpublish(page, p.id, await siteTime(page, DAY));
    makeOverdue(p.id);
    const at = state(p.id).at;
    // 投稿の更新を失敗させて実行し、同じ処理の中で結果を確かめる（戻した予定は期限を過ぎているため、WP-Cron がすぐに実行することがある）
    const [status, keptAt, keptTo, next] = wpEval(
      `add_filter("wp_insert_post_empty_content", "__return_true"); do_action("wpem_unpublish", ${p.id}); echo get_post_status(${p.id}), "|", get_post_meta(${p.id}, "_wpem_unpublish_at", true), "|", get_post_meta(${p.id}, "_wpem_unpublish_to", true), "|", (int) wp_next_scheduled("wpem_unpublish", array(${p.id}));`
    ).split('|');
    expect(status).toBe('publish');
    expect(keptAt).toBe(at);
    expect(keptTo).toBe('draft');
    expect(parseInt(next, 10)).toBeGreaterThan(0);
  });

  test('「クリア」して保存すると、メタ・予定・ツリーの印が消える', async ({ page }) => {
    await openManager(page);
    const title = unique('Unpub');
    const p = await createPage(page, title);
    created.push(p.id);
    await setUnpublish(page, p.id, await siteTime(page, DAY), 'trash');
    expect(state(p.id).next).toBeGreaterThan(0);
    await openSettings(page, p.id);
    await ensurePagesExpanded(page);
    await expect(treeNode(page, title).locator('.wpem-node__flag--unpublish')).toBeVisible();
    await expect(page.locator('.wpem-unpublish-summary')).toBeVisible();
    await page.locator('.wpem-field', { has: page.locator('#wpem-unpublish-at') }).locator('.wpem-btn', { hasText: 'クリア' }).click();
    await expect(page.locator('#wpem-unpublish-at')).toHaveValue('');
    await expect(page.locator('#wpem-unpublish-to')).toHaveCount(0);
    await saveButton(page).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    expect((await getPage(page, p.id)).wpem_unpublish).toEqual({ at: '', to: 'draft' });
    expect(state(p.id)).toEqual({ at: '', to: '', next: 0 });
    await expect(treeNode(page, title).locator('.wpem-node__flag--unpublish')).toHaveCount(0);
    await expect(page.locator('.wpem-unpublish-summary')).toHaveCount(0);
  });

  for (const [to, label] of [
    ['draft', '下書きに戻す'],
    ['private', '非公開にする'],
    ['trash', 'ゴミ箱へ移動'],
  ]) {
    test(`期限が来て実行されると「${label}」のとおりの状態になり、メタと予定が消える`, async ({ page }) => {
      await openManager(page);
      const content = '<div class="box"><iframe src="https://example.com/"></iframe><script>var unpub = 1;</script></div>';
      const p = await createPage(page, unique('Unpub'), { content });
      created.push(p.id);
      await setUnpublish(page, p.id, await siteTime(page, DAY), to);

      // まだ期限が来ていないときは、実行しても何も変わらない（予定も残る）
      wpEval(`do_action("wpem_unpublish", ${p.id});`);
      expect((await getPage(page, p.id)).status).toBe('publish');
      expect(state(p.id).next).toBeGreaterThan(0);

      makeOverdue(p.id);
      wpEval(`do_action("wpem_unpublish", ${p.id});`);
      const after = await getPage(page, p.id);
      expect(after.status).toBe(to);
      expect(after.wpem_unpublish.at).toBe('');
      expect(state(p.id)).toEqual({ at: '', to: '', next: 0 });
      // WP-Cron（ログインユーザーなし）で動いても、本文は削られない
      expect(after.content.raw).toBe(content);
    });
  }

  test('WP-Cron の予定（wpem_unpublish）の実行で公開終了になる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Unpub'));
    created.push(p.id);
    await setUnpublish(page, p.id, await siteTime(page, DAY));
    // メタを過去にすると、予定もその時刻に組み直される。WP-CLI から予定を実行する（WP-Cron が先に実行していてもよい）
    wpEval(`update_post_meta(${p.id}, "_wpem_unpublish_at", gmdate("Y-m-d H:i:s", time() - 600));`);
    wpTry('cron', 'event', 'run', 'wpem_unpublish');
    expect((await getPage(page, p.id)).status).toBe('draft');
    expect(state(p.id)).toEqual({ at: '', to: '', next: 0 });
  });

  test('手動で下書きに戻す・ゴミ箱へ移す・削除すると予定が消え、公開し直すと予定が戻る', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Unpub'));
    created.push(p.id);
    await setUnpublish(page, p.id, await siteTime(page, DAY), 'private');
    const scheduled = state(p.id);
    expect(scheduled.next).toBeGreaterThan(0);

    // 下書きへ: 予定は消えるが、日時は残る（ツリーの印は出さない）
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { status: 'draft' } });
    expect(state(p.id)).toEqual({ ...scheduled, next: 0 });
    const tree = await rest(page, { path: `/wpem/v1/tree/children?post_type=page&parent=0&include=${p.id}` });
    expect(tree.nodes.find((n) => n.id === p.id).unpublish).toBe('');

    // 公開し直すと、同じ日時で予定が戻る
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { status: 'publish' } });
    expect(state(p.id)).toEqual(scheduled);
    const again = await rest(page, { path: `/wpem/v1/tree/children?post_type=page&parent=0&include=${p.id}` });
    expect(again.nodes.find((n) => n.id === p.id).unpublish).not.toBe('');

    // ゴミ箱へ → 予定が消える。復元 → 予定が戻る
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'DELETE' });
    expect(state(p.id).next).toBe(0);
    await rest(page, { path: `/wpem/v1/tree/untrash`, method: 'POST', data: { id: p.id } });
    expect((await getPage(page, p.id)).status).toBe('publish');
    expect(state(p.id)).toEqual(scheduled);

    // 完全に削除 → 予定が消える
    await rest(page, { path: `/wp/v2/pages/${p.id}?force=true`, method: 'DELETE' });
    expect(state(p.id)).toEqual({ at: '', to: '', next: 0 });
  });

  test('複製には公開終了日時を引き継がない', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Unpub'));
    created.push(p.id);
    await setUnpublish(page, p.id, await siteTime(page, DAY), 'trash');
    const copy = await rest(page, { path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: p.id } });
    created.push(copy.id);
    expect((await getPage(page, copy.id)).wpem_unpublish).toEqual({ at: '', to: 'draft' });
    expect(state(copy.id)).toEqual({ at: '', to: '', next: 0 });
    // 元のページの予定はそのまま
    expect(state(p.id).next).toBeGreaterThan(0);
  });

  test('期限を過ぎた日時が残ったまま公開し直しても、すぐには公開終了にせず、その日時を消す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Unpub'), { status: 'draft' });
    created.push(p.id);
    await setUnpublish(page, p.id, await siteTime(page, DAY));
    makeOverdue(p.id);
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { status: 'publish' } });
    expect((await getPage(page, p.id)).status).toBe('publish');
    expect(state(p.id)).toEqual({ at: '', to: '', next: 0 });
  });

  test('取りこぼしへの備え: 予定が失われていても、1 時間ごとの確認と管理画面のリクエストで公開終了になる', async ({ page }) => {
    await openManager(page);
    const a = await createPage(page, unique('Unpub'));
    const b = await createPage(page, unique('Unpub'));
    const later = await createPage(page, unique('Unpub'));
    created.push(a.id, b.id, later.id);
    await setUnpublish(page, a.id, await siteTime(page, DAY));
    await setUnpublish(page, b.id, await siteTime(page, DAY), 'private');
    await setUnpublish(page, later.id, await siteTime(page, DAY));

    // 1 時間ごとの確認（WP-Cron の wpem_unpublish_sweep）。予定が登録されていること
    expect(parseInt(wpEval('echo (int) wp_next_scheduled("wpem_unpublish_sweep");'), 10)).toBeGreaterThan(0);
    makeOverdue(a.id);
    wpEval('do_action("wpem_unpublish_sweep");');
    expect((await getPage(page, a.id)).status).toBe('draft');
    expect(state(a.id)).toEqual({ at: '', to: '', next: 0 });

    // 管理画面のリクエスト（5 分に 1 回まで。目印の transient を消して確認させる）
    makeOverdue(b.id);
    wpEval('delete_transient("wpem_unpublish_sweep");');
    await page.goto('/wp-admin/admin.php?page=wp-evo-manager&unpublish-sweep=1');
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await expect.poll(async () => (await getPage(page, b.id)).status).toBe('private');

    // 期限が来ていないものは、そのまま
    expect((await getPage(page, later.id)).status).toBe('publish');
    expect(state(later.id).next).toBeGreaterThan(0);
  });

  test('公開の権限がない寄稿者には「非公開にする」を選ばせない（サーバーでも拒否する）', async ({ browser }) => {
    const context = await browser.newContext({ storageState: 'test-results/.auth/contributor.json' });
    const page = await context.newPage();
    try {
      await openManager(page);
      const p = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('Unpub'), status: 'draft' } });
      try {
        const err = await restError(page, { path: `/wp/v2/posts/${p.id}`, method: 'POST', data: { wpem_unpublish: { at: `${await siteTime(page, DAY)}:00`, to: 'private' } } });
        expect(err.code).toBe('wpem_unpublish_forbidden');
        await openManager(page, `resource/${p.id}`);
        await page.locator('.wpem-tab', { hasText: '公開設定' }).click();
        await page.locator('#wpem-unpublish-at').fill(await siteTime(page, DAY));
        await expect(page.locator('#wpem-unpublish-to option')).toHaveText(['下書きに戻す', 'ゴミ箱へ移動']);
      } finally {
        await rest(page, { path: `/wp/v2/posts/${p.id}?force=true`, method: 'DELETE' }).catch(() => {});
      }
    } finally {
      await context.close();
    }
  });
});
