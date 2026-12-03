/**
 * ホーム（MODX の welcome 画面）。上から、ショートカット → お知らせのバナー → 部品（カード）のグリッド。
 *
 * 部品は GET /wpem/v1/dashboard/widgets の一覧の順に並べる（includes/class-dashboard.php。サイトのコードからも登録できる）。
 * 一覧には見出しなどだけが入り、データは部品ごとに読む:
 *   - サイトのコードが登録した部品: WidgetCard が GET /wpem/v1/dashboard/widgets/{id} を自分で読み込む
 *   - 組み込みの部品（client が付いたもの）: ここで GET /wpem/v1/dashboard を 1 回だけ読み、BUILTIN の表示に渡す
 *     （「自分が最近編集したもの」は MyRecent が /log/recent を自分で読む）
 * グリッドは左（main）・右（side）の 2 列で、それぞれ縦に積む。wide は 2 列ぶんの幅で、前後の 2 列を区切る。
 */
import { api, boot, errorMessage, formatDate, STATUS_LABELS } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Icon, ScreenHeader, Spinner, StatusBadge } from '../components/ui';
import WidgetCard, { WidgetFrame } from '../components/dashboard/WidgetCard';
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

/** 件数（種類ごと）と、承認待ちのコメント */
function CountsTable({ data }) {
  return (
    <>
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
    </>
  );
}

function SystemInfo({ data }) {
  return (
    <>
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
    </>
  );
}

/** 組み込みの部品の中身（client の名前ごと）。data は GET /wpem/v1/dashboard の応答 */
const BUILTIN = {
  recent: (data) => <ResourceTable items={data.recent} empty={__('Nothing yet.', 'wp-evo-manager')} />,
  schedule: (data) => <ScheduleTable scheduled={data.scheduled} unpublishing={data.unpublishing || []} />,
  drafts: (data) => <ResourceTable items={data.drafts} empty={__('There are no drafts.', 'wp-evo-manager')} showAuthor={false} />,
  counts: (data) => <CountsTable data={data} />,
  system: (data) => <SystemInfo data={data} />,
};

/** 組み込みの部品（GET /wpem/v1/dashboard のデータを表示する）。予定は、?focus=schedule のとき読み込んだあとにそこまでスクロールする */
function BuiltinWidget({ widget, shared, focus }) {
  const ref = useRef(null);
  const ready = !!shared.data;
  useEffect(() => {
    if (ready && widget.client === 'schedule' && focus === 'schedule' && ref.current) ref.current.scrollIntoView({ behavior: 'smooth' });
  }, [ready, focus, widget.client]);
  return (
    <WidgetFrame ref={ref} widget={widget} className={`wpem-widget--${widget.client}`}>
      {shared.error ? <div className="wpem-notice wpem-notice--error">{shared.error}</div> : !shared.data ? <Spinner /> : BUILTIN[widget.client](shared.data)}
    </WidgetFrame>
  );
}

function Widget({ widget, shared, focus }) {
  if (widget.client === 'my-recent') return <MyRecent widget={widget} />;
  if (widget.client && BUILTIN[widget.client]) return <BuiltinWidget widget={widget} shared={shared} focus={focus} />;
  if (widget.client) return null; // 知らない組み込みの部品（新しい版のサーバーと古い画面の組み合わせなど）
  return <WidgetCard widget={widget} />;
}

/**
 * 部品を、2 列のまとまりと 2 列ぶんの幅の部品（wide）に分ける。
 * 例: [wide A, main B, side C, main D, wide E] → [A] [B,D | C] [E]
 */
function sections(widgets) {
  const out = [];
  let cols = null;
  widgets.forEach((w) => {
    if (w.column === 'wide') {
      out.push({ wide: w });
      cols = null;
      return;
    }
    if (!cols) {
      cols = { main: [], side: [] };
      out.push(cols);
    }
    cols[w.column === 'side' ? 'side' : 'main'].push(w);
  });
  return out;
}

const NOTICE_ICONS = { info: 'info-outline', warn: 'warning', urgent: 'warning' };

/** バナーのリンク（href が空なら文字だけ）。Evo 管理画面の中（#/…）は同じタブ、ほかは新しいタブで開く */
function NoticeLink({ href, children }) {
  if (!href) return children;
  const inside = href.charAt(0) === '#';
  return (
    <a href={href} target={inside ? undefined : '_blank'} rel={inside ? undefined : 'noreferrer'}>
      {children}
    </a>
  );
}

/** お知らせのバナー（GET /wpem/v1/dashboard/notices） */
function Notices() {
  const [notices, setNotices] = useState([]);
  useEffect(() => {
    let alive = true;
    api('/wpem/v1/dashboard/notices')
      .then((r) => alive && setNotices(r.notices || []))
      .catch(() => {}); // バナーが読めなくても、ほかの表示は続ける
    return () => {
      alive = false;
    };
  }, []);
  if (!notices.length) return null;
  return (
    <div className="wpem-dash-notices">
      {notices.map((n, i) => (
        <div key={i} className={`wpem-dash-notice is-${n.level}`} role={n.level === 'urgent' ? 'alert' : undefined}>
          <Icon name={NOTICE_ICONS[n.level] || 'info-outline'} />
          <div className="wpem-dash-notice__body">
            {/* リンクはタイトルに付ける。タイトルがなければ本文に付ける（リンクが消えないように） */}
            {n.title && (
              <strong className="wpem-dash-notice__title">
                <NoticeLink href={n.href}>{n.title}</NoticeLink>
              </strong>
            )}
            {n.text && (
              <span className="wpem-dash-notice__text">
                <NoticeLink href={n.title ? '' : n.href}>{n.text}</NoticeLink>
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard({ focus }) {
  const app = useApp();
  const [widgets, setWidgets] = useState(null);
  const [listError, setListError] = useState(null);
  // 組み込みの部品が共有するデータ（GET /wpem/v1/dashboard）
  const [shared, setShared] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    api('/wpem/v1/dashboard/widgets')
      .then((r) => {
        if (!alive) return;
        const list = r.widgets || [];
        setWidgets(list);
        // 組み込みの部品が 1 つもなければ読まない
        if (list.some((w) => BUILTIN[w.client])) {
          api('/wpem/v1/dashboard')
            .then((d) => alive && setShared({ data: d, error: null }))
            .catch((e) => alive && setShared({ data: null, error: errorMessage(e) }));
        }
      })
      .catch((e) => alive && setListError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, []);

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
      <Notices />
      {listError && <div className="wpem-notice wpem-notice--error">{listError}</div>}
      {!widgets && !listError && <Spinner />}
      {widgets && (
        <div className="wpem-dash-grid">
          {sections(widgets).map((s) =>
            s.wide ? (
              <div key={s.wide.id} className="wpem-dash-wide">
                <Widget widget={s.wide} shared={shared} focus={focus} />
              </div>
            ) : (
              <div key={`cols-${(s.main[0] || s.side[0]).id}`} className="wpem-dash-cols">
                <div className="wpem-dash-col wpem-dash-col--main">
                  {s.main.map((w) => (
                    <Widget key={w.id} widget={w} shared={shared} focus={focus} />
                  ))}
                </div>
                <div className="wpem-dash-col wpem-dash-col--side">
                  {s.side.map((w) => (
                    <Widget key={w.id} widget={w} shared={shared} focus={focus} />
                  ))}
                </div>
              </div>
            )
          )}
        </div>
      )}
      {app.route.query.welcome && <div />}
    </div>
  );
}
