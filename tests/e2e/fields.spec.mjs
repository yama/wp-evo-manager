// カスタムフィールド（編集画面の「カスタムフィールド」タブ、/wpem/v1/fields）。
// ACF の項目は、開発用のフィールドグループ（dev/mu-plugins/wpem-dev-acf-fields.php。キーは field_wpemdev_○○）を使う。
// ACF が入っていない環境（./bin/install-plugins.sh を実行していない）では、ACF の項目のテストは飛ばす。
// 登録済みのメタは、開発用の wpemdev_layout（enum）・wpemdev_priority（0〜10 の整数）を使う（dev/mu-plugins/wpem-dev-sample-types.php）。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { MANAGER, openManager, rest, restError, createPage, deletePages, unique } from './helpers.mjs';

const fieldsPath = (id) => `/wpem/v1/fields/${id}`;
const getFields = (page, id) => rest(page, { path: fieldsPath(id) });
const postFields = (page, id, data) => rest(page, { path: fieldsPath(id), method: 'POST', data });

/** GET の結果から ACF の項目をキーで引く */
function acfField(data, key) {
  for (const g of data.groups) {
    if (g.source !== 'acf') continue;
    const f = g.fields.find((x) => x.key === key);
    if (f) return f;
  }
  return undefined;
}

