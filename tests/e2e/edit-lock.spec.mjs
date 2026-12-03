// 編集ロック（同時編集の保護）: 別のユーザーが編集中の表示・閲覧だけ・引き継ぎ・引き継がれたときの保存の阻止・離れたときの解除・
// ツリーや一覧の操作での扱い・ツリーと一覧の「編集中」の印・操作のない状態が続いたときの解除と再開。
// 時間のかかる確認（印の定期的な確かめ直し・60 分の無操作）は、Playwright の page.clock で時計を進める。ロックは WordPress 標準の _edit_lock なので、標準の画面（wp_set_post_lock）で付けたものにも効く
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, createPage, deletePages, unique, getPage, toast, asRole, wpPhp, pageStatus, treeNode, ensurePagesExpanded } from './helpers.mjs';

/** 標準の編集画面で開いたときと同じく、user（ログイン名）のロックを付ける */
function lockAs(id, user) {
  wpPhp(`require_once ABSPATH . 'wp-admin/includes/post.php'; wp_set_current_user( get_user_by( 'login', '${user}' )->ID ); wp_set_post_lock( ${id} );`);
}

/** ロックしているユーザーのログイン名（有効なロックがなければ空） */
function lockOwner(id) {
  return wpPhp(
    `require_once ABSPATH . 'wp-admin/includes/post.php'; wp_set_current_user( 0 ); $u = wp_check_post_lock( ${id} ); echo $u ? get_userdata( $u )->user_login : '';`
  );
}

const lockDialog = (page) => page.locator('.wpem-modal', { hasText: 'このコンテンツは編集中です' });
const takenDialog = (page) => page.locator('.wpem-modal', { hasText: 'ほかのユーザーが編集を引き継ぎました' });
const idleDialog = (page) => page.locator('.wpem-modal', { hasText: 'しばらく操作がなかったため編集のロックを解除しました。' });
const lockBar = (page) => page.locator('.wpem-edit-lock-bar');
const updateButton = (page) => page.locator('.wpem-save-group .wpem-btn--primary');

