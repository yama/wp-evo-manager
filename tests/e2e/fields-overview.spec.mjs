// 部品 → カスタムフィールド（定義の一覧。/wpem/v1/elements/fields）と、ACF の管理メニューの振り分け。
// ACF のフィールドグループは、開発用のグループ（dev/mu-plugins/wpem-dev-acf-fields.php。コードで登録）と、テストが DB に作るグループを使う。
// ACF が入っていない環境（./bin/install-plugins.sh を実行していない）では、ACF のテストは飛ばす。
// 登録済みのメタは、開発用の wpemdev_layout・wpemdev_priority（dev/mu-plugins/wpem-dev-sample-types.php）。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { MANAGER, openManager, rest, createPage, deletePages, unique } from './helpers.mjs';

const wp = (...args) => execFileSync('./bin/wp', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const wpEval = (code) => wp('eval', code);
const overview = (page) => rest(page, { path: '/wpem/v1/elements/fields' });
const group = (page, key) => page.locator(`.wpem-fields__group[data-group="${key}"]`);
const rules = (page, key) => group(page, key).locator('.wpem-fields__rules');
/** テストが DB に作るフィールドグループのキー（後始末もこのキーで行う） */
const DB_KEYS = ['group_wpeme2e_db', 'group_wpeme2e_tpl', 'group_wpeme2e_role', 'group_wpeme2e_flex'];
const fieldsApi = /wpem(\/|%2F)v1(\/|%2F)elements(\/|%2F)fields/;

function deleteDbGroups() {
  wpEval(`foreach ( array( '${DB_KEYS.join("','")}' ) as $k ) { $g = function_exists( 'acf_get_field_group' ) ? acf_get_field_group( $k ) : null; if ( $g && ! empty( $g['ID'] ) ) { acf_delete_field_group( $g['ID'] ); } }`);
}

/** ACF が入っていない応答に差し替える（ACF を実際に削除しない） */
async function mockNoAcf(page) {
  await page.route(fieldsApi, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    await route.fulfill({ response: res, json: { ...json, acf: { active: false, installed: false } } });
  });
}

async function openTopMenu(page, label) {
  await page.locator('.wpem-menu__top > button', { hasText: label }).click();
  return page.locator('.wpem-menu__top.is-open .wpem-menu__drop');
}

