/**
 * リソース一覧（投稿タイプ別。parent 指定時は MODX の「子リソースの一覧」）。
 * 状態での絞り込み・検索・ページ送り・一括操作（公開／下書き／ゴミ箱／復元）。
 */
import { api, apiList, boot, postType, typePath, qs, errorMessage, rendered, formatDate, decodeEntities } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Button, Icon, ScreenHeader, Pagination, Spinner, EmptyState, StatusBadge, useStickyHeight } from '../components/ui';

const { useState, useEffect } = window.wp.element;

const FILTERS = [
  { id: 'any', label: 'すべて' },
  { id: 'publish', label: '公開' },
  { id: 'future', label: '予約' },
  { id: 'draft', label: '下書き' },
  { id: 'pending', label: 'レビュー待ち' },
  { id: 'private', label: '非公開' },
  { id: 'trash', label: 'ゴミ箱' },
];

// 一括操作の帯。見出しの帯の下に固定し、その高さを表の見出し行の位置に使う
function SelectionDock({ children }) {
  const ref = useStickyHeight('--wpem-dock-h');
  return (
    <div className="wpem-selection-dock" ref={ref}>
      {children}
    </div>
  );
}

/**
 * 列名のクリックで並べ替えられる項目（REST API の orderby）と、最初にクリックしたときの向き。
 * 日付は新しい順から（MODX 1.3 の一覧にならう）。状態・分類は REST API が並べ替えに対応しないので対象外。
 */
const SORTABLE = { id: 'asc', title: 'asc', menu_order: 'asc', author: 'asc', date: 'desc' };

