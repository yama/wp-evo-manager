// リッチテキストエディタ（TinyMCE）の本文に当てるスタイルシートと、スタイルの選択肢（設定 → Evo 管理画面）。
// MODX の editor_css_path・editor_css_selectors にあたる。
// 開発用テーマ（dev/themes/wpem-dev-theme）の editor-style.css（add_editor_style() で登録。.note の文字色）と、
// editor-extra.css（登録しない。設定で足す確認用。.extra-note の背景色）を使う。
import { test, expect } from '@playwright/test';
import { openManager, rest, createPage, deletePages, unique } from './helpers.mjs';
import { execFileSync } from 'node:child_process';

const NOTE_COLOR = 'rgb(1, 102, 153)'; // editor-style.css の .note
const EXTRA_BG = 'rgb(255, 238, 170)'; // editor-extra.css の .extra-note
const CONTENT = '<p class="note">テーマのスタイル</p><p class="extra-note">追加のスタイル</p><p id="plain">ふつうの段落</p>';
const DEFAULTS = { wpem_editor_css: '', wpem_editor_css_mode: 'theme', wpem_editor_style_formats: '' };

const saveSettings = (page, data) => rest(page, { path: '/wpem/v1/settings', method: 'POST', data });
const getSettings = async (page) => (await rest(page, { path: '/wpem/v1/settings' })).values;
const css = (locator, prop) => locator.evaluate((el, p) => window.getComputedStyle(el)[p], prop);

/** 編集画面をリッチテキストで開き、本文の iframe を返す */
async function openRich(page, id) {
  await openManager(page, `resource/${id}`);
  await page.locator('.wpem-editor-switch label', { hasText: 'リッチテキスト' }).click();
  const frame = page.frameLocator('.wpem-content-editor iframe');
  await expect(frame.locator('.note')).toBeVisible();
  return frame;
}

async function openSettings(page) {
  await openManager(page, 'settings/manager');
  await expect(page.locator('#wpem-setting-wpem_editor_style_formats')).toBeVisible();
}

async function saveInScreen(page) {
  await page.locator('.wpem-screen-header .wpem-btn--primary', { hasText: '保存' }).click();
}