test.describe('部品: カスタムフィールドの定義の一覧', () => {
  let hasAcf = false;
  const created = [];

  test.beforeEach(async ({ page }) => {
    await openManager(page);
    hasAcf = (await overview(page)).acf.active;
  });
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('上部メニューとタブから開け、何の画面かをふつうの言葉で説明する', async ({ page }) => {
    const drop = await openTopMenu(page, '部品');
    const item = drop.locator('a', { hasText: 'カスタムフィールド' });
    await expect(item.locator('.wpem-menu__desc')).toContainText('編集画面に足す入力欄');
    await item.click();
    await expect(page).toHaveURL(/#\/elements\/fields/);
    await expect(page.locator('.wpem-tab.is-active')).toContainText('カスタムフィールド');
    // 冒頭の説明: フィールドグループとは・どこに出るか・MODX との対応
    const intro = page.locator('.wpem-fields__intro');
    await expect(intro).toContainText('フィールドグループとは');
    await expect(intro).toContainText('「カスタムフィールド」タブ');
    await expect(intro).toContainText('テンプレート変数');
    // ACF の用語には説明を添える
    await expect(page.locator('.wpem-fields__heading .wpem-term').first()).toHaveAttribute('title', /フィールドグループ: /);
  });

  test('ACF のフィールドグループを、条件の文・項目・定義の場所と一緒に一覧する', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    await openManager(page, 'elements/fields');
    const pageGroup = group(page, 'group_wpemdev_page');
    await expect(pageGroup).toContainText('サンプル項目（固定ページ）');
    await expect(pageGroup.locator('.wpem-badge--active')).toHaveText('有効');
    // 条件（ロケーションルール）は文にする
    await expect(rules(page, 'group_wpemdev_page')).toHaveText('すべての固定ページ');
    await expect(rules(page, 'group_wpemdev_draft')).toHaveText('固定ページで、状態が下書きのとき');
    await expect(rules(page, 'group_wpemdev_post')).toHaveText('すべての投稿');
    // 用語の説明
    await expect(pageGroup.locator('dt .wpem-term')).toHaveAttribute('title', /ロケーションルール/);
    await expect(pageGroup.locator('th .wpem-term')).toHaveAttribute('title', /フィールドタイプ: /);

    // 項目: ラベル・名前・種類。項目が多いグループは畳んであるので開く
    await pageGroup.locator('summary').click();
    const text = pageGroup.locator('tr[data-field="field_wpemdev_text"]');
    await expect(text).toContainText('テキスト');
    await expect(text.locator('code')).toHaveText('wpemdev_text');
    await expect(pageGroup.locator('tr[data-field="field_wpemdev_date_picker"]')).toContainText('日付選択ツール');
    // タブ・アコーディオン・メッセージは見出し。終点のアコーディオン（ラベルなし）は出さない
    await expect(pageGroup.locator('tr.wpem-fields__section[data-field="field_wpemdev_tab_choice"]')).toContainText('選択');
    await expect(pageGroup.locator('tr.wpem-fields__section[data-field="field_wpemdev_accordion"]')).toContainText('本文とファイル');
    await expect(pageGroup.locator('tr[data-field="field_wpemdev_accordion_end"]')).toHaveCount(0);
    await expect(pageGroup.locator('tr[data-field="field_wpemdev_required"] .wpem-fields__required')).toBeVisible();
    // 項目が少ないグループは開いたまま
    const draft = group(page, 'group_wpemdev_draft');
    await expect(draft.locator('tr[data-field="field_wpemdev_draft_note"] code')).toHaveText('wpemdev_draft_note');

    // コードで登録したグループは編集できないので、編集リンクを出さない
    for (const key of ['group_wpemdev_page', 'group_wpemdev_draft', 'group_wpemdev_post']) {
      await expect(group(page, key).locator('.wpem-badge', { hasText: 'コードで定義' })).toBeVisible();
      await expect(group(page, key).locator('a.wpem-btn', { hasText: '編集' })).toHaveCount(0);
    }
  });

  test('柔軟コンテンツの項目は、レイアウトの中の項目もレイアウトの名前を付けて出す', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    deleteDbGroups();
    try {
      // 柔軟コンテンツは ACF PRO の種類。無料版では種類が登録されていないので、レイアウトは設定の中に入ったまま保存される
      wpEval(
        `acf_import_field_group( array( 'key' => '${DB_KEYS[3]}', 'title' => 'E2E 柔軟コンテンツ', 'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'post' ) ) ), 'fields' => array( array( 'key' => 'field_wpeme2e_fc', 'label' => 'ブロック', 'name' => 'wpeme2e_fc', 'type' => 'flexible_content', 'layouts' => array( 'layout_wpeme2e_hero' => array( 'key' => 'layout_wpeme2e_hero', 'name' => 'hero', 'label' => 'ヒーロー', 'sub_fields' => array( array( 'key' => 'field_wpeme2e_fc_heading', 'label' => '大見出し', 'name' => 'heading', 'type' => 'text' ) ) ) ) ) ) ) );`
      );
      const data = await overview(page);
      const fields = data.acf.groups.find((g) => g.key === DB_KEYS[3]).fields;
      expect(fields.map((f) => [f.key, f.depth, f.parent, f.flex])).toEqual([
        ['field_wpeme2e_fc', 0, '', ''],
        ['field_wpeme2e_fc_heading', 1, 'field_wpeme2e_fc', 'ヒーロー'],
      ]);

      await openManager(page, 'elements/fields');
      const row = group(page, DB_KEYS[3]).locator('tr[data-field="field_wpeme2e_fc_heading"]');
      await expect(row).toContainText('ヒーロー › 大見出し');
      await expect(row.locator('code')).toHaveText('heading');
    } finally {
      deleteDbGroups();
    }
  });

  test('当てはまる件数と、当てはまるコンテンツの例を出す', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    const title = unique('Field');
    const p = await createPage(page, title, { status: 'draft' });
    created.push(p.id);
    const data = await overview(page);
    const find = (key) => data.acf.groups.find((g) => g.key === key);
    const total = async (path) => parseInt(await page.evaluate((x) => window.wp.apiFetch({ path: x, parse: false }).then((r) => r.headers.get('X-WP-Total')), path), 10);
    // 下書きの固定ページ
    expect(find('group_wpemdev_draft').usage).toBe(await total('/wp/v2/pages?status=draft&per_page=1&context=edit'));
    // 固定ページ（ゴミ箱以外）
    expect(find('group_wpemdev_page').usage).toBe(await total('/wp/v2/pages?status=publish,future,draft,pending,private&per_page=1&context=edit'));
    // 例は新しい順に 5 件まで。条件に当てはまるものだけ
    expect(find('group_wpemdev_draft').preview.find((x) => x.id === p.id)).toMatchObject({ title, status: 'draft', type: 'page' });
    expect(find('group_wpemdev_draft').preview.every((x) => x.status === 'draft' && x.type === 'page')).toBe(true);
    expect(find('group_wpemdev_page').preview.length).toBeLessThanOrEqual(5);
    expect(find('group_wpemdev_post').preview.every((x) => x.type === 'post')).toBe(true);
    // 保存されているままの条件と、項目のキー・設定も返す
    expect(find('group_wpemdev_draft').location[0][1]).toMatchObject({ param: 'post_status', operator: '==', value: 'draft' });
    expect(find('group_wpemdev_draft').fields[0]).toMatchObject({ key: 'field_wpemdev_draft_note', parent: '', settings: { name: 'wpemdev_draft_note', type: 'text' } });

    await openManager(page, 'elements/fields');
    const draft = group(page, 'group_wpemdev_draft');
    await expect(draft.locator('.wpem-fields__usage')).toHaveText(`${find('group_wpemdev_draft').usage} 件`);
    const link = draft.locator('.wpem-fields__preview a', { hasText: title });
    await link.click();
    // 例のリンクは、編集画面の「カスタムフィールド」タブを開く
    await expect(page).toHaveURL(new RegExp(`#/resource/${p.id}\\?tab=fields`));
    await expect(page.locator('.wpem-cf [data-field="field_wpemdev_draft_note"]')).toBeVisible();
  });

  test('DB のグループ: 編集は Evo 管理画面の編集画面へ。無効・テンプレートの条件・複雑な条件も分かる', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    deleteDbGroups();
    try {
      const id = parseInt(
        wpEval(
          `$g = acf_import_field_group( array( 'key' => '${DB_KEYS[0]}', 'title' => 'E2E DB グループ', 'active' => false, 'location' => array( array( array( 'param' => 'post_type', 'operator' => '!=', 'value' => 'page' ) ) ), 'fields' => array( array( 'key' => 'field_wpeme2e_g', 'label' => 'まとまり', 'name' => 'wpeme2e_g', 'type' => 'group', 'sub_fields' => array( array( 'key' => 'field_wpeme2e_sub', 'label' => '子の項目', 'name' => 'wpeme2e_sub', 'type' => 'text' ) ) ) ) ) ); echo $g['ID'];`
        ),
        10
      );
      expect(id).toBeGreaterThan(0);
      wpEval(
        `acf_import_field_group( array( 'key' => '${DB_KEYS[1]}', 'title' => 'E2E テンプレートのグループ', 'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'page' ), array( 'param' => 'page_template', 'operator' => '==', 'value' => 'default' ) ) ), 'fields' => array() ) );`
      );
      wpEval(
        `acf_import_field_group( array( 'key' => '${DB_KEYS[2]}', 'title' => 'E2E 権限のグループ', 'location' => array( array( array( 'param' => 'current_user_role', 'operator' => '==', 'value' => 'administrator' ) ), array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'post' ) ) ), 'fields' => array() ) );`
      );
      const data = await overview(page);
      const find = (key) => data.acf.groups.find((g) => g.key === key);
      expect(find(DB_KEYS[0])).toMatchObject({ id, source: 'db', active: false, usage: 0, preview: [] });
      expect(find(DB_KEYS[0]).fields.find((f) => f.key === 'field_wpeme2e_sub')).toMatchObject({ depth: 1, parent: 'field_wpeme2e_g' });
      // テンプレートの条件は検索に置き換えて数える（既定のテンプレートの固定ページ）
      expect(find(DB_KEYS[1]).usage).toBeGreaterThan(0);
      expect(find(DB_KEYS[1]).preview.every((x) => x.type === 'page')).toBe(true);
      // 置き換えられない条件（ユーザーの権限グループ）を含むグループは、数えず、例も出さない
      expect(find(DB_KEYS[2])).toMatchObject({ usage: null, preview: null });

      await openManager(page, 'elements/fields');
      const db = group(page, DB_KEYS[0]);
      await expect(db).toContainText('E2E DB グループ');
      await expect(db.locator('.wpem-badge--inactive')).toHaveText('無効');
      await expect(db.locator('.wpem-badge', { hasText: 'コードで定義' })).toHaveCount(0);
      await expect(rules(page, DB_KEYS[0])).toHaveText('投稿タイプが固定ページ以外のとき');
      await expect(db).toContainText('無効なので、いまはどのコンテンツにも表示されません。');
      // 入れ子の項目も出す
      await expect(db.locator('tr[data-field="field_wpeme2e_sub"] code')).toHaveText('wpeme2e_sub');
      const tpl = group(page, DB_KEYS[1]);
      await expect(rules(page, DB_KEYS[1])).toHaveText(/^固定ページで、テンプレートが.+のとき$/);
      await expect(tpl.locator('.wpem-fields__usage')).toHaveText(`${find(DB_KEYS[1]).usage} 件`);
      await expect(tpl).toContainText('項目がありません');
      const role = group(page, DB_KEYS[2]);
      await expect(role.locator('.wpem-fields__rules li')).toHaveCount(2);
      await expect(role.locator('.wpem-fields__rules li').nth(0)).toHaveText(/権限グループ.+のとき$/);
      await expect(role.locator('.wpem-fields__rules li').nth(1)).toHaveText('またはすべての投稿');
      await expect(role.locator('.wpem-fields__complex')).toContainText('より複雑な条件で決まる');

      // 「編集」は ACF の画面ではなく、Evo 管理画面の編集画面へ進む（詳しくは field-groups.spec.mjs）
      await db.locator('a.wpem-btn', { hasText: '編集' }).click();
      await expect(page).toHaveURL(new RegExp(`#/elements/fields/${DB_KEYS[0]}$`));
      const edit = page.locator(`.wpem-fieldgroup-edit[data-group="${DB_KEYS[0]}"]`);
      await expect(edit.locator('#wpem-fg-title')).toHaveValue('E2E DB グループ');
      await expect(edit.locator('[data-input="active"]')).not.toBeChecked();
      await expect(page.locator('.wpem-classic__frame')).toHaveCount(0);
      // ACF の画面へのリンクは、この画面で編集できない種類の項目（ここではグループ）にだけ出す
      await expect(edit.locator('a.wpem-fields__acf-link')).toHaveCount(1);
      await edit.locator('.wpem-fg-field.is-locked a.wpem-fields__acf-link', { hasText: 'ACF の画面で編集' }).click();
      await expect(page).toHaveURL(/#\/classic\?/);
      const frame = page.frameLocator('.wpem-classic__frame');
      await expect(frame.locator('body.post-type-acf-field-group')).toBeVisible();
      await expect(frame.locator('input[name="post_title"]')).toHaveValue('E2E DB グループ');
      expect(await page.locator('.wpem-classic__frame').getAttribute('src')).toContain(`post=${id}`);
    } finally {
      deleteDbGroups();
    }
  });

  test('「フィールドグループを作成」は ACF の画面を開かず、Evo 管理画面の作成画面へ進む', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    await openManager(page, 'elements/fields');
    // 一覧から ACF の画面へは、小さなリンクだけ
    await expect(page.locator('.wpem-fields__heading a.wpem-fields__acf-link')).toHaveAttribute('href', /edit\.php%3Fpost_type%3Dacf-field-group/);
    await expect(page.locator('a.wpem-btn', { hasText: 'ACF' })).toHaveCount(0);
    await page.locator('a.wpem-btn--primary', { hasText: 'フィールドグループを作成' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields\/new$/);
    const edit = page.locator('.wpem-fieldgroup-edit[data-group="new"]');
    await expect(edit.locator('#wpem-fg-title')).toHaveValue('');
    await expect(page.locator('.wpem-classic__frame')).toHaveCount(0);
    // 作成画面には、ACF の画面へのリンクを出さない
    await expect(page.locator('.wpem-screen a.wpem-fields__acf-link')).toHaveCount(0);
    // 一覧の小さなリンクからは、ACF の一覧（ゴミ箱など）を右ペインで開ける。iframe 内では管理メニューを隠す
    await page.locator('.wpem-crumbs a', { hasText: 'カスタムフィールド' }).click();
    await page.locator('.wpem-fields__heading a.wpem-fields__acf-link').click();
    const frame = page.frameLocator('.wpem-classic__frame');
    await expect(frame.locator('body.post-type-acf-field-group')).toBeVisible();
    await expect(frame.locator('#adminmenumain')).toBeHidden();
  });

  test('コードで定義したグループの編集ルートは読み取り専用、無いグループの編集ルートは案内を出す', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    await openManager(page, 'elements/fields/group_wpemdev_draft');
    const edit = page.locator('.wpem-fieldgroup-edit[data-group="group_wpemdev_draft"]');
    await expect(edit.locator('.wpem-fg-preview')).toContainText('固定ページで、状態が下書きのとき');
    await expect(page.locator('.wpem-fg-readonly')).toContainText('PHP のコードで定義されているため、ここでは変更できません');
    await expect(page.locator('.wpem-screen a.wpem-fields__acf-link')).toHaveCount(0);
    await openManager(page, 'elements/fields/group_wpeme2e_none');
    await expect(page.locator('.wpem-notice', { hasText: 'フィールドグループが見つかりません' })).toBeVisible();
    await page.locator('a.wpem-btn', { hasText: '一覧へ戻る' }).click();
    await expect(page).toHaveURL(/#\/elements\/fields$/);
  });

  test('登録済みのメタを一覧する（コードで定義。読み取り専用）', async ({ page }) => {
    await openManager(page, 'elements/fields');
    const layout = page.locator('.wpem-fields__meta tr[data-meta="wpemdev_layout"]');
    await expect(layout.locator('td').nth(0)).toHaveText('wpemdev_layout');
    await expect(layout.locator('td').nth(1)).toHaveText('固定ページ');
    await expect(layout.locator('td').nth(2)).toHaveText('string');
    await expect(layout.locator('td').nth(3)).toHaveText('単一');
    await expect(layout.locator('td').nth(4)).toHaveText('normal');
    await expect(layout.locator('td').nth(5)).toContainText('レイアウト');
    const priority = page.locator('.wpem-fields__meta tr[data-meta="wpemdev_priority"]');
    await expect(priority.locator('td').nth(2)).toHaveText('integer');
    await expect(priority.locator('td').nth(4)).toHaveText('—');
    await expect(page.locator('.wpem-fields')).toContainText('register_post_meta()');
    // 保護されたメタ（アンダースコア始まり）は出さない
    const data = await overview(page);
    expect(data.meta.filter((m) => m.key.startsWith('_'))).toEqual([]);
  });

  test('ACF が有効でないときは、定義の方法を案内し、登録済みのメタは出す', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が入っていない（止めて確かめるテスト）');
    const plugin = wp('plugin', 'list', '--status=active', '--field=name')
      .split('\n')
      .find((n) => /^advanced-custom-fields/.test(n));
    test.skip(!plugin, 'ACF がプラグインとして有効ではない');
    wp('plugin', 'deactivate', plugin);
    try {
      const data = await overview(page);
      expect(data.acf).toEqual({ active: false, installed: true });
      await openManager(page, 'elements/fields');
      await expect(page.locator('.wpem-fields__noacf')).toContainText('Advanced Custom Fields');
      await expect(page.locator('.wpem-fields__noacf a.wpem-btn', { hasText: 'ACF を有効化' })).toHaveAttribute('href', '#/plugins');
      await expect(page.locator('.wpem-fields__group')).toHaveCount(0);
      await expect(page.locator('a.wpem-btn', { hasText: 'フィールドグループを作成' })).toHaveCount(0);
      await expect(page.locator('.wpem-fields__meta tr[data-meta="wpemdev_layout"]')).toBeVisible();
      // ACF のメニューも出さない
      const drop = await openTopMenu(page, '設定');
      await expect(drop.locator('.wpem-menu__heading')).toHaveCount(0);
    } finally {
      wp('plugin', 'activate', plugin);
    }
    expect((await overview(page)).acf.active).toBe(true);
  });

  test('ACF が入っていないときは、インストールできるユーザーにだけプラグイン画面への案内を出す', async ({ page }) => {
    await mockNoAcf(page);
    await openManager(page, 'elements/fields');
    const link = page.locator('.wpem-fields__noacf a.wpem-btn', { hasText: 'ACF をインストール' });
    await expect(link).toHaveAttribute('href', '#/plugins?slug=advanced-custom-fields');
    await link.click();
    // プラグイン画面のインストール欄にスラッグが入る（外部へは、利用者が「インストール」を押すまで問い合わせない）
    await expect(page.locator('#wpem-plugin-slug')).toHaveValue('advanced-custom-fields');
  });

  test('ACF の管理メニューは、目的ごとの場所に説明付きで出す', async ({ page }) => {
    test.skip(!hasAcf, 'ACF が有効ではない');
    // WordPress メニューに「ACF」のまとまりは残さない（フィールドグループは「部品 → カスタムフィールド」）
    const wpDrop = await openTopMenu(page, 'WordPress');
    await expect(wpDrop.locator('> li > a', { hasText: /^ACF$/ })).toHaveCount(0);
    await expect(wpDrop.locator('a[href*="acf-field-group"], a[href*="acf-post-type"]')).toHaveCount(0);
    // ほかのプラグインのメニューはそのまま
    await expect(wpDrop.locator('> li > a', { hasText: 'コメント' })).toBeVisible();

    // 残りの ACF の画面は「設定 → カスタムフィールド（ACF）」に、何をする画面かの説明を付けて並べる
    const drop = await openTopMenu(page, '設定');
    await expect(drop.locator('.wpem-menu__heading')).toHaveText('カスタムフィールド（ACF）');
    const item = (kind) => drop.locator(`li[data-menu-item="acf-${kind}"] a`);
    await expect(item('post-types')).toContainText('投稿タイプ（ACF）');
    await expect(item('post-types').locator('.wpem-menu__desc')).toContainText('新しい種類のコンテンツを作ります');
    await expect(item('post-types')).toHaveAttribute('href', /post_type%3Dacf-post-type/);
    await expect(item('taxonomies').locator('.wpem-menu__desc')).toContainText('新しい分類を作ります');
    await expect(item('taxonomies')).toHaveAttribute('href', /post_type%3Dacf-taxonomy/);
    await expect(item('options').locator('.wpem-menu__desc')).toContainText('サイト全体で使う値');
    await expect(item('tools').locator('.wpem-menu__desc')).toContainText('別のサイトへ移したり');
    await expect(item('tools')).toHaveAttribute('href', /page%3Dacf-tools/);
    await expect(item('settings')).toContainText('ACF の設定');
    // ACF の項目は、設定メニューの本来の項目のあと
    const texts = await drop.locator('> li').allTextContents();
    expect(texts.findIndex((t) => t.includes('Evo 管理画面'))).toBeLessThan(texts.findIndex((t) => t.includes('カスタムフィールド（ACF）')));
    // 右ペインで ACF の画面を開く
    await item('post-types').click();
    await expect(page).toHaveURL(/#\/classic\?/);
    await expect(page.frameLocator('.wpem-classic__frame').locator('body.post-type-acf-post-type')).toBeVisible();
  });
});

