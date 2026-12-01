/**
 * ユーザー一覧。コア REST /wp/v2/users を使う。
 */
import { apiList, qs, boot, formatDate } from '../lib/api';
import { useList, useDebounced } from '../lib/hooks';
import { useApp, href, rowLinkProps } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Select, Pagination, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;

export function roleLabel(slug) {
  return (boot.roles && boot.roles[slug]) || slug;
}

export default function Users({ query = {} }) {
  const app = useApp();
  const caps = boot.user.caps;
  const [search, setSearch] = useState(query.search || '');
  // 検索は入力が止まってから（lib/hooks.js）
  const term = useDebounced(search.trim());
  const [role, setRole] = useState(query.role || '');
  const [page, setPage] = useState(1);
  // 検索の言葉が変わったら 1 ページ目から
  useEffect(() => setPage(1), [term]);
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
        <ScreenHeader title="ユーザー" icon="admin-users" />
        <div className="wpem-notice wpem-notice--warning">ユーザー一覧を表示する権限がありません。</div>
        <p>
          <a href={href(`user/${boot.user.id}`)}>自分のプロフィールを編集する</a>
        </p>
      </div>
    );
  }

  const roleOptions = [{ value: '', label: 'すべての権限グループ' }, ...Object.keys(boot.roles || {}).map((k) => ({ value: k, label: boot.roles[k] }))];

  return (
    <div className="wpem-screen">
      <ScreenHeader title="ユーザー" icon="admin-users" sub={data ? `${data.total} 人` : ''}>
        {caps.create_users && (
          <Button variant="primary" icon="plus-alt2" onClick={() => app.navigate(href('user/new'))}>
            新規ユーザー
          </Button>
        )}
      </ScreenHeader>

      <div className="wpem-toolbar">
        <Select value={role} onChange={(v) => { setRole(v); setPage(1); }} options={roleOptions} aria-label="権限グループで絞り込み" />
        <input type="search" className="wpem-input" placeholder="ユーザー名・メールアドレスで検索" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="ユーザーを検索" />
      </div>

      <div className="wpem-panel">
        {list.error ? (
          <div className="wpem-notice wpem-notice--error">{list.error}</div>
        ) : !data ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <EmptyState icon="admin-users">該当するユーザーはいません。</EmptyState>
        ) : (
          <table className="wpem-table">
            <thead>
              <tr>
                <th>ユーザー名</th>
                <th className="wpem-hide-sm">名前</th>
                <th className="wpem-hide-sm">メールアドレス</th>
                <th>権限グループ</th>
                <th className="wpem-hide-sm">登録日</th>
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
                        {u.id === boot.user.id && <span className="wpem-muted">（あなた）</span>}
                        <div className="wpem-row-actions">
                          <a href={href(`user/${u.id}`)}>編集</a>
                          <a href={u.link} target="_blank" rel="noreferrer">
                            投稿者ページ
                          </a>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="wpem-hide-sm">{u.name}</td>
                  <td className="wpem-hide-sm">
                    <a href={`mailto:${u.email}`}>{u.email}</a>
                  </td>
                  <td>{(u.roles || []).map(roleLabel).join('、') || <span className="wpem-muted">なし</span>}</td>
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
          <Icon name="update" /> 更新中…
        </p>
      )}
    </div>
  );
}
