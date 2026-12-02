/**
 * ホーム（MODX の welcome 画面: ショートカット・最近編集したコンテンツ・サイトスケジュール・システム情報）。
 */
import { api, boot, errorMessage, formatDate, STATUS_LABELS } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Icon, ScreenHeader, Spinner, StatusBadge } from '../components/ui';
import { MyRecent } from './Log';

const { useState, useEffect, useRef, createInterpolateElement } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

/**
 * サイトスケジュール: 予約公開（date）と公開終了（unpublish）を日時の早い順に並べ、どちらの予定かを表示する。
 * 予約中で公開終了日時もあるコンテンツは 2 行になる。
 */
function ScheduleTable({ scheduled, unpublishing }) {
  const rows = [...scheduled.map((n) => ({ n, kind: 'publish', when: n.date })), ...unpublishing.map((n) => ({ n, kind: 'unpublish', when: n.unpublish }))].sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : 0));
  if (!rows.length) return <p className="wpem-muted">{__('There is no scheduled content.', 'wp-evo-manager')}</p>;
  return (
    <table className="wpem-table wpem-table--compact wpem-schedule">
      <tbody>
        {rows.map(({ n, kind, when }) => {
          const t = (boot.postTypes || []).find((x) => x.name === n.type);
          return (
            <tr key={`${kind}-${n.id}`} className={`wpem-schedule__row is-${kind}`}>
              <td>
                <a className={`wpem-title-link is-${n.status}`} href={href(`resource/${n.id}`, kind === 'unpublish' ? { tab: 'settings' } : undefined)}>
                  <Icon name={t ? t.icon : 'media-default'} /> {n.title || __('(no title)', 'wp-evo-manager')}
                </a>
                <span className="wpem-muted"> ({n.id})</span>
              </td>
              <td>
                {kind === 'publish' ? (
                  <span className="wpem-badge wpem-badge--future">{_x('Publish', 'scheduled event', 'wp-evo-manager')}</span>
                ) : (
                  <span className="wpem-badge wpem-badge--unpublish">{_x('Unpublish', 'scheduled event', 'wp-evo-manager')}</span>
                )}
              </td>
              <td className="wpem-muted wpem-nowrap">{formatDate(when)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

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
                  <Icon name={t ? t.icon : 'media-default'} /> {n.title || __('(no title)', 'wp-evo-manager')}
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
    ...(boot.postTypes || [])
      .filter((t) => t.caps.create)
      .slice(0, 3)
      .map((t) => ({
        /* translators: %s: post type name (singular) */
        label: sprintf(__('Create %s', 'wp-evo-manager'), t.singular || t.label),
        icon: t.icon,
        href: href(`new/${t.name}`),
      })),
    caps.upload_files && { label: __('Media', 'wp-evo-manager'), icon: 'admin-media', href: href('media') },
    caps.list_users && { label: __('Users', 'wp-evo-manager'), icon: 'admin-users', href: href('users') },
    caps.activate_plugins && { label: __('Plugins', 'wp-evo-manager'), icon: 'admin-plugins', href: href('plugins') },
    caps.switch_themes && { label: __('Themes', 'wp-evo-manager'), icon: 'admin-appearance', href: href('themes') },
    caps.manage_options && { label: __('Settings', 'wp-evo-manager'), icon: 'admin-settings', href: href('settings/general') },
    { label: __('View site', 'wp-evo-manager'), icon: 'external', url: boot.site.home },
  ].filter(Boolean);

  return (
    <div className="wpem-screen wpem-dashboard">
      <ScreenHeader title={__('Home', 'wp-evo-manager')} icon="admin-home" sub={boot.site.name} />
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
              <Icon name="backup" /> {__('Recently edited content', 'wp-evo-manager')}
            </h2>
            <ResourceTable items={data.recent} empty={__('Nothing yet.', 'wp-evo-manager')} />
          </section>
          <MyRecent />
          <section className="wpem-panel" ref={scheduleRef}>
            <h2 className="wpem-panel__title">
              <Icon name="clock" /> {__('Site schedule (scheduled publishing and unpublishing)', 'wp-evo-manager')}
            </h2>
            <ScheduleTable scheduled={data.scheduled} unpublishing={data.unpublishing || []} />
          </section>
          <section className="wpem-panel">
            <h2 className="wpem-panel__title">
              <Icon name="edit" /> {__('Your drafts & pending reviews', 'wp-evo-manager')}
            </h2>
            <ResourceTable items={data.drafts} empty={__('There are no drafts.', 'wp-evo-manager')} showAuthor={false} />
          </section>
          <section className="wpem-panel">
            <h2 className="wpem-panel__title">
              <Icon name="chart-bar" /> {__('Content', 'wp-evo-manager')}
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
                <a href={classicHref(`${boot.site.admin}edit-comments.php?comment_status=moderated`, __('Comments', 'wp-evo-manager'))}>
                  {sprintf(/* translators: %d: number of comments */ _n('%d comment is awaiting moderation', '%d comments are awaiting moderation', data.comments.moderated, 'wp-evo-manager'), data.comments.moderated)}
                </a>
              </p>
            )}
          </section>
          <section className="wpem-panel">
            <h2 className="wpem-panel__title">
              <Icon name="info-outline" /> {__('System information', 'wp-evo-manager')}
            </h2>
            <dl className="wpem-dl">
              <dt>WordPress</dt>
              <dd>{data.system.wp}</dd>
              <dt>PHP</dt>
              <dd>{data.system.php}</dd>
              <dt>{__('Theme', 'wp-evo-manager')}</dt>
              <dd>{data.system.theme}</dd>
              <dt>{__('Active plugins', 'wp-evo-manager')}</dt>
              <dd>{sprintf(/* translators: %d: number of items */ _n('%d item', '%d items', data.system.plugins, 'wp-evo-manager'), data.system.plugins)}</dd>
              <dt>{__('Search engines', 'wp-evo-manager')}</dt>
              <dd>{data.system.public ? __('Indexing allowed', 'wp-evo-manager') : <span className="wpem-text-warning">{__('Asking search engines not to index', 'wp-evo-manager')}</span>}</dd>
              <dt>Evo Manager</dt>
              <dd>{boot.version}</dd>
            </dl>
            <p className="wpem-muted">
              {createInterpolateElement(
                __('If something goes wrong, you can <a>switch to the standard admin</a> (URL: <code>/wp-admin/?wpem=classic</code>).', 'wp-evo-manager'),
                { a: <a href={boot.urls.classic} />, code: <code /> }
              )}
            </p>
          </section>
        </div>
      )}
      {app.route.query.welcome && <div />}
    </div>
  );
}
