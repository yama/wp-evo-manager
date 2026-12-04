/**
 * プラグイン管理（有効化・無効化・削除・一括操作・自動更新・WordPress.org からのインストール）。
 * 一覧と有効化・削除はコア REST /wp/v2/plugins。各プラグインの「設定」などのリンクと自動更新の状態は
 * admin-ajax（includes/class-plugin-rows.php）、自動更新の切り替えは本体の admin-ajax（toggle-auto-updates）。
 */
import { api, ajax, qs, boot, errorMessage, decodeEntities } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { useList, useSearchPaging } from '../lib/hooks';
import { runEach, reasons } from '../lib/content-actions';
import { Button, ScreenHeader, Tabs, StatusBadge, EmptyState, Spinner, Notice, SelectionDock, Modal } from '../components/ui';

const { useState, useMemo, useRef, useEffect, useCallback, createInterpolateElement } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

const SELF_PREFIX = 'wp-evo-manager/';
/** 入力が止まってから検索するまでの時間（ミリ秒）。WordPress.org への問い合わせを打鍵ごとに出さないため */
const SEARCH_DELAY_MS = 500;

/**
 * フォルダに入っていないプラグインの、REST の識別子と WordPress.org のスラッグの対応。
 * 本体に入っている Hello Dolly は直下の hello.php で、REST では "hello" になる（本体の delete_plugins() も同じ読み替えをしている）
 */
const SLUG_BY_ROOT_FILE = { hello: 'hello-dolly' };

/** REST のプラグインの識別子（"akismet/akismet"・"hello"）→ WordPress.org のスラッグ */
function installedSlug(plugin) {
  if (plugin.includes('/')) return plugin.split('/')[0];
  return SLUG_BY_ROOT_FILE[plugin] || plugin;
}

/** 行の追加の情報が取れなかったとき（admin-ajax が失敗したとき）の形。リンクと自動更新の列は出さない */
const NO_ROWS = { plugins: {}, autoUpdates: false, updatesNonce: '' };

/**
 * 各プラグインのリンクと自動更新の状態（class-plugin-rows.php）。取れなくても一覧は出す（リンクは補足の情報のため）
 */
async function loadPluginRows() {
  if (!boot.pluginRows) return NO_ROWS;
  try {
    return await ajax(boot.pluginRows.url, { action: 'wpem_plugin_rows', _ajax_nonce: boot.pluginRows.nonce });
  } catch {
    return NO_ROWS;
  }
}

/** "akismet/akismet" → /wp/v2/plugins/akismet/akismet（区切りの / はそのまま） */
function pluginPath(plugin) {
  return `/wp/v2/plugins/${plugin.split('/').map(encodeURIComponent).join('/')}`;
}

/** タグを除去してテキストにする（DOMParser はスクリプトや画像の読み込みを実行しない） */
function stripTags(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  return doc.body.textContent || '';
}

