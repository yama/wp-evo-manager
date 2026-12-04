// 編集画面の AI アシスタント（includes/class-ai-assistant.php・components/AiAssistant.jsx）。
// AI への問い合わせ（POST /wpem/v1/ai/chat）は page.route で差し替える（外部に送らない・API キーが要らない）。
// CI の環境には AI の事業者のプラグインがないので、差し替えない問い合わせは「事業者が未設定」になる。
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, createPage, deletePages, unique, saveSettings, toast, asRole, holdRequests } from './helpers.mjs';

// 設定（wpem_ai_enabled）をこのファイルの中で切り替えるので、順に流す
test.describe.configure({ mode: 'serial' });

const isChat = (url) => decodeURIComponent(url.href).includes('/wpem/v1/ai/chat');

/** AI の返事を差し替え、送られた本体を記録する */
async function mockAi(page, reply) {
  const sent = [];
  await page.route(isChat, (route) => {
    const data = route.request().postDataJSON();
    sent.push(data);
    return route.fulfill({ json: { text: typeof reply === 'function' ? reply(data) : reply } });
  });
  return sent;
}

/**
 * 画面の起動データの AI の状態を「使える」にする（CI には事業者のプラグインも API キーもないため。AI の返事は mockAi で差し替える）。
 * 起動データは読み込み時のインラインのスクリプトで window.wpemBoot に入るので、入るときに書き換える
 */
async function forceReady(page) {
  await page.addInitScript(() => {
    let boot;
    Object.defineProperty(window, 'wpemBoot', {
      configurable: true,
      get: () => boot,
      set: (value) => {
        boot = value;
        if (boot && boot.ai) boot.ai.status = 'ready';
      },
    });
  });
}

const panel = (page) => page.locator('.wpem-ai-panel');
const editorContent = (page) => page.evaluate(() => window.tinymce.activeEditor.getContent());

