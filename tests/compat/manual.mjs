// 他プラグインとの互換性の個別確認（手動実行用）
//   PRODUCT=59 EL_PAGE=60 POST=61 ACF_FG=62 EL_TPL=63 CF7=41 OUT=/path/to/dir node tests/compat/manual.mjs > manual.json
// 1) プラグインの投稿タイプの編集画面が Evo 側へ振り替えられるか  2) Elementor ページを Evo で開く・保存
// 3) Evo 画面の表示（スクリーンショット・オーバーレイ・通知） 4) REST 保存  5) 標準画面への切替と復帰  6) リダイレクト回数
import { chromium } from '@playwright/test';
import { base, MANAGER, login, settle, wp } from './lib.mjs';

const ids = {
  product: +process.env.PRODUCT || 0,
  elPage: +process.env.EL_PAGE || 0,
  post: +process.env.POST || 0,
  acf: +process.env.ACF_FG || 0,
  elTpl: +process.env.EL_TPL || 0,
  cf7: +process.env.CF7 || 0,
};
const out = process.env.OUT || '.';
const only = (process.env.ONLY || '1,2,3,4,5,6').split(',');
const report = {};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('dialog', (d) => d.dismiss().catch(() => {}));
await login(page);
const rel = (u) => u.replace(base, '');

// URL を開き、リダイレクト回数・最終 URL・見出しを返す
async function visit(path) {
  const chain = [];
  const onRes = (r) => {
    if (r.request().isNavigationRequest() && r.frame() === page.mainFrame() && r.status() >= 300 && r.status() < 400) {
      chain.push(`${r.status()} ${rel(r.url())}`);
    }
  };
  page.on('response', onRes);
  let error = null;
  await page.goto('about:blank').catch(() => {});
  await page.goto(`${base}${path}`, { timeout: 30000 }).catch((e) => { error = String(e.message).split('\n')[0]; });
  await settle(page, 5000);
  page.off('response', onRes);
  const info = await page.evaluate(() => ({
    heading: (document.querySelector('.wpem-screen-header h1, .wpem-screen h1, .wrap h1, h1') || {}).textContent || document.title,
    evo: !!document.querySelector('.wpem-shell'),
    wpDie: !!document.querySelector('.wp-die-message, body#error-page'),
  })).catch(() => ({}));
  return { path, redirects: chain.length, chain, finalUrl: rel(page.url()), heading: (info.heading || '').trim().slice(0, 60), evo: info.evo, wpDie: info.wpDie, error };
}

// 6) リダイレクトループ
if (only.includes('6')) {
  report.redirects = [];
  for (const p of ['/wp-admin/', '/wp-admin/edit.php', '/wp-admin/edit.php?post_type=page', '/wp-admin/upload.php', '/wp-admin/plugins.php', '/wp-admin/users.php']) {
    report.redirects.push(await visit(p));
  }
}

