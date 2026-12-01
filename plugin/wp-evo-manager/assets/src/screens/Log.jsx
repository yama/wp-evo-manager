/**
 * 操作の記録（MODX の「管理操作ログ」にあたる）。だれが・いつ・何をしたかの一覧。
 * 記録と見られる範囲はサーバー側（includes/class-activity-log.php）で決まる。
 *
 *   #/log                 すべて
 *   #/log?object=ID       1 つのコンテンツの履歴（編集画面の「履歴」から）
 *   #/log?action=…&user=…&type=…&search=…&page=…
 */
import { api, qs, boot, errorMessage, formatDate, relativeTime, STATUS_LABELS } from '../lib/api';
import { useList, useSearchPaging, useHashQuery } from '../lib/hooks';
import { useApp, href, rowLinkProps } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Select, Pagination, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;
const { __, _n, sprintf } = window.wp.i18n;

/** 自作のショートコードの投稿タイプ（class-custom-shortcodes.php） */
const SHORTCODE_TYPE = 'wpem_shortcode';

/** 投稿タイプの表示名 */
function typeLabel(subtype) {
  if (subtype === SHORTCODE_TYPE) return __('Shortcode', 'wp-evo-manager');
  const t = (boot.postTypes || []).find((x) => x.name === subtype);
  return t ? t.singular || t.label : subtype;
}

/** 操作の補足（移動の前後の親、変更後の状態） */
function detailText(item) {
  const d = item.details || {};
  if (item.action === 'moved') {
    if (d.reorder) return __('Order changed', 'wp-evo-manager');
    const top = __('(top level)', 'wp-evo-manager');
    /* translators: 1: previous parent title, 2: new parent title */
    return sprintf(__('%1$s → %2$s', 'wp-evo-manager'), d.old_parent ? d.old_parent_title || `#${d.old_parent}` : top, d.new_parent ? d.new_parent_title || `#${d.new_parent}` : top);
  }
  if (['created', 'unpublished', 'restored'].includes(item.action) && d.new_status && STATUS_LABELS[d.new_status]) {
    /* translators: %s: status after the change (Draft, Published…) */
    return sprintf(__('Status: %s', 'wp-evo-manager'), STATUS_LABELS[d.new_status]);
  }
  return '';
}

/** 記録の時刻（「5 分前」。正確な日時はツールチップ） */
export function TimeAgo({ iso }) {
  return (
    <time dateTime={iso} title={formatDate(iso)} className="wpem-nowrap">
      {relativeTime(iso)}
    </time>
  );
}

