/**
 * プラグイン管理（有効化・無効化・削除・WordPress.org からのインストール）。
 * コア REST /wp/v2/plugins を使う。導入前の有効化状態は /wpem/v1/setup から取得する。
 */
import { api, boot, errorMessage, decodeEntities } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Tabs, StatusBadge, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect, useMemo } = window.wp.element;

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

export default function Plugins() {
  const app = useApp();
  const caps = boot.user.caps;
  const [plugins, setPlugins] = useState(null);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState(null);
  const [filter, setFilter] = useState('all');
  const [busyId, setBusyId] = useState('');
  const [slug, setSlug] = useState('');
  const [installing, setInstalling] = useState(false);

  const load = async () => {
    try {
      const list = await api({ path: '/wp/v2/plugins?context=edit' });
      list.sort((a, b) => decodeEntities(a.name).localeCompare(decodeEntities(b.name)));
      setPlugins(list);
      setError('');
    } catch (e) {
      setPlugins([]);
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    load();
    if (caps.activate_plugins) {
      api({ path: '/wpem/v1/setup' })
        .then((s) => setSnapshot(s.snapshot))
        .catch(() => setSnapshot(null));
    }
  }, []);

  const counts = useMemo(() => {
    const list = plugins || [];
    return { all: list.length, active: list.filter((p) => p.status !== 'inactive').length, inactive: list.filter((p) => p.status === 'inactive').length };
  }, [plugins]);

  const visible = (plugins || []).filter((p) => (filter === 'all' ? true : filter === 'active' ? p.status !== 'inactive' : p.status === 'inactive'));
  const activeBefore = new Set(snapshot ? snapshot.active_plugins : []);

  const setStatus = async (p, status) => {
    setBusyId(p.plugin);
    try {
      await api({ path: pluginPath(p.plugin), method: 'PUT', data: { status } });
      app.toast(`「${decodeEntities(p.name)}」を${status === 'active' ? '有効化' : '無効化'}しました。`, 'success');
      await load();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusyId('');
    }
  };

  const remove = async (p) => {
    const ok = await app.confirm({
      title: 'プラグインを削除',
      message: `「${decodeEntities(p.name)}」のファイルをサーバーから削除します。プラグインによっては設定やデータも削除されます。この操作は取り消せません。`,
      okLabel: '削除',
      danger: true,
    });
    if (!ok) return;
    setBusyId(p.plugin);
    try {
      await api({ path: pluginPath(p.plugin), method: 'DELETE' });
      app.toast('プラグインを削除しました。', 'success');
      await load();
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
      app.toast(`「${decodeEntities(r.name)}」をインストールしました（無効の状態です）。`, 'success');
      setSlug('');
      await load();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setInstalling(false);
    }
  };

  if (!caps.activate_plugins) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title="プラグイン" icon="admin-plugins" />
        <div className="wpem-notice wpem-notice--warning">プラグインを管理する権限がありません。</div>
      </div>
    );
  }

  return (
    <div className="wpem-screen">
      <ScreenHeader title="プラグイン" icon="admin-plugins" sub={plugins ? `${counts.active} 件が有効` : ''}>
        <a className="wpem-btn wpem-btn--default" href={href('setup')}>
          <Icon name="backup" />
          <span>導入前の状態に戻す</span>
        </a>
      </ScreenHeader>

      {caps.install_plugins && (
        <div className="wpem-toolbar wpem-plugin-install">
          <label htmlFor="wpem-plugin-slug" className="wpem-muted">
            WordPress.org からインストール
          </label>
          <input
            id="wpem-plugin-slug"
            type="text"
            className="wpem-input"
            placeholder="スラッグ（例: classic-editor）"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && install()}
          />
          <Button icon="download" busy={installing} disabled={!slug.trim()} onClick={install}>
            インストール
          </Button>
        </div>
      )}

      <Tabs
        tabs={[
          { id: 'all', label: 'すべて', badge: counts.all },
          { id: 'active', label: '有効', badge: counts.active },
          { id: 'inactive', label: '無効', badge: counts.inactive },
        ]}
        active={filter}
        onChange={setFilter}
      />

      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}

      <div className="wpem-panel">
        {!plugins ? (
          <Spinner />
        ) : visible.length === 0 ? (
          <EmptyState icon="admin-plugins">該当するプラグインはありません。</EmptyState>
        ) : (
          <table className="wpem-table wpem-plugins-table">
            <thead>
              <tr>
                <th>プラグイン</th>
                <th>説明</th>
                <th>状態</th>
                <th>操作</th>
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
                        バージョン {p.version}
                        {p.author ? ` ｜ ${stripTags(p.author)}` : ''}
                      </div>
                      {activeBefore.has(`${p.plugin}.php`) && <span className="wpem-badge wpem-badge--before">導入前: 有効</span>}
                    </td>
                    <td className="wpem-plugin-desc">{stripTags(p.description && (p.description.raw || p.description.rendered))}</td>
                    <td>
                      <StatusBadge status={p.status === 'network-active' ? 'active' : p.status} />
                    </td>
                    <td className="wpem-plugin-actions">
                      {isSelf ? (
                        <span className="wpem-muted">
                          利用を終了する場合は <a href={href('settings/manager')}>Evo 管理画面の設定</a> から
                        </span>
                      ) : p.status === 'network-active' ? (
                        <span className="wpem-muted">ネットワークで有効</span>
                      ) : (
                        <>
                          {active ? (
                            <Button icon="dismiss" busy={busy} onClick={() => setStatus(p, 'inactive')}>
                              無効化
                            </Button>
                          ) : (
                            <Button variant="primary" icon="yes" busy={busy} onClick={() => setStatus(p, 'active')}>
                              有効化
                            </Button>
                          )}
                          {!active && caps.delete_plugins && (
                            <Button variant="danger" icon="trash" busy={busy} onClick={() => remove(p)}>
                              削除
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