// 1) プラグインの投稿タイプ
if (only.includes('1')) {
  await page.goto(`${MANAGER}#/`);
  await page.waitForSelector('.wpem-tree .wpem-node--root', { timeout: 20000 }).catch(() => {});
  report.types = {
    treeRoots: await page.locator('.wpem-tree__root > .wpem-node--root .wpem-node__title').allTextContents(),
    bootPostTypes: await page.evaluate(() => (window.wpemBoot.postTypes || []).map((t) => `${t.name}(${t.label})`)),
    visits: [],
  };
  const paths = [
    ids.product && `/wp-admin/post.php?post=${ids.product}&action=edit`,
    '/wp-admin/post-new.php?post_type=product',
    '/wp-admin/edit.php?post_type=product',
    ids.elTpl && `/wp-admin/post.php?post=${ids.elTpl}&action=edit`,
    ids.elTpl && `/wp-admin/post.php?post=${ids.elTpl}&action=elementor`,
    '/wp-admin/edit.php?post_type=elementor_library',
    '/wp-admin/edit.php?post_type=elementor_library&tabs_group=library',
    '/wp-admin/post-new.php?post_type=elementor_library',
    '/wp-admin/edit.php?post_type=e-floating-buttons',
    ids.cf7 && `/wp-admin/admin.php?page=wpcf7&post=${ids.cf7}&action=edit`,
    ids.cf7 && `/wp-admin/post.php?post=${ids.cf7}&action=edit`,
    '/wp-admin/admin.php?page=wpcf7-new',
    ids.acf && `/wp-admin/post.php?post=${ids.acf}&action=edit`,
    '/wp-admin/edit.php?post_type=acf-field-group',
    '/wp-admin/post-new.php?post_type=acf-field-group',
    '/wp-admin/admin.php?page=cptui_manage_post_types',
    '/wp-admin/admin.php?page=cptui_manage_taxonomies',
    '/wp-admin/edit.php?post_type=shop_order',
    '/wp-admin/admin.php?page=wc-orders',
    '/wp-admin/admin.php?page=wc-admin',
    '/wp-admin/edit-tags.php?taxonomy=product_cat&post_type=product',
  ].filter(Boolean);
  for (const p of paths) report.types.visits.push(await visit(p));

  // 商品を Evo の編集画面で開いたときに見える項目
  if (ids.product) {
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/resource/${ids.product}`);
    await page.waitForSelector('.wpem-edit', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    report.types.productInEvo = await page.evaluate(() => ({
      rendered: !!document.querySelector('.wpem-edit'),
      tabs: [...document.querySelectorAll('.wpem-tabs button, .wpem-tabs a, [role=tab]')].map((e) => e.textContent.trim()),
      labels: [...document.querySelectorAll('.wpem-edit label, .wpem-edit .wpem-field__label')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 40),
      mentionsPrice: /価格|price|在庫|stock|SKU/i.test(document.querySelector('.wpem-edit') ? document.querySelector('.wpem-edit').innerText : ''),
    }));
    await page.screenshot({ path: `${out}/compat-product-evo.png` });
  }
}

// 2) Elementor で作ったページ
if (only.includes('2') && ids.elPage) {
  const metaBefore = wp('post', 'meta', 'get', String(ids.elPage), '_elementor_data');
  const contentBefore = wp('post', 'get', String(ids.elPage), '--field=post_content');
  errors.length = 0;
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/resource/${ids.elPage}`);
  await page.waitForSelector('#wpem-title', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const seen = await page.evaluate(() => {
    const root = document.querySelector('.wpem-edit');
    const ed = window.tinymce && window.tinymce.editors && window.tinymce.editors[0];
    return {
      title: (document.querySelector('#wpem-title') || {}).value,
      editorContent: ed ? ed.getContent() : (document.querySelector('.wpem-content-textarea') || {}).value,
      notices: [...document.querySelectorAll('.wpem-notice')].map((e) => e.textContent.trim()),
      mentionsElementor: /elementor/i.test(root ? root.innerText : ''),
      elementorLinks: [...document.querySelectorAll('a[href*="action=elementor"]')].map((a) => a.href),
    };
  });
  await page.screenshot({ path: `${out}/compat-elementor-evo.png` });
  // 本文を書き換えて保存
  const saveRes = page.waitForResponse((r) => /\/wp\/v2\/pages\//.test(decodeURIComponent(r.url())) && r.request().method() !== 'GET', { timeout: 15000 }).catch(() => null);
  await page.evaluate(() => {
    const ed = window.tinymce && window.tinymce.editors && window.tinymce.editors[0];
    if (ed) { ed.setContent('<p>edited in evo</p>'); ed.fire('change'); ed.fire('input'); ed.save(); }
  });
  await page.fill('#wpem-title', 'WPEM互換テスト Elementor 改');
  await page.click('.wpem-save-group .wpem-btn--primary, .wpem-save-group button');
  const r = await saveRes;
  await page.waitForTimeout(1500);
  const metaAfter = wp('post', 'meta', 'get', String(ids.elPage), '_elementor_data');
  const front = await (await ctx.request.get(`${base}/?page_id=${ids.elPage}`)).text();
  report.elementor = {
    seen,
    save: r ? { status: r.status(), method: r.request().method(), body: (r.request().postData() || '').slice(0, 300) } : 'no save request seen',
    toast: await page.locator('.wpem-toast, .wpem-notice').allTextContents(),
    contentBefore,
    contentAfter: wp('post', 'get', String(ids.elPage), '--field=post_content'),
    titleAfter: wp('post', 'get', String(ids.elPage), '--field=post_title'),
    elementorDataUnchanged: metaBefore === metaAfter,
    editMode: wp('post', 'meta', 'get', String(ids.elPage), '_elementor_edit_mode'),
    frontShowsElementorHeading: front.includes('ELEMENTOR HEADING XYZ'),
    frontShowsEvoEdit: front.includes('edited in evo'),
    frontShowsNewTitle: front.includes('Elementor 改'),
    errors: [...errors],
  };
}

// 3) Evo 画面の表示
if (only.includes('3')) {
  errors.length = 0;
  const failed = [];
  const onRes = (r) => r.status() >= 400 && failed.push(`${r.status()} ${rel(r.url()).slice(0, 160)}`);
  page.on('response', onRes);
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/`);
  await page.waitForSelector('.wpem-tree .wpem-node--root', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}/compat-manager.png` });
  report.display = await page.evaluate(() => {
    const vis = (el) => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0; };
    const shell = document.querySelector('.wpem-shell');
    const sb = shell ? shell.getBoundingClientRect() : null;
    return {
      shellRect: sb ? [Math.round(sb.x), Math.round(sb.y), Math.round(sb.width), Math.round(sb.height)] : null,
      viewport: [innerWidth, innerHeight],
      docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      bodyClasses: document.body.className.split(/\s+/).filter((c) => !/^(wp-|branch-|version-|locale-|admin-|no-|js$|auto-fold)/.test(c)),
      visibleNotices: [...document.querySelectorAll('.notice, .updated, .error, .update-nag, .woocommerce-message, .e-notice, .yoast-notification, .wpseo-message')].filter(vis).map((e) => `${e.className.slice(0, 60)}: ${e.textContent.trim().slice(0, 80)}`),
      bodyChildrenVisible: [...document.body.children].filter((el) => el.id !== 'wpwrap' && !['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(el.tagName) && vis(el)).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${[...el.classList].join('.')}`),
      // 画面全体を覆う fixed 要素（Evo 自身のものを除く）
      fixedCovering: [...document.querySelectorAll('body *')].filter((el) => {
        if (el.closest('.wpem-shell')) return false;
        const s = getComputedStyle(el); const b = el.getBoundingClientRect();
        return s.position === 'fixed' && vis(el) && b.width * b.height > innerWidth * innerHeight * 0.2;
      }).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${[...el.classList].join('.')}`).slice(0, 10),
      adminMenuVisible: !!(document.querySelector('#adminmenumain') && vis(document.querySelector('#adminmenumain'))),
      adminBarVisible: !!(document.querySelector('#wpadminbar') && vis(document.querySelector('#wpadminbar'))),
      inlineThirdParty: [...document.querySelectorAll('script[id], style[id]')].map((e) => e.id).filter((id) => /woocommerce|wc-|elementor|yoast|wpseo|acf|wpcf7|siteguard|updraft|redirection|duplicate|ai1wm|cptui|akismet/i.test(id)),
    };
  });
  report.display.errors = [...errors];
  report.display.failedRequests = failed;
  page.off('response', onRes);
}

// 4) REST 保存（Yoast SEO + Classic Editor + Duplicate Post）
if (only.includes('4') && ids.post) {
  errors.length = 0;
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/resource/${ids.post}`);
  await page.waitForSelector('#wpem-title', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const saveRes = page.waitForResponse((r) => /\/wp\/v2\/posts\//.test(decodeURIComponent(r.url())) && r.request().method() !== 'GET', { timeout: 15000 }).catch(() => null);
  await page.fill('#wpem-title', 'WPEM互換テスト 投稿 UI保存');
  await page.keyboard.press('Control+s');
  let r = await saveRes;
  await page.waitForTimeout(1500);
  const ui = r ? { status: r.status(), body: (await r.text().catch(() => '')).slice(0, 200) } : 'no save request seen';
  const titleAfterUi = wp('post', 'get', String(ids.post), '--field=post_title');
  const apiResult = await page.evaluate(async (id) => {
    try {
      const res = await window.wp.apiFetch({ path: `/wp/v2/posts/${id}`, method: 'POST', data: { title: 'WPEM互換テスト 投稿 apiFetch保存', content: '<p>after apiFetch</p>', status: 'publish' } });
      return { ok: true, status: res.status, title: res.title.raw, yoastHead: typeof res.yoast_head === 'string' ? res.yoast_head.length : null, keys: Object.keys(res).filter((k) => /yoast|acf|elementor/.test(k)) };
    } catch (e) {
      return { ok: false, code: e.code, message: e.message };
    }
  }, ids.post);
  // 複製（Evo の複製ボタン）
  let dup = null;
  const dupBtn = page.locator('.wpem-screen-header button, .wpem-edit button').filter({ hasText: '複製' }).first();
  if (await dupBtn.count()) {
    const dupRes = page.waitForResponse((x) => /duplicate/.test(x.url()) && x.request().method() === 'POST', { timeout: 10000 }).catch(() => null);
    await dupBtn.click();
    const d = await dupRes;
    dup = d ? { status: d.status(), url: rel(d.url()), body: (await d.text().catch(() => '')).slice(0, 200) } : 'no duplicate request seen';
  }
  report.save = { ui, titleAfterUi, apiResult, titleAfterApi: wp('post', 'get', String(ids.post), '--field=post_title'), statusAfterApi: wp('post', 'get', String(ids.post), '--field=post_status'), dup, errors: [...errors] };
}

// 7) 商品を Evo から編集して保存したとき、価格・在庫のメタが保たれるか（ONLY=7 で実行）
// 商品は独自の編集画面を持つため、Evo では標準の編集画面（右ペインの iframe）で開く。iframe の中で入力・保存する
if (only.includes('7') && ids.product) {
  const meta = () => ['_regular_price', '_price', '_stock', '_sku'].map((k) => `${k}=${wp('post', 'meta', 'get', String(ids.product), k)}`).join(' ');
  const before = meta();
  errors.length = 0;
  await page.goto('about:blank');
  await page.goto(`${MANAGER}#/resource/${ids.product}`);
  const frame = page.frameLocator('.wpem-classic__frame');
  await frame.locator('#title').waitFor({ timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  // 標準の編集画面の保存は post.php への POST（保存後に post.php?post=ID&action=edit へ戻る）
  const saveRes = page.waitForResponse((r) => /\/wp-admin\/post\.php/.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 }).catch(() => null);
  await frame.locator('#title').fill('WPEM互換テスト商品 改').catch(() => {});
  await frame.locator('#publish').click().catch(() => {});
  const r = await saveRes;
  await page.waitForTimeout(1500);
  report.productSave = { save: r ? { status: r.status(), body: (await r.text().catch(() => '')).slice(0, 200) } : 'no save request seen', before, after: meta(), titleAfter: wp('post', 'get', String(ids.product), '--field=post_title'), errors: [...errors] };
}

// 5) 標準画面への切替と復帰（最後に実行。終了時は Evo モードに戻る）
if (only.includes('5')) {
  const toClassic = await visit('/wp-admin/?wpem=classic');
  const mode1 = wp('user', 'meta', 'get', '1', 'wpem_mode');
  const stays = await visit('/wp-admin/edit.php');
  const bar = await page.evaluate(() => {
    const a = document.querySelector('#wp-admin-bar-wpem-manager > a');
    return a ? { text: a.textContent.trim(), href: a.getAttribute('href') } : null;
  });
  let back = null;
  if (bar) {
    await page.click('#wp-admin-bar-wpem-manager > a');
    await page.waitForSelector('.wpem-shell', { timeout: 15000 }).catch(() => {});
    back = { finalUrl: rel(page.url()), evo: !!(await page.locator('.wpem-shell').count()) };
  }
  report.switch = { toClassic, modeAfterClassic: mode1, classicEditPhp: stays, adminBarLink: bar, back, modeAfterBack: wp('user', 'meta', 'get', '1', 'wpem_mode') };
}

console.log(JSON.stringify(report, null, 2));
await browser.close();
