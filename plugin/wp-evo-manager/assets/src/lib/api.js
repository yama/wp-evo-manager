/**
 * REST API 呼び出し。認証（ノンス）とルート URL は WordPress 同梱の wp.apiFetch に任せる。
 */
const apiFetch = window.wp.apiFetch;
const { __, _n, _x, sprintf } = window.wp.i18n;

export const boot = window.wpemBoot || {};

/**
 * 起動時の値（boot）のうち、実行中に変わるもの（site・editor・welcome）を書き換える。書き換えはすべてここを通す。
 *   例: updateBoot('site', { frontPage: 12 })。渡した項目だけを書き換え、ほかの項目は残す。
 * boot は React の状態ではないので、書き換えても画面は描き直されない。読む側は、次に描くとき
 * （画面の移動・ツリーの読み直しなど）に新しい値を使う。そのため、描き直しのきっかけ（app.refreshTree など）より前に呼ぶ。
 * すぐに描き直したい値は、app のコンテキストの状態にも持つ（サイトの停止中: app.setSiteOffline）。
 */
export function updateBoot(key, values) {
  boot[key] = Object.assign(boot[key] || {}, values);
}

/** JSON を返す呼び出し。api('/path') / api('/path', { method }) / api({ path, method, data }) */
export function api(path, options = {}) {
  if (path && typeof path === 'object') return apiFetch(path);
  return apiFetch({ path, ...options });
}

/** 一覧取得（X-WP-Total / X-WP-TotalPages ヘッダーも返す）。 */
export async function apiList(path) {
  const res = await apiFetch({ path, parse: false });
  const items = await res.json();
  return {
    items,
    total: parseInt(res.headers.get('X-WP-Total') || '0', 10),
    pages: parseInt(res.headers.get('X-WP-TotalPages') || '1', 10),
  };
}

/** クエリ文字列付きパス。 */
export function qs(path, params = {}) {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `${path}${path.includes('?') ? '&' : '?'}${q}` : path;
}

export function postType(name) {
  return (boot.postTypes || []).find((t) => t.name === name);
}

export function taxonomy(name) {
  return (boot.taxonomies || []).find((t) => t.name === name);
}

/** 投稿タイプの REST パス（/wp/v2/pages など）。 */
export function typePath(type) {
  const t = postType(type);
  /* translators: %s: post type name */
  if (!t) throw new Error(sprintf(__('Unsupported post type: %s', 'wp-evo-manager'), type));
  return `/${t.restNamespace}/${t.restBase}`;
}

export function taxPath(tax) {
  const t = taxonomy(tax);
  /* translators: %s: taxonomy name */
  if (!t) throw new Error(sprintf(__('Unsupported taxonomy: %s', 'wp-evo-manager'), tax));
  return `/${t.restNamespace}/${t.restBase}`;
}

/** エラーを人が読める文字列へ。 */
/**
 * admin-ajax を呼び、wp_send_json_success() の data を返す。
 * REST で取れないもの（管理画面の読み込みのときだけ登録されるフィルターの結果）と、本体の admin-ajax の操作に使う。
 */
export async function ajax(url, params) {
  const res = await fetch(url, { method: 'POST', credentials: 'same-origin', body: new URLSearchParams(params) });
  const json = await res.json().catch(() => null);
  if (!json || !json.success) {
    throw new Error((json && json.data && (json.data.error || json.data.message)) || __('A communication error occurred', 'wp-evo-manager'));
  }
  return json.data;
}

export function errorMessage(e) {
  if (!e) return __('Unknown error', 'wp-evo-manager');
  if (typeof e === 'string') return e;
  return e.message || e.code || __('A communication error occurred', 'wp-evo-manager');
}

/** HTML エンティティ（&amp; など）を文字へ戻す。 */
export function decodeEntities(s) {
  if (!s) return '';
  const el = document.createElement('textarea');
  el.innerHTML = s;
  return el.value;
}

export function rendered(v) {
  if (v && typeof v === 'object') return decodeEntities(v.raw !== undefined ? v.raw : v.rendered);
  return decodeEntities(v || '');
}

/**
 * URL エンコードされた文字列を読める形に戻す（日本語スラッグは %e4%bc... の形で保存されている）。
 * 不正な % の並びでも例外にせず、そのまま返す。
 */
export function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

/** 状態の名前（画面のすべての表示でこれを使う）。active / inactive はプラグインの有効・無効 */
export const STATUS_LABELS = {
  publish: _x('Published', 'status', 'wp-evo-manager'),
  future: _x('Scheduled', 'status', 'wp-evo-manager'),
  draft: _x('Draft', 'status', 'wp-evo-manager'),
  pending: _x('Pending review', 'status', 'wp-evo-manager'),
  private: _x('Private', 'status', 'wp-evo-manager'),
  trash: _x('Trash', 'status', 'wp-evo-manager'),
  inherit: _x('Inherit', 'status', 'wp-evo-manager'),
  active: _x('Active', 'status', 'wp-evo-manager'),
  inactive: _x('Inactive', 'status', 'wp-evo-manager'),
};

/** 一覧の絞り込みに出す状態（この順に並べる） */
export const LIST_STATUSES = ['publish', 'future', 'draft', 'pending', 'private', 'trash'];

export function formatDate(iso, withTime = true) {
  if (!iso) return '';
  // REST の date はサイトのローカル時刻（タイムゾーンなし）なので、そのままブラウザのローカル時刻として読む
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, '0');
  const s = `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
  return withTime ? `${s} ${p(d.getHours())}:${p(d.getMinutes())}` : s;
}

/**
 * 「5 分前」のような相対時刻（操作の記録など）。30 日より前は日付を返す。
 * iso はタイムゾーン付き（GMT の Z など）で渡す。
 */
export function relativeTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || '';
  const sec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (sec < 60) return __('just now', 'wp-evo-manager');
  const min = Math.floor(sec / 60);
  /* translators: %d: number of minutes */
  if (min < 60) return sprintf(_n('%d minute ago', '%d minutes ago', min, 'wp-evo-manager'), min);
  const hours = Math.floor(min / 60);
  /* translators: %d: number of hours */
  if (hours < 24) return sprintf(_n('%d hour ago', '%d hours ago', hours, 'wp-evo-manager'), hours);
  const days = Math.floor(hours / 24);
  /* translators: %d: number of days */
  if (days < 30) return sprintf(_n('%d day ago', '%d days ago', days, 'wp-evo-manager'), days);
  return formatDate(iso, false);
}

export function formatBytes(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
