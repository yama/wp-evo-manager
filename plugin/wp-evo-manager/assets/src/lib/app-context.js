/**
 * アプリ全体の状態: ルーティング、通知、確認ダイアログ、ツリーとの連携、未保存の検知。
 */
const { createContext, useContext } = window.wp.element;

export const AppContext = createContext(null);

export function useApp() {
  return useContext(AppContext);
}

/** "#/resource/12?tab=settings" → { name: 'resource', parts: ['12'], query: {tab:'settings'} } */
export function parseHash(hash) {
  const raw = (hash || '').replace(/^#\/?/, '');
  const [path, q = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const query = {};
  q.split('&').filter(Boolean).forEach((kv) => {
    const [k, v = ''] = kv.split('=');
    query[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
  });
  return { name: parts[0] || 'home', parts: parts.slice(1), query, raw };
}

export function href(route, query) {
  let h = `#/${route.replace(/^\/+/, '')}`;
  if (query) {
    const q = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    if (q) h += `?${q}`;
  }
  return h;
}

/** 管理画面内の URL を iframe で開くルート。 */
export function classicHref(url, title) {
  return href('classic', { url, title });
}

/**
 * 一覧の行全体をクリック（タップ）で開けるようにする <tr> の属性。
 * リンク・ボタン・入力欄はそれぞれの動作を優先し、文字を選択したときは開かない。Ctrl/Cmd・中クリックは新しいタブ。
 * onCheckCell を渡すと、チェックボックスの列（.wpem-col-check）のクリックはそれを呼ぶ（行は開かない）。
 */
export function rowLinkProps(app, hash, { onCheckCell } = {}) {
  const handler = (e) => {
    if (e.target.closest('a, button, input, select, textarea, label')) return;
    if (onCheckCell && e.target.closest('.wpem-col-check')) {
      if (e.button === 0) onCheckCell();
      return;
    }
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) return;
    if (e.ctrlKey || e.metaKey || e.button === 1) {
      window.open(`${window.location.pathname}${window.location.search}${hash}`, '_blank', 'noopener');
    } else if (e.button === 0) {
      app.navigate(hash);
    }
  };
  return { className: 'wpem-row-link', onClick: handler, onAuxClick: handler };
}
