/**
 * ユーザー一覧。コア REST /wp/v2/users を使う。
 */
import { apiList, qs, boot, errorMessage, formatDate } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Select, Pagination, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;

export function roleLabel(slug) {
  return (boot.roles && boot.roles[slug]) || slug;
}

export default function Users({ query = {} }) {
  const app = useApp();
  const caps = boot.user.caps;
  const [search, setSearch] = useState(query.search || '');
  const [term, setTerm] = useState(query.search || '');
  const [role, setRole] = useState(query.role || '');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(1);
      setTerm(search.trim());
    }, 350);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let alive = true;
    setData((d) => (d ? { ...d, loading: true } : d));
    apiList(qs('/wp/v2/users', { context: 'edit', per_page: 20, page, search: term, roles: role, orderby: 'registered_date', order: 'desc' }))
      .then((r) => alive && setData(r))
      .catch((e) => alive && setData({ items: [], total: 0, pages: 1, error: errorMessage(e) }));
    return () => {
      alive = false;
    };
  }, [page, term, role]);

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
        {!data ? (
          <Spinner />
        ) : data.error ? (
          <div className="wpem-notice wpem-notice--error">{data.error}</div>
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
                <tr key={u.id} className="wpem-row-link" onClick={(e) => e.target.tagName !== 'A' && app.navigate(href(`user/${u.id}`))}>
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
                  <td>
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
      {data && data.loading && (
        <p className="wpem-muted">
          <Icon name="update" /> 更新中…
        </p>
      )}
    </div>
  );
}
