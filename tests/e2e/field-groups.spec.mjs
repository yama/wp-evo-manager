// フィールドグループの作成・編集（部品 → カスタムフィールド → 作成・編集。/wpem/v1/elements/fields/{key}）。
// ACF の画面を開かずに、Evo 管理画面の中でフィールドグループを作り、編集する。ACF が入っていない環境では飛ばす。
// テストが作るグループの題名は「E2E-FG-」で始める（途中で失敗して残ったものは dev/cleanup-e2e.php が消す）。
// コードで定義したグループは、開発用のもの（dev/mu-plugins/wpem-dev-acf-fields.php）を使う。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { MANAGER, openManager, rest, restError, createPage, deletePages, unique, holdRequests } from './helpers.mjs';

const wpEval = (code) => execFileSync('./bin/wp', ['eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const groupsPath = '/wpem/v1/elements/fields';
const getGroup = (page, key) => rest(page, { path: `${groupsPath}/${key}` });
const saveGroup = (page, key, data) => rest(page, { path: key ? `${groupsPath}/${key}` : groupsPath, method: 'POST', data });
const saveGroupError = (page, key, data) =>
  page.evaluate(
    (o) => window.wp.apiFetch(o).then(() => null, (e) => ({ code: e.code, message: e.message, data: e.data })),
    { path: key ? `${groupsPath}/${key}` : groupsPath, method: 'POST', data }
  );
const PAGE_RULE = [[{ param: 'post_type', operator: '==', value: 'page' }]];
const title = () => unique('E2E-FG');
/** 項目の名前（ほかのテスト・開発用の項目と重ならないようにする） */
const fname = (s) => `e2efg_${s}_${Date.now().toString(36)}`;

const card = (page, n) => page.locator('.wpem-fg-field').nth(n);
const cardByName = (page, name) => page.locator(`.wpem-fg-field[data-name="${name}"]`);
const input = (scope, name) => scope.locator(`[data-input="${name}"]`);
const saveButton = (page) => page.locator('.wpem-screen-header .wpem-btn--primary');
const toast = (page, text) => page.locator('.wpem-toast', { hasText: text }).first();
const preview = (page) => page.locator('.wpem-fg-preview .wpem-fields__rules');

/** テストが作ったグループを消す（ゴミ箱・複製を含む。題名で探す） */
function deleteGroups() {
  wpEval(
    "if ( function_exists( 'acf_delete_field_group' ) ) { foreach ( get_posts( array( 'post_type' => 'acf-field-group', 'post_status' => array( 'publish', 'acf-disabled', 'draft', 'trash' ), 'posts_per_page' => -1 ) ) as $p ) { if ( 0 === strpos( $p->post_title, 'E2E-FG-' ) ) { acf_delete_field_group( $p->ID ); } } }"
  );
}

/** DB に保存されているままの項目（グループ直下と、その中の項目）と、グループの設定 */
function snapshot(key) {
  return JSON.parse(
    wpEval(
      `$g = get_posts( array( 'post_type' => 'acf-field-group', 'name' => '${key}', 'post_status' => 'any', 'posts_per_page' => 1 ) ); $out = array(); $walk = function ( $parent ) use ( &$walk, &$out ) { foreach ( get_posts( array( 'post_type' => 'acf-field', 'post_parent' => $parent, 'post_status' => 'any', 'posts_per_page' => -1, 'orderby' => 'menu_order', 'order' => 'ASC' ) ) as $p ) { $out[ $p->post_name ] = array( 'content' => $p->post_content, 'settings' => maybe_unserialize( $p->post_content ), 'label' => $p->post_title, 'name' => $p->post_excerpt, 'order' => $p->menu_order, 'parent' => $p->post_parent, 'modified' => $p->post_modified_gmt ); $walk( $p->ID ); } }; $walk( $g[0]->ID ); echo wp_json_encode( array( 'id' => $g[0]->ID, 'status' => $g[0]->post_status, 'title' => $g[0]->post_title, 'group' => maybe_unserialize( $g[0]->post_content ), 'fields' => $out ) );`
    )
  );
}

/** 画面で項目を 1 つ追加して、入力する */
async function addField(page, { label, name, type, settings = {} }) {
  await page.locator('[data-action="add-field"]').click();
  const c = page.locator('.wpem-fg-field').last();
  await expect(input(c, 'label')).toBeFocused();
  if (type) await input(c, 'type').selectOption(type);
  await input(c, 'label').fill(label);
  if (name) await input(c, 'name').fill(name);
  for (const [k, v] of Object.entries(settings)) {
    if (typeof v === 'boolean') await input(c, k).setChecked(v);
    else if ((await input(c, k).evaluate((el) => el.tagName)) === 'SELECT') await input(c, k).selectOption(v);
    else await input(c, k).fill(v);
  }
  return c;
}

test.describe('フィールドグループの作成・編集', () => {
  let hasAcf = false;
  const pages = [];

  test.beforeEach(async ({ page }) => {
    await openManager(page);
    hasAcf = (await rest(page, { path: groupsPath })).acf.active;
    test.skip(!hasAcf, 'ACF が有効ではない');
  });
  test.afterEach(async ({ page }) => {
    await deletePages(page, pages.splice(0));
    if (hasAcf) deleteGroups();
  });

  test('グループを作成すると、一覧に条件の文と一緒に出て、編集画面のタブで値を保存できる', async ({ page }) => {
    const groupTitle = title();
    const names = { sub: fname('sub'), color: fname('color'), flag: fname('flag'), num: fname('num'), date: fname('date') };
    await openManager(page, 'elements/fields');
    await page.locator('a.wpem-btn--primary', { hasText: 'フィールドグループを作成' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields\/new$/);
    const edit = page.locator('.wpem-fieldgroup-edit[data-group="new"]');
    await expect(edit).toBeVisible();
    // ACF の画面は開かない。案内（次の更新で追加）も出さない
    await expect(page.locator('.wpem-classic__frame')).toHaveCount(0);
    await expect(page.locator('.wpem-screen')).not.toContainText('次の更新');
    // パンくずで一覧へ戻れる
    await expect(page.locator('.wpem-crumbs a', { hasText: 'カスタムフィールド' })).toHaveAttribute('href', '#/elements/fields');
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);

    await page.locator('#wpem-fg-title').fill(groupTitle);
    await expect(page.locator('.wpem-dirty')).toContainText('未保存の変更があります');

    // 表示する条件: 入力に合わせて、一覧と同じ文をその場で出す
    await expect(preview(page)).toHaveText('すべての投稿');
    const rule = (set, n) => page.locator(`.wpem-fg-location__set[data-set="${set}"] .wpem-fg-location__rule[data-rule="${n}"]`);
    await input(rule(0, 0), 'value').selectOption('page');
    await expect(preview(page)).toHaveText('すべての固定ページ');
    await page.locator('.wpem-fg-location__set[data-set="0"] [data-action="add-rule"]').click();
    await input(rule(0, 1), 'param').selectOption('post_status');
    await input(rule(0, 1), 'value').selectOption('draft');
    await expect(preview(page)).toHaveText('固定ページで、状態が下書きのとき');
    await input(rule(0, 1), 'operator').selectOption('!=');
    await expect(preview(page)).toHaveText('固定ページで、状態が下書き以外のとき');
    // 「または」の組を足す
    await page.locator('[data-action="add-set"]').click();
    await expect(preview(page).locator('li')).toHaveCount(2);
    await expect(preview(page).locator('li').nth(1)).toHaveText('またはすべての投稿');
    // 条件を外す（組が空になれば、組ごと消える）
    await rule(1, 0).locator('button[aria-label="この条件を外す"]').click();
    await rule(0, 1).locator('button[aria-label="この条件を外す"]').click();
    await expect(preview(page)).toHaveText('すべての固定ページ');
    // 条件が 1 つだけのときは外せない
    await expect(rule(0, 0).locator('button[aria-label="この条件を外す"]')).toHaveCount(0);

    // 項目: ラベルから名前を作る（手で直したあとは、ラベルを変えても名前は変えない）
    const first = await addField(page, { label: 'Sub Title' });
    await expect(input(first, 'name')).toHaveValue('sub_title');
    await input(first, 'name').fill(names.sub);
    await input(first, 'label').fill('サブタイトル');
    await expect(input(first, 'name')).toHaveValue(names.sub);
    await input(first, 'instructions').fill('一覧に出す短い文');
    await input(first, 'required').setChecked(true);
    await input(first, 'maxlength').fill('40');
    await input(first, 'placeholder').fill('例: 春の新作');
    await addField(page, { label: '色', name: names.color, type: 'select', settings: { choices: 'red : 赤\nblue : 青', default_value: 'blue' } });
    await addField(page, { label: '見出し', type: 'tab' });
    // 見出し・説明の種類は、名前と必須を持たない
    await expect(input(card(page, 2), 'name')).toHaveCount(0);
    await expect(input(card(page, 2), 'required')).toHaveCount(0);
    await addField(page, { label: '注目', name: names.flag, type: 'true_false', settings: { message: 'トップに出す', default_value: true } });
    await addField(page, { label: '数量', name: names.num, type: 'number', settings: { min: '1', max: '10', step: '1' } });
    const date = await addField(page, { label: '開催日', name: names.date, type: 'date_picker' });
    // 日付の形式は、分かりやすい既定値
    await expect(input(date, 'display_format')).toHaveValue('Y-m-d');
    await expect(input(date, 'return_format')).toHaveValue('Y-m-d');
    await addField(page, { label: '', type: 'message', settings: { message: 'ここまでが商品の情報です。' } });

    await saveButton(page).click();
    await expect(toast(page, `フィールドグループ「${groupTitle}」を作成しました。`)).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);
    // 作成したら、編集の URL に置き換わる（画面はそのまま）
    await expect(page).toHaveURL(/#\/elements\/fields\/group_[0-9a-f]{13}$/);
    const key = page.url().match(/group_[0-9a-f]{13}$/)[0];
    await expect(page.locator(`.wpem-fieldgroup-edit[data-group="${key}"]`)).toBeVisible();
    await expect(page.locator('.wpem-fg-field')).toHaveCount(7);
    await expect(page.locator('.wpem-screen-header .wpem-btn--danger', { hasText: 'ゴミ箱へ移動' })).toBeVisible();

    // ACF のデータとして保存されている（キーは ACF と同じ形。設定は ACF の形式）
    const saved = await getGroup(page, key);
    expect(saved).toMatchObject({ title: groupTitle, active: true, source: 'db', editable: true, position: 'normal' });
    expect(saved.location).toMatchObject([[{ param: 'post_type', operator: '==', value: 'page', editable: true }]]);
    expect(saved.fields.map((f) => f.type)).toEqual(['text', 'select', 'tab', 'true_false', 'number', 'date_picker', 'message']);
    expect(saved.fields.every((f) => /^field_[0-9a-f]{13}$/.test(f.key))).toBe(true);
    expect(new Set(saved.fields.map((f) => f.key)).size).toBe(7);
    const db = snapshot(key);
    expect(db.status).toBe('publish');
    expect(db.group.location).toEqual([[{ param: 'post_type', operator: '==', value: 'page' }]]);
    const by = (name) => Object.values(db.fields).find((f) => f.name === name);
    expect(by(names.sub)).toMatchObject({ label: 'サブタイトル', order: 0, parent: db.id, settings: { type: 'text', instructions: '一覧に出す短い文', required: 1, maxlength: 40, placeholder: '例: 春の新作' } });
    expect(by(names.color).settings).toMatchObject({ type: 'select', choices: { red: '赤', blue: '青' }, default_value: 'blue', multiple: 0 });
    expect(by(names.flag).settings).toMatchObject({ type: 'true_false', message: 'トップに出す', default_value: 1 });
    expect(by(names.num).settings).toMatchObject({ type: 'number', min: 1, max: 10, step: 1 });
    expect(by(names.date).settings).toMatchObject({ type: 'date_picker', display_format: 'Y-m-d', return_format: 'Y-m-d' });

    // 一覧に、条件の文・項目と一緒に出る
    await page.locator('.wpem-crumbs a', { hasText: 'カスタムフィールド' }).click();
    const listed = page.locator(`.wpem-fields__group[data-group="${key}"]`);
    await expect(listed).toContainText(groupTitle);
    await expect(listed.locator('.wpem-fields__rules')).toHaveText('すべての固定ページ');
    await expect(listed.locator(`tr[data-field="${saved.fields[0].key}"] code`)).toHaveText(names.sub);
    await expect(listed.locator('a.wpem-btn', { hasText: '編集' })).toHaveAttribute('href', `#/elements/fields/${key}`);

    // 固定ページの「カスタムフィールド」タブに項目が出て、値を保存できる
    const p = await createPage(page, unique('Field'));
    pages.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await page.locator('.wpem-tab', { hasText: 'カスタムフィールド' }).click();
    const tabGroup = page.locator(`.wpem-cf-group[data-group="${key}"]`);
    await expect(tabGroup.locator('.wpem-panel__title')).toHaveText(groupTitle);
    const cf = (k) => page.locator(`.wpem-cf [data-field="${k}"]`);
    const [fSub, fColor, fTab, fFlag, fNum] = saved.fields.map((f) => f.key);
    await expect(cf(fSub)).toContainText('サブタイトル');
    await expect(cf(fSub)).toContainText('一覧に出す短い文');
    await expect(cf(fSub).locator('.wpem-cf-required')).toBeVisible();
    await expect(tabGroup).toContainText('見出し');
    await expect(tabGroup).toContainText('ここまでが商品の情報です。');
    expect(fTab).toBeTruthy();
    await page.locator(`[id="wpem-cf-${fSub}"]`).fill('春の新作');
    await page.locator(`[id="wpem-cf-${fColor}"]`).selectOption('red');
    await page.locator(`[id="wpem-cf-${fNum}"]`).fill('3');
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(toast(page, '保存しました')).toBeVisible();
    const values = await rest(page, { path: `/wpem/v1/fields/${p.id}` });
    const value = (k) => values.groups.find((g) => g.key === key).fields.find((f) => f.key === k).value;
    expect(value(fSub)).toBe('春の新作');
    expect(value(fColor)).toBe('red');
    expect(String(value(fNum))).toBe('3');
    expect(fFlag).toBeTruthy();
    // 値が保存されたので、定義の側でも数えられる
    expect((await getGroup(page, key)).fields[0].value_count).toBe(1);
  });

  test('編集: 並べ替え・ラベルと選択肢の変更・項目の削除（確認）を、Ctrl+S で保存する', async ({ page }) => {
    const names = { a: fname('a'), b: fname('b'), c: fname('c'), d: fname('d') };
    const created = await saveGroup(page, '', {
      title: title(),
      location: PAGE_RULE,
      fields: [
        { ref: 'a', label: '項目A', name: names.a, type: 'text' },
        { ref: 'b', label: '項目B', name: names.b, type: 'radio', settings: { choices: 'one : 一\ntwo : 二' } },
        { ref: 'c', label: '項目C', name: names.c, type: 'textarea' },
        { ref: 'd', label: '項目D', name: names.d, type: 'email', settings: { placeholder: 'you@example.com' } },
      ],
    });
    expect(created.created).toBe(true);
    const key = created.key;
    const [a, b, c, d] = created.fields.map((f) => f.key);
    const before = snapshot(key);

    await openManager(page, `elements/fields/${key}`);
    await expect(page.locator('#wpem-fg-title')).toHaveValue(created.title);
    await expect(page.locator('.wpem-fg-field')).toHaveCount(4);
    // 並べ替え: A を 1 つ下へ（B, A, C, D）
    await cardByName(page, names.a).locator('[data-action="down"]').click();
    await expect(card(page, 0)).toHaveAttribute('data-name', names.b);
    await expect(card(page, 1)).toHaveAttribute('data-name', names.a);
    await expect(card(page, 0).locator('[data-action="up"]')).toBeDisabled();
    // ラベルの変更（保存済みの項目は、ラベルを変えても名前は変えない）
    await cardByName(page, names.a).locator('.wpem-fg-field__title').click();
    await input(cardByName(page, names.a), 'label').fill('項目A（改）');
    await expect(input(cardByName(page, names.a), 'name')).toHaveValue(names.a);
    // 選択肢の変更
    await cardByName(page, names.b).locator('.wpem-fg-field__title').click();
    await expect(input(cardByName(page, names.b), 'choices')).toHaveValue('one : 一\ntwo : 二');
    await input(cardByName(page, names.b), 'choices').fill('one : 一\nthree : 三\nfour');
    await input(cardByName(page, names.b), 'default_value').fill('three');
    // 項目の削除は確かめる（値はデータベースに残ることを伝える）。取り消せば残る
    await cardByName(page, names.c).locator('[data-action="delete"]').click();
    await expect(page.locator('.wpem-modal')).toContainText('項目「項目C」を削除しますか？');
    await expect(page.locator('.wpem-modal')).toContainText('データベースに残ります（削除されません）');
    await page.locator('.wpem-modal .wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(cardByName(page, names.c)).toHaveCount(1);
    await cardByName(page, names.c).locator('[data-action="delete"]').click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(cardByName(page, names.c)).toHaveCount(0);
    // 保存するまでは、DB は変わらない
    expect(Object.keys(snapshot(key).fields)).toEqual([a, b, c, d]);

    await page.keyboard.press('Control+s');
    await expect(toast(page, 'を保存しました。')).toBeVisible();
    await expect(page.locator('.wpem-dirty')).toHaveCount(0);

    const after = snapshot(key);
    expect(Object.keys(after.fields)).toEqual([b, a, d]);
    expect(after.fields[a]).toMatchObject({ label: '項目A（改）', name: names.a, order: 1 });
    expect(after.fields[b].settings).toMatchObject({ choices: { one: '一', three: '三', four: 'four' }, default_value: 'three' });
    expect(after.fields[b].order).toBe(0);
    // 変えていない項目は書き換えない（並び順だけが変わる）
    expect(after.fields[d].content).toBe(before.fields[d].content);
    expect(after.fields[d].order).toBe(2);

    // 編集画面のタブにも反映される
    const p = await createPage(page, unique('Field'));
    pages.push(p.id);
    const values = await rest(page, { path: `/wpem/v1/fields/${p.id}` });
    const fields = values.groups.find((g) => g.key === key).fields;
    expect(fields.map((f) => f.key)).toEqual([b, a, d]);
    expect(fields[0].choices.map((x) => x.value)).toEqual(['one', 'three', 'four']);
    expect(fields[1].label).toBe('項目A（改）');
  });

  test('値が保存されている項目の名前を変えるときは、警告して確認を求める', async ({ page }) => {
    const oldName = fname('old');
    const newName = fname('new');
    const created = await saveGroup(page, '', { title: title(), location: PAGE_RULE, fields: [{ ref: 'a', label: 'メモ', name: oldName, type: 'text' }] });
    const key = created.key;
    const fieldKey = created.fields[0].key;
    const p = await createPage(page, unique('Field'));
    pages.push(p.id);
    await rest(page, { path: `/wpem/v1/fields/${p.id}`, method: 'POST', data: { acf: { [fieldKey]: '残る値' } } });
    expect((await getGroup(page, key)).fields[0].value_count).toBe(1);

    // サーバー: 確認なしの名前の変更は保存しない
    const payload = { title: created.title, location: PAGE_RULE, fields: [{ key: fieldKey, label: 'メモ', name: newName, type: 'text' }] };
    const refused = await saveGroupError(page, key, payload);
    expect(refused.code).toBe('wpem_confirm_rename');
    expect(refused.data.status).toBe(409);
    expect(refused.data.fields).toEqual([{ key: fieldKey, label: 'メモ', old: oldName, new: newName, count: 1 }]);
    expect((await getGroup(page, key)).fields[0].name).toBe(oldName);

    await openManager(page, `elements/fields/${key}`);
    await card(page, 0).locator('.wpem-fg-field__title').click();
    await expect(page.locator('.wpem-fg-rename')).toHaveCount(0);
    await input(card(page, 0), 'name').fill(newName);
    // 入力欄の下に警告を出す
    await expect(page.locator('.wpem-fg-rename')).toContainText(`古い名前「${oldName}」で、すでに 1 件の値が保存されています。`);
    await saveButton(page).click();
    const modal = page.locator('.wpem-modal');
    await expect(modal).toContainText('値が保存されている項目の名前を変えますか？');
    await expect(modal).toContainText('新しい名前へは移りません');
    await expect(modal.locator('.wpem-fg-renames li')).toContainText(`${oldName} → ${newName}`);
    // 取り消すと保存しない（入力は残る）
    await modal.locator('.wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(page.locator('.wpem-dirty')).toBeVisible();
    expect((await getGroup(page, key)).fields[0].name).toBe(oldName);
    // 確認すれば保存する
    await saveButton(page).click();
    await page.locator('.wpem-modal .wpem-btn--danger', { hasText: '名前を変えて保存' }).click();
    await expect(toast(page, 'を保存しました。')).toBeVisible();
    const renamed = await getGroup(page, key);
    expect(renamed.fields[0]).toMatchObject({ key: fieldKey, name: newName, value_count: 0 });
    // 値は古い名前のメタに残る（移らない）
    expect(wpEval(`echo get_post_meta( ${p.id}, '${oldName}', true ) . '|' . get_post_meta( ${p.id}, '${newName}', true );`)).toBe('残る値|');
  });

  test('コードで定義したグループは読み取り専用（定義を見せ、理由を説明し、保存できない）', async ({ page }) => {
    await openManager(page, 'elements/fields');
    const listed = page.locator('.wpem-fields__group[data-group="group_wpemdev_draft"]');
    await expect(listed.locator('a.wpem-btn', { hasText: '編集' })).toHaveCount(0);
    await expect(listed.locator('button', { hasText: '複製' })).toHaveCount(0);
    await listed.locator('a.wpem-btn', { hasText: '定義を見る' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields\/group_wpemdev_draft$/);
    await expect(page.locator('.wpem-screen-title')).toContainText('フィールドグループ（読み取り専用）');
    await expect(page.locator('.wpem-fg-readonly')).toContainText('PHP のコードで定義されているため、ここでは変更できません');
    // 定義は見せる
    await expect(page.locator('#wpem-fg-title')).toHaveValue('下書きのときの項目');
    await expect(page.locator('#wpem-fg-title')).toBeDisabled();
    await expect(preview(page)).toHaveText('固定ページで、状態が下書きのとき');
    await expect(card(page, 0)).toHaveAttribute('data-name', 'wpemdev_draft_note');
    await card(page, 0).locator('.wpem-fg-field__title').click();
    await expect(input(card(page, 0), 'label')).toHaveValue('下書きのメモ');
    await expect(input(card(page, 0), 'label')).toBeDisabled();
    // 保存・削除・追加・並べ替えの操作は出さない。ACF の画面へのリンクも出さない
    await expect(saveButton(page)).toHaveCount(0);
    await expect(page.locator('.wpem-screen-header .wpem-btn--danger')).toHaveCount(0);
    await expect(page.locator('[data-action="add-field"], [data-action="add-rule"], [data-action="add-set"], [data-action="delete"], [data-action="up"]')).toHaveCount(0);
    await expect(page.locator('a.wpem-fields__acf-link')).toHaveCount(0);
    // Ctrl+S でも保存しない
    await page.keyboard.press('Control+s');
    await expect(page.locator('.wpem-toast')).toHaveCount(0);

    // サーバーも受け付けない
    const data = await getGroup(page, 'group_wpemdev_draft');
    expect(data).toMatchObject({ source: 'code', editable: false, id: 0, acf_url: '' });
    expect((await saveGroupError(page, 'group_wpemdev_draft', { title: '書き換え', location: PAGE_RULE, fields: [] })).code).toBe('wpem_read_only');
    expect((await restError(page, { path: `${groupsPath}/group_wpemdev_draft`, method: 'DELETE' })).code).toBe('wpem_read_only');
    expect((await restError(page, { path: `${groupsPath}/group_wpemdev_draft/duplicate`, method: 'POST' })).code).toBe('wpem_read_only');
    // 無いグループ
    expect((await restError(page, { path: `${groupsPath}/group_wpeme2e_none` })).status).toBe(404);
    await openManager(page, 'elements/fields/group_wpeme2e_none');
    await expect(page.locator('.wpem-notice', { hasText: 'フィールドグループが見つかりません' })).toBeVisible();
    await page.locator('a.wpem-btn', { hasText: '一覧へ戻る' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields$/);
  });

  test('サーバーは、不正な名前・種類・選択肢・条件を項目ごとのエラーで拒否し、何も保存しない', async ({ page }) => {
    const groupTitle = title();
    const count = () => parseInt(wpEval(`echo count( get_posts( array( 'post_type' => 'acf-field-group', 'post_status' => 'any', 'title' => '${groupTitle}', 'fields' => 'ids' ) ) );`), 10);
    const e = await saveGroupError(page, '', {
      title: groupTitle,
      location: PAGE_RULE,
      fields: [
        { ref: 'upper', label: '大文字', name: 'Bad Name', type: 'text' },
        { ref: 'prefix', label: '接頭辞', name: 'field_abc', type: 'text' },
        { ref: 'empty', label: '名前なし', name: '', type: 'text' },
        { ref: 'dup1', label: '重複 1', name: 'e2efg_same', type: 'text' },
        { ref: 'dup2', label: '重複 2', name: 'e2efg_same', type: 'text' },
        { ref: 'type', label: '繰り返し', name: 'e2efg_rep', type: 'repeater' },
        { ref: 'nolabel', label: '', name: 'e2efg_nolabel', type: 'text' },
        { ref: 'choices', label: '選択', name: 'e2efg_sel', type: 'select', settings: { choices: '' } },
        { ref: 'dupchoice', label: '選択 2', name: 'e2efg_sel2', type: 'radio', settings: { choices: 'a : A\na : B' } },
        { ref: 'default', label: '選択 3', name: 'e2efg_sel3', type: 'checkbox', settings: { choices: 'a\nb', default_value: 'a\nz' } },
        { ref: 'number', label: '数値', name: 'e2efg_num', type: 'number', settings: { min: '10', max: '1', step: 'abc' } },
        { ref: 'enum', label: '画像', name: 'e2efg_img', type: 'image', settings: { return_format: 'object' } },
      ],
    });
    expect(e.code).toBe('wpem_invalid_field_group');
    expect(e.data.status).toBe(400);
    const f = e.data.errors.fields;
    expect(f.upper.name).toContain('半角の英小文字・数字・アンダースコア');
    expect(f.prefix.name).toContain('field_');
    expect(f.empty.name).toBe('名前を入力してください。');
    expect(f.dup1).toBeUndefined();
    expect(f.dup2.name).toContain('ほかの項目で使われています');
    expect(f.type.type).toBe('この種類の項目は、ここでは使えません。');
    expect(f.nolabel.label).toBe('ラベルを入力してください。');
    expect(f.choices.choices).toBe('選択肢を 1 つ以上入力してください。');
    expect(f.dupchoice.choices).toContain('重複');
    expect(f.default.default_value).toContain('「z」');
    expect(f.number.max).toBeTruthy();
    expect(f.number.step).toBe('数値を入力してください。');
    expect(f.enum.return_format).toBeTruthy();
    expect(count()).toBe(0);

    // グループの設定: 題名・条件（対応していない種類・演算子・候補にない値）・位置
    const g1 = await saveGroupError(page, '', { title: ' ', location: [], position: 'nowhere', fields: [] });
    expect(g1.data.errors.group).toMatchObject({ title: 'タイトルを入力してください。', location: expect.stringContaining('条件を 1 つ以上'), position: expect.any(String) });
    for (const rule of [
      { param: 'options_page', operator: '==', value: 'acf-options' },
      { param: 'post_type', operator: '>', value: 'page' },
      { param: 'post_type', operator: '==', value: 'no_such_type' },
      { param: 'page_parent', operator: '==', value: '999999999' },
    ]) {
      const g = await saveGroupError(page, '', { title: groupTitle, location: [[rule]], fields: [] });
      expect(g.code).toBe('wpem_invalid_field_group');
      expect(g.data.errors.group.location).toBeTruthy();
    }
    expect(count()).toBe(0);

    // 画面: エラーは、その項目を開いて入力欄の下に出す
    await openManager(page, 'elements/fields/new');
    await input(page.locator('.wpem-fg-location__rule').first(), 'value').selectOption('page');
    const c = await addField(page, { label: '色', name: 'e2efg_ui_color', type: 'radio' });
    await c.locator('.wpem-fg-field__title').click(); // 畳んでおく
    await expect(input(c, 'choices')).toHaveCount(0);
    await saveButton(page).click();
    await expect(toast(page, '入力に誤りがあります')).toBeVisible();
    await expect(page.locator('#wpem-fg-title + .wpem-field__error')).toHaveText('タイトルを入力してください。');
    await expect(c).toHaveClass(/has-error/);
    await expect(c.locator('.wpem-field__error')).toHaveText('選択肢を 1 つ以上入力してください。');
    await expect(page).toHaveURL(/#\/elements\/fields\/new$/);
    // 未保存の入力を残したまま離れようとすると、確かめる
    page.once('dialog', (d) => d.dismiss());
    await page.locator('.wpem-screen-header .wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields\/new$/);
    page.once('dialog', (d) => d.accept());
    await page.locator('.wpem-screen-header .wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields$/);
  });

  test('編集できない種類の項目・条件・設定は、保存してもそのまま残る', async ({ page }) => {
    const key = 'group_wpeme2e_keep';
    const groupTitle = title();
    // ACF の PHP API で、当画面が編集できない種類（繰り返し・グループ・投稿オブジェクト）と、当画面が扱わない設定・条件を含むグループを作る
    // （繰り返しは ACF PRO の種類。無料版では種類が登録されていないので、子の項目は設定の中に入ったまま保存される。グループの子の項目は別の投稿になる）
    wpEval(
      `acf_import_field_group( array( 'key' => '${key}', 'title' => '${groupTitle}', 'hide_on_screen' => array( 'excerpt' ), 'style' => 'seamless', 'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'page' ), array( 'param' => 'current_user', 'operator' => '==', 'value' => 'logged_in' ) ) ), 'fields' => array( ` +
        `array( 'key' => 'field_wpeme2e_k_text', 'label' => 'テキスト', 'name' => 'wpeme2e_k_text', 'type' => 'text', 'prepend' => '¥', 'wrapper' => array( 'width' => '50', 'class' => 'k', 'id' => '' ), 'conditional_logic' => array( array( array( 'field' => 'field_wpeme2e_k_flag', 'operator' => '==', 'value' => '1' ) ) ) ), ` +
        `array( 'key' => 'field_wpeme2e_k_rep', 'label' => '繰り返し', 'name' => 'wpeme2e_k_rep', 'type' => 'repeater', 'layout' => 'table', 'button_label' => '行を追加', 'sub_fields' => array( array( 'key' => 'field_wpeme2e_k_rep_sub', 'label' => '行の値', 'name' => 'value', 'type' => 'text' ) ) ), ` +
        `array( 'key' => 'field_wpeme2e_k_group', 'label' => 'まとまり', 'name' => 'wpeme2e_k_group', 'type' => 'group', 'sub_fields' => array( array( 'key' => 'field_wpeme2e_k_group_sub', 'label' => '子の項目', 'name' => 'child', 'type' => 'text' ) ) ), ` +
        `array( 'key' => 'field_wpeme2e_k_post', 'label' => '関連ページ', 'name' => 'wpeme2e_k_post', 'type' => 'post_object', 'post_type' => array( 'page' ), 'return_format' => 'id' ), ` +
        `array( 'key' => 'field_wpeme2e_k_flag', 'label' => '切り替え', 'name' => 'wpeme2e_k_flag', 'type' => 'true_false' ) ) ) );`
    );
    const before = snapshot(key);
    expect(Object.keys(before.fields)).toEqual(['field_wpeme2e_k_text', 'field_wpeme2e_k_rep', 'field_wpeme2e_k_group', 'field_wpeme2e_k_group_sub', 'field_wpeme2e_k_post', 'field_wpeme2e_k_flag']);

    const data = await getGroup(page, key);
    expect(data.fields.map((f) => [f.key, f.supported])).toEqual([
      ['field_wpeme2e_k_text', true],
      ['field_wpeme2e_k_rep', false],
      ['field_wpeme2e_k_group', false],
      ['field_wpeme2e_k_post', false],
      ['field_wpeme2e_k_flag', true],
    ]);
    // 保存されているままの設定も返す
    expect(data.fields[0].raw).toMatchObject({ prepend: '¥', wrapper: { width: '50' } });
    expect(data.fields[2].sub_count).toBe(1);
    expect(data.location[0].map((r) => r.editable)).toEqual([true, false]);

    await openManager(page, `elements/fields/${key}`);
    // 編集できない条件は、文にして出す（入力欄にしない）
    const fixed = page.locator('.wpem-fg-location__rule[data-rule="1"] .wpem-fg-location__fixed');
    await expect(fixed).toContainText('ログイン済み');
    await expect(page.locator('.wpem-fg-location__rule[data-rule="1"] select')).toHaveCount(0);
    // 編集できない種類の項目は、読み取り専用で並べる（開けない・複製や削除はできない・ACF の画面へのリンク）
    const rep = cardByName(page, 'wpeme2e_k_rep');
    await expect(rep).toHaveClass(/is-locked/);
    await expect(rep.locator('.wpem-badge')).toHaveText('そのまま残します');
    await expect(rep.locator('button.wpem-fg-field__title')).toHaveCount(0);
    await expect(rep.locator('[data-action="delete"], [data-action="duplicate"]')).toHaveCount(0);
    await expect(rep.locator('a.wpem-fields__acf-link')).toHaveAttribute('href', new RegExp(`post%3D${before.id}`));
    await expect(cardByName(page, 'wpeme2e_k_group')).toContainText('中に 1 項目');
    await expect(page.locator('.wpem-fg-note').first()).toContainText('保存してもそのまま残り');

    // 編集できる項目のラベルを変え、編集できない項目の並び順を変えて保存する
    await cardByName(page, 'wpeme2e_k_text').locator('.wpem-fg-field__title').click();
    await input(cardByName(page, 'wpeme2e_k_text'), 'label').fill('テキスト（改）');
    await input(cardByName(page, 'wpeme2e_k_text'), 'placeholder').fill('金額');
    await cardByName(page, 'wpeme2e_k_post').locator('[data-action="up"]').click();
    await page.locator('#wpem-fg-title').fill(`${groupTitle} 改`);
    await saveButton(page).click();
    await expect(toast(page, 'を保存しました。')).toBeVisible();

    const after = snapshot(key);
    // 項目は 1 つも消えない（子の項目も）
    expect(Object.keys(after.fields).sort()).toEqual(Object.keys(before.fields).sort());
    // 編集できない種類の項目と、その子の項目は、設定がそのまま（1 バイトも変わらない）
    for (const k of ['field_wpeme2e_k_rep', 'field_wpeme2e_k_group', 'field_wpeme2e_k_group_sub', 'field_wpeme2e_k_post']) {
      expect(after.fields[k].content).toBe(before.fields[k].content);
      expect(after.fields[k].label).toBe(before.fields[k].label);
      expect(after.fields[k].name).toBe(before.fields[k].name);
      expect(after.fields[k].parent).toBe(before.fields[k].parent);
    }
    // 変えていない項目も書き換えない
    expect(after.fields.field_wpeme2e_k_flag.content).toBe(before.fields.field_wpeme2e_k_flag.content);
    expect(after.fields.field_wpeme2e_k_flag.modified).toBe(before.fields.field_wpeme2e_k_flag.modified);
    // 並び順: テキスト, 繰り返し, 関連ページ, まとまり, 切り替え
    const order = (k) => after.fields[k].order;
    expect(['field_wpeme2e_k_text', 'field_wpeme2e_k_rep', 'field_wpeme2e_k_post', 'field_wpeme2e_k_group', 'field_wpeme2e_k_flag'].map(order)).toEqual([0, 1, 2, 3, 4]);
    // 編集した項目: 変えた設定だけが変わり、当画面が扱わない設定（前に付ける文字・幅・条件付きの表示）は残る
    expect(after.fields.field_wpeme2e_k_text).toMatchObject({ label: 'テキスト（改）', name: 'wpeme2e_k_text' });
    expect(after.fields.field_wpeme2e_k_text.settings).toMatchObject({
      placeholder: '金額',
      prepend: '¥',
      wrapper: { width: '50', class: 'k', id: '' },
      conditional_logic: [[{ field: 'field_wpeme2e_k_flag', operator: '==', value: '1' }]],
    });
    // グループ: 題名は変わり、編集できない条件・当画面が扱わない設定は残る
    expect(after.title).toBe(`${groupTitle} 改`);
    expect(after.group.location).toEqual(before.group.location);
    expect(after.group.hide_on_screen).toEqual(['excerpt']);
    expect(after.group.style).toBe('seamless');

    // サーバー: 編集できない種類の項目は、設定を送っても書き換えず、削除もできない。送らなかった項目も消さない
    const current = await getGroup(page, key);
    const tampered = await saveGroup(page, key, {
      title: current.title,
      location: current.location,
      modified: current.modified,
      fields: [{ key: 'field_wpeme2e_k_rep', label: '書き換え', name: 'hacked', type: 'text' }, { key: 'field_wpeme2e_k_text', label: 'テキスト（改）', name: 'wpeme2e_k_text', type: 'text' }],
    });
    expect(tampered.fields.map((f) => f.key)).toEqual(['field_wpeme2e_k_rep', 'field_wpeme2e_k_text', 'field_wpeme2e_k_post', 'field_wpeme2e_k_group', 'field_wpeme2e_k_flag']);
    const kept = snapshot(key);
    expect(kept.fields.field_wpeme2e_k_rep.content).toBe(before.fields.field_wpeme2e_k_rep.content);
    expect(kept.fields.field_wpeme2e_k_rep).toMatchObject({ label: '繰り返し', name: 'wpeme2e_k_rep', order: 0 });
    const del = await saveGroupError(page, key, { title: current.title, location: current.location, fields: [], delete: ['field_wpeme2e_k_group'] });
    expect(del.code).toBe('wpem_invalid_field_group');
    expect(del.data.errors.general[0]).toContain('ここでは削除できません');
    expect(Object.keys(snapshot(key).fields).length).toBe(6);
    // 別の画面で保存されたあとの古い画面からの保存は、上書きしない
    const stale = await saveGroupError(page, key, { title: 'E2E-FG-古い画面', location: current.location, modified: current.modified, fields: [] });
    expect(stale.code).toBe('wpem_conflict');
    expect(stale.data.status).toBe(409);
    // 編集できない項目と同じ名前は、送る順によらず使えない（前に置いても後ろに置いても、編集できる項目のエラー）
    const latest = await getGroup(page, key);
    const keepEntries = latest.fields.map((f) => ({ key: f.key }));
    for (const fields of [
      [{ ref: 'dup', label: '重複', name: 'wpeme2e_k_post', type: 'text' }, ...keepEntries],
      [...keepEntries, { ref: 'dup', label: '重複', name: 'wpeme2e_k_post', type: 'text' }],
    ]) {
      const dup = await saveGroupError(page, key, { title: latest.title, location: latest.location, modified: latest.modified, fields });
      expect(dup.code).toBe('wpem_invalid_field_group');
      expect(dup.data.errors.fields.dup.name).toContain('ほかの項目で使われています');
    }
    expect(Object.keys(snapshot(key).fields).length).toBe(6);
  });

  test('グループに分かれた選択肢（optgroup）は、ほかの設定を変えて保存しても消えない', async ({ page }) => {
    const key = 'group_wpeme2e_optgroup';
    const groupTitle = title();
    const grouped = { 暖色: { red: '赤', orange: '橙' }, blue: '青' };
    wpEval(
      `acf_import_field_group( array( 'key' => '${key}', 'title' => '${groupTitle}', 'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'page' ) ) ), 'fields' => array( ` +
        `array( 'key' => 'field_wpeme2e_og', 'label' => '色', 'name' => 'wpeme2e_og', 'type' => 'select', 'choices' => array( '暖色' => array( 'red' => '赤', 'orange' => '橙' ), 'blue' => '青' ), 'default_value' => 'red' ), ` +
        `array( 'key' => 'field_wpeme2e_og_only', 'label' => 'グループだけ', 'name' => 'wpeme2e_og_only', 'type' => 'select', 'choices' => array( 'A' => array( 'a1' => 'A1' ) ) ) ) ) );`
    );
    const data = await getGroup(page, key);
    expect(data.fields.map((f) => f.grouped_choices)).toEqual([true, true]);
    // 一覧の入力欄には、グループの中の選択肢も出す（読み取り専用）
    expect(data.fields[0].settings.choices).toBe('red : 赤\norange : 橙\nblue : 青');

    await openManager(page, `elements/fields/${key}`);
    const color = cardByName(page, 'wpeme2e_og');
    await color.locator('.wpem-fg-field__title').click();
    await expect(input(color, 'choices')).toHaveAttribute('readonly', '');
    await expect(color).toContainText('グループに分かれているため');
    await input(color, 'label').fill('色（改）');
    await saveButton(page).click();
    await expect(toast(page, 'を保存しました。')).toBeVisible();

    const after = snapshot(key);
    expect(after.fields.field_wpeme2e_og).toMatchObject({ label: '色（改）' });
    expect(after.fields.field_wpeme2e_og.settings.choices).toEqual(grouped);
    expect([].concat(after.fields.field_wpeme2e_og.settings.default_value)).toEqual(['red']);
    expect(after.fields.field_wpeme2e_og_only.settings.choices).toEqual({ A: { a1: 'A1' } });

    // サーバー: 平らな選択肢を送っても、グループのある選択肢は書き換えない
    const current = await getGroup(page, key);
    await saveGroup(page, key, {
      title: current.title,
      location: current.location,
      modified: current.modified,
      fields: current.fields.map((f) => ({ key: f.key, label: f.label, name: f.name, type: f.type, instructions: f.instructions, required: f.required, settings: { ...f.settings, choices: 'x : X' } })),
    });
    expect(snapshot(key).fields.field_wpeme2e_og.settings.choices).toEqual(grouped);
  });

  test('項目を複製すると、当画面が扱わない設定（条件付きの表示・幅・前に付ける文字）とグループのある選択肢も引き継ぐ', async ({ page }) => {
    const key = 'group_wpeme2e_dupfield';
    const groupTitle = title();
    wpEval(
      `acf_import_field_group( array( 'key' => '${key}', 'title' => '${groupTitle}', 'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'page' ) ) ), 'fields' => array( ` +
        `array( 'key' => 'field_wpeme2e_d_text', 'label' => '金額', 'name' => 'wpeme2e_d_text', 'type' => 'text', 'prepend' => '¥', 'wrapper' => array( 'width' => '50', 'class' => 'k', 'id' => '' ), 'conditional_logic' => array( array( array( 'field' => 'field_wpeme2e_d_flag', 'operator' => '==', 'value' => '1' ) ) ) ), ` +
        `array( 'key' => 'field_wpeme2e_d_sel', 'label' => '色', 'name' => 'wpeme2e_d_sel', 'type' => 'select', 'choices' => array( '暖色' => array( 'red' => '赤' ), 'blue' => '青' ) ), ` +
        `array( 'key' => 'field_wpeme2e_d_flag', 'label' => '切り替え', 'name' => 'wpeme2e_d_flag', 'type' => 'true_false' ) ) ) );`
    );
    await openManager(page, `elements/fields/${key}`);
    await cardByName(page, 'wpeme2e_d_text').locator('[data-action="duplicate"]').click();
    await cardByName(page, 'wpeme2e_d_sel').locator('[data-action="duplicate"]').click();
    const selCopy = cardByName(page, 'wpeme2e_d_sel_copy');
    // グループのある選択肢は、写しでも読み取り専用のまま
    await expect(input(selCopy, 'choices')).toHaveAttribute('readonly', '');
    await input(cardByName(page, 'wpeme2e_d_text_copy'), 'placeholder').fill('円');
    await saveButton(page).click();
    await expect(toast(page, 'を保存しました。')).toBeVisible();

    const after = snapshot(key);
    const byName = (name) => Object.values(after.fields).find((f) => f.name === name);
    const copy = byName('wpeme2e_d_text_copy');
    expect(copy.label).toContain('金額');
    expect(copy.settings).toMatchObject({
      type: 'text',
      placeholder: '円',
      prepend: '¥',
      wrapper: { width: '50', class: 'k', id: '' },
      conditional_logic: [[{ field: 'field_wpeme2e_d_flag', operator: '==', value: '1' }]],
    });
    // 元の項目とは別の項目（キーが違う）
    expect(Object.keys(after.fields).filter((k) => after.fields[k].name === 'wpeme2e_d_text_copy')[0]).not.toBe('field_wpeme2e_d_text');
    expect(byName('wpeme2e_d_sel_copy').settings.choices).toEqual({ 暖色: { red: '赤' }, blue: '青' });
    // 元の項目は変わらない
    expect(after.fields.field_wpeme2e_d_text.settings.prepend).toBe('¥');
    expect(after.fields.field_wpeme2e_d_text.settings.placeholder || '').toBe('');
  });

  test('保存の応答を待つ間に別の画面へ移ったら、応答は移った先の未保存の状態と URL を変えない', async ({ page }) => {
    const groupTitle = title();
    const p = await createPage(page, unique('Rich'));
    pages.push(p.id);
    await openManager(page, 'elements/fields/new');
    await page.locator('#wpem-fg-title').fill(groupTitle);
    await addField(page, { label: '見出し', name: fname('late') });
    // 作成の要求を止めておき、その間に編集画面へ移る（未保存の確認には「移動する」と答える）
    const held = await holdRequests(page, /wpem(\/|%2F)v1(\/|%2F)elements(\/|%2F)fields(&|$|\?)/);
    await saveButton(page).click();
    await held.posted;
    page.once('dialog', (d) => d.accept());
    await page.evaluate((id) => {
      window.location.hash = `#/resource/${id}`;
    }, p.id);
    await expect(page.locator('#wpem-title')).toBeVisible();
    await page.locator('#wpem-title').fill(`${p.title.raw} 改`);
    await expect(page.locator('.wpem-dirty')).toContainText('未保存の変更があります');

    held.release();
    // 保存できたことは知らせる
    await expect(toast(page, 'を作成しました')).toBeVisible();
    // 移った先の未保存の表示・入力・URL はそのまま
    await expect(page.locator('.wpem-dirty')).toContainText('未保存の変更があります');
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} 改`);
    expect(new URL(page.url()).hash).toBe(`#/resource/${p.id}`);
    expect(wpEval(`echo count( get_posts( array( 'post_type' => 'acf-field-group', 'post_status' => 'any', 'title' => '${groupTitle}', 'fields' => 'ids' ) ) );`)).toBe('1');
  });

  test('一覧から複製でき、ゴミ箱へ移動したグループは「元に戻す」で戻せる', async ({ page }) => {
    const name = fname('dup');
    const created = await saveGroup(page, '', { title: title(), active: false, location: PAGE_RULE, fields: [{ ref: 'a', label: '複製する項目', name, type: 'text' }] });
    await openManager(page, 'elements/fields');
    const source = page.locator(`.wpem-fields__group[data-group="${created.key}"]`);
    await expect(source.locator('.wpem-badge--inactive')).toHaveText('無効');
    await source.locator('button', { hasText: '複製' }).click();
    await expect(toast(page, 'として複製しました。')).toBeVisible();
    // 複製は一覧に出る（項目も新しいキーで複製される）
    const list = await rest(page, { path: groupsPath });
    const copy = list.acf.groups.find((g) => g.key !== created.key && g.title.startsWith(created.title));
    expect(copy).toBeTruthy();
    expect(copy.key).toMatch(/^group_[0-9a-f]{13}$/);
    expect(copy.fields).toHaveLength(1);
    expect(copy.fields[0].name).toBe(name);
    expect(copy.fields[0].key).not.toBe(created.fields[0].key);
    const copied = page.locator(`.wpem-fields__group[data-group="${copy.key}"]`);
    await expect(copied).toContainText(copy.title);

    // ゴミ箱へ移動（確認）→ 一覧から消える → 「元に戻す」で戻る
    await copied.locator('a.wpem-btn', { hasText: '編集' }).click();
    await expect(page.locator('#wpem-fg-title')).toHaveValue(copy.title);
    await page.locator('.wpem-screen-header .wpem-btn--danger', { hasText: 'ゴミ箱へ移動' }).click();
    await expect(page.locator('.wpem-modal')).toContainText('保存済みの値はデータベースに残り');
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(page).toHaveURL(/#\/elements\/fields$/);
    await expect(page.locator(`.wpem-fields__group[data-group="${created.key}"]`)).toBeVisible();
    await expect(page.locator(`.wpem-fields__group[data-group="${copy.key}"]`)).toHaveCount(0);
    expect((await restError(page, { path: `${groupsPath}/${copy.key}` })).status).toBe(404);
    await page.locator('.wpem-toast', { hasText: 'ゴミ箱へ移動しました' }).locator('.wpem-toast__action', { hasText: '元に戻す' }).click();
    await expect(page).toHaveURL(new RegExp(`#/elements/fields/${copy.key}$`));
    await expect(page.locator('#wpem-fg-title')).toHaveValue(copy.title);
    const restored = await getGroup(page, copy.key);
    expect(restored.fields.map((f) => f.name)).toEqual([name]);
    expect(restored.active).toBe(false);
  });
});

test.describe('フィールドグループの作成・編集（編集者）', () => {
  test.use({ storageState: 'test-results/.auth/editor.json' });

  test('ACF を管理する権限がないユーザーは、編集画面を開けず、API も使えない', async ({ page }) => {
    await page.goto(`${MANAGER}#/elements/fields`);
    await expect(page.locator('.wpem-shell')).toBeVisible();
    test.skip(!(await rest(page, { path: groupsPath })).acf.active, 'ACF が有効ではない');
    for (const route of ['new', 'group_wpemdev_draft']) {
      await page.goto('about:blank');
      await page.goto(`${MANAGER}#/elements/fields/${route}`);
      await expect(page.locator('.wpem-notice', { hasText: 'フィールドグループを管理する権限がありません' })).toBeVisible();
      await expect(page.locator('.wpem-fieldgroup-edit')).toHaveCount(0);
      await expect(page.locator('#wpem-fg-title')).toHaveCount(0);
    }
    // 一覧にも、複製・定義を見るの操作は出さない
    await page.locator('a.wpem-btn', { hasText: '一覧へ戻る' }).click();
    await expect(page.locator('.wpem-fields__group').first()).toBeVisible();
    await expect(page.locator('.wpem-fields__group a.wpem-btn, .wpem-fields__group button.wpem-btn')).toHaveCount(0);
    for (const o of [
      { path: `${groupsPath}/options` },
      { path: `${groupsPath}/group_wpemdev_draft` },
      { path: groupsPath, method: 'POST', data: { title: 'E2E-FG-editor', location: PAGE_RULE, fields: [] } },
      { path: `${groupsPath}/group_wpemdev_draft`, method: 'POST', data: { title: 'x' } },
      { path: `${groupsPath}/group_wpemdev_draft`, method: 'DELETE' },
      { path: `${groupsPath}/group_wpemdev_draft/duplicate`, method: 'POST' },
      { path: `${groupsPath}/restore`, method: 'POST', data: { id: 1 } },
    ]) {
      expect(await restError(page, o)).toMatchObject({ code: 'rest_forbidden', status: 403 });
    }
  });
});
