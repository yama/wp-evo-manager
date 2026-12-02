/**
 * ユーザー一覧。コア REST /wp/v2/users を使う。
 */
import { apiList, qs, boot, formatDate } from '../lib/api';
import { useList, useSearchPaging, useHashQuery } from '../lib/hooks';
import { useApp, href, rowLinkProps, classicHref } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Select, Pagination, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;
const { __, _n, sprintf } = window.wp.i18n;

/* translators: used between list items, there is a space after the comma */
const LIST_SEP = __(', ', 'wp-evo-manager');

export function roleLabel(slug) {
  return (boot.roles && boot.roles[slug]) || slug;
}

export default function Users({ query = {} }) {
  const app = useApp();
  const caps = boot.user.caps;
  // 検索は入力が止まってから。言葉が変わったら 1 ページ目から（lib/hooks.js）
  const { search, setSearch, term, page, setPage } = useSearchPaging(query.search || '', undefined, query.page);
  const [role, setRole] = useState(query.role || '');
  // 検索・権限グループ・ページを URL に残す（ユーザーの編集から戻ったときに同じ一覧を出す）
  useHashQuery('users', { search: term, role, page: page > 1 ? page : '' });
  // 一覧の取得（前の条件の応答は捨て、取り直すときはエラーを消す。lib/hooks.js）。
  // 一覧を見る権限がなければ取得しない（以前は取得して 403 を受け取っていた）
  const list = useList(
    () =>
      caps.list_users
        ? apiList(qs('/wp/v2/users', { context: 'edit', per_page: 20, page, search: term, roles: role, orderby: 'registered_date', order: 'desc' }))
        : Promise.resolve(null),
    [page, term, role]
  );
  const data = list.data;

  if (!caps.list_users) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title={__('Users', 'wp-evo-manager')} icon="admin-users" />
        <div className="wpem-notice wpem-notice--warning">{__('You do not have permission to list users.', 'wp-evo-manager')}</div>
        <p>
          <a href={href(`user/${boot.user.id}`)}>{__('Edit your profile', 'wp-evo-manager')}</a>
        </p>
      </div>
    );
  }

  const roleOptions = [{ value: '', label: __('All roles', 'wp-evo-manager') }, ...Object.keys(boot.roles || {}).map((k) => ({ value: k, label: boot.roles[k] }))];
  /* translators: %d: number of users */
  const sub = data ? sprintf(_n('%d user', '%d users', data.total, 'wp-evo-manager'), data.total) : '';

  return (
    <div className="wpem-screen">
      <ScreenHeader title={__('Users', 'wp-evo-manager')} icon="admin-users" sub={sub}>
        {caps.create_users && (
          <Button variant="primary" icon="plus-alt2" onClick={() => app.navigate(href('user/new'))}>
            {__('New user', 'wp-evo-manager')}
          </Button>
        )}
      </ScreenHeader>

      {boot.site.multisite && (
        <div className="wpem-notice">
          {caps.manage_network_users
            ? __('On a multisite network, users cannot be deleted here. To remove a user from this site, use the standard Users screen.', 'wp-evo-manager')
            : __('On a multisite network, only users you can edit are listed here. To change the role of this site’s users or remove them from the site, use the standard Users screen.', 'wp-evo-manager')}{' '}
          <a href={classicHref(`${boot.site.admin}users.php`, __('Users', 'wp-evo-manager'))}>{__('Open the standard Users screen', 'wp-evo-manager')}</a>
        </div>
      )}

      <div className="wpem-toolbar">
        <Select value={role} onChange={(v) => { setRole(v); setPage(1); }} options={roleOptions} aria-label={__('Filter by role', 'wp-evo-manager')} />
        <input type="search" className="wpem-input" placeholder={__('Search by username or email', 'wp-evo-manager')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={__('Search users', 'wp-evo-manager')} />
      </div>

      <div className="wpem-panel">
        {list.error ? (
          <div className="wpem-notice wpem-notice--error">{list.error}</div>
        ) : !data ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <EmptyState icon="admin-users">{__('No users found.', 'wp-evo-manager')}</EmptyState>
        ) : (
          <table className="wpem-table">
            <thead>
              <tr>
                <th>{__('Username', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('Name', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('Email address', 'wp-evo-manager')}</th>
                <th>{__('Role', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('Registered', 'wp-evo-manager')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id} {...rowLinkProps(app, href(`user/${u.id}`))}>
                  <td>
                    <div className="wpem-user-cell">
                      {u.avatar_urls && <img src={u.avatar_urls['48'] || u.avatar_urls['24']} alt="" className="wpem-avatar" />}
                      <div>
                        <a href={href(`user/${u.id}`)}>
                          <strong>{u.username}</strong>
                        </a>
                        {u.id === boot.user.id && <span className="wpem-muted">{__('(you)', 'wp-evo-manager')}</span>}
                        <div className="wpem-row-actions">
                          <a href={href(`user/${u.id}`)}>{__('Edit', 'wp-evo-manager')}</a>
                          <a href={u.link} target="_blank" rel="noreferrer">
                            {__('Author page', 'wp-evo-manager')}
                          </a>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="wpem-hide-sm">{u.name}</td>
                  <td className="wpem-hide-sm">
                    <a href={`mailto:${u.email}`}>{u.email}</a>
                  </td>
                  <td>{(u.roles || []).map(roleLabel).join(LIST_SEP) || <span className="wpem-muted">{__('None', 'wp-evo-manager')}</span>}</td>
                  <td className="wpem-hide-sm">{formatDate(u.registered_date, false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && <Pagination page={page} pages={data.pages} total={data.total} onChange={setPage} />}
      {data && list.loading && (
        <p className="wpem-muted">
          <Icon name="update" /> {__('Updating…', 'wp-evo-manager')}
        </p>
      )}
    </div>
  );
}
