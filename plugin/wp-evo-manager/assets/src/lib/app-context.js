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
