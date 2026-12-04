/**
 * プラグイン管理（有効化・無効化・削除・WordPress.org からのインストール）。
 * コア REST /wp/v2/plugins を使う。
 */
import { api, qs, boot, errorMessage, decodeEntities } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { useList, useSearchPaging } from '../lib/hooks';
import { Button, ScreenHeader, Tabs, StatusBadge, EmptyState, Spinner, Notice } from '../components/ui';

const { useState, useMemo, createInterpolateElement } = window.wp.element;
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
  // ?slug=… で、検索の言葉を入れておける（部品 → カスタムフィールドの「ACF をインストール」から）
  const { search, setSearch, term } = useSearchPaging(/^[a-z0-9-]+$/.test(query.slug || '') ? query.slug : '', SEARCH_DELAY_MS);
  const [installingSlug, setInstallingSlug] = useState('');
  // WordPress.org の検索結果。いきなりインストールせず、候補の説明・評価・対応バージョンを見てから選んでもらう
  const found = useList(async () => (term && caps.install_plugins ? (await api(qs('/wpem/v1/plugins/search', { search: term }))).plugins : null), [term]);

  const pluginList = useList(async () => {
    const items = await api({ path: '/wp/v2/plugins?context=edit' });
    items.sort((a, b) => decodeEntities(a.name).localeCompare(decodeEntities(b.name)));
    return items;
  }, []);
  // 読み込めなかったときは空の一覧として扱う（エラーの知らせと「見つかりません」を出す）
  const error = pluginList.error;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 毎回新しい [] になるのは読み込みに失敗している間だけ。件数の数え直しは軽いので、useMemo で包まない
  const plugins = pluginList.data || (error ? [] : null);

  const counts = useMemo(() => {
    const list = plugins || [];
    return { all: list.length, active: list.filter((p) => p.status !== 'inactive').length, inactive: list.filter((p) => p.status === 'inactive').length };
  }, [plugins]);

  // 入っているプラグインのフォルダ名（WordPress.org のスラッグと同じ）。検索結果の「インストール済み」は、下の一覧だけから求める
  // （インストール・削除のあとに一覧を取り直せば、検索結果も合う）
  const installedSlugs = useMemo(() => new Set((plugins || []).map((p) => installedSlug(p.plugin))), [plugins]);

  const visible = (plugins || []).filter((p) => (filter === 'all' ? true : filter === 'active' ? p.status !== 'inactive' : p.status === 'inactive'));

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
        onChange={setFilter}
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
                <th>{__('Plugin', 'wp-evo-manager')}</th>
                <th className="wpem-hide-sm">{__('Description', 'wp-evo-manager')}</th>
                <th>{__('Status', 'wp-evo-manager')}</th>
                <th>{__('Actions', 'wp-evo-manager')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const isSelf = p.plugin.indexOf(SELF_PREFIX) === 0;
                const active = p.status !== 'inactive';
                const busy = busyId === p.plugin;
                return (
                  <tr key={p.plugin} className={active ? 'is-active' : 'is-inactive'}>
                    <td className="wpem-plugin-name">
                      <strong>{decodeEntities(p.name)}</strong>
                      <div className="wpem-muted">
                        {sprintf(/* translators: %s: plugin version */ __('Version %s', 'wp-evo-manager'), p.version)}
                        {p.author ? ` ｜ ${stripTags(p.author)}` : ''}
                      </div>
                    </td>
                    <td className="wpem-plugin-desc wpem-hide-sm">{stripTags(p.description && (p.description.raw || p.description.rendered))}</td>
                    <td>
                      <StatusBadge status={p.status === 'network-active' ? 'active' : p.status} />
                    </td>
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
    </div>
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