const cf = (page, key) => page.locator(`.wpem-cf [data-field="${key}"]`);
const input = (page, key) => page.locator(`[id="wpem-cf-${key}"]`);
/** WP-CLI で PHP を実行し、出力を返す（REST では作れないメタを用意するため） */
const wpEval = (code) => execFileSync('./bin/wp', ['eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
/** カスタムフィールドの API（/wpem/v1/fields/{id}）の URL */
const fieldsUrl = /wpem(\/|%2F)v1(\/|%2F)fields(\/|%2F)\d+/;
/** カスタムフィールドの保存（POST）を止めておく。戻り値: { posted: 送信を待つ, release: 通す } */
async function holdFieldsPost(page) {
  let release;
  const gate = new Promise((r) => (release = r));
  const fieldsPost = fieldsUrl;
  await page.route(fieldsPost, async (route) => {
    if (route.request().method() === 'POST') await gate;
    await route.continue();
  });
  const posted = page.waitForRequest((r) => fieldsPost.test(r.url()) && r.method() === 'POST');
  return { posted, release };
}

async function openFieldsTab(page, id) {
  await openManager(page, `resource/${id}`);
  await page.locator('.wpem-tab', { hasText: 'カスタムフィールド' }).click();
  await expect(page.locator('.wpem-cf')).toBeVisible();
}

async function saveAndWait(page) {
  await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
  await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
  await expect(page.locator('.wpem-dirty')).toHaveCount(0);
}

test.describe('カスタムフィールド', () => {
  const created = [];
  let hasAcf = false;

  test.beforeEach(async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Field'));
    created.push(p.id);
    hasAcf = (await getFields(page, p.id)).acf;
  });
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('ACF の項目を種類ごとに編集して保存すると、値が保存される', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効でない');
    const id = created[0];
    await openFieldsTab(page, id);
    await expect(page.locator('.wpem-cf-group[data-group="group_wpemdev_page"] .wpem-panel__title')).toHaveText('サンプル項目（固定ページ）');
    // 必須の印と、説明（instructions）
    await expect(cf(page, 'field_wpemdev_required').locator('.wpem-cf-required')).toBeVisible();
    await expect(cf(page, 'field_wpemdev_text')).toContainText('1 行のテキスト（30 文字まで）');
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);

    await input(page, 'field_wpemdev_text').fill('テキストの値 "引用" \\ 円記号');
    await expect(page.locator('.wpem-dirty')).toContainText('未保存の変更があります');
    await input(page, 'field_wpemdev_textarea').fill('一行目\n二行目');
    await input(page, 'field_wpemdev_number').fill('42');
    await input(page, 'field_wpemdev_email').fill('test@example.com');
    await input(page, 'field_wpemdev_url').fill('https://example.com/path?a=1');
    await input(page, 'field_wpemdev_select').selectOption('green');
    await input(page, 'field_wpemdev_select_multi').selectOption(['red', 'blue']);
    await cf(page, 'field_wpemdev_checkbox').locator('label', { hasText: '青' }).locator('input').check();
    await cf(page, 'field_wpemdev_checkbox').locator('label', { hasText: '赤' }).locator('input').check();
    await cf(page, 'field_wpemdev_radio').locator('label', { hasText: '緑' }).locator('input').check();
    await cf(page, 'field_wpemdev_button_group').locator('label', { hasText: '赤' }).locator('input').check();
    await cf(page, 'field_wpemdev_true_false').locator('input[type=checkbox]').check();
    await input(page, 'field_wpemdev_date_picker').fill('2026-12-24');
    await input(page, 'field_wpemdev_date_time_picker').fill('2026-12-24T10:30');
    await input(page, 'field_wpemdev_time_picker').fill('09:15');
    await input(page, 'field_wpemdev_color_picker').fill('#ff8800');
    await input(page, 'field_wpemdev_wysiwyg').fill('<p>本文 <strong>強調</strong></p>');
    await saveAndWait(page);

    const data = await getFields(page, id);
    const value = (key) => acfField(data, key).value;
    expect(value('field_wpemdev_text')).toBe('テキストの値 "引用" \\ 円記号');
    expect(value('field_wpemdev_textarea')).toBe('一行目\n二行目');
    expect(value('field_wpemdev_number')).toBe('42');
    expect(value('field_wpemdev_email')).toBe('test@example.com');
    expect(value('field_wpemdev_url')).toBe('https://example.com/path?a=1');
    expect(value('field_wpemdev_select')).toBe('green');
    expect(value('field_wpemdev_select_multi')).toEqual(['red', 'blue']);
    expect([...value('field_wpemdev_checkbox')].sort()).toEqual(['blue', 'red']);
    expect(value('field_wpemdev_radio')).toBe('green');
    expect(value('field_wpemdev_button_group')).toBe('red');
    expect(value('field_wpemdev_true_false')).toBe(1);
    // ACF の保存形式（Ymd・Y-m-d H:i:s・H:i:s）
    expect(value('field_wpemdev_date_picker')).toBe('20261224');
    expect(value('field_wpemdev_date_time_picker')).toBe('2026-12-24 10:30:00');
    expect(value('field_wpemdev_time_picker')).toBe('09:15:00');
    expect(value('field_wpemdev_color_picker')).toBe('#ff8800');
    expect(value('field_wpemdev_wysiwyg')).toBe('<p>本文 <strong>強調</strong></p>');

    // 開き直すと、保存した値が入っている
    await openFieldsTab(page, id);
    await expect(input(page, 'field_wpemdev_text')).toHaveValue('テキストの値 "引用" \\ 円記号');
    await expect(input(page, 'field_wpemdev_date_picker')).toHaveValue('2026-12-24');
    await expect(input(page, 'field_wpemdev_date_time_picker')).toHaveValue('2026-12-24T10:30');
    await expect(input(page, 'field_wpemdev_time_picker')).toHaveValue('09:15');
    await expect(cf(page, 'field_wpemdev_true_false').locator('input[type=checkbox]')).toBeChecked();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
  });

  test('画像とファイルの項目は添付ファイルの ID を保存し、存在しない ID は受け付けない', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効でない');
    const id = created[0];
    const media = await page.evaluate(async () => {
      const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('file', new Blob([bin], { type: 'image/png' }), 'e2e-field.png');
      return window.wp.apiFetch({ path: '/wp/v2/media', method: 'POST', body: fd });
    });
    try {
      const r = await postFields(page, id, { acf: { field_wpemdev_image: media.id, field_wpemdev_file: 99999999 } });
      expect(r.errors.acf.field_wpemdev_file).toBeTruthy();
      expect(r.errors.acf.field_wpemdev_image).toBeUndefined();
      expect(acfField(r, 'field_wpemdev_image').value).toBe(media.id);
      expect(acfField(r, 'field_wpemdev_file').value).toBe(0);
      // ファイルの種類を絞った項目（PDF のみ）に画像は入れられない（ACF の設定どおりに検証する）。絞っていない項目には入る
      const r2 = await postFields(page, id, { acf: { field_wpemdev_file_pdf: media.id, field_wpemdev_file: media.id } });
      expect(r2.errors.acf.field_wpemdev_file_pdf).toContain('pdf');
      expect(r2.errors.acf.field_wpemdev_file).toBeUndefined();
      expect(r2.saved).toBe(1);
      expect(acfField(r2, 'field_wpemdev_file_pdf').value).toBe(0);
      expect(acfField(r2, 'field_wpemdev_file').value).toBe(media.id);
      // 同じ値をもう一度送っても（ACF の update_field() は false を返す）、失敗にはしない
      const r3 = await postFields(page, id, { acf: { field_wpemdev_file: media.id, field_wpemdev_image: media.id } });
      expect(r3.has_errors).toBe(false);
      expect(r3.saved).toBe(2);
      // 添付ファイルそのものの ID では、この API は使えない
      expect((await restError(page, { path: fieldsPath(media.id) })).status).toBe(404);
      // 画面には選んだ画像が出て、「削除」で外せる
      await openFieldsTab(page, id);
      await expect(cf(page, 'field_wpemdev_image').locator('img')).toBeVisible();
      await cf(page, 'field_wpemdev_image').locator('.wpem-btn', { hasText: '削除' }).click();
      await saveAndWait(page);
      expect(acfField(await getFields(page, id), 'field_wpemdev_image').value).toBe(0);
    } finally {
      await rest(page, { path: `/wp/v2/media/${media.id}?force=true`, method: 'DELETE' }).catch(() => {});
    }
  });

  test('タブ・アコーディオンは見出し、メッセージは説明として表示し、未対応の種類だけを読み取り専用にする', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効でない');
    const id = created[0];
    await openFieldsTab(page, id);
    const group = page.locator('.wpem-cf-group[data-group="group_wpemdev_page"]');
    // タブ 2 つとアコーディオン 1 つが見出しになる（終点のアコーディオンは見出しにしない）
    await expect(group.locator('.wpem-cf-section__title')).toHaveText(['選択', '日時と色', '本文とファイル']);
    // 見出しの下に、続く項目が入る。終点のあとの項目は見出しのない区切りに入る
    const section = (title) => group.locator('.wpem-cf-section', { has: page.locator('.wpem-cf-section__title', { hasText: title }) });
    await expect(section('選択').locator('[data-field="field_wpemdev_select"]')).toBeVisible();
    await expect(section('日時と色').locator('[data-field="field_wpemdev_color_picker"]')).toBeVisible();
    await expect(section('本文とファイル').locator('[data-field="field_wpemdev_file"]')).toBeVisible();
    await expect(section('本文とファイル').locator('[data-field="field_wpemdev_required"]')).toHaveCount(0);
    // メッセージは文章として出す（入力欄はない。改行を保つ）
    const message = group.locator('.wpem-cf-message[data-field="field_wpemdev_message"]');
    await expect(message).toContainText('この項目について');
    await expect(message).toContainText('開発用のサンプル項目です。');
    await expect(message.locator('input, textarea, select')).toHaveCount(0);
    // 未対応の種類は読み取り専用で、標準の編集画面への案内を出す。見出し・メッセージには出さない
    const unsupported = cf(page, 'field_wpemdev_post_object');
    await expect(unsupported).toContainText('この画面では編集できません');
    await expect(unsupported.locator('input, textarea, select')).toHaveCount(0);
    await expect(unsupported.locator('a', { hasText: '標準の編集画面で開く' })).toHaveAttribute('href', new RegExp(`#/classic\\?url=.*post\\.php.*post%3D${id}`));
    await expect(group.locator('.wpem-cf-readonly')).toHaveCount(1);

    // REST: 値を持たない種類は layout として返り、送っても保存されない
    const data = await getFields(page, id);
    expect(acfField(data, 'field_wpemdev_message').layout).toBe('message');
    expect(acfField(data, 'field_wpemdev_tab_choice').layout).toBe('section');
    expect(acfField(data, 'field_wpemdev_accordion_end').layout).toBe('section_end');
    expect(acfField(data, 'field_wpemdev_post_object').editable).toBe(false);
    const r = await postFields(page, id, { acf: { field_wpemdev_message: 'x', field_wpemdev_tab_choice: 'x', field_wpemdev_post_object: 1 } });
    expect(Object.keys(r.errors.acf).sort()).toEqual(['field_wpemdev_message', 'field_wpemdev_post_object', 'field_wpemdev_tab_choice']);
    expect(r.saved).toBe(0);
  });

  test('カスタムフィールドの行を追加・変更・削除できる', async ({ page }) => {
    const id = created[0];
    await openFieldsTab(page, id);
    const custom = page.locator('.wpem-cf-custom');
    await expect(custom.locator('.wpem-cf-row:not(.wpem-cf-row--head)')).toHaveCount(0);

    // 追加
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    const added = custom.locator('.wpem-cf-row.is-new');
    await added.locator('input').fill('e2e_note');
    await added.locator('textarea').fill('最初の値');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await saveAndWait(page);
    let rows = (await getFields(page, id)).custom.rows;
    expect(rows.map((r) => [r.key, r.value])).toEqual([['e2e_note', '最初の値']]);
    const metaId = rows[0].meta_id;

    // 変更（Ctrl+S で保存）
    const row = custom.locator(`.wpem-cf-row[data-meta-id="${metaId}"]`);
    await expect(row.locator('input')).toHaveValue('e2e_note');
    await row.locator('textarea').fill('変更後の値 <b>太字</b>');
    await row.locator('input').fill('e2e_note2');
    await page.keyboard.press('Control+s');
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    rows = (await getFields(page, id)).custom.rows;
    expect(rows.map((r) => [r.meta_id, r.key, r.value])).toEqual([[metaId, 'e2e_note2', '変更後の値 <b>太字</b>']]);

    // 削除（保存するまでは「元に戻す」で取り消せる）
    await row.locator('.wpem-btn', { hasText: '削除' }).click();
    await expect(row).toHaveClass(/is-deleted/);
    await row.locator('.wpem-btn', { hasText: '元に戻す' }).click();
    await expect(row).not.toHaveClass(/is-deleted/);
    await row.locator('.wpem-btn', { hasText: '削除' }).click();
    await saveAndWait(page);
    expect((await getFields(page, id)).custom.rows).toEqual([]);
    await expect(custom.locator('.wpem-cf-row:not(.wpem-cf-row--head)')).toHaveCount(0);
  });

  test('追加した行を保存中にさらに編集すると、次の保存はその行の更新になる（重複して追加しない）', async ({ page }) => {
    const id = created[0];
    await openFieldsTab(page, id);
    const custom = page.locator('.wpem-cf-custom');
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    const added = custom.locator('.wpem-cf-row.is-new');
    await added.locator('input').fill('e2e_inflight');
    await added.locator('textarea').fill('送信した値');
    // カスタムフィールドの保存を遅らせ、その間に追加行を編集する
    const hold = await holdFieldsPost(page);
    await page.keyboard.press('Control+s');
    await hold.posted;
    await added.locator('textarea').fill('保存中に変えた値');
    hold.release();
    await expect(page.locator('.wpem-toast', { hasText: 'まだ保存されていません' }).first()).toBeVisible();
    await page.unrouteAll({ behavior: 'wait' });
    expect((await getFields(page, id)).custom.rows.map((r) => [r.key, r.value])).toEqual([['e2e_inflight', '送信した値']]);
    // 画面には保存中に変えた値が残り、未保存のまま
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await saveAndWait(page);
    const rows = (await getFields(page, id)).custom.rows;
    expect(rows.map((r) => [r.key, r.value])).toEqual([['e2e_inflight', '保存中に変えた値']]);
  });

  test('本体の保存で当てはまるフィールドグループが変わると、カスタムフィールドのタブも読み直す', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が入っていない');
    // 下書きのページを作る（「下書きのときの項目」が当てはまる）
    const p = await createPage(page, unique('Field'), { status: 'draft' });
    created.push(p.id);
    await openFieldsTab(page, p.id);
    await expect(page.locator('.wpem-cf')).toContainText('下書きのときの項目');
    // 項目は変えずに公開する（本体だけの保存）
    await page.locator('.wpem-btn--primary', { hasText: '公開' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    // 公開したので、下書きのときの項目は当てはまらなくなる
    await page.locator('.wpem-tab', { hasText: 'カスタムフィールド' }).click();
    await expect(page.locator('.wpem-cf')).not.toContainText('下書きのときの項目');
    await expect(page.locator('.wpem-cf')).toContainText('サンプル項目（固定ページ）');
  });

  test('未保存の項目があるまま画面を離れようとすると確認が出る', async ({ page }) => {
    const id = created[0];
    await openFieldsTab(page, id);
    const custom = page.locator('.wpem-cf-custom');
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    await custom.locator('.wpem-cf-row.is-new input').fill('e2e_leave');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    // キャンセルすれば入力は残る
    let dialogs = 0;
    page.once('dialog', (d) => {
      dialogs += 1;
      expect(d.type()).toBe('confirm');
      d.dismiss();
    });
    await page.locator('.wpem-btn', { hasText: 'キャンセル' }).click();
    await expect.poll(() => dialogs).toBe(1);
    await expect(page).toHaveURL(new RegExp(`#/resource/${id}`));
    await expect(custom.locator('.wpem-cf-row.is-new input')).toHaveValue('e2e_leave');
    // 破棄して離れると、保存されていない
    page.once('dialog', (d) => d.accept());
    await page.locator('.wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(page).toHaveURL(/#\/list\/page/);
    expect((await getFields(page, id)).custom.rows).toEqual([]);
  });

  test('不正な値はその項目だけエラーになり、ほかの項目は保存される', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効でない');
    const id = created[0];
    // REST: 選択肢にない値・範囲外の数値・不正な形式は項目ごとのエラー。正しい項目は保存される
    const r = await postFields(page, id, {
      acf: {
        field_wpemdev_text: '保存される',
        field_wpemdev_select: 'purple',
        field_wpemdev_checkbox: ['red', 'purple'],
        field_wpemdev_number: 'abc',
        field_wpemdev_email: 'not-an-email',
        field_wpemdev_date_picker: '2026-02-31',
        field_wpemdev_required: '',
        field_wpemdev_wysiwyg: ['配列'],
      },
    });
    expect(r.has_errors).toBe(true);
    expect(Object.keys(r.errors.acf).sort()).toEqual(['field_wpemdev_checkbox', 'field_wpemdev_date_picker', 'field_wpemdev_email', 'field_wpemdev_number', 'field_wpemdev_required', 'field_wpemdev_select', 'field_wpemdev_wysiwyg']);
    expect(r.errors.acf.field_wpemdev_select).toContain('選択肢にない値');
    expect(r.saved).toBe(1);
    expect(acfField(r, 'field_wpemdev_text').value).toBe('保存される');
    expect(acfField(r, 'field_wpemdev_select').value).toBe('');
    expect(acfField(r, 'field_wpemdev_checkbox').value).toEqual([]);

    // 画面: 範囲外の数値は、その項目にメッセージを出し、未保存のまま残す。直して保存すると消える
    await openFieldsTab(page, id);
    await input(page, 'field_wpemdev_number').fill('500');
    await input(page, 'field_wpemdev_email').fill('ok@example.com');
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-toast--error', { hasText: '一部のカスタムフィールドは保存できませんでした' })).toBeVisible();
    await expect(cf(page, 'field_wpemdev_number').locator('.wpem-cf-error')).toContainText('100 以下');
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    await expect(input(page, 'field_wpemdev_number')).toHaveValue('500');
    expect(acfField(await getFields(page, id), 'field_wpemdev_email').value).toBe('ok@example.com');
    await input(page, 'field_wpemdev_number').fill('50');
    await saveAndWait(page);
    await expect(page.locator('.wpem-cf-error')).toHaveCount(0);
    expect(acfField(await getFields(page, id), 'field_wpemdev_number').value).toBe('50');
  });

  test('一覧にないキー・保護されたメタ・ほかの投稿の行には書き込めない', async ({ page }) => {
    const id = created[0];
    const other = await createPage(page, unique('Field'));
    created.push(other.id);
    const otherRow = (await postFields(page, other.id, { custom: { add: [{ key: 'e2e_other', value: '他のページの値' }] } })).custom.rows[0];
    expect(otherRow.key).toBe('e2e_other');

    const r = await postFields(page, id, {
      acf: { field_wpemdev_unknown: 'x' },
      meta: { _edit_lock: 'x', e2e_unregistered: 'x' },
      custom: {
        add: [{ key: '_wp_page_template', value: 'evil.php' }, { key: '', value: '名前なし' }, { key: 'e2e_ok', value: '追加できる' }],
        update: [{ meta_id: otherRow.meta_id, key: 'e2e_other', value: '書き換え' }],
        delete: [otherRow.meta_id],
      },
    });
    expect(r.has_errors).toBe(true);
    expect(Object.keys(r.errors.acf)).toEqual(['field_wpemdev_unknown']);
    expect(Object.keys(r.errors.meta).sort()).toEqual(['_edit_lock', 'e2e_unregistered']);
    expect(r.errors.custom.map((e) => `${e.op}:${e.index ?? e.meta_id}`).sort()).toEqual([`add:0`, `add:1`, `delete:${otherRow.meta_id}`, `update:${otherRow.meta_id}`].sort());
    expect(r.custom.rows.map((x) => [x.key, x.value])).toEqual([['e2e_ok', '追加できる']]);
    // ほかのページの行はそのまま。保護されたメタは作られていない
    expect((await getFields(page, other.id)).custom.rows.map((x) => [x.key, x.value])).toEqual([['e2e_other', '他のページの値']]);
    const tpl = await rest(page, { path: `/wp/v2/pages/${id}?context=edit&_fields=template` });
    expect(tpl.template).toBe('');
  });

  test('寄稿者は他人のページの項目を読み書きできない', async ({ page, browser }) => {
    const id = created[0];
    const ctx = await browser.newContext({ storageState: 'test-results/.auth/contributor.json' });
    try {
      const p = await ctx.newPage();
      await p.goto(MANAGER);
      await p.waitForFunction(() => window.wp && window.wp.apiFetch);
      const read = await restError(p, { path: fieldsPath(id) });
      expect(read.status).toBe(403);
      const write = await restError(p, { path: fieldsPath(id), method: 'POST', data: { custom: { add: [{ key: 'e2e_contrib', value: 'x' }] }, acf: { field_wpemdev_text: 'x' } } });
      expect(write.status).toBe(403);
    } finally {
      await ctx.close();
    }
    const data = await getFields(page, id);
    expect(data.custom.rows).toEqual([]);
    if (hasAcf) expect(acfField(data, 'field_wpemdev_text').value).toBe('');
  });

  test('リビジョンの ID では読み書きできない（親のページのメタを書き換えない）', async ({ page }) => {
    const id = created[0];
    await rest(page, { path: `/wp/v2/pages/${id}`, method: 'POST', data: { content: 'リビジョンを作るための変更' } });
    const revisions = await rest(page, { path: `/wp/v2/pages/${id}/revisions?_fields=id` });
    expect(revisions.length).toBeGreaterThan(0);
    const rev = revisions[0].id;
    expect((await restError(page, { path: fieldsPath(rev) })).status).toBe(404);
    const write = await restError(page, { path: fieldsPath(rev), method: 'POST', data: { custom: { add: [{ key: 'e2e_rev', value: 'x' }] }, meta: { wpemdev_layout: 'wide' } } });
    expect(write.status).toBe(404);
    const data = await getFields(page, id);
    expect(data.custom.rows).toEqual([]);
    expect(data.groups.find((g) => g.source === 'meta').fields.find((f) => f.key === 'wpemdev_layout').value).toBe('normal');
  });

  test('配列をシリアライズした行と footnotes は行に出さず、変更も削除も追加もできない', async ({ page }) => {
    test.setTimeout(120_000);
    const id = created[0];
    // 配列のメタ（標準の「カスタムフィールド」欄にも出ない）と、シリアライズした形の文字列のメタ（WordPress がもう一度シリアライズして保存し、標準の欄と同じく元の文字列として出る）
    const [arrayMid, stringMid] = wpEval(`echo add_post_meta(${id}, 'e2e_array', array('a' => 1)) . ',' . add_post_meta(${id}, 'e2e_sstring', wp_slash(serialize('abc')));`).split(',').map(Number);
    expect(arrayMid).toBeGreaterThan(0);
    // ブロックエディタの脚注（登録済みのメタだが、この画面には出さない）
    await rest(page, { path: `/wp/v2/pages/${id}`, method: 'POST', data: { meta: { footnotes: '[{"id":"e2e","content":"脚注"}]' } } });

    const data = await getFields(page, id);
    expect(data.custom.rows.map((r) => [r.meta_id, r.key, r.value, r.editable])).toEqual([[stringMid, 'e2e_sstring', 's:3:"abc";', true]]);
    expect(JSON.stringify(data.groups)).not.toContain('footnotes');

    const r = await postFields(page, id, {
      custom: {
        delete: [arrayMid],
        update: [{ meta_id: arrayMid, key: 'e2e_array', value: '書き換え' }, { meta_id: stringMid, key: 'footnotes' }],
        add: [{ key: 'footnotes', value: '[]' }],
      },
    });
    expect(r.errors.custom.map((e) => `${e.op}:${e.index ?? e.meta_id}`).sort()).toEqual([`add:0`, `delete:${arrayMid}`, `update:${arrayMid}`, `update:${stringMid}`].sort());
    expect(r.saved).toBe(0);
    // 配列のメタと脚注はそのまま
    expect(JSON.parse(wpEval(`echo wp_json_encode(array(get_post_meta(${id}, 'e2e_array'), get_post_meta(${id}, 'footnotes')));`))).toEqual([[{ a: 1 }], ['[{"id":"e2e","content":"脚注"}]']]);
  });

  test('行の名前だけの変更はいまの値を保ち、変わらない更新は失敗にしない', async ({ page }) => {
    const id = created[0];
    const row = (await postFields(page, id, { custom: { add: [{ key: 'e2e_keep', value: '最初の値' }] } })).custom.rows[0];
    // 値を省いて名前だけ変える
    let r = await postFields(page, id, { custom: { update: [{ meta_id: row.meta_id, key: 'e2e_keep2' }] } });
    expect(r.has_errors).toBe(false);
    expect(r.custom.rows.map((x) => [x.meta_id, x.key, x.value])).toEqual([[row.meta_id, 'e2e_keep2', '最初の値']]);
    // 同じ内容の更新（update_metadata_by_mid() は false を返す）は成功として扱う
    r = await postFields(page, id, { custom: { update: [{ meta_id: row.meta_id, key: 'e2e_keep2', value: '最初の値' }] } });
    expect(r.has_errors).toBe(false);
    expect(r.saved).toBe(1);
  });

  test('もう無い行の削除の再試行は成功にする。ほかの投稿の行・扱えない行の削除は拒否する', async ({ page }) => {
    const id = created[0];
    const other = await createPage(page, unique('Field'));
    created.push(other.id);
    const otherRow = (await postFields(page, other.id, { custom: { add: [{ key: 'e2e_other', value: '他のページの値' }] } })).custom.rows[0];
    const row = (await postFields(page, id, { custom: { add: [{ key: 'e2e_gone', value: '消す行' }] } })).custom.rows[0];
    // この画面で扱わない行（配列のメタ）
    const arrayMid = Number(wpEval(`echo add_post_meta(${id}, 'e2e_array', array('a' => 1));`));
    expect(arrayMid).toBeGreaterThan(0);

    let r = await postFields(page, id, { custom: { delete: [row.meta_id] } });
    expect(r.has_errors).toBe(false);
    expect(r.saved).toBe(1);
    // 同じ削除をもう一度送っても（削除の応答が届かなかったあとの再保存）、エラーにしない
    r = await postFields(page, id, { custom: { delete: [row.meta_id] } });
    expect(r.has_errors).toBe(false);
    expect(r.errors.custom).toEqual([]);
    expect(r.custom.rows).toEqual([]);
    // 行が残っているもの（ほかの投稿の行・扱わない行）と、不正な ID は拒否する
    r = await postFields(page, id, { custom: { delete: [otherRow.meta_id, arrayMid, 0] } });
    expect(r.errors.custom.map((e) => `${e.op}:${e.meta_id}`).sort()).toEqual([`delete:${otherRow.meta_id}`, `delete:${arrayMid}`, 'delete:0'].sort());
    expect((await getFields(page, other.id)).custom.rows.map((x) => x.key)).toEqual(['e2e_other']);
    expect(wpEval(`echo count(get_post_meta(${id}, 'e2e_array'));`)).toBe('1');
  });

  test('名前だけの変更は、保存済みの値に HTML の無害化をかけない（送った値にだけかける）', async ({ page, browser }) => {
    const raw = '<style>.e2e{color:red}</style><b>太字</b>';
    let ctx;
    let postId = 0;
    try {
      // 投稿者（unfiltered_html の権限がない）の投稿に、管理者が HTML を含む値の行を入れておく
      ctx = await browser.newContext({ storageState: 'test-results/.auth/author.json' });
      const p = await ctx.newPage();
      await p.goto(MANAGER);
      await p.waitForFunction(() => window.wp && window.wp.apiFetch);
      postId = (await rest(p, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('FieldAuthor'), status: 'draft' } })).id;
      const row = (await postFields(page, postId, { custom: { add: [{ key: 'e2e_html', value: raw }] } })).custom.rows[0];
      expect(row.value).toBe(raw);
      // 投稿者が値を省いて名前だけ変える: 値はそのまま
      let r = await postFields(p, postId, { custom: { update: [{ meta_id: row.meta_id, key: 'e2e_html2' }] } });
      expect(r.has_errors).toBe(false);
      expect(r.custom.rows.map((x) => [x.meta_id, x.key, x.value])).toEqual([[row.meta_id, 'e2e_html2', raw]]);
      // 投稿者が値を送ったときは、その値を無害化する
      r = await postFields(p, postId, { custom: { update: [{ meta_id: row.meta_id, key: 'e2e_html2', value: raw }] } });
      expect(r.has_errors).toBe(false);
      expect(r.custom.rows[0].value).toContain('<b>太字</b>');
      expect(r.custom.rows[0].value).not.toContain('<style>');
    } finally {
      if (ctx) await ctx.close();
      if (postId) await rest(page, { path: `/wp/v2/posts/${postId}?force=true`, method: 'DELETE' }).catch(() => {});
    }
  });

  test('整数のメタの同値判定は float を通さない（小数の表記の違いは同じとみなす）', async () => {
    // 保存の失敗と「変更なし」を見分ける判定（meta_equals）。update_post_meta() の失敗は画面からは起こせないので、判定だけを確かめる
    const code = [
      "$m = new ReflectionMethod('WpEvoManager\\\\Rest_Fields', 'meta_equals');",
      '$m->setAccessible(true);',
      'echo wp_json_encode(array(',
      "$m->invoke(null, 'integer', '9007199254740992', 9007199254740993),",
      "$m->invoke(null, 'integer', '9007199254740993', 9007199254740993),",
      "$m->invoke(null, 'integer', '-007', -7),",
      "$m->invoke(null, 'integer', '5.0', 5),",
      "$m->invoke(null, 'number', '1.50', 1.5),",
      "$m->invoke(null, 'number', '1.5', 1.6)",
      '));',
    ].join(' ');
    expect(JSON.parse(wpEval(code))).toEqual([false, true, true, false, true, false]);
  });

  test('登録済みのメタは、登録時のスキーマ（enum・範囲）で検証する', async ({ page }) => {
    const id = created[0];
    const meta = (data, key) => data.groups.find((g) => g.source === 'meta').fields.find((f) => f.key === key);
    const data = await getFields(page, id);
    expect(meta(data, 'wpemdev_layout').value).toBe('normal'); // 既定値
    expect(meta(data, 'wpemdev_layout').choices.map((c) => c.value)).toEqual(['normal', 'wide', 'narrow']);
    expect(meta(data, 'wpemdev_priority').value).toBe('');

    // enum にない値・範囲外の値・整数でない値は項目ごとのエラー
    let r = await postFields(page, id, { meta: { wpemdev_layout: 'huge', wpemdev_priority: '11' } });
    expect(Object.keys(r.errors.meta).sort()).toEqual(['wpemdev_layout', 'wpemdev_priority']);
    expect(r.saved).toBe(0);
    expect(meta(r, 'wpemdev_layout').value).toBe('normal');
    r = await postFields(page, id, { meta: { wpemdev_priority: '1.5' } });
    expect(Object.keys(r.errors.meta)).toEqual(['wpemdev_priority']);

    // 正しい値は保存される。同じ値をもう一度送っても（update_post_meta() は false を返す）失敗にしない
    for (let i = 0; i < 2; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      r = await postFields(page, id, { meta: { wpemdev_layout: 'wide', wpemdev_priority: '5' } });
      expect(r.has_errors).toBe(false);
      expect(r.saved).toBe(2);
      expect(meta(r, 'wpemdev_layout').value).toBe('wide');
      expect(meta(r, 'wpemdev_priority').value).toBe('5');
    }
    // 数値を空にすると、メタを消して既定値に戻す。もともと無いときも失敗にしない
    for (let i = 0; i < 2; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      r = await postFields(page, id, { meta: { wpemdev_priority: '' } });
      expect(r.has_errors).toBe(false);
      expect(meta(r, 'wpemdev_priority').value).toBe('');
    }

    // 画面: 選べる値が決まっている項目は選択式
    await openFieldsTab(page, id);
    await expect(input(page, 'wpemdev_layout')).toHaveValue('wide');
    await input(page, 'wpemdev_layout').selectOption('narrow');
    await input(page, 'wpemdev_priority').fill('20');
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(cf(page, 'wpemdev_priority').locator('.wpem-cf-error')).toBeVisible();
    await input(page, 'wpemdev_priority').fill('7');
    await saveAndWait(page);
    const after = await getFields(page, id);
    expect(meta(after, 'wpemdev_layout').value).toBe('narrow');
    expect(meta(after, 'wpemdev_priority').value).toBe('7');
  });

  test('削除を保存している間は「元に戻す」を押せない（保存前なら取り消せる）', async ({ page }) => {
    const id = created[0];
    const added = await postFields(page, id, { custom: { add: [{ key: 'e2e_del', value: '消す行' }, { key: 'e2e_stay', value: '残す行' }] } });
    const [del, stay] = added.custom.rows;
    await openFieldsTab(page, id);
    const custom = page.locator('.wpem-cf-custom');
    const row = (r) => custom.locator(`.wpem-cf-row[data-meta-id="${r.meta_id}"]`);
    const undo = (r) => row(r).locator('.wpem-btn', { hasText: '元に戻す' });
    // 保存前は取り消せる
    await row(stay).locator('.wpem-btn', { hasText: '削除' }).click();
    await expect(undo(stay)).toBeEnabled();
    await undo(stay).click();
    await expect(row(stay)).not.toHaveClass(/is-deleted/);
    // 削除を保存している間は取り消せない
    await row(del).locator('.wpem-btn', { hasText: '削除' }).click();
    const hold = await holdFieldsPost(page);
    await page.keyboard.press('Control+s');
    await hold.posted;
    await expect(undo(del)).toBeDisabled();
    hold.release();
    await expect(row(del)).toHaveCount(0);
    await page.unrouteAll({ behavior: 'wait' });
    // 行は消え、未保存の変更は残らない（取り消したつもりの削除が黙って実行されることがない）
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    expect((await getFields(page, id)).custom.rows.map((r) => r.key)).toEqual(['e2e_stay']);
  });

  test('同じ保存で当てはまらなくなった ACF の項目への入力は、入力から外して通知に出す（コピー・破棄ができ、未保存のまま残らない）', async ({ page, context }) => {
    test.skip(!hasAcf, 'ACF が有効でない');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    // 下書きのページで「下書きのときの項目」を編集して、そのまま公開する（本体が先に公開され、項目は当てはまらなくなる）
    const p = await createPage(page, unique('Field'), { status: 'draft' });
    created.push(p.id);
    await openFieldsTab(page, p.id);
    await input(page, 'field_wpemdev_draft_note').fill('公開前に書いたメモ');
    await input(page, 'field_wpemdev_text').fill('当てはまる項目');
    await page.locator('.wpem-btn--primary', { hasText: '公開' }).click();
    await expect(page.locator('.wpem-toast--error', { hasText: '一部のカスタムフィールドは保存できませんでした' })).toBeVisible();
    // 入力欄はなくなり、入力は通知に出る
    await expect(cf(page, 'field_wpemdev_draft_note')).toHaveCount(0);
    const notice = page.locator('.wpem-cf-orphans');
    await expect(notice).toContainText('当てはまらなくなったため保存できませんでした');
    const item = notice.locator('[data-orphan="field_wpemdev_draft_note"]');
    await expect(item).toContainText('下書きのメモ');
    await expect(item.locator('.wpem-cf-orphans__value')).toHaveText('公開前に書いたメモ');
    // 入力から外れているので、未保存のまま残らない。当てはまる項目は保存されている
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    expect(acfField(await getFields(page, p.id), 'field_wpemdev_text').value).toBe('当てはまる項目');
    // 次の保存は、外れた入力を送り直さないので成功する
    await page.locator('.wpem-toast--error').first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
    await input(page, 'field_wpemdev_text').fill('もう一度保存する');
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    await expect(page.locator('.wpem-cf-error')).toHaveCount(0);
    expect(acfField(await getFields(page, p.id), 'field_wpemdev_text').value).toBe('もう一度保存する');
    // 通知は破棄するまで残り、値をコピーできる
    await item.locator('.wpem-btn', { hasText: 'コピー' }).click();
    await expect(page.locator('.wpem-toast', { hasText: 'コピーしました' })).toBeVisible();
    expect(await page.evaluate(() => window.navigator.clipboard.readText())).toBe('公開前に書いたメモ');
    await notice.locator('.wpem-btn', { hasText: '破棄する' }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
  });

  test('追加した行は、保存を送信している間は削除できない（送信前は削除でき、送信中も値は編集できる）', async ({ page }) => {
    const id = created[0];
    await openFieldsTab(page, id);
    const custom = page.locator('.wpem-cf-custom');
    const added = custom.locator('.wpem-cf-row.is-new');
    const del = (row) => row.locator('.wpem-btn', { hasText: '削除' });
    // 送信前は削除できる
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    await added.locator('input').fill('e2e_presend');
    await del(added).click();
    await expect(added).toHaveCount(0);
    // 送信する行と、名前も値も空の行（送信されない）
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    await added.nth(0).locator('input').fill('e2e_sending');
    await added.nth(0).locator('textarea').fill('送信した値');
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    await expect(added).toHaveCount(2);
    const hold = await holdFieldsPost(page);
    await page.keyboard.press('Control+s');
    await hold.posted;
    // 送信した行は削除できない（消すと、サーバーが追加した行だけが残って、消したことが失われる）。送信していない行は削除できる
    await expect(del(added.nth(0))).toBeDisabled();
    await expect(added.nth(0).locator('textarea')).toBeEnabled();
    await expect(del(added.nth(1))).toBeEnabled();
    await del(added.nth(1)).click();
    await expect(added).toHaveCount(1);
    hold.release();
    // 応答のあとは保存済みの行になり、削除できる
    await expect(added).toHaveCount(0);
    await page.unrouteAll({ behavior: 'wait' });
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    const rows = (await getFields(page, id)).custom.rows;
    expect(rows.map((r) => [r.key, r.value])).toEqual([['e2e_sending', '送信した値']]);
    await expect(del(custom.locator(`.wpem-cf-row[data-meta-id="${rows[0].meta_id}"]`))).toBeEnabled();
  });

  test('先に始めた読み直しの応答があとから届いても、新しい内容を古い内容に戻さない', async ({ page }) => {
    const id = created[0];
    await openFieldsTab(page, id);
    const custom = page.locator('.wpem-cf-custom');
    const saveTitle = async (title) => {
      await page.locator('.wpem-tab', { hasText: '一般' }).click();
      await page.locator('#wpem-title').fill(title);
      await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
      await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    };
    // 1 回目の読み直し（GET）は、応答を受け取ったところで止めておく（行を足す前の内容）
    let release;
    const gate = new Promise((r) => (release = r));
    let markFetched;
    const fetched = new Promise((r) => (markFetched = r));
    let markDelivered;
    const delivered = new Promise((r) => (markDelivered = r));
    let gets = 0;
    await page.route(fieldsUrl, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      gets += 1;
      if (gets !== 1) return route.continue();
      const response = await route.fetch();
      markFetched();
      await gate;
      await route.fulfill({ response });
      return markDelivered();
    });
    await saveTitle(unique('Field-stale1'));
    await fetched;
    // その間に行が増え、2 回目の保存の読み直しが先に届く
    await postFields(page, id, { custom: { add: [{ key: 'e2e_newer', value: '新しい内容' }] } });
    await saveTitle(unique('Field-stale2'));
    await page.locator('.wpem-tab', { hasText: 'カスタムフィールド' }).click();
    await expect(custom.locator('.wpem-cf-row[data-meta-id]')).toHaveCount(1);
    await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
    await custom.locator('.wpem-cf-row.is-new input').fill('e2e_typing');
    // 古い応答が届いても、行も入力もそのまま
    release();
    await delivered;
    await page.waitForTimeout(300);
    await page.unrouteAll({ behavior: 'wait' });
    expect(gets).toBe(2);
    await expect(custom.locator('.wpem-cf-row[data-meta-id]')).toHaveCount(1);
    await expect(custom.locator('.wpem-cf-row[data-meta-id] input')).toHaveValue('e2e_newer');
    await expect(custom.locator('.wpem-cf-row.is-new input')).toHaveValue('e2e_typing');
  });

  test('項目の読み込み・読み直しに失敗したら知らせ、「再試行」や次の読み直しの成功で解消する', async ({ page }) => {
    const id = created[0];
    let fail = true;
    await page.route(fieldsUrl, (route) => {
      if (route.request().method() !== 'GET' || !fail) return route.continue();
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'e2e_fail', message: 'E2E の失敗', data: { status: 500 } }) });
    });
    const saveTitle = async (title) => {
      await page.locator('.wpem-tab', { hasText: '一般' }).click();
      await page.locator('#wpem-title').fill(title);
      await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
      await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    };
    const fieldsTab = page.locator('.wpem-tab', { hasText: 'カスタムフィールド' });
    const retry = (box) => box.locator('.wpem-btn', { hasText: '再試行' });

    // 最初の読み込みの失敗: 再試行しても失敗する間はエラーのまま。本体の保存のあとの読み直しが成功すると、エラーは消えて編集できる
    await openManager(page, `resource/${id}`);
    await fieldsTab.click();
    const loadError = page.locator('.wpem-cf-loaderror');
    await expect(loadError).toContainText('E2E の失敗');
    await retry(loadError).click();
    await expect(retry(loadError)).toBeEnabled();
    await expect(loadError).toContainText('E2E の失敗');
    fail = false;
    await saveTitle(unique('Field-load'));
    await fieldsTab.click();
    await expect(page.locator('.wpem-cf')).toBeVisible();
    await expect(loadError).toHaveCount(0);

    // 本体の保存のあとの読み直しの失敗: 保存の成功とは別に知らせ、タブに再試行のボタンを出す
    fail = true;
    await saveTitle(unique('Field-reload'));
    await expect(page.locator('.wpem-toast--error', { hasText: 'カスタムフィールドを読み込み直せませんでした' })).toBeVisible();
    await fieldsTab.click();
    const reloadError = page.locator('.wpem-cf-reloaderror');
    await expect(reloadError).toContainText('E2E の失敗');
    // 項目は読み直す前の内容のまま出ている。再試行が成功すると、通知が消えて新しい内容になる
    await expect(page.locator('.wpem-cf')).toBeVisible();
    await postFields(page, id, { custom: { add: [{ key: 'e2e_retry', value: '再試行で出る行' }] } });
    await retry(reloadError).click();
    await expect(reloadError).toContainText('E2E の失敗');
    fail = false;
    await retry(reloadError).click();
    await expect(reloadError).toHaveCount(0);
    await expect(page.locator('.wpem-cf-custom .wpem-cf-row[data-meta-id] input')).toHaveValue('e2e_retry');
    await page.unrouteAll({ behavior: 'wait' });
  });

  test('ほかのユーザーの未添付のファイルを選んでも、そのファイルの添付先は書き換えない', async ({ page, browser }) => {
    test.skip(!hasAcf, 'ACF が有効でない');
    const id = created[0];
    const upload = (name) =>
      page.evaluate(async (filename) => {
        const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const fd = new FormData();
        fd.append('file', new Blob([bin], { type: 'image/png' }), filename);
        return window.wp.apiFetch({ path: '/wp/v2/media', method: 'POST', body: fd });
      }, name);
    const parentOf = async (mediaId) => (await rest(page, { path: `/wp/v2/media/${mediaId}?_fields=post` })).post || 0;
    // 作ったものは、作るたびに控える（途中で失敗しても、できているものだけを片付ける）
    const mediaIds = [];
    let ctx;
    let postId = 0;
    try {
      const mine = await upload('e2e-parent-mine.png');
      mediaIds.push(mine.id);
      const others = await upload('e2e-parent-others.png');
      mediaIds.push(others.id);
      ctx = await browser.newContext({ storageState: 'test-results/.auth/author.json' });
      // 投稿者は、管理者のファイルを編集できない。自分の投稿の項目に選ぶことはできるが、添付先は変わらない
      const p = await ctx.newPage();
      await p.goto(MANAGER);
      await p.waitForFunction(() => window.wp && window.wp.apiFetch);
      postId = (await rest(p, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('FieldAuthor'), status: 'draft' } })).id;
      const r = await postFields(p, postId, { acf: { field_wpemdev_post_image: others.id } });
      expect(r.has_errors).toBe(false);
      expect(acfField(r, 'field_wpemdev_post_image').value).toBe(others.id);
      expect(await parentOf(others.id)).toBe(0);
      // 編集できるファイルは、ACF の標準の動作どおり、その投稿に添付される
      const r2 = await postFields(page, id, { acf: { field_wpemdev_image: mine.id } });
      expect(r2.has_errors).toBe(false);
      expect(await parentOf(mine.id)).toBe(id);
    } finally {
      if (ctx) await ctx.close().catch(() => {});
      if (postId) await rest(page, { path: `/wp/v2/posts/${postId}?force=true`, method: 'DELETE' }).catch(() => {});
      for (const mediaId of mediaIds) {
        // eslint-disable-next-line no-await-in-loop
        await rest(page, { path: `/wp/v2/media/${mediaId}?force=true`, method: 'DELETE' }).catch(() => {});
      }
    }
  });

  test('新規作成の画面では、保存後に編集できる旨を表示する', async ({ page }) => {
    await openManager(page, 'new/page');
    await page.locator('.wpem-tab', { hasText: 'カスタムフィールド' }).click();
    await expect(page.locator('.wpem-tab-panel:not(.is-hidden) .wpem-empty')).toContainText('一度保存すると編集できます');
    await expect(page.locator('.wpem-cf')).toHaveCount(0);
  });

  test('ACF が無効でも、カスタムフィールドの行は編集できる', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効でない（この状態はほかのテストで確かめている）');
    test.setTimeout(180_000);
    const id = created[0];
    const wp = (...args) => execFileSync('./bin/wp', args, { stdio: 'ignore' });
    wp('plugin', 'deactivate', 'advanced-custom-fields');
    try {
      const data = await getFields(page, id);
      expect(data.acf).toBe(false);
      expect(data.groups.filter((g) => g.source === 'acf')).toEqual([]);
      expect(data.custom.supported).toBe(true);
      // ACF の項目は送ってもエラーになるだけ
      const r = await postFields(page, id, { acf: { field_wpemdev_text: 'x' } });
      expect(Object.keys(r.errors.acf)).toEqual(['field_wpemdev_text']);

      await openFieldsTab(page, id);
      await expect(page.locator('.wpem-cf-group[data-group="group_wpemdev_page"]')).toHaveCount(0);
      const custom = page.locator('.wpem-cf-custom');
      await custom.locator('.wpem-btn', { hasText: '項目を追加' }).click();
      await custom.locator('.wpem-cf-row.is-new input').fill('e2e_noacf');
      await custom.locator('.wpem-cf-row.is-new textarea').fill('ACF なし');
      await saveAndWait(page);
      expect((await getFields(page, id)).custom.rows.map((x) => [x.key, x.value])).toEqual([['e2e_noacf', 'ACF なし']]);
    } finally {
      wp('plugin', 'activate', 'advanced-custom-fields');
    }
    expect((await getFields(page, id)).acf).toBe(true);
  });
});
