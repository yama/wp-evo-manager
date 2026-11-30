/**
 * ホーム（MODX の welcome 画面: ショートカット・最近編集したリソース・サイトスケジュール・システム情報）。
 */
import { api, boot, errorMessage, formatDate, STATUS_LABELS } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Icon, ScreenHeader, Spinner, StatusBadge } from '../components/ui';

const { useState, useEffect, useRef } = window.wp.element;

function ResourceTable({ items, empty, dateField = 'modified', showAuthor = true }) {
  if (!items.length) return <p className="wpem-muted">{empty}</p>;
  return (
    <table className="wpem-table wpem-table--compact">
      <tbody>
        {items.map((n) => {
          const t = (boot.postTypes || []).find((x) => x.name === n.type);
          return (
            <tr key={n.id}>
              <td>
                <a className={`wpem-title-link is-${n.status}`} href={href(`resource/${n.id}`)}>
                  <Icon name={t ? t.icon : 'media-default'} /> {n.title || '(無題)'}
                </a>
                <span className="wpem-muted"> ({n.id})</span>
              </td>
              <td>
                <StatusBadge status={n.status} />
              </td>
              {showAuthor && <td className="wpem-muted">{n.author}</td>}
              <td className="wpem-muted wpem-nowrap">{formatDate(n[dateField])}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function Dashboard({ focus }) {
  const app = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const scheduleRef = useRef(null);

  useEffect(() => {
    api('/wpem/v1/dashboard')
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    if (data && focus === 'schedule' && scheduleRef.current) scheduleRef.current.scrollIntoView({ behavior: 'smooth' });
  }, [data, focus]);

  const caps = boot.user.caps;
  const shortcuts = [
    ...(boot.postTypes || []).filter((t) => t.caps.create).slice(0, 3).map((t) => ({ label: `${t.singular || t.label}を作成`, icon: t.icon, href: href(`new/${t.name}`) })),
    caps.upload_files && { label: 'メディア', icon: 'admin-media', href: href('media') },
    caps.list_users && { label: 'ユーザー', icon: 'admin-users', href: href('users') },
    caps.activate_plugins && { label: 'プラグイン', icon: 'admin-plugins', href: href('plugins') },
    caps.switch_themes && { label: 'テーマ', icon: 'admin-appearance', href: href('themes') },
    caps.manage_options && { label: '設定', icon: 'admin-settings', href: href('settings/general') },
    { label: 'サイトを表示', icon: 'external', url: boot.site.home },
  ].filter(Boolean);

  return (
    <div className="wpem-screen wpem-dashboard">
      <ScreenHeader title="ホーム" icon="admin-home" sub={boot.site.name} />
      {boot.setup && boot.setup.needed && (
        <div className="wpem-notice wpem-notice--warning">
          初回セットアップが完了していません。既存サイトに導入した場合は <a href={href('setup')}>導入・復元（セットアップ）</a> で導入前の状態の確認や、他のプラグインの一時的な無効化ができます。
        </div>
      )}
      <div className="wpem-shortcuts">
        {shortcuts.map((s) =>
          s.url ? (
            <a key={s.label} className="wpem-shortcut" href={s.url} target="_blank" rel="noreferrer">
              <Icon name={s.icon} />
              <span>{s.label}</span>
            </a>
          ) : (
            <a key={s.label} className="wpem-shortcut" href={s.href}>
              <Icon name={s.icon} />
              <span>{s.label}</span>
            </a>
          )
        )}
      </div>
      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
      {!data && !error && <Spinner />}
      {data && (
        <div className="wpem-dash-grid">
          <section className="wpem-panel wpem-dash-wide">
            <h2 className="wpem-panel__title">
              <Icon name="backup" /> 最近編集したリソース
            </h2>
            <ResourceTable items={data.recent} empty="まだありません。" />
          </section>
          <section className="wpem-panel" ref={scheduleRef}>
            <h2 className="wpem-panel__title">
              <Icon name="clock" /> サイトスケジュール（予約公開）
            </h2>
            <ResourceTable items={data.scheduled} empty="予約されたリソースはありません。" dateField="date" showAuthor={false} />
          </section>
          <section className="wpem-panel">
            <h2 className="wpem-panel__title">
              <Icon name="edit" /> あなたの下書き・レビュー待ち
            </h2>
            <ResourceTable items={data.drafts} empty="下書きはありません。" showAuthor={false} />
          </section>
          <section className="wpem-panel">
            <h2 className="wpem-panel__title">
              <Icon name="chart-bar" /> コンテンツ
            </h2>
            <table className="wpem-table wpem-table--compact">
              <thead>
                <tr>
                  <th />
                  <th className="wpem-col-num">{STATUS_LABELS.publish}</th>
                  <th className="wpem-col-num">{STATUS_LABELS.draft}</th>
                  <th className="wpem-col-num">{STATUS_LABELS.future}</th>
                  <th className="wpem-col-num">{STATUS_LABELS.trash}</th>
                </tr>
              </thead>
              <tbody>
                {data.counts.map((c) => (
                  <tr key={c.name}>
                    <td>
                      <a href={href(`list/${c.name}`)}>{c.label}</a>
                    </td>
                    <td className="wpem-col-num">{c.publish}</td>
                    <td className="wpem-col-num">{c.draft + c.pending}</td>
                    <td className="wpem-col-num">{c.future}</td>
                    <td className="wpem-col-num">{c.trash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.comments.moderated > 0 && (
              <p>
                <a href={classicHref(`${boot.site.admin}edit-comments.php?comment_status=moderated`, 'コメント')}>承認待ちのコメントが {data.comments.moderated} 件あります</a>
              </p>
            )}
          </section>
          <section className="wpem-panel">
            <h2 className="wpem-panel__title">
              <Icon name="info-outline" /> システム情報
            </h2>
            <dl className="wpem-dl">
              <dt>WordPress</dt>
              <dd>{data.system.wp}</dd>
              <dt>PHP</dt>
              <dd>{data.system.php}</dd>
              <dt>テーマ</dt>
              <dd>{data.system.theme}</dd>
              <dt>有効なプラグイン</dt>
              <dd>{data.system.plugins} 件</dd>
              <dt>検索エンジン</dt>
              <dd>{data.system.public ? 'インデックスを許可' : <span className="wpem-text-warning">インデックスしないよう要求中</span>}</dd>
              <dt>Evo Manager</dt>
              <dd>{boot.version}</dd>
            </dl>
            <p className="wpem-muted">
              不具合時は <a href={boot.urls.classic}>標準の管理画面に切り替え</a> できます（URL: <code>/wp-admin/?wpem=classic</code>）。
            </p>
          </section>
        </div>
      )}
      {app.route.query.welcome && <div />}
    </div>
  );
}
