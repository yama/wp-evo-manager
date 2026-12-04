// 設定の REST（/wpem/v1/settings）の取得と保存: 応答の形・項目ごとの検証とエラー・保存する値の形・権限
// 画面の操作は screens.spec.mjs（一般）・maintenance.spec.mjs・editor-css.spec.mjs・log.spec.mjs などが確かめる。
// ここでは、項目ごとの扱い（class-rest-system.php の設定の表）を REST から 1 か所で確かめる
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, createPage, deletePages, unique, saveSettings, wpPhp, asRole } from './helpers.mjs';

/** JS の値を、PHP のコードに埋め込める形（base64 の JSON を json_decode する式）にする。引用符・$・\ を PHP に解釈させないため */
const phpJson = (value) => `json_decode( base64_decode( '${Buffer.from(JSON.stringify(value)).toString('base64')}' ), true )`;

/** オプションの保存されたままの値（get_option）。消えていれば null */
const rawOptions = (keys) => JSON.parse(wpPhp(`$out = array(); foreach ( ${phpJson(keys)} as $k ) { $out[ $k ] = get_option( $k, null ); } echo wp_json_encode( $out );`));

/**
 * オプションを保存されたままの値に戻す（null は削除）。
 * 管理者として書き換える: 互換性検証用のプラグイン（Elementor）は update_option_blogdescription などのフックで
 * 権限を確かめ、ログインしていないと例外で止まるため
 */
const restoreOptions = (values) =>
  wpPhp(
    `wp_set_current_user( get_users( array( 'role' => 'administrator', 'number' => 1, 'fields' => 'ID' ) )[0] ); ` +
      `foreach ( ${phpJson(values)} as $k => $v ) { null === $v ? delete_option( $k ) : update_option( $k, $v ); } echo 'ok';`,
  );

test.describe.configure({ mode: 'serial' });

