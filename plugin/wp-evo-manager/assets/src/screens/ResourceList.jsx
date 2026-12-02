/**
 * コンテンツの一覧（投稿タイプ別。parent 指定時は子ページの一覧＝MODX の「子リソースの一覧」）。
 * 状態での絞り込み・検索・ページ送り・一括操作（公開／下書き／ゴミ箱／復元）。
 * ほかのユーザーが編集中の行には、タイトルの横に鍵の印（標準の一覧の印にあたる。lib/edit-lock.js の useLockMarks）。
 */
import { api, apiList, boot, postType, typePath, qs, errorMessage, rendered, formatDate, decodeEntities, STATUS_LABELS, LIST_STATUSES } from '../lib/api';
import { useApp, href, rowLinkProps } from '../lib/app-context';
import { trashManyWithUndo, setStatusManyWithUndo, apiUntrash, apiDeletePermanently, runEach, reasons } from '../lib/content-actions';
import { useHashQuery, useLoad } from '../lib/hooks';
import { useLockMarks } from '../lib/edit-lock';
import { Button, Icon, ScreenHeader, Pagination, Spinner, EmptyState, StatusBadge, useStickyHeight } from '../components/ui';

const { useState, useEffect } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

const FILTERS = [{ id: 'any', label: __('All', 'wp-evo-manager') }, ...LIST_STATUSES.map((id) => ({ id, label: STATUS_LABELS[id] }))];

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

  // ページ・状態・検索・並べ替えを URL に残す（編集画面から戻ったときに同じ一覧を表示するため。lib/hooks.js）
  useHashQuery(`list/${type}`, {
    parent,
    status: status !== 'any' ? status : '',
    s: search,
    orderby: isDefaultSort ? '' : sort.orderby,
    order: isDefaultSort ? '' : sort.order,
    page: page > 1 ? page : '',
  });

  /** 列名のクリック: 同じ列なら向きを反転、別の列ならその列の既定の向き（日付は新しい順） */
  const sortBy = (orderby) => {
    setSort((s) => (s.orderby === orderby ? { orderby, order: s.order === 'asc' ? 'desc' : 'asc' } : { orderby, order: SORTABLE[orderby] }));
    setPage(1);
  };
  // 見出しのセル（部品にすると描画のたびに作り直され、クリック後にフォーカスが外れるため関数で描く）
  const sortHeader = (orderby, label, className = '') => {
    const active = sort.orderby === orderby;
    /* translators: %s: column name */
    const sortTitle = sprintf(__('Sort by %s', 'wp-evo-manager'), label);
    return (
      <th className={`wpem-sortable ${active ? 'is-sorted' : ''} ${className}`} aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => sortBy(orderby)} title={sortTitle}>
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
      setParentTitle(__('Root', 'wp-evo-manager'));
      return;
    }
    api(qs(`${typePath(type)}/${parent}`, { context: 'edit', _fields: 'id,title' }))
      .then((p) => setParentTitle(rendered(p.title) || __('(no title)', 'wp-evo-manager')))
      .catch(() => setParentTitle(`ID ${parent}`));
  }, [type, parent]);

  // 前の条件の応答が後から届いて上書きしないよう、条件が変わったら古い応答は捨てる（useLoad の alive）
  useLoad((alive) => {
    if (!t) return;
    setData(null);
    setError(null);
    // 条件が変わったら、前の条件で選んだ項目はすぐに外す（取得が終わる前に一括操作を押しても、別のタブの項目に効かないように）
    setSelected([]);
    const params = {
      // 編集用（context=edit）の取得では、編集できない投稿は結果から除かれる。
      // 他人の投稿を編集できないユーザー（投稿者・寄稿者）は閲覧用で取得し、一覧には全件を出す
      context: t.caps.edit_others ? 'edit' : 'view',
      per_page: 20,
      page,
      search,
      // 「すべて」はゴミ箱以外
      status: status === 'any' ? LIST_STATUSES.filter((x) => x !== 'trash').join(',') : status,
      _embed: 'author,wp:term',
      orderby: sort.orderby,
      order: sort.order,
    };
    if (parent !== undefined) params.parent = parent;
    apiList(qs(typePath(type), params))
      .then((r) => {
        if (!alive()) return;
        setData(r);
        setSelected([]);
      })
      .catch((e) => alive() && setError(errorMessage(e)));
  }, [type, parent, status, search, page, reload, sort]);

  // 表示中の行のうち、ほかのユーザーが編集中のもの（ゴミ箱の中はだれも編集できないので確かめない）
  const locks = useLockMarks(data && status !== 'trash' ? data.items.map((p) => p.id) : []);

  if (!t) return <EmptyState icon="warning">{__('This post type cannot be displayed.', 'wp-evo-manager')}</EmptyState>;

  const bulk = async (action) => {
    if (!selected.length) return;
    const targets = selected.map((id) => {
      const p = (data ? data.items : []).find((x) => x.id === id) || {};
      return { id, type, parent: p.parent || 0, title: rendered(p.title), status: p.status };
    });
    const reloadList = () => setReload((n) => n + 1);
    // ゴミ箱と、公開・下書きへは、ツリーの一括操作と同じく「元に戻す」付き（lib/content-actions.js）
    if (action === 'trash' || action === 'publish' || action === 'draft') {
      setBusy(true);
      const done =
        action === 'trash' ? await trashManyWithUndo(app, targets, { onRestored: reloadList }) : await setStatusManyWithUndo(app, targets, action, { onChanged: reloadList });
      setBusy(false);
      // 確認でキャンセルしたとき・変えるものがなかったとき（0 件）は読み込み直さない（読み込み直すと選択が外れる）。
      // 公開・下書きへは、変えたあとと元に戻したあとに onChanged で読み込み直している
      if (done && action === 'trash') reloadList();
      return;
    }
    if (action === 'delete') {
      const confirmed = await app.confirm({
        title: __('Delete permanently', 'wp-evo-manager'),
        /* translators: %d: number of items */
        message: sprintf(_n('%d item will be permanently deleted. This cannot be undone.', '%d items will be permanently deleted. This cannot be undone.', selected.length, 'wp-evo-manager'), selected.length),
        danger: true,
        okLabel: __('Delete', 'wp-evo-manager'),
      });
      if (!confirmed) return;
    }
    setBusy(true);
    // ゴミ箱からの復元・完全な削除（「元に戻す」はない）
    const { done, failed } = await runEach(targets, (item) => (action === 'untrash' ? apiUntrash(item) : apiDeletePermanently(item)));
    setBusy(false);
    /* translators: %d: number of items */
    if (done.length) app.toast(sprintf(_n('%d item processed.', '%d items processed.', done.length, 'wp-evo-manager'), done.length), 'success');
    if (failed.length) app.toast(reasons(failed), 'error');
    app.refreshTree({ type });
    reloadList();
  };

  const items = data ? data.items : [];
  // 一括操作の対象にできるのは編集できる投稿だけ
  const selectable = items.filter((p) => t.caps.edit_others || p.author === boot.user.id).map((p) => p.id);
  const allChecked = selectable.length > 0 && selected.length === selectable.length;
  const title =
    parent !== undefined
      ? /* translators: %s: parent page title */
        sprintf(__('Child pages of %s', 'wp-evo-manager'), parentTitle)
      : /* translators: %s: post type label */
        sprintf(__('%s list', 'wp-evo-manager'), t.label);
  const resetSortTitle = defaultSort.orderby === 'menu_order' ? __('Reset to the default (menu order)', 'wp-evo-manager') : __('Reset to the default (newest first)', 'wp-evo-manager');

  return (
    <div className="wpem-screen">
      <ScreenHeader title={title} icon={t.icon} sub={parent !== undefined ? t.label : ''}>
        {t.caps.create && (
          <Button variant="primary" icon="plus-alt2" onClick={() => app.navigate(href(`new/${type}`, parent ? { parent } : undefined))}>
            {__('Create new', 'wp-evo-manager')}
          </Button>
        )}
        {parent !== undefined && parent > 0 && (
          <Button icon="edit" onClick={() => app.navigate(href(`resource/${parent}`))}>
            {__('Edit parent', 'wp-evo-manager')}
          </Button>
        )}
        {parent !== undefined && (
          <Button icon="list-view" onClick={() => app.navigate(href(`list/${type}`))}>
            {__('Show all', 'wp-evo-manager')}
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
            title={resetSortTitle}
            onClick={() => {
              setSort(defaultSort);
              setPage(1);
            }}
          >
            {__('Reset order', 'wp-evo-manager')}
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
          <input type="search" className="wpem-input" placeholder={__('Search', 'wp-evo-manager')} value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label={__('Search', 'wp-evo-manager')} />
          <Button type="submit" icon="search" aria-label={__('Search', 'wp-evo-manager')} />
        </form>
      </div>

      {selected.length > 0 && (
        <SelectionDock>
          <span>{sprintf(/* translators: %d: number of selected items */ _n('%d item selected', '%d items selected', selected.length, 'wp-evo-manager'), selected.length)}</span>
          {status === 'trash' ? (
            <>
              <Button icon="undo" onClick={() => bulk('untrash')} busy={busy}>
                {__('Restore', 'wp-evo-manager')}
              </Button>
              <Button icon="dismiss" variant="danger" onClick={() => bulk('delete')} busy={busy}>
                {__('Delete permanently', 'wp-evo-manager')}
              </Button>
            </>
          ) : (
            <>
              {t.caps.publish && (
                <Button icon="visibility" onClick={() => bulk('publish')} busy={busy}>
                  {_x('Publish', 'bulk action', 'wp-evo-manager')}
                </Button>
              )}
              <Button icon="hidden" onClick={() => bulk('draft')} busy={busy}>
                {__('Move to draft', 'wp-evo-manager')}
              </Button>
              <Button icon="trash" variant="danger" onClick={() => bulk('trash')} busy={busy}>
                {_x('Move to trash', 'bulk action', 'wp-evo-manager')}
              </Button>
            </>
          )}
          <button type="button" className="wpem-link-btn" onClick={() => setSelected([])}>
            {__('Clear selection', 'wp-evo-manager')}
          </button>
        </SelectionDock>
      )}

      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
      {!data && !error && <Spinner />}
      {data && items.length === 0 && <EmptyState icon="media-default">{sprintf(/* translators: %s: post type label */ __('There are no %s yet.', 'wp-evo-manager'), t.label)}</EmptyState>}
      {data && items.length > 0 && (
        <div className="wpem-panel wpem-panel--flush">
          <table className="wpem-table">
            <thead>
              <tr>
                <th className="wpem-col-check">
                  <input type="checkbox" checked={allChecked} disabled={!selectable.length} onChange={(e) => setSelected(e.target.checked ? selectable : [])} aria-label={__('Select all', 'wp-evo-manager')} />
                </th>
                {sortHeader('id', 'ID', 'wpem-col-id wpem-hide-sm')}
                {sortHeader('title', __('Title', 'wp-evo-manager'))}
                <th>{__('Status', 'wp-evo-manager')}</th>
                {t.hierarchical && sortHeader('menu_order', __('Order', 'wp-evo-manager'), 'wpem-col-num wpem-hide-sm')}
                {sortHeader('author', __('Author', 'wp-evo-manager'), 'wpem-hide-sm')}
                {t.taxonomies.length > 0 && <th className="wpem-hide-sm">{__('Terms', 'wp-evo-manager')}</th>}
                {sortHeader('date', __('Date', 'wp-evo-manager'))}
              </tr>
            </thead>
            <tbody>
              {items.map((p) => {
                const author = p._embedded && p._embedded.author && p._embedded.author[0];
                const terms = p._embedded && p._embedded['wp:term'] ? p._embedded['wp:term'].flat().map((x) => decodeEntities(x.name)) : [];
                const name = rendered(p.title) || __('(no title)', 'wp-evo-manager');
                // 他人の投稿を編集できないユーザーでは、自分の投稿だけを編集画面へのリンクにする
                const canEdit = t.caps.edit_others || p.author === boot.user.id;
                const toggleSelect = () => setSelected(selected.includes(p.id) ? selected.filter((x) => x !== p.id) : [...selected, p.id]);
                /* translators: %s: content title */
                const selectLabel = sprintf(__('Select %s', 'wp-evo-manager'), name);
                /* translators: used between list items, there is a space after the comma */
                const termSeparator = __(', ', 'wp-evo-manager');
                const lockedBy = locks[p.id];
                /* translators: %s: user display name */
                const lockedText = lockedBy ? sprintf(__('%s is currently editing it.', 'wp-evo-manager'), lockedBy.name) : '';
                // 行のどこをクリック（タップ）しても編集画面を開く（チェックボックスの列は選択の切り替え）
                const row = canEdit ? rowLinkProps(app, href(`resource/${p.id}`), { onCheckCell: toggleSelect }) : { className: '' };
                return (
                  <tr key={p.id} {...row} className={`${row.className} ${selected.includes(p.id) ? 'is-selected' : ''}`}>
                    <td className="wpem-col-check">
                      {canEdit && (
                        <input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))} aria-label={selectLabel} />
                      )}
                    </td>
                    <td className="wpem-col-id wpem-hide-sm">{p.id}</td>
                    <td>
                      {canEdit ? (
                        <a className={`wpem-title-link is-${p.status}`} href={href(`resource/${p.id}`)}>
                          {name}
                        </a>
                      ) : (
                        <span className={`wpem-title-link is-${p.status}`} title={__('You do not have permission to edit this.', 'wp-evo-manager')}>
                          {name}
                        </span>
                      )}
                      {lockedBy && <span className="dashicons dashicons-lock wpem-icon wpem-lock-mark" role="img" aria-label={lockedText} title={lockedText} />}
                      {boot.site.frontPage === p.id && <span className="wpem-badge wpem-badge--info">{__('Front page', 'wp-evo-manager')}</span>}
                      {p.sticky && <span className="wpem-badge wpem-badge--info">{_x('Sticky', 'list badge', 'wp-evo-manager')}</span>}
                      <div className="wpem-row-actions">
                        {canEdit && <a href={href(`resource/${p.id}`)}>{__('Edit', 'wp-evo-manager')}</a>}
                        {t.hierarchical && <a href={href(`list/${type}`, { parent: p.id })}>{__('Child pages', 'wp-evo-manager')}</a>}
                        <a href={p.link} target="_blank" rel="noreferrer">
                          {__('View', 'wp-evo-manager')}
                        </a>
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                      {p.password && <Icon name="lock" title={__('Password protected', 'wp-evo-manager')} />}
                    </td>
                    {t.hierarchical && <td className="wpem-col-num wpem-hide-sm">{p.menu_order}</td>}
                    <td className="wpem-hide-sm">{author ? author.name : ''}</td>
                    {t.taxonomies.length > 0 && <td className="wpem-muted wpem-hide-sm">{terms.join(termSeparator)}</td>}
                    <td className="wpem-muted">
                      {formatDate(p.date)}
                      <small className="wpem-date-sub wpem-hide-sm">{sprintf(/* translators: %s: last modified date */ __('Updated %s', 'wp-evo-manager'), formatDate(p.modified))}</small>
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