export default function Log({ query = {} }) {
  const app = useApp();
  const caps = boot.user.caps;
  // 検索は入力が止まってから。言葉が変わったら 1 ページ目から（lib/hooks.js）
  const { search, setSearch, term, page, setPage } = useSearchPaging(query.search || '', undefined, query.page);
  const [action, setAction] = useState(query.action || '');
  const [user, setUser] = useState(query.user || '');
  const [type, setType] = useState(query.type || '');
  const [object, setObject] = useState(query.object || '');
  // 絞り込みの選択肢（操作の名前、管理者には記録にあるユーザー）と、記録が止められていないか
  const [filters, setFilters] = useState({ actions: [], users: [], enabled: true });

  // 表示中に別のコンテンツの「履歴」へ移ったとき（URL の object が変わる）
  useEffect(() => {
    setObject(query.object || '');
  }, [query.object]);

  useEffect(() => {
    api('/wpem/v1/log/filters')
      .then(setFilters)
      .catch(() => {});
  }, []);

  // 絞り込み・検索・ページを URL に残す（編集画面から戻ったときに同じ一覧を出す）
  useHashQuery('log', { object, action, user, type, search: term, page: page > 1 ? page : '' });
  const list = useList(() => api(qs('/wpem/v1/log', { per_page: 30, page, action, user, type, object, search: term })), [page, action, user, type, object, term]);
  const data = list.data;
  const filtered = !!(action || user || type || object || term);

  const pick = (setter) => (v) => {
    setter(v);
    setPage(1);
  };
  const typeOptions = [
    { value: '', label: __('All types', 'wp-evo-manager') },
    ...(boot.postTypes || []).map((t) => ({ value: t.name, label: t.label })),
    ...(caps.edit_theme_options ? [{ value: SHORTCODE_TYPE, label: __('Shortcodes', 'wp-evo-manager') }] : []),
  ];
  /* translators: %d: number of log entries */
  const sub = data ? sprintf(_n('%d entry', '%d entries', data.total, 'wp-evo-manager'), data.total) : '';
  // 1 つのコンテンツの履歴を見ているとき、その名前（記録の控えから）
  const objectTitle = object && data && data.items.length ? data.items[0].object.title || __('(no title)', 'wp-evo-manager') : '';
  /* translators: %s: content ID */
  let objectNote = sprintf(__('Showing the history of the item with ID %s.', 'wp-evo-manager'), object);
  if (objectTitle) {
    /* translators: 1: content title, 2: content ID */
    objectNote = sprintf(__('Showing the history of “%1$s” (ID: %2$s).', 'wp-evo-manager'), objectTitle, object);
  }

  return (
    <div className="wpem-screen wpem-log">
      <ScreenHeader title={__('Activity', 'wp-evo-manager')} icon="backup" sub={sub}>
        <Button icon="update" onClick={list.reload} busy={list.loading && !!data}>
          {__('Reload', 'wp-evo-manager')}
        </Button>
      </ScreenHeader>

      {!filters.enabled && (
        <div className="wpem-notice wpem-notice--warning">
          {__('Recording is turned off, so new activity is not recorded.', 'wp-evo-manager')}{' '}
          {caps.manage_options && <a href={href('settings/manager')}>{__('Evo Manager settings', 'wp-evo-manager')}</a>}
        </div>
      )}
      {object && (
        <div className="wpem-notice wpem-log__object">
          <span>{objectNote}</span>{' '}
          <button type="button" className="wpem-link-btn" onClick={() => pick(setObject)('')}>
            {__('Show all activity', 'wp-evo-manager')}
          </button>
        </div>
      )}

      <div className="wpem-toolbar">
        <Select value={action} onChange={pick(setAction)} options={[{ value: '', label: __('All actions', 'wp-evo-manager') }, ...filters.actions]} aria-label={__('Filter by action', 'wp-evo-manager')} />
        {caps.list_users && <Select value={user} onChange={pick(setUser)} options={[{ value: '', label: __('Any user', 'wp-evo-manager') }, ...filters.users]} aria-label={__('Filter by user', 'wp-evo-manager')} />}
        <Select value={type} onChange={pick(setType)} options={typeOptions} aria-label={__('Filter by type', 'wp-evo-manager')} />
        <input type="search" className="wpem-input" placeholder={__('Search by title', 'wp-evo-manager')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={__('Search activity', 'wp-evo-manager')} />
      </div>

      <div className="wpem-panel">
        {list.error ? (
          <div className="wpem-notice wpem-notice--error">{list.error}</div>
        ) : !data ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <EmptyState icon="backup">{filtered ? __('No activity matches these filters.', 'wp-evo-manager') : __('No activity has been recorded yet. Creating, editing, publishing or deleting content will show up here.', 'wp-evo-manager')}</EmptyState>
        ) : (
          <table className="wpem-table wpem-log-table">
            <thead>
              <tr>
                <th>{__('When', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('User', 'wp-evo-manager')}</th>
                <th>{__('Action', 'wp-evo-manager')}</th>
                <th>{__('Title', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('Type', 'wp-evo-manager')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((it) => {
                const o = it.object;
                const isPost = o.type === 'post';
                const link = o.editUrlRoute ? href(o.editUrlRoute) : '';
                const detail = detailText(it);
                return (
                  <tr key={it.id} data-action={it.action} {...(link ? rowLinkProps(app, link) : {})}>
                    <td className="wpem-muted">
                      <TimeAgo iso={it.time} />
                      <span className="wpem-log-user-sm">{it.user.name}</span>
                    </td>
                    <td className="wpem-hide-sm">
                      <span className="wpem-log-user">
                        {it.user.avatar && <img src={it.user.avatar} alt="" className="wpem-avatar" />}
                        <span>{it.user.name}</span>
                      </span>
                    </td>
                    <td>
                      <span className={`wpem-log-action is-${it.action}`}>{it.label}</span>
                      {detail && <div className="wpem-muted wpem-log-detail">{detail}</div>}
                    </td>
                    <td className="wpem-log-title">
                      {!isPost ? (
                        <span className="wpem-muted">—</span>
                      ) : link ? (
                        <a className={`wpem-title-link is-${o.status}`} href={link}>
                          {o.title || __('(no title)', 'wp-evo-manager')}
                        </a>
                      ) : (
                        <span className={o.exists ? '' : 'wpem-log-gone'}>{o.title || __('(no title)', 'wp-evo-manager')}</span>
                      )}
                      {isPost && !o.exists && <span className="wpem-muted"> {__('(deleted)', 'wp-evo-manager')}</span>}
                      {isPost && !object && (
                        <a className="wpem-log-history" href={href('log', { object: o.id })} title={__('Show the history of this item', 'wp-evo-manager')} aria-label={__('Show the history of this item', 'wp-evo-manager')}>
                          <Icon name="backup" />
                        </a>
                      )}
                    </td>
                    <td className="wpem-hide-sm">{isPost && <span className="wpem-badge">{typeLabel(o.subtype)}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {data && <Pagination page={page} pages={data.pages} total={data.total} onChange={setPage} />}
    </div>
  );
}

/**
 * ホームのカード「自分が最近編集したもの」（Dashboard.jsx）。
 */
export function MyRecent() {
  const [state, setState] = useState({ items: null, error: null });
  useEffect(() => {
    api('/wpem/v1/log/recent')
      .then((r) => setState({ items: r.items || [], error: null }))
      .catch((e) => setState({ items: [], error: errorMessage(e) }));
  }, []);
  return (
    <section className="wpem-panel wpem-my-recent">
      <h2 className="wpem-panel__title">
        <Icon name="admin-users" /> {__('Recently edited by you', 'wp-evo-manager')}
      </h2>
      {state.error && <div className="wpem-notice wpem-notice--error">{state.error}</div>}
      {!state.items ? (
        <Spinner />
      ) : state.items.length === 0 ? (
        <p className="wpem-muted">{__('Content you create or edit will appear here.', 'wp-evo-manager')}</p>
      ) : (
        <table className="wpem-table wpem-table--compact">
          <tbody>
            {state.items.map((n) => {
              const t = (boot.postTypes || []).find((x) => x.name === n.type);
              return (
                <tr key={n.id}>
                  <td>
                    <a className={`wpem-title-link is-${n.status}`} href={href(`resource/${n.id}`)}>
                      <Icon name={t ? t.icon : 'media-default'} /> {n.title || __('(no title)', 'wp-evo-manager')}
                    </a>
                  </td>
                  <td className="wpem-muted wpem-nowrap">
                    <TimeAgo iso={n.time} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="wpem-my-recent__more">
        <a href={href('log')}>{__('View all activity', 'wp-evo-manager')}</a>
      </p>
    </section>
  );
}