export default function ResourceList({ type, parent, query }) {
  const app = useApp();
  const t = postType(type);
  const [status, setStatus] = useState(query.status || 'any');
  const [search, setSearch] = useState(query.s || '');
  const [searchInput, setSearchInput] = useState(query.s || '');
  const [page, setPage] = useState(Math.max(1, parseInt(query.page || '1', 10) || 1));
  // 並べ替え（列名のクリック）。既定は、親を指定した階層型は並び順、それ以外は日付の新しい順
  const defaultSort = t && t.hierarchical && parent !== undefined ? { orderby: 'menu_order', order: 'asc' } : { orderby: 'date', order: 'desc' };
  const [sort, setSort] = useState(() =>
    SORTABLE[query.orderby] ? { orderby: query.orderby, order: query.order === 'asc' || query.order === 'desc' ? query.order : SORTABLE[query.orderby] } : defaultSort
  );
  const isDefaultSort = sort.orderby === defaultSort.orderby && sort.order === defaultSort.order;

  // ページ・状態・検索・並べ替えを URL に残す（編集画面から戻ったときに同じ一覧を表示するため）。
  // 画面の切り替えは起こさないよう、履歴の置き換えだけを行う。
  useEffect(() => {
    const q = {
      parent,
      status: status !== 'any' ? status : '',
      s: search,
      orderby: isDefaultSort ? '' : sort.orderby,
      order: isDefaultSort ? '' : sort.order,
      page: page > 1 ? page : '',
    };
    const next = href(`list/${type}`, q);
    if (window.location.hash !== next) window.history.replaceState(null, '', next);
  }, [type, parent, status, search, page, sort]);

  /** 列名のクリック: 同じ列なら向きを反転、別の列ならその列の既定の向き（日付は新しい順） */
  const sortBy = (orderby) => {
    setSort((s) => (s.orderby === orderby ? { orderby, order: s.order === 'asc' ? 'desc' : 'asc' } : { orderby, order: SORTABLE[orderby] }));
    setPage(1);
  };
  // 見出しのセル（部品にすると描画のたびに作り直され、クリック後にフォーカスが外れるため関数で描く）
  const sortHeader = (orderby, label, className = '') => {
    const active = sort.orderby === orderby;
    return (
      <th className={`wpem-sortable ${active ? 'is-sorted' : ''} ${className}`} aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => sortBy(orderby)} title={`${label}で並べ替え`}>
          <span>{label}</span>
          {/* 山形（∨）はアコーディオンの開閉に見えるため、軸の付いた矢印（↑↓）で並べ替えの向きを示す */}
          <Icon name={active ? (sort.order === 'asc' ? 'arrow-up-alt' : 'arrow-down-alt') : 'sort'} className="wpem-sortable__icon" />
        </button>
      </th>
    );
  };
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState([]);
  const [parentTitle, setParentTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!t || parent === undefined) return;
    if (!parent) {
      setParentTitle('ルート');
      return;
    }
    api(qs(`${typePath(type)}/${parent}`, { context: 'edit', _fields: 'id,title' }))
      .then((p) => setParentTitle(rendered(p.title) || '(無題)'))
      .catch(() => setParentTitle(`ID ${parent}`));
  }, [type, parent]);

  useEffect(() => {
    if (!t) return;
    setData(null);
    const params = {
      context: 'edit',
      per_page: 20,
      page,
      search,
      status: status === 'any' ? 'publish,future,draft,pending,private' : status,
      _embed: 'author,wp:term',
      orderby: sort.orderby,
      order: sort.order,
    };
    if (parent !== undefined) params.parent = parent;
    apiList(qs(typePath(type), params))
      .then((r) => {
        setData(r);
        setSelected([]);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [type, parent, status, search, page, reload, sort]);

  if (!t) return <EmptyState icon="warning">この投稿タイプは表示できません。</EmptyState>;

  const bulk = async (action) => {
    if (!selected.length) return;
    if (action === 'delete' && !(await app.confirm({ title: '完全に削除', message: `${selected.length} 件を完全に削除します。取り消せません。`, danger: true, okLabel: '削除' }))) return;
    if (action === 'trash' && !(await app.confirm({ title: 'ゴミ箱へ移動', message: `${selected.length} 件をゴミ箱へ移動しますか？`, danger: true, okLabel: 'ゴミ箱へ移動' }))) return;
    setBusy(true);
    let ok = 0;
    const errors = [];
    for (const id of selected) {
      const path = `${typePath(type)}/${id}`;
      try {
        // eslint-disable-next-line no-await-in-loop
        if (action === 'publish' || action === 'draft') await api({ path, method: 'POST', data: { status: action } });
        // eslint-disable-next-line no-await-in-loop
        else if (action === 'trash') await api({ path, method: 'DELETE' });
        // eslint-disable-next-line no-await-in-loop
        else if (action === 'untrash') await api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id } });
        // eslint-disable-next-line no-await-in-loop
        else if (action === 'delete') await api({ path: qs(path, { force: true }), method: 'DELETE' });
        ok++;
      } catch (e) {
        errors.push(`ID ${id}: ${errorMessage(e)}`);
      }
    }
    setBusy(false);
    if (ok) app.toast(`${ok} 件を処理しました。`, 'success');
    if (errors.length) app.toast(errors.join(' / '), 'error');
    app.refreshTree({ type });
    setReload((n) => n + 1);
  };

  const items = data ? data.items : [];
  const allChecked = items.length > 0 && selected.length === items.length;
  const title = parent !== undefined ? `${parentTitle} の子ページ` : `${t.label} 一覧`;

  return (
    <div className="wpem-screen">
      <ScreenHeader title={title} icon={t.icon} sub={parent !== undefined ? t.label : ''}>
        {t.caps.create && (
          <Button variant="primary" icon="plus-alt2" onClick={() => app.navigate(href(`new/${type}`, parent ? { parent } : undefined))}>
            新規作成
          </Button>
        )}
        {parent !== undefined && parent > 0 && (
          <Button icon="edit" onClick={() => app.navigate(href(`resource/${parent}`))}>
            親を編集
          </Button>
        )}
        {parent !== undefined && (
          <Button icon="list-view" onClick={() => app.navigate(href(`list/${type}`))}>
            すべて表示
          </Button>
        )}
      </ScreenHeader>

      <div className="wpem-toolbar">
        <div className="wpem-filter-tabs">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`wpem-filter ${status === f.id ? 'is-active' : ''}`}
              onClick={() => {
                setStatus(f.id);
                setPage(1);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        {!isDefaultSort && (
          <Button
            variant="ghost"
            icon="undo"
            className="wpem-sort-reset"
            title={`初期状態（${defaultSort.orderby === 'menu_order' ? '並び順' : '日付の新しい順'}）に戻す`}
            onClick={() => {
              setSort(defaultSort);
              setPage(1);
            }}
          >
            並び順を戻す
          </Button>
        )}
        <form
          className="wpem-search"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(searchInput);
            setPage(1);
          }}
        >
          <input type="search" className="wpem-input" placeholder="検索" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label="検索" />
          <Button type="submit" icon="search" aria-label="検索" />
        </form>
      </div>

      {selected.length > 0 && (
        <SelectionDock>
          <span>{selected.length} 件を選択中</span>
          {status === 'trash' ? (
            <>
              <Button icon="undo" onClick={() => bulk('untrash')} busy={busy}>
                復元
              </Button>
              <Button icon="dismiss" variant="danger" onClick={() => bulk('delete')} busy={busy}>
                完全に削除
              </Button>
            </>
          ) : (
            <>
              {t.caps.publish && (
                <Button icon="visibility" onClick={() => bulk('publish')} busy={busy}>
                  公開
                </Button>
              )}
              <Button icon="hidden" onClick={() => bulk('draft')} busy={busy}>
                下書きへ
              </Button>
              <Button icon="trash" variant="danger" onClick={() => bulk('trash')} busy={busy}>
                ゴミ箱へ
              </Button>
            </>
          )}
          <button type="button" className="wpem-link-btn" onClick={() => setSelected([])}>
            選択解除
          </button>
        </SelectionDock>
      )}

      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
      {!data && !error && <Spinner />}
      {data && items.length === 0 && <EmptyState icon="media-default">{t.label}はまだありません。</EmptyState>}
      {data && items.length > 0 && (
        <div className="wpem-panel wpem-panel--flush">
          <table className="wpem-table">
            <thead>
              <tr>
                <th className="wpem-col-check">
                  <input type="checkbox" checked={allChecked} onChange={(e) => setSelected(e.target.checked ? items.map((i) => i.id) : [])} aria-label="すべて選択" />
                </th>
                {sortHeader('id', 'ID', 'wpem-col-id wpem-hide-sm')}
                {sortHeader('title', 'タイトル')}
                <th>状態</th>
                {t.hierarchical && sortHeader('menu_order', '並び順', 'wpem-col-num wpem-hide-sm')}
                {sortHeader('author', '作成者', 'wpem-hide-sm')}
                {t.taxonomies.length > 0 && <th className="wpem-hide-sm">分類</th>}
                {sortHeader('date', '日付')}
              </tr>
            </thead>
            <tbody>
              {items.map((p) => {
                const author = p._embedded && p._embedded.author && p._embedded.author[0];
                const terms = p._embedded && p._embedded['wp:term'] ? p._embedded['wp:term'].flat().map((x) => decodeEntities(x.name)) : [];
                const name = rendered(p.title) || '(無題)';
                const toggleSelect = () => setSelected(selected.includes(p.id) ? selected.filter((x) => x !== p.id) : [...selected, p.id]);
                // 行のどこをクリック（タップ）しても編集画面を開く。リンク・ボタン・入力欄はそれぞれの動作を優先し、
                // チェックボックスの列は選択の切り替え、文字を選択したときは開かない。Ctrl/Cmd・中クリックは新しいタブ
                const onRowClick = (e) => {
                  if (e.target.closest('a, button, input, select, textarea, label')) return;
                  if (e.target.closest('.wpem-col-check')) {
                    if (e.button === 0) toggleSelect();
                    return;
                  }
                  const sel = window.getSelection && window.getSelection();
                  if (sel && !sel.isCollapsed && String(sel).trim()) return;
                  const url = href(`resource/${p.id}`);
                  if (e.ctrlKey || e.metaKey || e.button === 1) {
                    window.open(`${window.location.pathname}${window.location.search}${url}`, '_blank', 'noopener');
                  } else if (e.button === 0) {
                    app.navigate(url);
                  }
                };
                return (
                  <tr key={p.id} className={`wpem-row-link ${selected.includes(p.id) ? 'is-selected' : ''}`} onClick={onRowClick} onAuxClick={onRowClick}>
                    <td className="wpem-col-check">
                      <input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))} aria-label={`${name} を選択`} />
                    </td>
                    <td className="wpem-col-id wpem-hide-sm">{p.id}</td>
                    <td>
                      <a className={`wpem-title-link is-${p.status}`} href={href(`resource/${p.id}`)}>
                        {name}
                      </a>
                      {boot.site.frontPage === p.id && <span className="wpem-badge wpem-badge--info">フロントページ</span>}
                      {p.sticky && <span className="wpem-badge wpem-badge--info">先頭固定</span>}
                      <div className="wpem-row-actions">
                        <a href={href(`resource/${p.id}`)}>編集</a>
                        {t.hierarchical && <a href={href(`list/${type}`, { parent: p.id })}>子ページ</a>}
                        <a href={p.link} target="_blank" rel="noreferrer">
                          表示
                        </a>
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                      {p.password && <Icon name="lock" title="パスワード保護" />}
                    </td>
                    {t.hierarchical && <td className="wpem-col-num wpem-hide-sm">{p.menu_order}</td>}
                    <td className="wpem-hide-sm">{author ? author.name : ''}</td>
                    {t.taxonomies.length > 0 && <td className="wpem-muted wpem-hide-sm">{terms.join('、')}</td>}
                    <td className="wpem-muted">
                      {formatDate(p.date)}
                      <small className="wpem-date-sub wpem-hide-sm">更新 {formatDate(p.modified)}</small>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={page} pages={data.pages} total={data.total} onChange={setPage} />}
    </div>
  );
}
