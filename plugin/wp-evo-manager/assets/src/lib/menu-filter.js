/**
 * 上部メニューの「WordPress」（標準の管理メニュー）の絞り込み。画面の状態を持たない（tests/unit/menu-filter.test.mjs）。
 *
 * 項目は { label, en?: string[], children?: [{ label, en? }] }。en は元の英語の名前（Admin_Page::english_lookup()）で、
 * 日本語の画面でも英語で探せるようにする。
 */

/** 比べるための形にする（全角・半角と大文字・小文字の違いを無視する） */
export function normalizeMenuText(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .trim();
}

/** 入力を空白で区切った言葉にする（すべての言葉を含むものに絞る） */
function termsOf(query) {
  return normalizeMenuText(query).split(/\s+/).filter(Boolean);
}

const textOf = (item) => normalizeMenuText([item.label, ...(item.en || [])].join(' '));

const matches = (item, terms) => {
  const text = textOf(item);
  return terms.every((t) => text.includes(t));
};

/**
 * 入力に当たる項目に絞る。親の名前に当たればその子をすべて残し、当たらなければ当たった子だけを残す。
 * 子だけに当たった項目には matchedChildren を付ける（子が 1 つでも出す。親のリンクの行き先は当たった子と違うため）。
 * 入力が空なら、そのまま返す。
 */
export function filterMenuItems(items, query) {
  const terms = termsOf(query);
  if (!terms.length) return items;
  const out = [];
  for (const item of items) {
    if (matches(item, terms)) {
      out.push(item);
      continue;
    }
    const children = (item.children || []).filter((c) => matches(c, terms));
    if (children.length) out.push({ ...item, children, matchedChildren: true });
  }
  return out;
}