test.describe('設定の REST', () => {
  const KEYS = [
    'blogdescription', 'timezone_string', 'gmt_offset', 'admin_email', 'default_role', 'WPLANG', 'page_on_front', 'posts_per_page', 'permalink_structure',
    'wpem_default_mode', 'wpem_log_enabled', 'wpem_sparse_order', 'wpem_editor_css_mode',
    'wpem_site_status', 'wpem_offline_mode', 'wpem_offline_page', 'wpem_offline_message', 'wpem_offline_roles',
  ];
  let saved;
  const created = { pages: [], posts: [] };

  test.beforeAll(() => {
    saved = rawOptions(KEYS);
  });

  // どのテストが失敗しても、触ったオプションを元に戻す（サイトの停止を残さない）
  test.afterAll(async ({ browser }) => {
    restoreOptions(saved);
    const page = await browser.newPage();
    await openManager(page);
    await deletePages(page, created.pages);
    for (const id of created.posts) await rest(page, { path: `/wp/v2/posts/${id}?force=true`, method: 'DELETE' });
    await page.close();
  });

  test('知らない項目・型の違う値は無視し、保存した項目を送った順に updated に返す', async ({ page }) => {
    await openManager(page);
    const editor = await rest(page, { path: '/wpem/v1/editor-styles' });
    const desc = unique('E2E 説明');
    const r = await saveSettings(page, {
      no_such_option: 'x',
      wpem_offline_roles: 'editor', // 一覧の項目に文字列
      blogname: ['配列'], // 文字列の項目に配列
      wpem_sparse_order: false,
      blogdescription: desc,
      wpem_default_mode: 'bogus',
    });
    expect(r.updated).toEqual(['wpem_sparse_order', 'blogdescription', 'wpem_default_mode']);
    expect(r.errors).toEqual([]);
    expect(r.notice).toBe('');
    expect(r.editor).toEqual(editor);
    expect(Object.keys(r).sort()).toEqual(['ai', 'choices', 'editor', 'errors', 'notice', 'page_titles', 'updated', 'values']);
    expect(r.values.no_such_option).toBeUndefined();
    expect(r.values.blogdescription).toBe(desc);
    expect(r.values.wpem_default_mode).toBe('evo');
    expect(r.values.wpem_sparse_order).toBe(false);
    const raw = rawOptions(['wpem_default_mode', 'wpem_sparse_order', 'wpem_offline_roles']);
    expect(raw.wpem_default_mode).toBe('evo');
    expect(String(raw.wpem_sparse_order)).toBe('0');
    expect(raw.wpem_offline_roles).toBe(saved.wpem_offline_roles);
    // 取得と保存の応答の values は同じ
    expect((await rest(page, { path: '/wpem/v1/settings' })).values).toEqual(r.values);
  });

  test('一般の設定の不正な値は、その項目のエラーにして保存せず、ほかの項目は保存する', async ({ page }) => {
    await openManager(page);
    const post = await rest(page, { path: '/wp/v2/posts', method: 'POST', data: { title: unique('E2E 投稿'), status: 'publish' } });
    created.posts.push(post.id);
    const before = (await rest(page, { path: '/wpem/v1/settings' })).values;
    const desc = unique('E2E 説明');
    const r = await saveSettings(page, {
      timezone_string: 'Mars/Base',
      admin_email: 'not-an-email',
      default_role: 'administrator',
      WPLANG: 'xx_XX',
      page_on_front: post.id,
      blogdescription: desc,
    });
    expect(r.updated).toEqual(['blogdescription']);
    expect(r.errors).toEqual({
      timezone_string: 'タイムゾーンが不正です。',
      admin_email: 'メールアドレスが不正です。',
      default_role: '新規ユーザーのデフォルト権限グループが不正です。',
      WPLANG: '言語が不正です。',
      page_on_front: '固定ページを指定してください。',
    });
    for (const key of ['timezone_string', 'admin_email', 'default_role', 'WPLANG', 'page_on_front']) expect(r.values[key]).toBe(before[key]);
    expect(r.values.blogdescription).toBe(desc);
    // 存在しない権限グループも不可
    expect((await saveSettings(page, { default_role: 'no-such-role' })).errors).toEqual({ default_role: '新規ユーザーのデフォルト権限グループが不正です。' });
    // 正しい値は WordPress の sanitize_option() を通して保存する（件数の -5 は 5 になる）
    const ok = await saveSettings(page, { default_role: 'author', posts_per_page: -5 });
    expect(ok.updated).toEqual(['default_role', 'posts_per_page']);
    expect(ok.values.default_role).toBe('author');
    expect(ok.values.posts_per_page).toBe(5);
    await saveSettings(page, { default_role: before.default_role, posts_per_page: before.posts_per_page });
  });

  test('タイムゾーンの UTC オフセットは gmt_offset に保存し、取得では UTC+9 の形で返す', async ({ page }) => {
    await openManager(page);
    const r = await saveSettings(page, { timezone_string: 'UTC+9' });
    expect(r.updated).toEqual(['timezone_string']);
    expect(r.values.timezone_string).toBe('UTC+9');
    const raw = rawOptions(['timezone_string', 'gmt_offset']);
    expect(raw.timezone_string).toBe('');
    expect(Number(raw.gmt_offset)).toBe(9);
    const named = await saveSettings(page, { timezone_string: 'Asia/Tokyo' });
    expect(named.values.timezone_string).toBe('Asia/Tokyo');
    expect(rawOptions(['timezone_string']).timezone_string).toBe('Asia/Tokyo');
  });

  test('タイムゾーンが UTC オフセットかは、sanitize_option() の前の値で決める（フィルターが名前を UTC+x に変えても gmt_offset にしない）', async ({ page }) => {
    await openManager(page);
    await saveSettings(page, { timezone_string: 'Asia/Tokyo' });
    const before = rawOptions(['timezone_string', 'gmt_offset']);
    // フィルターは、この PHP の実行の中だけで足す（REST の要求も同じ実行の中で、管理者として送る）
    const out = JSON.parse(
      wpPhp(
        `wp_set_current_user( get_users( array( 'role' => 'administrator', 'number' => 1, 'fields' => 'ID' ) )[0] ); ` +
          `add_filter( 'sanitize_option_timezone_string', function ( $value ) { return 'Asia/Kolkata' === $value ? 'UTC+5' : $value; } ); ` +
          `$req = new WP_REST_Request( 'POST', '/wpem/v1/settings' ); $req->set_header( 'Content-Type', 'application/json' ); $req->set_body( wp_json_encode( array( 'timezone_string' => 'Asia/Kolkata' ) ) ); ` +
          `$res = rest_do_request( $req ); echo wp_json_encode( array( 'status' => $res->get_status(), 'updated' => $res->get_data()['updated'] ) );`,
      ),
    );
    expect(out).toEqual({ status: 200, updated: ['timezone_string'] });
    // update_option() がもう一度 sanitize_option() を通し、名前でない UTC+5 を拒むので、前の値が残る
    expect(rawOptions(['timezone_string', 'gmt_offset'])).toEqual(before);
  });

  test('パーマリンクの設定を保存すると、書き換えの規則を作り直す', async ({ page }) => {
    await openManager(page);
    const structure = (await rest(page, { path: '/wpem/v1/settings' })).values.permalink_structure;
    expect(structure).not.toBe('');
    wpPhp("delete_option( 'rewrite_rules' ); echo 'ok';");
    const r = await saveSettings(page, { permalink_structure: structure });
    expect(r.updated).toEqual(['permalink_structure']);
    expect(r.notice).toBe('');
    expect(r.values.permalink_structure).toBe(structure);
    expect(wpPhp("echo is_array( get_option( 'rewrite_rules' ) ) && get_option( 'rewrite_rules' ) ? 'rules' : 'none';")).toBe('rules');
  });

  test('当プラグインの設定は、決まった値の形に揃えて保存する', async ({ page }) => {
    await openManager(page);
    const draft = await createPage(page, unique('E2E 下書き'), { status: 'draft' });
    created.pages.push(draft.id);
    const r = await saveSettings(page, {
      wpem_site_status: 'weird',
      wpem_offline_mode: 'weird',
      wpem_offline_message: '<b>工事中</b>\n12 時まで',
      wpem_offline_roles: ['no-such-role', 'Editor', 'author', 3],
      wpem_log_enabled: 'yes',
      wpem_editor_css_mode: 'everything',
      wpem_offline_page: draft.id,
    });
    expect(r.updated).toEqual(['wpem_site_status', 'wpem_offline_mode', 'wpem_offline_message', 'wpem_offline_roles', 'wpem_log_enabled']);
    expect(r.errors).toEqual({
      wpem_editor_css_mode: '値が正しくありません。',
      wpem_offline_page: '公開中でパスワードのない固定ページを選んでください（投稿ページは使えません）。',
    });
    const raw = rawOptions(['wpem_site_status', 'wpem_offline_mode', 'wpem_offline_message', 'wpem_offline_roles', 'wpem_log_enabled']);
    expect(raw).toEqual({
      wpem_site_status: 'online',
      wpem_offline_mode: 'message',
      wpem_offline_message: '工事中\n12 時まで',
      wpem_offline_roles: 'editor,author',
      wpem_log_enabled: '1',
    });
    expect(r.values.wpem_offline_roles).toEqual(['editor', 'author']);
    expect(r.values.wpem_log_enabled).toBe(true);
  });

  test('保存されていない設定は、取得で既定の値を返す', async ({ page }) => {
    await openManager(page);
    restoreOptions({ wpem_log_enabled: null, wpem_default_mode: null, wpem_editor_css_mode: null, wpem_site_status: null, wpem_offline_mode: null, wpem_offline_roles: null });
    const { values } = await rest(page, { path: '/wpem/v1/settings' });
    expect(values.wpem_log_enabled).toBe(true);
    expect(values.wpem_default_mode).toBe('evo');
    expect(values.wpem_editor_css_mode).toBe('theme');
    expect(values.wpem_site_status).toBe('online');
    expect(values.wpem_offline_mode).toBe('message');
    expect(values.wpem_offline_roles).toEqual([]);
  });

  test('管理者でないと、設定を取得も保存もできない', async ({ browser }) => {
    await asRole(browser, 'editor', async (page) => {
      expect((await restError(page, { path: '/wpem/v1/settings' })).status).toBe(403);
      const denied = await restError(page, { path: '/wpem/v1/settings', method: 'POST', data: { blogdescription: 'x' } });
      expect(denied.status).toBe(403);
      expect(denied.code).toBe('rest_forbidden');
    });
    expect(rawOptions(['blogdescription']).blogdescription).not.toBe('x');
  });
});