test.describe('本文エディタのスタイル', () => {
  const created = [];
  let pageId;

  test.beforeEach(async ({ page }) => {
    await openManager(page);
    await saveSettings(page, DEFAULTS);
    const p = await createPage(page, unique('Rich'), { content: CONTENT });
    created.push(p.id);
    pageId = p.id;
  });
  test.afterEach(async ({ page }) => {
    // 設定を元に戻す（ほかのテストの見た目に影響しないように）
    await openManager(page);
    await saveSettings(page, DEFAULTS);
    await deletePages(page, created.splice(0));
  });

  test('既定では、テーマのエディタ用スタイルが本文に当たる', async ({ page }) => {
    const frame = await openRich(page, pageId);
    await expect.poll(() => css(frame.locator('.note'), 'color')).toBe(NOTE_COLOR);
    // テーマが登録していないスタイルシートは読み込まない
    expect(await css(frame.locator('.extra-note'), 'backgroundColor')).not.toBe(EXTRA_BG);
    // WordPress の既定の CSS も読み込む（標準のエディタと同じ並び: 既定 → テーマ）
    const hrefs = await frame.locator('head link[rel="stylesheet"]').evaluateAll((links) => links.map((l) => l.getAttribute('href')));
    const at = (part) => hrefs.findIndex((h) => h.includes(part));
    expect(at('skins/wordpress/wp-content.css')).toBeGreaterThanOrEqual(0);
    expect(at('wpem-dev-theme/editor-style.css')).toBeGreaterThan(at('skins/wordpress/wp-content.css'));
    // 本文の body には、標準のエディタと同じく投稿タイプ・状態・言語のクラスを付ける
    await expect(frame.locator('body')).toHaveClass(/post-type-page/);
    await expect(frame.locator('body')).toHaveClass(/post-status-publish/);
    await expect(frame.locator('body')).toHaveClass(/locale-ja/);
    // スタイルの選択肢が無ければ、ツールバーに「スタイル」は出さない
    await expect(page.locator('.wpem-content-editor .mce-menubtn:not(.mce-listbox)')).toHaveCount(0);
    // 2 段目のツールバー（取り消し線・元に戻すなど）も表示する（WordPress の既定では畳まれていて、開くボタンもない）
    await expect(page.locator('.wpem-content-editor .mce-toolbar:visible')).toHaveCount(2);
    await expect(page.locator('.wpem-content-editor .mce-btn[aria-label^="元に戻す"]')).toBeVisible();
  });

  test('テーマを替えると、再読み込みしなくても、次に開くエディタから新しいテーマのスタイルになる', async ({ page }) => {
    const wp = (...args) => execFileSync('./bin/wp', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const original = wp('option', 'get', 'stylesheet');
    try {
      await openManager(page, 'themes');
      const card = page.locator('.wpem-theme', { has: page.locator('.wpem-theme__name', { hasText: 'Twenty Twenty-Four' }) });
      await card.locator('.wpem-btn--primary').click();
      const refreshed = page.waitForResponse((r) => /editor-styles/.test(r.url()) && r.ok());
      await page.locator('.wpem-modal .wpem-btn--primary').click();
      await refreshed;
      // 同じ画面のまま（再読み込みせずに）編集画面へ
      await page.evaluate((id) => {
        window.location.hash = `#/resource/${id}`;
      }, pageId);
      await page.locator('.wpem-editor-switch label', { hasText: 'リッチテキスト' }).click();
      const frame = page.frameLocator('.wpem-content-editor iframe');
      await expect(frame.locator('.note')).toBeVisible();
      const hrefs = await frame.locator('head link[rel="stylesheet"]').evaluateAll((links) => links.map((l) => l.getAttribute('href')));
      expect(hrefs.some((h) => h.includes('wpem-dev-theme/'))).toBe(false);
      expect(await css(frame.locator('.note'), 'color')).not.toBe(NOTE_COLOR);
    } finally {
      wp('theme', 'activate', original);
    }
  });

  test('設定で足した同じサイトのスタイルシートが、テーマのスタイルに加えて当たる', async ({ page }) => {
    await openSettings(page);
    await expect(page.locator('.wpem-radios input[type="radio"]:checked + span', { hasText: 'テーマのエディタ用スタイルと' })).toBeVisible();
    await page.locator('#wpem-setting-wpem_editor_css').fill('{theme}/editor-extra.css');
    await saveInScreen(page);
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    await expect(page.locator('.wpem-field__error')).toHaveCount(0);
    // {theme} は保存した形のまま（テーマを替えても追従する）
    expect((await getSettings(page)).wpem_editor_css).toBe('{theme}/editor-extra.css');

    // 再読み込みなしで、次に開くエディタから反映する
    await page.evaluate((id) => {
      window.location.hash = `#/resource/${id}`;
    }, pageId);
    await page.locator('.wpem-editor-switch label', { hasText: 'リッチテキスト' }).click();
    const frame = page.frameLocator('.wpem-content-editor iframe');
    await expect.poll(() => css(frame.locator('.extra-note'), 'backgroundColor')).toBe(EXTRA_BG);
    expect(await css(frame.locator('.note'), 'color')).toBe(NOTE_COLOR);

    // サイトの直下からのパス・サイトの URL からの相対パス・絶対 URL でも指定できる
    const origin = new URL(page.url()).origin;
    for (const entry of ['/wp-content/themes/wpem-dev-theme/editor-extra.css', 'wp-content/themes/wpem-dev-theme/editor-extra.css', `${origin}/wp-content/themes/wpem-dev-theme/editor-extra.css?v=1`]) {
      const r = await saveSettings(page, { wpem_editor_css: entry });
      expect(Object.keys(r.errors)).toEqual([]);
      expect(r.values.wpem_editor_css).toBe(entry);
      expect(r.editor.contentCss.split(',').pop()).toBe(entry.startsWith('http') ? entry : `${origin}/wp-content/themes/wpem-dev-theme/editor-extra.css`);
    }
    const frame2 = await openRich(page, pageId);
    await expect.poll(() => css(frame2.locator('.extra-note'), 'backgroundColor')).toBe(EXTRA_BG);
  });

  test('外部のスタイルシートは保存せず、その項目にエラーを出す', async ({ page }) => {
    await saveSettings(page, { wpem_editor_css: '{theme}/editor-extra.css' });
    await openSettings(page);
    const input = page.locator('#wpem-setting-wpem_editor_css');
    await input.fill('{theme}/editor-extra.css\nhttps://example.com/evil.css');
    await saveInScreen(page);
    const error = page.locator('.wpem-field__error[data-error="wpem_editor_css"]');
    await expect(error).toContainText('このサイトのスタイルシートだけ');
    await expect(error).toContainText('https://example.com/evil.css');
    // 入力は残して直せるようにし、保存値は変えない
    await expect(input).toHaveValue('{theme}/editor-extra.css\nhttps://example.com/evil.css');
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' })).toHaveCount(0);
    expect((await getSettings(page)).wpem_editor_css).toBe('{theme}/editor-extra.css');
    // 直して保存するとエラーが消える
    await input.fill('{theme}/editor-extra.css');
    await saveInScreen(page);
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    await expect(error).toHaveCount(0);

    // 同じサイトに見せかけた URL・http(s) 以外も通さない
    const host = new URL(page.url()).host;
    for (const bad of ['//example.com/x.css', 'http://example.com/x.css', `http://${host}.example.com/x.css`, `http://${host}@example.com/x.css`, `http://example.com/${host}/x.css`, 'javascript:alert(1)', 'data:text/css,body{}', '{theme}/a b.css', '{theme}/"x.css']) {
      const r = await saveSettings(page, { wpem_editor_css: bad });
      expect(r.errors.wpem_editor_css, bad).toBeTruthy();
      expect(r.updated).not.toContain('wpem_editor_css');
    }
    const after = await rest(page, { path: '/wpem/v1/settings' });
    expect(after.values.wpem_editor_css).toBe('{theme}/editor-extra.css');
  });

  test('「下のスタイルシートだけ」「なし」では、テーマのスタイルを当てない', async ({ page }) => {
    // 下のスタイルシートだけ: 追加は当たり、テーマのスタイルは当たらない
    let r = await saveSettings(page, { wpem_editor_css: '{theme}/editor-extra.css', wpem_editor_css_mode: 'custom' });
    expect(r.editor.contentCss).not.toContain('editor-style.css');
    expect(r.editor.contentCss).toContain('editor-extra.css');
    let frame = await openRich(page, pageId);
    await expect.poll(() => css(frame.locator('.extra-note'), 'backgroundColor')).toBe(EXTRA_BG);
    expect(await css(frame.locator('.note'), 'color')).not.toBe(NOTE_COLOR);

    // なし: 画面の設定で切り替える。WordPress の既定だけ
    await openSettings(page);
    await page.locator('.wpem-radios label', { hasText: 'なし（WordPress の既定のみ）' }).click();
    // スタイルシートの欄は使わないので隠す
    await expect(page.locator('#wpem-setting-wpem_editor_css')).toHaveCount(0);
    await saveInScreen(page);
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    r = await rest(page, { path: '/wpem/v1/settings' });
    expect(r.values.wpem_editor_css_mode).toBe('none');
    frame = await openRich(page, pageId);
    await expect(frame.locator('#plain')).toBeVisible();
    const hrefs = await frame.locator('head link[rel="stylesheet"]').evaluateAll((links) => links.map((l) => l.getAttribute('href')));
    expect(hrefs.some((h) => h.includes('skins/wordpress/wp-content.css'))).toBe(true);
    expect(hrefs.some((h) => h.includes('wpem-dev-theme'))).toBe(false);
    expect(await css(frame.locator('.note'), 'color')).not.toBe(NOTE_COLOR);
    expect(await css(frame.locator('.extra-note'), 'backgroundColor')).not.toBe(EXTRA_BG);

    // 不正な値は保存しない
    r = await saveSettings(page, { wpem_editor_css_mode: 'everything' });
    expect(r.errors.wpem_editor_css_mode).toBeTruthy();
    expect(r.values.wpem_editor_css_mode).toBe('none');
  });

  test('スタイルの選択肢がツールバーに出て、選ぶと選択した文字にクラスが付く', async ({ page }) => {
    await openSettings(page);
    const input = page.locator('#wpem-setting-wpem_editor_style_formats');
    // 形式が違う行は保存せず、エラーを出す
    await input.fill('注意書き=note\nだめな行=a.b{color:red}');
    await saveInScreen(page);
    await expect(page.locator('.wpem-field__error[data-error="wpem_editor_style_formats"]')).toContainText('だめな行');
    expect((await getSettings(page)).wpem_editor_style_formats).toBe('');
    await input.fill('注意書き=note\n強調の枠=box  box-strong\nリード文=p.lead');
    await saveInScreen(page);
    await expect(page.locator('.wpem-toast', { hasText: '設定を保存しました' }).first()).toBeVisible();
    expect((await getSettings(page)).wpem_editor_style_formats).toBe('注意書き=note\n強調の枠=box box-strong\nリード文=p.lead');

    const frame = await openRich(page, pageId);
    const editorId = `wpem-content-${pageId}-rich`;
    // 「ふつうの段落」の文字を選択して、「スタイル」から選ぶ
    await page.evaluate((id) => {
      const ed = window.tinymce.get(id);
      ed.focus();
      ed.selection.select(ed.dom.select('#plain')[0].firstChild);
    }, editorId);
    const button = page.locator('.wpem-content-editor .mce-menubtn:not(.mce-listbox)');
    await expect(button).toHaveCount(1);
    await button.click();
    const menu = page.locator('.mce-menu:visible');
    await expect(menu.locator('.mce-menu-item')).toHaveCount(3);
    await expect(menu).toContainText('強調の枠');
    await menu.locator('.mce-menu-item', { hasText: '注意書き' }).click();
    await expect(frame.locator('#plain span.note')).toHaveText('ふつうの段落');
    // 「タグ.クラス」は、カーソルのある要素にクラスを付ける
    await button.click();
    await page.locator('.mce-menu:visible .mce-menu-item', { hasText: 'リード文' }).click();
    await expect(frame.locator('p#plain')).toHaveClass(/lead/);
    // 保存すると本文に残る
    await page.locator('.wpem-btn--primary', { hasText: '更新' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '保存しました' }).first()).toBeVisible();
    const saved = await rest(page, { path: `/wp/v2/pages/${pageId}?context=edit` });
    expect(saved.content.raw).toContain('<span class="note">ふつうの段落</span>');
    expect(saved.content.raw).toMatch(/<p[^>]*class="lead"/);
  });

  test('設定は管理者だけが変えられ、検証は API でも行う', async ({ page }) => {
    // 行数の上限
    const many = Array.from({ length: 31 }, (_, i) => `{theme}/a${i}.css`).join('\n');
    let r = await saveSettings(page, { wpem_editor_css: many });
    expect(r.errors.wpem_editor_css).toBeTruthy();
    // ラベルのタグは取り除き、クラス名に使えない文字は通さない
    r = await saveSettings(page, { wpem_editor_style_formats: '<b>太字</b>=strong-text' });
    expect(r.values.wpem_editor_style_formats).toBe('太字=strong-text');
    expect(r.editor.styleFormats).toEqual([{ title: '太字', classes: 'strong-text', tag: '' }]);
    for (const bad of ['ラベルだけ', '=note', 'x=note"onmouseover', 'x=p.', 'x=P.note', 'x=note;color:red']) {
      r = await saveSettings(page, { wpem_editor_style_formats: bad });
      expect(r.errors.wpem_editor_style_formats, bad).toBeTruthy();
    }
    expect((await getSettings(page)).wpem_editor_style_formats).toBe('太字=strong-text');
  });
});

test.describe('本文エディタのスタイル（編集者）', () => {
  test.use({ storageState: 'test-results/.auth/editor.json' });

  test('設定は変えられないが、エディタにはスタイルが当たる', async ({ page }) => {
    await openManager(page);
    const denied = await page.evaluate(() => window.wp.apiFetch({ path: '/wpem/v1/settings', method: 'POST', data: { wpem_editor_css_mode: 'none' } }).then(() => null, (e) => e.code));
    expect(denied).toBeTruthy();
    const p = await createPage(page, unique('Rich'), { content: CONTENT });
    try {
      const frame = await openRich(page, p.id);
      await expect.poll(() => css(frame.locator('.note'), 'color')).toBe(NOTE_COLOR);
    } finally {
      await deletePages(page, [p.id]);
    }
  });
});
