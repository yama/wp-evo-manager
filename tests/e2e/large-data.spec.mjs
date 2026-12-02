// 大量データ: 兄弟が多いときの移動（間隔のある並び順と、隙間がないときの振り直し）、大きな枝の複製の上限、設定のページの選択肢
// （1 万件規模での計測は docs/PLAN.md の 19 章。ここでは件数に依存する処理の正しさだけを確かめる）
import { test, expect } from '@playwright/test';
import { openManager, rest, restError, treeNode, ensurePagesExpanded, unique, wpPhp } from './helpers.mjs';

// 並び順の更新は 500 行ずつまとめて書くので、それを超える数にする。複製の上限（500）も超える
const COUNT = 520;

test.describe('大量データ', () => {
  let parent = 0;
  let children = [];
  let base = '';

  test.beforeAll(() => {
    base = unique('Many');
    // REST で 520 件作ると時間がかかるので、行をまとめて入れる（フックは通らない。本文などは空）
    const out = wpPhp(`
      global $wpdb;
      $parent = wp_insert_post( array( 'post_type' => 'page', 'post_status' => 'publish', 'post_title' => '${base}' ) );
      $now    = current_time( 'mysql' );
      $gmt    = current_time( 'mysql', true );
      $rows   = array();
      for ( $i = 0; $i < ${COUNT}; $i++ ) {
        $rows[] = $wpdb->prepare( "(%d,%s,%s,'',%s,'','publish','closed','closed',%s,'','',%s,%s,'',%d,'',%d,'page','',0)", get_current_user_id(), $now, $gmt, sprintf( '${base} %03d', $i ), 'many-' . $parent . '-' . $i, $now, $gmt, $parent, $i );
      }
      $wpdb->query( "INSERT INTO {$wpdb->posts} (post_author,post_date,post_date_gmt,post_content,post_title,post_excerpt,post_status,comment_status,ping_status,post_name,to_ping,pinged,post_modified,post_modified_gmt,post_content_filtered,post_parent,guid,menu_order,post_type,post_mime_type,comment_count) VALUES " . implode( ',', $rows ) );
      clean_post_cache( $parent );
      echo wp_json_encode( array( 'parent' => $parent, 'children' => array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_parent = %d ORDER BY menu_order", $parent ) ) ) ) );
    `);
    ({ parent, children } = JSON.parse(out));
    expect(children).toHaveLength(COUNT);
  });

  test.afterAll(() => {
    if (!parent) return;
    // 子は直接消す（520 件を 1 件ずつ消すと時間がかかる）。複製されてしまったものも題名で探して消す
    wpPhp(`
      global $wpdb;
      $ids = array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_parent = %d OR post_title LIKE %s", ${parent}, $wpdb->esc_like( '${base}' ) . '%' ) ) );
      foreach ( array_chunk( $ids, 500 ) as $chunk ) {
        $in = implode( ',', $chunk );
        $wpdb->query( "DELETE FROM {$wpdb->postmeta} WHERE post_id IN ($in)" );
        $wpdb->query( "DELETE FROM {$wpdb->posts} WHERE ID IN ($in)" );
        foreach ( $chunk as $id ) { clean_post_cache( $id ); }
      }
      wp_delete_post( ${parent}, true );
    `);
  });

  /** 保存されている並び（menu_order の順の ID と、menu_order の値） */
  const stored = () =>
    JSON.parse(
      wpPhp(`
        global $wpdb;
        $rows = $wpdb->get_results( $wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE post_parent = %d ORDER BY menu_order, post_title", ${parent} ) );
        echo wp_json_encode( array( 'ids' => array_map( 'intval', wp_list_pluck( $rows, 'ID' ) ), 'orders' => array_map( 'intval', wp_list_pluck( $rows, 'menu_order' ) ) ) );
      `)
    );
  const increasing = (orders) => orders.every((v, i) => i === 0 || orders[i - 1] < v);
  const move = (page, data) => rest(page, { path: '/wpem/v1/tree/move', method: 'POST', data });

  test('兄弟が 500 件を超えても、移動では動かしたものだけを書き換え、隙間がないときだけ振り直す', async ({ page }) => {
    await openManager(page);
    const last = children[COUNT - 1];
    // 末尾の後ろへ: 0,1,2… と詰まった既存の並び順でも、動かした 1 件だけ（前の値 + 10）
    const end = await move(page, { id: children[0], target: last, position: 'after' });
    expect(end.changed).toEqual([children[0]]);
    let s = stored();
    expect(s.ids).toEqual([...children.slice(1), children[0]]);
    expect(s.orders.at(-1)).toBe(COUNT - 1 + 10);
    await move(page, { id: children[0], ...end.undo });
    expect(stored().ids).toEqual(children);

    // 末尾を先頭へ: 先頭の前に隙間がない（0）ので、このときだけ兄弟をまとめて 10, 20, 30… に振り直す（500 行ずつの書き込みを超える数）
    const r = await move(page, { id: last, target: children[0], position: 'before' });
    expect(r.changed).toHaveLength(COUNT);
    s = stored();
    expect(s.ids).toEqual([last, ...children.slice(0, -1)]);
    expect(s.orders).toEqual(Array.from({ length: COUNT }, (_, i) => (i + 1) * 10));

    // 元に戻す（サーバーが返した移動前の位置へ）: 末尾なので 1 件だけ
    const back = await move(page, { id: last, ...r.undo });
    expect(back.changed).toEqual([last]);
    s = stored();
    expect(s.ids).toEqual(children);
    expect(increasing(s.orders)).toBe(true);

    // 途中への移動は、前後の値の間に入れる 1 件だけ
    const mid = await move(page, { id: children[10], target: children[12], position: 'after' });
    expect(mid.changed).toEqual([children[10]]);
    expect(stored().ids.slice(9, 14)).toEqual([children[9], children[11], children[12], children[10], children[13]]);

    // 同じところへ続けて入れて隙間がなくなっても、振り直すのは周りの数件だけ
    const expected = stored().ids;
    for (let i = 0; i < 6; i++) {
      const id = children[300 + i];
      const target = children[100];
      const m = await move(page, { id, target, position: 'before' });
      expect(m.changed.length).toBeLessThan(20);
      expected.splice(expected.indexOf(id), 1);
      expected.splice(expected.indexOf(target), 0, id);
    }
    s = stored();
    expect(s.ids).toEqual(expected);
    expect(increasing(s.orders)).toBe(true);
  });

  test('子孫が上限より多い枝は、子ページを含めて複製しない（何も作らない）', async ({ page }) => {
    await openManager(page);
    const e = await restError(page, { path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: parent, children: true } });
    expect(e.code).toBe('wpem_too_many');
    expect(e.status).toBe(400);
    const copies = () => Number(wpPhp(`global $wpdb; echo (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_title = %s", '${base}（コピー）' ) );`));
    expect(copies()).toBe(0);

    // ツリーの右クリックメニューからも、理由を知らせて何もしない
    await ensurePagesExpanded(page);
    await treeNode(page, base).click({ button: 'right' });
    await page.locator('.wpem-ctx__item', { hasText: '子ページも含めて複製' }).click();
    await expect(page.locator('.wpem-toast', { hasText: '子ページが 500 件より多いため' })).toBeVisible();
    expect(copies()).toBe(0);

    // 子ページを含めない複製はできる
    const one = await rest(page, { path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: parent } });
    expect(one.id).toBeGreaterThan(0);
    expect(copies()).toBe(1);
  });

  test('設定のページの選択肢は、求めたものだけを親子の順で返す', async ({ page }) => {
    await openManager(page);
    const none = await rest(page, { path: '/wpem/v1/settings?page_choices=none' });
    expect(none.choices.pages).toEqual([]);
    expect(none.choices.publishedPages).toEqual([]);
    expect(none.values.blogname).toBeTruthy();

    const pages = await rest(page, { path: '/wpem/v1/settings?page_choices=pages' });
    expect(pages.choices.publishedPages).toEqual([]);
    const at = pages.choices.pages.findIndex((c) => c.value === parent);
    expect(at).toBeGreaterThanOrEqual(0);
    // 親の直後に、子が「— 」付きでタイトル順に並ぶ
    expect(pages.choices.pages[at + 1]).toEqual({ value: children[0], label: `— ${base} 000` });

    // 既定（ページの選択肢を指定しない）は、従来どおり両方を返す
    const all = await rest(page, { path: '/wpem/v1/settings' });
    expect(all.choices.pages.length).toBe(pages.choices.pages.length);
    expect(all.choices.publishedPages.map((c) => c.value)).toContain(children[0]);
  });
});
