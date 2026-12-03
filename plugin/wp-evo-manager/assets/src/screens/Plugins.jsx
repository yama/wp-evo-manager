/**
 * プラグイン管理（有効化・無効化・削除・WordPress.org からのインストール）。
 * コア REST /wp/v2/plugins を使う。
 */
import { api, boot, errorMessage, decodeEntities } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { useList } from '../lib/hooks';
import { Button, ScreenHeader, Tabs, StatusBadge, EmptyState, Spinner, Notice } from '../components/ui';

const { useState, useMemo, createInterpolateElement } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

const SELF_PREFIX = 'wp-evo-manager/';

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
  // ?slug=… で、インストールするスラッグを入れておける（部品 → カスタムフィールドの「ACF をインストール」から）
  const [slug, setSlug] = useState(/^[a-z0-9-]+$/.test(query.slug || '') ? query.slug : '');
  const [installing, setInstalling] = useState(false);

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

  const install = async () => {
    const s = slug.trim();
    if (!s) return;
    setInstalling(true);
    try {
      const r = await api({ path: '/wp/v2/plugins', method: 'POST', data: { slug: s, status: 'inactive' } });
      /* translators: %s: plugin name */
      app.toast(sprintf(__('“%s” was installed (it is currently inactive).', 'wp-evo-manager'), decodeEntities(r.name)), 'success');
      setSlug('');
      await pluginList.reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setInstalling(false);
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
        <div className="wpem-toolbar wpem-plugin-install">
          <label htmlFor="wpem-plugin-slug" className="wpem-muted">
            {__('Install from WordPress.org', 'wp-evo-manager')}
          </label>
          <input
            id="wpem-plugin-slug"
            type="text"
            className="wpem-input"
            placeholder={__('Slug (e.g. classic-editor)', 'wp-evo-manager')}
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && install()}
          />
          <Button icon="download" busy={installing} disabled={!slug.trim()} onClick={install}>
            {__('Install', 'wp-evo-manager')}
          </Button>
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