test.describe('部品: カスタムフィールドの定義の一覧（編集者）', () => {
  test.use({ storageState: 'test-results/.auth/editor.json' });

  test('一覧は見られるが、フィールドグループの作成・編集と ACF の画面への操作は出さない', async ({ page }) => {
    await page.goto(`${MANAGER}#/elements/fields`);
    await expect(page.locator('.wpem-shell')).toBeVisible();
    await expect(page.locator('.wpem-fields')).toBeVisible();
    const data = await overview(page);
    await expect(page.locator('.wpem-fields__meta tr[data-meta="wpemdev_layout"]')).toBeVisible();
    await expect(page.locator('a.wpem-btn', { hasText: 'フィールドグループを作成' })).toHaveCount(0);
    await expect(page.locator('a.wpem-fields__acf-link')).toHaveCount(0);
    // ACF のメニューも出さない（設定メニュー自体が無く、WordPress メニューにも ACF は無い）
    await expect(page.locator('.wpem-menu__top > button', { hasText: '設定' })).toHaveCount(0);
    await page.locator('.wpem-menu__top > button', { hasText: 'WordPress' }).click();
    await expect(page.locator('.wpem-menu__top.is-open .wpem-menu__drop a[href*="acf-"]')).toHaveCount(0);
    test.skip(!data.acf.active, 'ACF が有効ではない');
    // ACF の設定 capability（既定は manage_options）を持たないので、操作の URL・項目の設定は応答にも含めない
    expect(data.acf.can_manage).toBe(false);
    expect(data.acf.create_url).toBe('');
    expect(data.acf.list_url).toBe('');
    expect(data.acf.groups.every((g) => g.edit_url === '' && g.fields.every((f) => f.settings === null))).toBe(true);
    await expect(group(page, 'group_wpemdev_page')).toContainText('サンプル項目（固定ページ）');
    await expect(rules(page, 'group_wpemdev_draft')).toHaveText('固定ページで、状態が下書きのとき');
    await expect(page.locator('.wpem-fields__group a.wpem-btn', { hasText: '編集' })).toHaveCount(0);
    // 編集のルートを直接開いても、権限がないと案内だけ
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/elements/fields/new`);
    await expect(page.locator('.wpem-notice', { hasText: 'フィールドグループを管理する権限がありません' })).toBeVisible();
    await expect(page.locator('.wpem-fieldgroup-edit')).toHaveCount(0);
  });

  test('ACF が入っていなくても、インストールできないユーザーには案内のリンクを出さない', async ({ page }) => {
    await mockNoAcf(page);
    await page.goto(`${MANAGER}#/elements/fields`);
    await expect(page.locator('.wpem-fields__noacf')).toBeVisible();
    await expect(page.locator('.wpem-fields__noacf a')).toHaveCount(0);
  });
});

test.describe('部品: カスタムフィールドの定義の一覧（投稿者）', () => {
  test.use({ storageState: 'test-results/.auth/author.json' });

  test('他人の投稿を編集できないユーザーには、件数を数えない（例は編集できるものだけ）', async ({ page }) => {
    await page.goto(`${MANAGER}#/elements/fields`);
    await expect(page.locator('.wpem-fields')).toBeVisible();
    const data = await overview(page);
    test.skip(!data.acf.active, 'ACF が有効ではない');
    // 投稿の件数（wp_count_posts()）には他人の投稿・非公開の投稿も入るので、数えずに「—」にする
    const post = data.acf.groups.find((g) => g.key === 'group_wpemdev_post');
    expect(post).toMatchObject({ usage: null, usage_limited: true });
    const usage = group(page, 'group_wpemdev_post').locator('.wpem-fields__usage');
    await expect(usage).toHaveText('—');
    await expect(usage).toHaveAttribute('title', /ほかのユーザー/);
  });
});