test.describe('編集ロック', () => {
  const created = [];
  test.afterEach(async ({ page }) => {
    await deletePages(page, created.splice(0));
  });

  test('開くとロックし、別の画面へ移るとロックを外す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    // 別のユーザー（標準の編集画面と同じ判定）からは、admin が編集中に見える
    const seen = await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wpem/v1/lock/${p.id}` }));
    expect(seen.locked_by.name).toBe('admin');

    await openManager(page, 'list/page');
    await expect.poll(() => lockOwner(p.id)).toBe('');
  });

  test('別のユーザーが編集中なら知らせ、閲覧だけにすると保存できず、引き継ぐと編集できる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    lockAs(p.id, 'editor');

    await openManager(page, `resource/${p.id}`);
    const dialog = lockDialog(page);
    await expect(dialog).toContainText('editor さんが編集中です。');
    await expect(dialog.locator('.wpem-btn', { hasText: '一覧へ戻る' })).toBeVisible();
    // 開いただけでは、ロックは取らない
    expect(lockOwner(p.id)).toBe('editor');

    // 閲覧だけ: 帯で知らせ、保存・ゴミ箱は使えない
    await dialog.locator('.wpem-btn', { hasText: '閲覧だけ' }).click();
    await expect(dialog).toBeHidden();
    await expect(lockBar(page)).toContainText('editor さんが編集中です。閲覧だけのため、保存できません。');
    await expect(updateButton(page)).toBeDisabled();
    await expect(page.locator('.wpem-btn', { hasText: '削除' })).toBeDisabled();
    // Ctrl+S でも保存しない
    await page.locator('#wpem-title').fill(`${p.title.raw} 閲覧中`);
    await page.keyboard.press('Control+s');
    await expect(toast(page, '保存していません: editor さんが編集中です。')).toBeVisible();
    expect((await getPage(page, p.id)).title.raw).toBe(p.title.raw);

    // 帯から引き継ぐ: 未保存の入力があるので、先に破棄してよいかを確かめる。やめたら、ロックは取らず閲覧だけのまま
    const discard = page.locator('.wpem-modal', { hasText: '保存していない変更を破棄しますか' });
    await lockBar(page).locator('.wpem-btn', { hasText: '引き継いで編集する' }).click();
    await discard.locator('.wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(discard).toBeHidden();
    await expect(lockBar(page)).toBeVisible();
    await expect(updateButton(page)).toBeDisabled();
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} 閲覧中`);
    expect(lockOwner(p.id)).toBe('editor');

    // 破棄して引き継ぐ: ロックを取り、最新の内容で開き直してから、保存できるようになる
    await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>editor の本文</p>' } }));
    await lockBar(page).locator('.wpem-btn', { hasText: '引き継いで編集する' }).click();
    await discard.locator('.wpem-btn--danger', { hasText: '破棄して引き継ぐ' }).click();
    await expect(lockBar(page)).toBeHidden();
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    expect(lockOwner(p.id)).toBe('admin');
    await page.locator('#wpem-title').fill(`${p.title.raw} 引き継ぎ`);
    await updateButton(page).click();
    await expect(toast(page, '保存しました')).toBeVisible();
    const saved = await getPage(page, p.id);
    expect(saved.title.raw).toBe(`${p.title.raw} 引き継ぎ`);
    // 引き継ぐ直前の editor の保存は、開き直した内容に入っているので残る
    expect(saved.content.raw).toBe('<p>editor の本文</p>');
  });

  test('開いたときのダイアログから引き継ぐと、最新の内容で編集できる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    lockAs(p.id, 'editor');

    await openManager(page, `resource/${p.id}`);
    await expect(lockDialog(page)).toBeVisible();
    await expect(page.locator('#wpem-title')).toHaveValue(p.title.raw);
    // ダイアログを出している間に、editor が保存した
    await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { title: `${p.title.raw} editor` } }));

    await lockDialog(page).locator('.wpem-btn--primary', { hasText: '引き継いで編集する' }).click();
    await expect(lockDialog(page)).toBeHidden();
    await expect(toast(page, '編集を引き継ぎました。')).toBeVisible();
    // 引き継いだら読み込み直すので、editor の保存を古い内容で上書きしない
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} editor`);
    expect(lockOwner(p.id)).toBe('admin');
    await expect(updateButton(page)).toBeEnabled();
    await updateButton(page).click();
    await expect(toast(page, '保存しました')).toBeVisible();
    expect((await getPage(page, p.id)).title.raw).toBe(`${p.title.raw} editor`);
    // 引き継がれた側（editor）の更新は、ロックを取れずに admin が編集中と分かる（標準の画面の heartbeat と同じ判定）
    const r = await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wpem/v1/lock/${p.id}`, method: 'POST', data: {} }));
    expect(r.held).toBe(false);
    expect(r.locked_by.name).toBe('admin');
  });

  test('編集中に引き継がれたら、保存せずに知らせる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await page.locator('#wpem-title').fill(`${p.title.raw} 上書き`);

    // editor が（標準の画面などで）引き継ぐ
    const r = await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wpem/v1/lock/${p.id}`, method: 'POST', data: { take: true } }));
    expect(r.held).toBe(true);

    // 次の定期的な更新を待たずに保存しても、保存の前の確認で止まる
    await updateButton(page).click();
    await expect(toast(page, '保存していません: editor さんが編集中です。')).toBeVisible();
    const dialog = takenDialog(page);
    await expect(dialog).toContainText('editor さんが引き継いで編集中です。');
    expect((await getPage(page, p.id)).title.raw).toBe(p.title.raw);
    expect(lockOwner(p.id)).toBe('editor');

    // 閲覧を続ける: 入力は残り、保存はできない
    await dialog.locator('.wpem-btn', { hasText: '閲覧を続ける' }).click();
    await expect(lockBar(page)).toContainText('editor さんが編集を引き継ぎました。');
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} 上書き`);
    await expect(updateButton(page)).toBeDisabled();
  });

  test('編集中に引き継がれたら、リビジョンの復元もしない（画面でもサーバーでも）', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'), { content: '<p>最初の本文</p>' });
    created.push(p.id);
    // 更新のたびにリビジョンが残る（最初の本文 → 2 回目）
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>最初の本文</p>' } });
    await rest(page, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { content: '<p>2 回目の本文</p>' } });
    await openManager(page, `resource/${p.id}`);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await page.locator('.wpem-tab', { hasText: 'リビジョン' }).click();
    const rows = page.locator('.wpem-revisions tbody tr');
    await expect(rows).toHaveCount(2);

    // editor が引き継いだ（admin の画面は、次の定期的な更新の前で、まだ気づいていない）
    await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wpem/v1/lock/${p.id}`, method: 'POST', data: { take: true } }));
    await rows.nth(1).locator('.wpem-btn', { hasText: 'このリビジョンに戻す' }).click();
    await page.locator('.wpem-modal .wpem-btn--primary', { hasText: '戻す' }).click();
    await expect(toast(page, '保存していません: editor さんが編集中です。')).toBeVisible();
    await expect(takenDialog(page)).toBeVisible();
    expect((await getPage(page, p.id)).content.raw).toBe('<p>2 回目の本文</p>');

    // 画面を通さずに API を呼んでも、サーバーが断る
    const revs = await rest(page, { path: `/wpem/v1/revisions?post=${p.id}` });
    const older = revs.revisions.find((x) => !x.current && !x.autosave);
    const e = await restError(page, { path: '/wpem/v1/revisions/restore', method: 'POST', data: { id: older.id } });
    expect(e.code).toBe('wpem_locked');
    expect((await getPage(page, p.id)).content.raw).toBe('<p>2 回目の本文</p>');
  });

  test('1 件のゴミ箱は、確認ダイアログを出している間に編集が始まったら移さない', async ({ page }) => {
    await openManager(page);
    const title = unique('Lock');
    const p = await createPage(page, title);
    created.push(p.id);
    await page.reload();
    await ensurePagesExpanded(page);
    await treeNode(page, title).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: 'ゴミ箱へ移動' }).click();
    const confirm = page.locator('.wpem-modal .wpem-btn--danger');
    await expect(confirm).toBeVisible();
    // ダイアログを出している間に、editor が開いた
    lockAs(p.id, 'editor');
    await confirm.click();
    await expect(toast(page, `「${title}」はゴミ箱へ移せません。editor さんが編集中です。`)).toBeVisible();
    expect(await pageStatus(page, p.id)).toBe('publish');
  });

  test('状態の変更の「元に戻す」も、その間に編集が始まったものは戻さない', async ({ page }) => {
    await openManager(page);
    const tag = unique('Lock');
    const a = await createPage(page, `${tag} A`);
    const b = await createPage(page, `${tag} B`);
    created.push(a.id, b.id);
    await openManager(page, `list/page?s=${encodeURIComponent(tag)}`);
    await expect(page.locator('.wpem-table tbody tr')).toHaveCount(2);
    await page.locator('.wpem-table thead input[type=checkbox]').check();
    await page.locator('.wpem-selection-dock .wpem-btn', { hasText: '下書きへ' }).click();
    const done = toast(page, '2 件を下書きにしました');
    await expect(done).toBeVisible();
    await expect.poll(() => pageStatus(page, a.id)).toBe('draft');
    // 下書きにしたあと、editor が A を開いた
    lockAs(a.id, 'editor');
    await done.locator('.wpem-toast__action').click();
    await expect(toast(page, `「${tag} A」（editor さんが編集中です。）`)).toBeVisible();
    await expect.poll(() => pageStatus(page, b.id)).toBe('publish');
    expect(await pageStatus(page, a.id)).toBe('draft');
  });

  test('画面に戻ったときの更新で、引き継がれたことに気づく', async ({ page }) => {
    await page.clock.install();
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    await openManager(page, `resource/${p.id}`);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wpem/v1/lock/${p.id}`, method: 'POST', data: { take: true } }));
    // 直前の更新から 5 秒たってから、画面に戻った（focus）ことにする（時計を進める）
    await page.clock.fastForward(5500);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(takenDialog(page)).toBeVisible();
  });

  test('クイック編集のパネルでも効き、閉じるとロックを外す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    lockAs(p.id, 'editor');
    await page.goto(p.link);
    await page.hover('#wp-admin-bar-wpem-manager');
    await page.locator('#wp-admin-bar-wpem-quick-edit a').click();
    const frame = page.frameLocator('.wpem-quick__frame');
    const dialog = frame.locator('.wpem-modal', { hasText: 'このコンテンツは編集中です' });
    await expect(dialog).toContainText('editor さんが編集中です。');
    // 戻るは「閉じる」（パネルを閉じる）
    await dialog.locator('.wpem-btn', { hasText: '閉じる' }).click();
    await expect(page.locator('.wpem-quick')).toHaveCount(0);
    expect(lockOwner(p.id)).toBe('editor');

    // ロックが空いていれば、開くとロックし、閉じると外す
    wpPhp(`delete_post_meta( ${p.id}, '_edit_lock' );`);
    await page.hover('#wp-admin-bar-wpem-manager');
    await page.locator('#wp-admin-bar-wpem-quick-edit a').click();
    await expect(frame.locator('#wpem-title')).toBeVisible();
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await page.locator('.wpem-quick__close').click();
    await expect(page.locator('.wpem-quick')).toHaveCount(0);
    await expect.poll(() => lockOwner(p.id)).toBe('');
  });

  test('ツリー・一覧の操作:別のユーザーが編集中のものは、ゴミ箱へ移さず、状態も変えず、移動もしない', async ({ page }) => {
    await openManager(page);
    const tag = unique('Lock');
    const a = await createPage(page, `${tag} A`);
    const b = await createPage(page, `${tag} B`);
    created.push(a.id, b.id);
    lockAs(a.id, 'editor');

    // 一覧の一括の下書きへ: 編集中の A は理由を付けて残し、B だけ変える
    await openManager(page, `list/page?s=${encodeURIComponent(tag)}`);
    await expect(page.locator('.wpem-table tbody tr')).toHaveCount(2);
    await page.locator('.wpem-table thead input[type=checkbox]').check();
    await page.locator('.wpem-selection-dock .wpem-btn', { hasText: '下書きへ' }).click();
    await expect(toast(page, `「${tag} A」（editor さんが編集中です。）`)).toBeVisible();
    await expect.poll(() => pageStatus(page, b.id)).toBe('draft');
    expect(await pageStatus(page, a.id)).toBe('publish');

    // 一覧の一括ゴミ箱も同じ
    await openManager(page, `list/page?s=${encodeURIComponent(tag)}`);
    await expect(page.locator('.wpem-table tbody tr')).toHaveCount(2);
    await page.locator('.wpem-table thead input[type=checkbox]').check();
    await page.locator('.wpem-selection-dock .wpem-btn', { hasText: 'ゴミ箱へ' }).click();
    await page.locator('.wpem-modal .wpem-btn--danger').click();
    await expect(toast(page, `「${tag} A」（editor さんが編集中です。）`)).toBeVisible();
    await expect.poll(() => pageStatus(page, b.id)).toBe('trash');
    expect(await pageStatus(page, a.id)).toBe('publish');

    // ツリーの移動（/tree/move）は、サーバーが断る
    const e = await restError(page, { path: '/wpem/v1/tree/move', method: 'POST', data: { id: a.id, target: 0, position: 'inside' } });
    expect(e.code).toBe('wpem_locked');
    expect(e.message).toBe('editor さんが編集中です。');

    // ロックが切れていれば（標準の有効時間 150 秒を過ぎた）、ふだんどおり操作できる
    wpPhp(`update_post_meta( ${a.id}, '_edit_lock', ( time() - 200 ) . ':' . get_user_by( 'login', 'editor' )->ID );`);
    const locks = await rest(page, { path: `/wpem/v1/locks?ids=${a.id},${b.id}` });
    expect(locks.locks).toEqual({});
  });
  test('ほかのユーザーが編集中の項目に、ツリーと一覧で鍵の印を出し、定期的に確かめ直す（自分のロックには出さない）', async ({ page }) => {
    await openManager(page);
    const tag = unique('Lock');
    const a = await createPage(page, `${tag} A`);
    const b = await createPage(page, `${tag} B`);
    created.push(a.id, b.id);
    lockAs(a.id, 'editor');
    // 自分（admin）が別のタブなどで編集中のものには、印を出さない
    lockAs(b.id, 'admin');
    await page.clock.install();

    // 一覧: タイトルの横に鍵の印。名前は title と読み上げ（aria-label）で伝える
    await openManager(page, `list/page?s=${encodeURIComponent(tag)}`);
    const row = (name) => page.locator('.wpem-table tbody tr', { hasText: name });
    await expect(page.locator('.wpem-table tbody tr')).toHaveCount(2);
    const markA = row(`${tag} A`).locator('.wpem-lock-mark');
    await expect(markA).toHaveAttribute('title', 'editor さんが編集中です。');
    await expect(markA).toHaveAttribute('aria-label', 'editor さんが編集中です。');
    await expect(row(`${tag} B`).locator('.wpem-lock-mark')).toHaveCount(0);

    // ツリー: ノードの印（.wpem-node__flag）と、項目の読み上げ名
    await ensurePagesExpanded(page);
    const flagA = treeNode(page, `${tag} A`).locator('.wpem-node__flag--locked');
    await expect(flagA).toHaveAttribute('title', 'editor さんが編集中です。');
    await expect(treeNode(page, `${tag} A`).locator('xpath=..')).toHaveAttribute('aria-label', `${tag} A editor さんが編集中です。`);
    await expect(treeNode(page, `${tag} B`).locator('.wpem-node__flag--locked')).toHaveCount(0);
    // ツリーの検索結果にも出す
    await page.locator('.wpem-tree-search input').fill(tag);
    const result = (name) => page.locator('.wpem-tree--results .wpem-node', { hasText: name });
    await expect(result(`${tag} A`).locator('.wpem-node__flag--locked')).toBeVisible();
    await page.locator('.wpem-tree-search input').fill('');

    // editor の編集が終わり（ロックが切れた）、B を editor が開いた: 次の確かめ直し（既定 60 秒ごと）で印が入れ替わる
    wpPhp(`update_post_meta( ${a.id}, '_edit_lock', ( time() - 200 ) . ':' . get_user_by( 'login', 'editor' )->ID );`);
    lockAs(b.id, 'editor');
    await page.clock.fastForward(61_000);
    await expect(row(`${tag} A`).locator('.wpem-lock-mark')).toHaveCount(0);
    await expect(row(`${tag} B`).locator('.wpem-lock-mark')).toHaveAttribute('title', 'editor さんが編集中です。');
    await expect(treeNode(page, `${tag} A`).locator('.wpem-node__flag--locked')).toHaveCount(0);
    await expect(treeNode(page, `${tag} B`).locator('.wpem-node__flag--locked')).toBeVisible();
  });

  test('操作のない状態が 60 分続いたらロックを外して閲覧だけにし、入力は残す。再開すると最新の内容で編集できる', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    // 無操作で外すまでの時間（フィルター wpem_edit_lock_idle。既定 60 分）は、ロックの応答で画面に渡す
    expect((await rest(page, { path: `/wpem/v1/lock/${p.id}` })).idle).toBe(3600);
    await page.clock.install();
    await openManager(page, `resource/${p.id}`);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await page.locator('#wpem-title').fill(`${p.title.raw} 入力`);

    // 59 分ではまだ外さない（その間もロックを更新する）
    await page.clock.fastForward('59:00');
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await expect(idleDialog(page)).toBeHidden();
    // 60 分を過ぎた: 更新をやめてロックを外し、知らせる。入力は画面に残し、保存はできない
    await page.clock.fastForward('02:00');
    await expect(idleDialog(page)).toContainText('保存していない変更は画面に残っています');
    await expect.poll(() => lockOwner(p.id)).toBe('');
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} 入力`);
    await idleDialog(page).locator('.wpem-btn', { hasText: '閲覧を続ける' }).click();
    await expect(lockBar(page)).toContainText('しばらく操作がなかったため編集のロックを解除しました。閲覧だけのため、保存できません。');
    await expect(updateButton(page)).toBeDisabled();
    await page.locator('#wpem-title').press('Control+s');
    await expect(toast(page, '保存していません: 先に編集を再開してください。')).toBeVisible();
    expect(lockOwner(p.id)).toBe('');

    // その間に editor が保存した。再開: 未保存の入力の破棄を確かめ（やめたら何もしない）、ロックを取って最新の内容で開き直す
    await asRole(page.context().browser(), 'editor', (ep) => rest(ep, { path: `/wp/v2/pages/${p.id}`, method: 'POST', data: { title: `${p.title.raw} editor` } }));
    const discard = page.locator('.wpem-modal', { hasText: '保存していない変更を破棄しますか' });
    await lockBar(page).locator('.wpem-btn', { hasText: '編集を再開する' }).click();
    await discard.locator('.wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(lockBar(page)).toBeVisible();
    expect(lockOwner(p.id)).toBe('');
    await lockBar(page).locator('.wpem-btn', { hasText: '編集を再開する' }).click();
    await discard.locator('.wpem-btn--danger', { hasText: '破棄して再開する' }).click();
    await expect(toast(page, '編集を再開しました。')).toBeVisible();
    await expect(lockBar(page)).toBeHidden();
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} editor`);
    expect(lockOwner(p.id)).toBe('admin');
    await expect(updateButton(page)).toBeEnabled();
  });

  test('操作がなくて外したあと、ほかのユーザーが編集を始めていたら、再開せずに開いたときと同じダイアログを出す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    await page.clock.install();
    await openManager(page, `resource/${p.id}`);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    // 入力がなければ、知らせのダイアログは「再開すると最新の内容を読み込む」とだけ伝える
    await page.clock.fastForward('01:01:00');
    await expect(idleDialog(page)).toContainText('続けるには、編集を再開してください');
    await expect.poll(() => lockOwner(p.id)).toBe('');

    lockAs(p.id, 'editor');
    await idleDialog(page).locator('.wpem-btn--primary', { hasText: '編集を再開する' }).click();
    await expect(lockDialog(page)).toContainText('editor さんが編集中です。');
    // 再開では引き継がない（引き継ぐかは、このダイアログで選ぶ）
    expect(lockOwner(p.id)).toBe('editor');
    await lockDialog(page).locator('.wpem-btn', { hasText: '閲覧だけ' }).click();
    await expect(lockBar(page)).toContainText('editor さんが編集中です。');
    await expect(updateButton(page)).toBeDisabled();
  });
  test('入力のないまま再開してほかのユーザーが編集中だったとき、閲覧だけにしてから入力して引き継ぐと、未保存の確認を出す', async ({ page }) => {
    await openManager(page);
    const p = await createPage(page, unique('Lock'));
    created.push(p.id);
    await page.clock.install();
    await openManager(page, `resource/${p.id}`);
    await expect.poll(() => lockOwner(p.id)).toBe('admin');
    await page.clock.fastForward('01:01:00');
    await expect(idleDialog(page)).toBeVisible();
    await expect.poll(() => lockOwner(p.id)).toBe('');

    // 入力がないので、再開では確認を出さない（破棄の承諾も持たない）
    lockAs(p.id, 'editor');
    await idleDialog(page).locator('.wpem-btn--primary', { hasText: '編集を再開する' }).click();
    await lockDialog(page).locator('.wpem-btn', { hasText: '閲覧だけ' }).click();
    await page.locator('#wpem-title').fill(`${p.title.raw} 閲覧中の入力`);

    // 引き継ぐ: そのあとの入力があるので、改めて確認する。キャンセルすれば入力は残り、ロックも取らない
    const discard = page.locator('.wpem-modal', { hasText: '保存していない変更を破棄しますか' });
    await lockBar(page).locator('.wpem-btn', { hasText: '引き継いで編集する' }).click();
    await expect(discard).toBeVisible();
    await discard.locator('.wpem-btn', { hasText: 'キャンセル' }).click();
    await expect(discard).toBeHidden();
    await expect(page.locator('#wpem-title')).toHaveValue(`${p.title.raw} 閲覧中の入力`);
    expect(lockOwner(p.id)).toBe('editor');
  });
});
