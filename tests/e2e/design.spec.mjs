// デザイン・レイアウトの「高」の修正: ツリーのアイコン・固定見出し・フォーカス表示・スマホ幅、詳細度で負けていた指定
import { test, expect } from '@playwright/test';
import { MANAGER, openManager } from './helpers.mjs';

test.describe('デザイン・レイアウト', () => {
  test('ツリーのアイコンは枠と同じ 16px で描く（コアの [role="treeitem"] の 20px を打ち消す）', async ({ page }) => {
    await openManager(page);
    const icon = page.locator('.wpem-node:not(.wpem-node--root) .wpem-node__icon').first();
    await expect(icon).toBeVisible();
    expect(await icon.evaluate((e) => getComputedStyle(e).fontSize)).toBe('16px');
  });

  test('共通の規則（.wpem-table td・入力欄の font: inherit）に負けず、件数の列は右寄せ、コード・パスワード・メディアの URL の欄は等幅になる', async ({ page }) => {
    const style = (locator, prop) => locator.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);
    await openManager(page, 'terms/category');
    await expect(page.locator('.wpem-table td.wpem-num').first()).toBeVisible();
    expect(await style(page.locator('.wpem-table th.wpem-num'), 'text-align')).toBe('right');
    expect(await style(page.locator('.wpem-table td.wpem-num').first(), 'text-align')).toBe('right');

    await openManager(page, 'settings/manager');
    const code = page.locator('textarea.wpem-input.wpem-code').first();
    await expect(code).toBeVisible();
    expect(await style(code, 'font-family')).toMatch(/monospace/);

    await openManager(page, 'user/new');
    const pass = page.locator('.wpem-password input.wpem-input');
    await expect(pass).toBeVisible();
    expect(await style(pass, 'font-family')).toMatch(/monospace/);
    // ほかの入力欄は等幅にしない
    expect(await style(page.locator('input.wpem-input').first(), 'font-family')).not.toMatch(/monospace/);

    // メディアの詳細の URL 欄（サンプルの画像を使う）
    await openManager(page, 'media');
    await page.locator('.wpem-media-item').first().click();
    const url = page.locator('.wpem-media-url input.wpem-input');
    await expect(url).toBeVisible();
    expect(await style(url, 'font-family')).toMatch(/monospace/);
    expect(await style(page.locator('.wpem-media-detail fieldset.wpem-form input.wpem-input').first(), 'font-family')).not.toMatch(/monospace/);
  });

  test('一覧をスクロールしても、表の見出し行が見出しの帯の下に残る', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    await openManager(page, 'list/post');
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    await page.locator('.wpem-main-pane').evaluate((e) => (e.scrollTop = 800));
    await expect
      .poll(() =>
        page.evaluate(() => {
          const th = document.querySelector('.wpem-table thead th').getBoundingClientRect();
          const header = document.querySelector('.wpem-screen-header').getBoundingClientRect();
          return Math.round(th.top - header.bottom);
        })
      )
      .toBe(0);
    // 見出しの帯は不透明
    expect(await page.locator('.wpem-screen-header').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toMatch(/rgba\(.*, 0\.\d+\)/);
  });

  test('キーボード操作のときは、共通のフォーカス枠を出す', async ({ page }) => {
    await openManager(page, 'list/post');
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    await page.locator('.wpem-screen-header .wpem-btn').first().focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const style = await page.evaluate(() => {
      const cs = getComputedStyle(document.activeElement);
      return { style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(style).toEqual({ style: 'solid', width: '2px' });
  });

  test('スマホ幅では「メニュー」ボタンでメニューを開き、画面が横にはみ出さない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // スマホ幅ではツリーが最初は隠れているため、openManager（ツリーの表示を待つ）は使わない
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/list/post`);
    await expect(page.locator('.wpem-table tbody tr').first()).toBeVisible();
    const pane = page.locator('.wpem-main-pane');
    expect(await pane.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    // 優先度の低い列は隠す
    await expect(page.locator('.wpem-table thead th', { hasText: '作成者' })).toBeHidden();

    await expect(page.locator('.wpem-menu__bar')).toBeHidden();
    await page.locator('.wpem-topbar__menu-toggle').click();
    await page.locator('.wpem-menu__top > button', { hasText: 'コンテンツ' }).click();
    await page.locator('.wpem-menu__drop a', { hasText: '固定ページ' }).first().click();
    await expect(page).toHaveURL(/#\/list\/page/);
    await expect(page.locator('.wpem-menu__bar')).toBeHidden();
  });

  test('スマホ幅ではヘッダーの何もない部分を右へスワイプするとツリーが開き、左へで閉じる', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('about:blank');
    await page.goto(`${MANAGER}#/`);
    await expect(page.locator('.wpem-topbar__menu-toggle')).toBeVisible();
    const tree = page.locator('.wpem-tree-pane');
    // ツリーが閉じた状態から始める（前のテストの状態が localStorage に残っている場合に備える）
    if (await tree.isVisible()) await page.locator('.wpem-topbar__tree-toggle').click();
    await expect(tree).toBeHidden();

    // 指の操作を再現する（selector の要素の上で x1 → 途中 → x2 へ横に動かす）。
    // end: 'cancel' で、指を離す代わりに操作の中断（touchcancel）を送る。途中の引き出しの位置（transform）を返す
    const swipe = (selector, x1, x2, end = 'end') =>
      page.evaluate(
        ({ selector, x1, x2, end }) => {
          const el = document.querySelector(selector);
          const r = el.getBoundingClientRect();
          const y = r.top + r.height / 2;
          const touch = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
          const send = (type, x, touching) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: touching ? [touch(x)] : [], changedTouches: [touch(x)] }));
          send('touchstart', x1, true);
          send('touchmove', x1 + (x2 - x1) / 2, true);
          send('touchmove', x2, true);
          const pane = document.querySelector('.wpem-tree-pane');
          const mid = pane.style.transform;
          if (end === 'cancel') el.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true, touches: [], changedTouches: [touch(x2)] }));
          else send('touchend', x2, false);
          return mid;
        },
        { selector, x1, x2, end }
      );
    const inlineStyle = () => page.locator('.wpem-tree-pane').evaluate((e) => e.getAttribute('style') || '');

    // ボタンの上から始めた操作では開かない
    await swipe('.wpem-topbar__menu-toggle', 120, 260);
    await expect(tree).toBeHidden();
    // 何もない部分（ヘッダー右側の帯）で右へ。途中は指に合わせて動く
    expect(await swipe('.wpem-topbar__right', 200, 320)).toMatch(/translateX\(-?\d+(\.\d+)?px\)/);
    await expect(tree).toBeVisible();
    // 動き終わったら一時的な指定は外れる
    await expect.poll(inlineStyle).not.toContain('transform');
    // 左へで閉じる
    await swipe('.wpem-topbar__right', 320, 200);
    await expect(tree).toBeHidden();
    // 途中で中断されたら元の状態（閉じたまま）に戻り、一時的な指定も残らない
    await swipe('.wpem-topbar__right', 200, 320, 'cancel');
    await expect.poll(inlineStyle).not.toContain('transform');
    await expect(tree).toBeHidden();
  });
});
