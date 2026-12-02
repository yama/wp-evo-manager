/**
 * ACF（Advanced Custom Fields）の管理メニューを、目的ごとの場所へ振り分ける。
 *
 * WordPress 標準の管理メニューでは「ACF」の下に、フィールドグループ・投稿タイプ・タクソノミー・設定ページ・ツール・設定が並ぶ。
 * Evo 管理画面では、フィールドグループは「部品 → カスタムフィールド」で扱い、残りは「設定 → カスタムフィールド（ACF）」に、
 * 何をする画面かの説明を付けて並べる（どれも ACF の画面を右ペインで開く）。
 * 起動データのメニュー（boot.menu）の URL から見分ける。見分けられない項目（ACF の拡張が足した画面など）は元の場所に残す。
 */
const { __ } = window.wp.i18n;

/** メニューの URL が ACF のどの画面か。分からなければ '' */
export function classifyAcfUrl(url) {
  let params;
  try {
    params = new URL(url, window.location.href).searchParams;
  } catch (e) {
    return '';
  }
  const type = params.get('post_type') || '';
  const page = params.get('page') || '';
  if (!page) {
    if (type === 'acf-field-group') return 'groups';
    if (type === 'acf-post-type') return 'post-types';
    if (type === 'acf-taxonomy') return 'taxonomies';
    if (type === 'acf-ui-options-page') return 'options';
    return '';
  }
  if (page === 'acf_options_preview') return 'options'; // 無料版の「設定ページ」（PRO の案内）
  if (page === 'acf-tools') return 'tools';
  if (page === 'acf-settings-updates') return 'updates';
  if (/^acf-settings/.test(page)) return 'settings';
  return '';
}

/** 「設定 → カスタムフィールド（ACF）」に出す順と、名前・説明 */
function acfItemInfo(kind) {
  switch (kind) {
    case 'post-types':
      return {
        order: 1,
        label: __('Post types (ACF)', 'wp-evo-manager'),
        desc: __('Create a new kind of content, such as Products or News. It then appears in the tree.', 'wp-evo-manager'),
        icon: 'admin-post',
      };
    case 'taxonomies':
      return {
        order: 2,
        label: __('Taxonomies (ACF)', 'wp-evo-manager'),
        desc: __('Create a new way to classify content, such as Genres or Areas.', 'wp-evo-manager'),
        icon: 'category',
      };
    case 'options':
      return {
        order: 3,
        label: __('Options pages (ACF)', 'wp-evo-manager'),
        desc: __('Create a settings page for values shared by the whole site, such as a phone number or footer text.', 'wp-evo-manager'),
        icon: 'admin-generic',
      };
    case 'tools':
      return {
        order: 4,
        label: __('Import and export (ACF)', 'wp-evo-manager'),
        desc: __('Move field groups to another site, or generate PHP code for them.', 'wp-evo-manager'),
        icon: 'migrate',
      };
    case 'settings':
      return {
        order: 5,
        label: __('ACF settings', 'wp-evo-manager'),
        desc: __('Settings of the ACF plugin itself.', 'wp-evo-manager'),
        icon: 'admin-settings',
      };
    case 'updates':
      return {
        order: 6,
        label: __('ACF updates and license', 'wp-evo-manager'),
        desc: __('License key and updates of ACF PRO.', 'wp-evo-manager'),
        icon: 'update',
      };
    default:
      return null;
  }
}

/**
 * 標準の管理メニューから ACF の項目を取り出す。
 *
 * @param {Array} menu boot.menu。
 * @return {{menu: Array, items: Array}} menu: 取り出したあとのメニュー（見分けられない項目は ACF の下に残す）。
 *   items: 振り分ける項目（kind・label・desc・icon・url・title）。ACF が無ければ空。
 */
export function splitAcfMenu(menu) {
  const items = [];
  const rest = [];
  (menu || []).forEach((top) => {
    const children = top.children || [];
    // フィールドグループの一覧を持つメニューが ACF（名前は翻訳や設定で変わるので URL で見分ける）
    const isAcf = classifyAcfUrl(top.url) === 'groups' || children.some((c) => classifyAcfUrl(c.url) === 'groups');
    if (!isAcf) {
      rest.push(top);
      return;
    }
    const unknown = [];
    children.forEach((c) => {
      const kind = c.external ? '' : classifyAcfUrl(c.url);
      const info = acfItemInfo(kind);
      if (kind === 'groups') return; // 「部品 → カスタムフィールド」で扱う
      if (info) items.push({ kind, ...info, url: c.url, title: c.title });
      else unknown.push(c);
    });
    if (unknown.length) rest.push({ ...top, url: unknown[0].url, external: unknown[0].external, children: unknown });
  });
  items.sort((a, b) => a.order - b.order);
  return { menu: rest, items };
}