test.describe('AI アシスタント', () => {
  let pageId;

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await openManager(page);
    pageId = (await createPage(page, unique('AI'), { content: '<p>元の本文です。</p>' })).id;
    await page.close();
  });

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: false });
    await deletePages(page, [pageId]);
    await page.close();
  });

  test('設定がオフ（既定）のときは、編集画面にボタンを出さず、REST も断る', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: false });
    await openManager(page, `resource/${pageId}`);
    await expect(page.locator('.wpem-edit .wpem-input--title')).toBeVisible();
    await expect(page.locator('.wpem-btn', { hasText: 'AI アシスタント' })).toHaveCount(0);
    const err = await restError(page, { path: '/wpem/v1/ai/chat', method: 'POST', data: { post: pageId, task: 'review' } });
    expect(err).toMatchObject({ code: 'wpem_ai_disabled', status: 403 });
  });

  test('設定画面でオンにして保存すると、再読み込みなしで編集画面にボタンが出る', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: false });
    await openManager(page, 'settings/manager');
    const toggle = page.locator('.wpem-check', { hasText: '編集画面に AI アシスタントを表示する' }).locator('input');
    await toggle.check();
    await page.locator('.wpem-screen-header .wpem-btn--primary', { hasText: '保存' }).click();
    await expect(toast(page, '設定を保存しました', 'success')).toBeVisible();
    // 同じ画面の中で、ハッシュだけを変えて編集画面へ移る（読み込み直さない）
    await page.evaluate((id) => (window.location.hash = `#/resource/${id}`), pageId);
    await expect(page.locator('.wpem-btn', { hasText: 'AI アシスタント' })).toBeVisible();
  });

  test('オンにすると、編集中の（未保存の）記事を送ってレビューを頼め、返事を本文に挿入できる', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await forceReady(page);
    const sent = await mockAi(page, '一つ目の提案。\n\n二つ目の提案。');
    await openManager(page, `resource/${pageId}`);
    // 保存していないタイトルの変更も送られる
    await page.locator('#wpem-title').fill('未保存のタイトル');
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    await panel(page).locator('.wpem-btn', { hasText: 'レビュー' }).click();
    const reply = panel(page).locator('.wpem-ai-msg--assistant');
    await expect(reply).toContainText('二つ目の提案。');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ post: pageId, task: 'review', messages: [], context: { title: '未保存のタイトル' } });
    expect(sent[0].context.content).toContain('元の本文です。');

    await reply.locator('.wpem-btn', { hasText: '本文に挿入' }).click();
    await expect(toast(page, '本文に挿入しました', 'success')).toBeVisible();
    await expect.poll(() => editorContent(page)).toContain('<p>二つ目の提案。</p>');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
  });

  test('タイトル案は案ごとに「タイトルに使う」で反映でき、自由な相談はそれまでの会話と一緒に送る', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await forceReady(page);
    const sent = await mockAi(page, (data) => (data.task === 'titles' ? '1. 案その一\n2. 「案その二」' : '短くしました。'));
    await openManager(page, `resource/${pageId}`);
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    await panel(page).locator('.wpem-btn', { hasText: 'タイトル案' }).click();
    const second = panel(page).locator('.wpem-ai-titles li', { hasText: '案その二' });
    await second.locator('.wpem-btn', { hasText: 'タイトルに使う' }).click();
    await expect(page.locator('#wpem-title')).toHaveValue('案その二');
    await expect(page.locator('.wpem-dirty')).toBeVisible();

    const input = panel(page).getByRole('textbox', { name: 'AI アシスタントへのメッセージ' });
    await input.fill('もっと短く');
    await input.press('Enter');
    await expect(panel(page).locator('.wpem-ai-msg--assistant').last()).toContainText('短くしました。');
    expect(sent[1]).toMatchObject({
      task: 'chat',
      messages: [
        { role: 'user', text: 'タイトル案' },
        { role: 'assistant', text: '1. 案その一\n2. 「案その二」' },
        { role: 'user', text: 'もっと短く' },
      ],
    });
  });

  test('失敗した依頼はエラーとして出し、次の相談の履歴には含めない', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await forceReady(page);
    let calls = 0;
    const sent = [];
    await page.route(isChat, (route) => {
      sent.push(route.request().postDataJSON());
      calls++;
      return calls === 1
        ? route.fulfill({ status: 502, json: { code: 'wpem_ai_failed', message: 'AI への問い合わせに失敗しました: E2E', data: { status: 502 } } })
        : route.fulfill({ json: { text: 'こんどは答えます。' } });
    });
    await openManager(page, `resource/${pageId}`);
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    await panel(page).locator('.wpem-btn', { hasText: '校正' }).click();
    await expect(panel(page).locator('.wpem-ai-msg.is-error')).toContainText('AI への問い合わせに失敗しました: E2E');
    const input = panel(page).getByRole('textbox', { name: 'AI アシスタントへのメッセージ' });
    await input.fill('もう一度');
    await input.press('Enter');
    await expect(panel(page).locator('.wpem-ai-msg--assistant').last()).toContainText('こんどは答えます。');
    expect(sent[1].messages).toEqual([{ role: 'user', text: 'もう一度' }]);
  });

  test('返事を待つ間は「中止」で待つのをやめられ、中止した依頼は次の相談の履歴に含めない', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await forceReady(page);
    const held = await holdRequests(page, isChat);
    await openManager(page, `resource/${pageId}`);
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    await panel(page).locator('.wpem-btn', { hasText: 'レビュー' }).click();
    await held.posted;
    const waiting = panel(page).locator('.wpem-ai-msg--busy');
    await expect(waiting).toContainText('考えています…');
    await waiting.locator('.wpem-btn', { hasText: '中止' }).click();
    await expect(panel(page).locator('.wpem-ai-msg.is-canceled')).toContainText('中止しました。');
    await expect(waiting).toHaveCount(0);
    held.release();
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    // 中止した依頼は、次の相談の履歴に含めない
    const sent = await mockAi(page, '答えます。');
    const input = panel(page).getByRole('textbox', { name: 'AI アシスタントへのメッセージ' });
    await input.fill('続けて');
    await input.press('Enter');
    await expect(panel(page).locator('.wpem-ai-msg--assistant').last()).toContainText('答えます。');
    expect(sent[0].messages).toEqual([{ role: 'user', text: '続けて' }]);
  });

  test('4,000 字を超える相談は送らずに知らせ、入力を残す', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await forceReady(page);
    const sent = await mockAi(page, '答えます。');
    await openManager(page, `resource/${pageId}`);
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    const input = panel(page).getByRole('textbox', { name: 'AI アシスタントへのメッセージ' });
    const long = 'あ'.repeat(4001);
    await input.fill(long);
    await input.press('Enter');
    await expect(toast(page, '4,000 文字まで', 'error')).toBeVisible();
    await expect(input).toHaveValue(long);
    expect(sent).toEqual([]);
  });

  test('空の返事が届いても、パネルは止まらずに続けて使える', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await forceReady(page);
    const sent = await mockAi(page, () => (sent.length === 1 ? '' : '二回目の返事。'));
    await openManager(page, `resource/${pageId}`);
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    await panel(page).locator('.wpem-btn', { hasText: 'レビュー' }).click();
    // 空の返事は、すぐ出し切ったことになり、操作のボタンが出る
    await expect(panel(page).locator('.wpem-ai-msg--assistant .wpem-btn', { hasText: 'コピー' })).toHaveCount(1);
    await panel(page).locator('.wpem-btn', { hasText: '校正' }).click();
    await expect(panel(page).locator('.wpem-ai-msg--assistant').last()).toContainText('二回目の返事。');
  });

  test('事業者が設定されていないときは、パネルで接続の設定を案内して依頼を送れないようにし、REST は 400 を返す', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    await openManager(page, `resource/${pageId}`);
    await page.locator('.wpem-btn', { hasText: 'AI アシスタント' }).click();
    await expect(panel(page).locator('.wpem-notice--warning a', { hasText: '設定 → 接続' })).toHaveAttribute('href', /options-connectors\.php$/);
    // 送っても失敗するので、依頼のボタンと入力欄は使えない
    await expect(panel(page).locator('.wpem-btn', { hasText: 'レビュー' })).toBeDisabled();
    await expect(panel(page).getByRole('textbox', { name: 'AI アシスタントへのメッセージ' })).toBeDisabled();
    const err = await restError(page, { path: '/wpem/v1/ai/chat', method: 'POST', data: { post: pageId, task: 'review' } });
    expect(err).toMatchObject({ code: 'wpem_ai_no_provider', status: 400 });
  });

  test('その記事を編集できない人（投稿者が他人の固定ページ）には REST を許さない', async ({ page, browser }) => {
    await openManager(page);
    await saveSettings(page, { wpem_ai_enabled: true });
    const err = await asRole(browser, 'author', (p) => p.evaluate((id) => window.wp.apiFetch({ path: '/wpem/v1/ai/chat', method: 'POST', data: { post: id, task: 'review' } }).then(() => null, (e) => ({ status: e.data && e.data.status })), pageId));
    expect(err).toEqual({ status: 403 });
    // 確かめの前提: 管理者は同じ記事で権限の検査を通る（事業者が未設定なので 400）
    expect((await restError(page, { path: '/wpem/v1/ai/chat', method: 'POST', data: { post: pageId, task: 'review' } })).status).toBe(400);
    expect(await rest(page, { path: `/wp/v2/pages/${pageId}?_fields=id` })).toEqual({ id: pageId });
  });
});