export default function Plugins({ query = {} }) {
  const app = useApp();
  const caps = boot.user.caps;
  const [filter, setFilter] = useState('all');
  const [busyId, setBusyId] = useState('');
  const [selected, setSelected] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  // 「詳細を表示」で開いているプラグイン（{ name, url }）
  const [details, setDetails] = useState(null);
  const closeDetails = useCallback(() => setDetails(null), []);
  // ?slug=… で、検索の言葉を入れておける（部品 → カスタムフィールドの「ACF をインストール」から）
  const { search, setSearch, term } = useSearchPaging(/^[a-z0-9-]+$/.test(query.slug || '') ? query.slug : '', SEARCH_DELAY_MS);
  const [installingSlug, setInstallingSlug] = useState('');
  // WordPress.org の検索結果。いきなりインストールせず、候補の説明・評価・対応バージョンを見てから選んでもらう
  const found = useList(async () => (term && caps.install_plugins ? (await api(qs('/wpem/v1/plugins/search', { search: term }))).plugins : null), [term]);

  const pluginList = useList(async () => {
    const [items, rows] = await Promise.all([api({ path: '/wp/v2/plugins?context=edit' }), loadPluginRows()]);
    items.sort((a, b) => decodeEntities(a.name).localeCompare(decodeEntities(b.name)));
    return { items, rows };
  }, []);
  // 読み込めなかったときは空の一覧として扱う（エラーの知らせと「見つかりません」を出す）
  const error = pluginList.error;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 毎回新しい [] になるのは読み込みに失敗している間だけ。件数の数え直しは軽いので、useMemo で包まない
  const plugins = pluginList.data ? pluginList.data.items : error ? [] : null;
  const rows = pluginList.data ? pluginList.data.rows : NO_ROWS;
  const rowOf = (p) => rows.plugins[p.plugin] || {};

  const counts = useMemo(() => {
    const list = plugins || [];
    return { all: list.length, active: list.filter((p) => p.status !== 'inactive').length, inactive: list.filter((p) => p.status === 'inactive').length };
  }, [plugins]);

  // 入っているプラグインのフォルダ名（WordPress.org のスラッグと同じ）。検索結果の「インストール済み」は、下の一覧だけから求める
  // （インストール・削除のあとに一覧を取り直せば、検索結果も合う）
  const installedSlugs = useMemo(() => new Set((plugins || []).map((p) => installedSlug(p.plugin))), [plugins]);

  const visible = (plugins || []).filter((p) => (filter === 'all' ? true : filter === 'active' ? p.status !== 'inactive' : p.status === 'inactive'));
  // 一括操作で選べるのは、この画面で有効化・無効化できるもの（自分自身とネットワークで有効なものは除く）
  const selectable = visible.filter((p) => p.plugin.indexOf(SELF_PREFIX) !== 0 && p.status !== 'network-active').map((p) => p.plugin);
  const allChecked = selectable.length > 0 && selectable.every((id) => selected.includes(id));
  const toggleSelected = (id, on) => setSelected((cur) => (on ? [...cur, id] : cur.filter((x) => x !== id)));
  // 行の操作（有効化・無効化・削除）で一覧から消えた行は、選択からも外す（見えない行に一括操作が及ばないように）
  const selectableKey = selectable.join('\n');
  useEffect(() => {
    const ids = new Set(selectableKey.split('\n'));
    setSelected((cur) => (cur.every((id) => ids.has(id)) ? cur : cur.filter((id) => ids.has(id))));
  }, [selectableKey]);

  const setStatus = async (p, status) => {
    // 無効化は公開サイトの機能（フォーム・SEO など）も止めるため、確認してから行う
    if (status === 'inactive') {
      const ok = await app.confirm({
        title: __('Deactivate plugin', 'wp-evo-manager'),
        /* translators: %s: plugin name */
        message: sprintf(__('“%s” will be deactivated. Its features will also stop working on the public site (its settings are kept).', 'wp-evo-manager'), decodeEntities(p.name)),
        okLabel: _x('Deactivate', 'confirm button', 'wp-evo-manager'),
        danger: true,
      });
      if (!ok) return;
    }
    setBusyId(p.plugin);
    try {
      await api({ path: pluginPath(p.plugin), method: 'PUT', data: { status } });
      const name = decodeEntities(p.name);
      const done =
        status === 'active'
          ? sprintf(/* translators: %s: plugin name */ __('“%s” was activated.', 'wp-evo-manager'), name)
          : sprintf(/* translators: %s: plugin name */ __('“%s” was deactivated.', 'wp-evo-manager'), name);
      app.toast(done, 'success');
      await pluginList.reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusyId('');
    }
  };

  const remove = async (p) => {
    const ok = await app.confirm({
      title: __('Delete plugin', 'wp-evo-manager'),
      /* translators: %s: plugin name */
      message: sprintf(__('The files of “%s” will be deleted from the server. Depending on the plugin, its settings and data may also be deleted. This action cannot be undone.', 'wp-evo-manager'), decodeEntities(p.name)),
      okLabel: __('Delete', 'wp-evo-manager'),
      danger: true,
    });
    if (!ok) return;
    setBusyId(p.plugin);
    try {
      await api({ path: pluginPath(p.plugin), method: 'DELETE' });
      app.toast(__('Plugin deleted.', 'wp-evo-manager'), 'success');
      await pluginList.reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusyId('');
    }
  };

  /** 自動更新の切り替え（本体の admin-ajax。標準の画面と同じ処理と権限の確認） */
  const setAutoUpdate = (p, enable) =>
    ajax(boot.pluginRows.url, { action: 'toggle-auto-updates', _ajax_nonce: rows.updatesNonce, type: 'plugin', asset: `${p.plugin}.php`, state: enable ? 'enable' : 'disable' });

  const toggleAutoUpdate = async (p, enable) => {
    setBusyId(p.plugin);
    try {
      await setAutoUpdate(p, enable);
      const name = decodeEntities(p.name);
      const done = enable
        ? sprintf(/* translators: %s: plugin name */ __('Auto-updates were enabled for “%s”.', 'wp-evo-manager'), name)
        : sprintf(/* translators: %s: plugin name */ __('Auto-updates were disabled for “%s”.', 'wp-evo-manager'), name);
      app.toast(done, 'success');
      await pluginList.reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusyId('');
    }
  };

  /**
   * 一括操作。選んだもののうち、その操作が当てはまるもの（有効化なら無効のもの）だけに行う（標準の画面と同じ）。
   * 1 件ずつ行い、できなかったものは理由を付けて知らせる。
   */
  const bulk = async (action) => {
    const isActive = (p) => p.status !== 'inactive';
    const applies = {
      activate: (p) => !isActive(p),
      deactivate: isActive,
      delete: (p) => !isActive(p),
      'enable-auto-update': (p) => rowOf(p).autoUpdate === 'disabled',
      'disable-auto-update': (p) => rowOf(p).autoUpdate === 'enabled',
    }[action];
    const targets = (plugins || []).filter((p) => selected.includes(p.plugin) && applies(p)).map((p) => ({ p, title: decodeEntities(p.name) }));
    if (!targets.length) {
      app.toast(__('None of the selected plugins can be changed this way.', 'wp-evo-manager'), 'info');
      return;
    }
    if (action === 'deactivate' || action === 'delete') {
      const n = targets.length;
      const ok = await app.confirm(
        action === 'deactivate'
          ? {
              title: __('Deactivate plugins', 'wp-evo-manager'),
              /* translators: %d: number of plugins */
              message: sprintf(_n('%d plugin will be deactivated. Its features will also stop working on the public site (its settings are kept).', '%d plugins will be deactivated. Their features will also stop working on the public site (their settings are kept).', n, 'wp-evo-manager'), n),
              okLabel: _x('Deactivate', 'confirm button', 'wp-evo-manager'),
              danger: true,
            }
          : {
              title: __('Delete plugins', 'wp-evo-manager'),
              /* translators: %d: number of plugins */
              message: sprintf(_n('The files of %d plugin will be deleted from the server. Depending on the plugin, its settings and data may also be deleted. This action cannot be undone.', 'The files of %d plugins will be deleted from the server. Depending on the plugin, their settings and data may also be deleted. This action cannot be undone.', n, 'wp-evo-manager'), n),
              okLabel: __('Delete', 'wp-evo-manager'),
              danger: true,
            }
      );
      if (!ok) return;
    }
    const run = {
      activate: ({ p }) => api({ path: pluginPath(p.plugin), method: 'PUT', data: { status: 'active' } }),
      deactivate: ({ p }) => api({ path: pluginPath(p.plugin), method: 'PUT', data: { status: 'inactive' } }),
      delete: ({ p }) => api({ path: pluginPath(p.plugin), method: 'DELETE' }),
      'enable-auto-update': ({ p }) => setAutoUpdate(p, true),
      'disable-auto-update': ({ p }) => setAutoUpdate(p, false),
    }[action];
    setBulkBusy(true);
    const { done, failed } = await runEach(targets, run);
    setBulkBusy(false);
    /* translators: %d: number of plugins */
    if (done.length) app.toast(sprintf(_n('%d plugin processed.', '%d plugins processed.', done.length, 'wp-evo-manager'), done.length), 'success');
    if (failed.length) app.toast(reasons(failed), 'error');
    setSelected([]);
    await pluginList.reload();
  };

  const install = async (item) => {
    setInstallingSlug(item.slug);
    try {
      const r = await api({ path: '/wp/v2/plugins', method: 'POST', data: { slug: item.slug, status: 'inactive' } });
      /* translators: %s: plugin name */
      app.toast(sprintf(__('“%s” was installed (it is currently inactive).', 'wp-evo-manager'), decodeEntities(r.name)), 'success');
      await pluginList.reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setInstallingSlug('');
    }
  };

  if (!caps.activate_plugins) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title={__('Plugins', 'wp-evo-manager')} icon="admin-plugins" />
        <Notice type="warning">{__('You do not have permission to manage plugins.', 'wp-evo-manager')}</Notice>
      </div>
    );
  }

  /* translators: %d: number of active plugins */
  const sub = plugins ? sprintf(_n('%d active', '%d active', counts.active, 'wp-evo-manager'), counts.active) : '';

  return (
    <div className="wpem-screen">
      <ScreenHeader title={__('Plugins', 'wp-evo-manager')} icon="admin-plugins" sub={sub}>
      </ScreenHeader>

      {caps.install_plugins && (
        <div className="wpem-plugin-install">
          <div className="wpem-toolbar">
            <label htmlFor="wpem-plugin-search" className="wpem-muted">
              {__('Install from WordPress.org', 'wp-evo-manager')}
            </label>
            <input
              id="wpem-plugin-search"
              type="search"
              className="wpem-input"
              placeholder={__('Search plugins (e.g. classic editor)', 'wp-evo-manager')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {term && found.loading && <Spinner label={__('Searching…', 'wp-evo-manager')} />}
          {term && found.error && <Notice type="error">{found.error}</Notice>}
          {/* 取り直している間と失敗したときは、前の言葉の候補を出さない（いまの言葉の結果と取り違えてインストールしないため） */}
          {term && !found.loading && !found.error && found.data && (
            <PluginSearchResults items={found.data} installedSlugs={installedSlugs} installingSlug={installingSlug} onInstall={install} />
          )}
        </div>
      )}

      <Tabs
        tabs={[
          { id: 'all', label: __('All', 'wp-evo-manager'), badge: counts.all },
          { id: 'active', label: __('Active', 'wp-evo-manager'), badge: counts.active },
          { id: 'inactive', label: __('Inactive', 'wp-evo-manager'), badge: counts.inactive },
        ]}
        active={filter}
        onChange={(id) => {
          // 見えなくなった行を選んだまま操作しないよう、絞り込みを変えたら選択を外す
          setSelected([]);
          setFilter(id);
        }}
      />

      {error && <Notice type="error">{error}</Notice>}

      <div className="wpem-panel">
        {!plugins ? (
          <Spinner />
        ) : visible.length === 0 ? (
          <EmptyState icon="admin-plugins">{__('No plugins found.', 'wp-evo-manager')}</EmptyState>
        ) : (
          <table className="wpem-table wpem-plugins-table">
            <thead>
              <tr>
                <th className="wpem-col-check">
                  <input type="checkbox" checked={allChecked} disabled={!selectable.length} onChange={(e) => setSelected(e.target.checked ? selectable : [])} aria-label={__('Select all', 'wp-evo-manager')} />
                </th>
                <th>{__('Plugin', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('Description', 'wp-evo-manager')}</th>
                <th>{__('Status', 'wp-evo-manager')}</th>
                {rows.autoUpdates && <th className="wpem-hide-sm">{__('Auto-updates', 'wp-evo-manager')}</th>}
                <th>{__('Actions', 'wp-evo-manager')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const isSelf = p.plugin.indexOf(SELF_PREFIX) === 0;
                const active = p.status !== 'inactive';
                const busy = busyId === p.plugin;
                const row = rowOf(p);
                const name = decodeEntities(p.name);
                return (
                  <tr key={p.plugin} className={`${active ? 'is-active' : 'is-inactive'} ${selected.includes(p.plugin) ? 'is-selected' : ''}`} data-plugin={p.plugin}>
                    <td className="wpem-col-check">
                      {selectable.includes(p.plugin) && (
                        <input
                          type="checkbox"
                          checked={selected.includes(p.plugin)}
                          onChange={(e) => toggleSelected(p.plugin, e.target.checked)}
                          /* translators: %s: plugin name */
                          aria-label={sprintf(__('Select %s', 'wp-evo-manager'), name)}
                        />
                      )}
                    </td>
                    <td className="wpem-plugin-name">
                      <strong>{name}</strong>
                      <PluginLinks className="wpem-plugin-links" links={row.actions} />
                      <PluginMeta plugin={p} row={row} onDetails={() => setDetails({ name, url: row.details })} />
                    </td>
                    <td className="wpem-plugin-desc wpem-hide-sm">{stripTags(p.description && (p.description.raw || p.description.rendered))}</td>
                    <td>
                      <StatusBadge status={p.status === 'network-active' ? 'active' : p.status} />
                    </td>
                    {rows.autoUpdates && (
                      <td className="wpem-plugin-auto-update wpem-hide-sm">
                        {/* 本体の切り替えはオプションを読んで書き戻すので、続けて送ると先の変更が消えることがある。処理中はどの行も押せなくする */}
                        <AutoUpdateCell state={row.autoUpdate} busy={!!busyId || bulkBusy} onToggle={(enable) => toggleAutoUpdate(p, enable)} />
                      </td>
                    )}
                    <td className="wpem-plugin-actions">
                      {isSelf ? (
                        <span className="wpem-muted">
                          {createInterpolateElement(__('To stop using this plugin, go to <a>Evo Manager settings</a>.', 'wp-evo-manager'), { a: <a href={href('settings/manager')} /> })}
                        </span>
                      ) : p.status === 'network-active' ? (
                        <span className="wpem-muted">{__('Network active', 'wp-evo-manager')}</span>
                      ) : (
                        <>
                          {active ? (
                            <Button icon="dismiss" busy={busy} onClick={() => setStatus(p, 'inactive')}>
                              {__('Deactivate', 'wp-evo-manager')}
                            </Button>
                          ) : (
                            <Button variant="primary" icon="yes" busy={busy} onClick={() => setStatus(p, 'active')}>
                              {__('Activate', 'wp-evo-manager')}
                            </Button>
                          )}
                          {!active && caps.delete_plugins && (
                            <Button variant="danger" icon="trash" busy={busy} onClick={() => remove(p)}>
                              {__('Delete', 'wp-evo-manager')}
                            </Button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 一括操作の帯は一覧の後ろに置き、画面の下に固定する（選んでも一覧の位置がずれないように） */}
      {selected.length > 0 && (
        <SelectionDock>
          <span>{sprintf(/* translators: %d: number of selected plugins */ _n('%d plugin selected', '%d plugins selected', selected.length, 'wp-evo-manager'), selected.length)}</span>
          <Button icon="yes" onClick={() => bulk('activate')} busy={bulkBusy} disabled={!!busyId}>
            {__('Activate', 'wp-evo-manager')}
          </Button>
          <Button icon="dismiss" onClick={() => bulk('deactivate')} busy={bulkBusy} disabled={!!busyId}>
            {__('Deactivate', 'wp-evo-manager')}
          </Button>
          {rows.autoUpdates && (
            <>
              <Button icon="update" onClick={() => bulk('enable-auto-update')} busy={bulkBusy} disabled={!!busyId}>
                {__('Enable auto-updates', 'wp-evo-manager')}
              </Button>
              <Button icon="update" onClick={() => bulk('disable-auto-update')} busy={bulkBusy} disabled={!!busyId}>
                {__('Disable auto-updates', 'wp-evo-manager')}
              </Button>
            </>
          )}
          {caps.delete_plugins && (
            <Button icon="trash" variant="danger" onClick={() => bulk('delete')} busy={bulkBusy} disabled={!!busyId}>
              {__('Delete', 'wp-evo-manager')}
            </Button>
          )}
          <button type="button" className="wpem-link-btn" onClick={() => setSelected([])}>
            {__('Clear selection', 'wp-evo-manager')}
          </button>
        </SelectionDock>
      )}

      {details && (
        <Modal title={details.name} width="830px" onClose={closeDetails}>
          {/* 標準の画面の「詳細を表示」と同じページ（説明・インストール・変更履歴・評価など）を、同じくモーダルの中に開く */}
          <PluginDetailsFrame url={details.url} onClose={closeDetails} />
        </Modal>
      )}
    </div>
  );
}

/** リンクの一覧の 1 つ。URL のないもの（プラグインが文字だけを足したもの）は文字で出す */
function LinkItem({ link }) {
  return (
    <span className="wpem-plugin-link">
      {link.url ? (
        <a href={link.url} target="_blank" rel="noreferrer">
          {link.text}
        </a>
      ) : (
        link.text
      )}
    </span>
  );
}

/** プラグインが足したリンク（「設定」など）。標準の管理画面のページへ移るので、Evo 管理画面を残して別のタブで開く */
function PluginLinks({ links, className }) {
  if (!links || !links.length) return null;
  return (
    <div className={className}>
      {links.map((l, i) => (
        <LinkItem key={i} link={l} />
      ))}
    </div>
  );
}

/** 修飾キー付きのクリック・中クリックか（そのときはモーダルにせず、ブラウザのとおり別のタブなどで開く） */
const opensElsewhere = (e) => e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

/** バージョン・作者（作者のサイトへのリンク）・「詳細を表示」か「プラグインのサイトを表示」と、プラグインが足した説明の下のリンク */
function PluginMeta({ plugin: p, row, onDetails }) {
  const author = stripTags(p.author);
  return (
    <div className="wpem-muted wpem-plugin-meta">
      <span className="wpem-plugin-link">{sprintf(/* translators: %s: plugin version */ __('Version %s', 'wp-evo-manager'), p.version)}</span>
      {author && (
        <span className="wpem-plugin-link">
          {createInterpolateElement(__('By <author />', 'wp-evo-manager'), {
            author: p.author_uri ? (
              <a href={p.author_uri} target="_blank" rel="noreferrer">
                {author}
              </a>
            ) : (
              <span>{author}</span>
            ),
          })}
        </span>
      )}
      {row.details ? (
        <span className="wpem-plugin-link">
          <a
            href={row.details}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              if (opensElsewhere(e)) return;
              e.preventDefault();
              onDetails();
            }}
          >
            {__('View details', 'wp-evo-manager')}
          </a>
        </span>
      ) : (
        p.plugin_uri && <LinkItem link={{ url: p.plugin_uri, text: __('Visit plugin site', 'wp-evo-manager') }} />
      )}
      {(row.meta || []).map((l, i) => (
        <LinkItem key={i} link={l} />
      ))}
    </div>
  );
}

/** フォーカスを受ける要素（iframe の中の Tab の行き先を調べる） */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * 「詳細を表示」の中身（標準の画面のプラグインの情報のページ）。
 * iframe の中にフォーカスがあるとキーが Modal に届かないので、本体のモーダルと同じく iframe の中でも
 * Esc で閉じ、最後の項目からの Tab はモーダルの先頭（閉じるボタン）へ戻す（後ろの画面へ出ないように）
 */
function PluginDetailsFrame({ url, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const frame = ref.current;
    let doc = null;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || e.shiftKey) return;
      const items = [...doc.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (!items.length || doc.activeElement !== items[items.length - 1]) return;
      const first = frame.closest('.wpem-modal').querySelector('button');
      if (first) {
        e.preventDefault();
        first.focus();
      }
    };
    // iframe の中の文書に付ける（同じサイトのページなので中に手が届く）。ページが変わると文書も変わるので付け直す
    const attach = () => {
      const current = frame.contentDocument;
      if (current === doc) return;
      if (doc) doc.removeEventListener('keydown', onKey);
      doc = current;
      if (doc) doc.addEventListener('keydown', onKey);
    };
    // load はページの画像（WordPress.org から読む）まで読み終わるまで来ないので、
    // 中身を操作できるようになってから load までの間のために、フォーカスが iframe に入ったとき（この画面の blur）にも付ける
    const onBlur = () => {
      if (document.activeElement === frame) attach();
    };
    frame.addEventListener('load', attach);
    window.addEventListener('blur', onBlur);
    return () => {
      frame.removeEventListener('load', attach);
      window.removeEventListener('blur', onBlur);
      if (doc) doc.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return <iframe ref={ref} className="wpem-plugin-details__frame" src={url} title={__('Plugin details', 'wp-evo-manager')} />;
}

/** 自動更新の列。サイトのコードで決まっているものは文字だけ、更新元のないものは何も出さない（標準の画面と同じ） */
function AutoUpdateCell({ state, busy, onToggle }) {
  if (state === 'forced-on') return <span className="wpem-muted">{__('Auto-updates enabled', 'wp-evo-manager')}</span>;
  if (state === 'forced-off') return <span className="wpem-muted">{__('Auto-updates disabled', 'wp-evo-manager')}</span>;
  if (state !== 'enabled' && state !== 'disabled') return null;
  const enabled = state === 'enabled';
  return (
    <button type="button" className="wpem-link-btn" disabled={busy} onClick={() => onToggle(!enabled)}>
      {enabled ? __('Disable auto-updates', 'wp-evo-manager') : __('Enable auto-updates', 'wp-evo-manager')}
    </button>
  );
}

/** 有効インストール数の表示（WordPress.org と同じく、下の桁を丸めた数に「+」を付ける） */
function formatInstalls(n) {
  if (n >= 1000000) {
    /* translators: %s: number of millions */
    return sprintf(__('%s+ million active installations', 'wp-evo-manager'), Math.floor(n / 1000000).toLocaleString());
  }
  /* translators: %s: number of active installations */
  return sprintf(__('%s+ active installations', 'wp-evo-manager'), n.toLocaleString());
}

/** WordPress.org の検索結果。1 件ごとに、説明・作者・評価・インストール数・対応バージョンと「インストール」を出す */
function PluginSearchResults({ items, installedSlugs, installingSlug, onInstall }) {
  if (items.length === 0) {
    return <EmptyState icon="search">{__('No plugins matched your search.', 'wp-evo-manager')}</EmptyState>;
  }
  return (
    <ul className="wpem-plugin-results">
      {items.map((item) => (
        <li key={item.slug} className="wpem-plugin-result" data-slug={item.slug}>
          {item.icon ? <img className="wpem-plugin-result__icon" src={item.icon} alt="" width="64" height="64" loading="lazy" /> : <span className="wpem-plugin-result__icon" />}
          <div className="wpem-plugin-result__body">
            <div className="wpem-plugin-result__head">
              <strong className="wpem-plugin-result__name">{item.name}</strong>
              {item.version && <span className="wpem-muted">{sprintf(/* translators: %s: plugin version */ __('Version %s', 'wp-evo-manager'), item.version)}</span>}
            </div>
            {item.author && <div className="wpem-muted">{sprintf(/* translators: %s: plugin author */ __('By %s', 'wp-evo-manager'), item.author)}</div>}
            <p className="wpem-plugin-result__desc">{item.short_description}</p>
            <div className="wpem-plugin-result__meta wpem-muted">
              {item.num_ratings > 0 ? (
                <span>{sprintf(/* translators: 1: rating out of 5, 2: number of ratings */ __('Rating %1$s / 5 (%2$s)', 'wp-evo-manager'), (item.rating / 20).toFixed(1), item.num_ratings.toLocaleString())}</span>
              ) : (
                <span>{__('No ratings yet', 'wp-evo-manager')}</span>
              )}
              <span>{formatInstalls(item.active_installs)}</span>
              {item.last_updated && <span>{sprintf(/* translators: %s: date */ __('Last updated: %s', 'wp-evo-manager'), item.last_updated.split(' ')[0])}</span>}
              {item.requires && <span>{sprintf(/* translators: %s: WordPress version */ __('Requires WordPress %s', 'wp-evo-manager'), item.requires)}</span>}
              {item.tested && <span>{sprintf(/* translators: %s: WordPress version */ __('Tested up to %s', 'wp-evo-manager'), item.tested)}</span>}
              {item.requires_php && <span>{sprintf(/* translators: %s: PHP version */ __('Requires PHP %s', 'wp-evo-manager'), item.requires_php)}</span>}
            </div>
          </div>
          <div className="wpem-plugin-result__actions">
            {installedSlugs.has(item.slug) ? (
              <Button disabled icon="yes">
                {__('Installed', 'wp-evo-manager')}
              </Button>
            ) : (
              <Button variant="primary" icon="download" busy={installingSlug === item.slug} disabled={!!installingSlug} onClick={() => onInstall(item)}>
                {__('Install', 'wp-evo-manager')}
              </Button>
            )}
            <a className="wpem-btn wpem-btn--ghost" href={`https://wordpress.org/plugins/${item.slug}/`} target="_blank" rel="noreferrer">
              {__('More details', 'wp-evo-manager')}
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}
