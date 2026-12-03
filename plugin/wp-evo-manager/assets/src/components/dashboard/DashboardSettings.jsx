/**
 * 設定 → Evo 管理画面 の「ダッシュボード」の節: ホームのカードの表示・非表示と並び、お知らせ（バナー）の文面。
 * 値は GET/POST /wpem/v1/dashboard/settings（includes/class-dashboard.php）で読み書きする。保存は設定画面の「保存」でまとめて行う
 * （Settings.jsx が value を送る）。この部品は value を書き換えて onChange に渡すだけ。
 *
 * 並べ替えはドラッグではなく「上へ」「下へ」のボタン（キーボードでも操作でき、動かしたあともフォーカスはそのカードのボタンに残る）。
 * 列（左・右・2 列ぶん）は登録したとおりで、ここでは変えない。並びは列をまたいだ 1 本の順で、ホームでは列ごとにこの順で積む。
 */
import { Button, Icon, Field, Checkbox } from '../ui';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

const COLUMN_LABELS = {
  main: _x('Left column', 'dashboard column', 'wp-evo-manager'),
  side: _x('Right column', 'dashboard column', 'wp-evo-manager'),
  wide: _x('Full width', 'dashboard column', 'wp-evo-manager'),
};

const LEVELS = [
  { value: 'info', label: _x('Info', 'notice level', 'wp-evo-manager') },
  { value: 'warn', label: _x('Warning', 'notice level', 'wp-evo-manager') },
  { value: 'urgent', label: _x('Urgent', 'notice level', 'wp-evo-manager') },
];

const AUDIENCES = [
  { value: 'all', label: __('Everyone who can open the home screen', 'wp-evo-manager') },
  { value: 'admins', label: __('Administrators only', 'wp-evo-manager') },
];

/** カードを見せる相手の説明（権限グループの名前か、権限の名前か、サイトのコードで決める） */
function audienceText(a) {
  if (!a || a.type === 'custom') return __('Decided by the site’s code', 'wp-evo-manager');
  if (a.roles.length) {
    const roles = a.roles.join(_x(', ', 'list separator', 'wp-evo-manager'));
    /* translators: %s: list of user roles */
    return sprintf(__('Shown to: %s', 'wp-evo-manager'), roles);
  }
  /* translators: %s: capability name */
  return sprintf(__('Shown to users with the “%s” capability', 'wp-evo-manager'), a.capability);
}

/** 新しいお知らせの初期値 */
const blankNotice = () => ({ title: '', text: '', level: 'info', href: '', expires: '', audience: 'all' });

/** 保存する値（サーバーに送る形） */
export function dashboardPayload(value) {
  return {
    layout: { order: value.widgets.map((w) => w.id), hidden: value.widgets.filter((w) => w.hidden).map((w) => w.id) },
    notices: value.notices.map(({ title, text, level, href, expires, audience }) => ({ title, text, level, href, expires, audience })),
  };
}

function CardList({ widgets, onChange }) {
  const listRef = useRef(null);
  // 動かしたあとにフォーカスを戻すボタン（{ id, dir }）と、読み上げる文
  const [focus, setFocus] = useState(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!focus || !listRef.current) return;
    const row = listRef.current.querySelector(`[data-card="${focus.id}"]`);
    if (!row) return;
    // 端まで動いてボタンが押せなくなったら、反対の向きのボタンへ
    const btn = row.querySelector(`[data-move="${focus.dir}"]:not(:disabled)`) || row.querySelector('[data-move]:not(:disabled)');
    if (btn) btn.focus();
    setFocus(null);
  }, [focus]);

  const move = (i, dir) => {
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= widgets.length) return;
    const next = widgets.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
    setFocus({ id: widgets[i].id, dir });
    /* translators: 1: card title, 2: new position, 3: number of cards */
    setStatus(sprintf(__('Moved “%1$s” to position %2$d of %3$d.', 'wp-evo-manager'), widgets[i].title || widgets[i].id, j + 1, widgets.length));
  };
  const toggle = (i, show) => onChange(widgets.map((w, k) => (k === i ? { ...w, hidden: !show } : w)));

  return (
    <>
      <ol className="wpem-dash-layout" ref={listRef}>
        {widgets.map((w, i) => {
          const title = w.title || w.id;
          /* translators: %s: card title */
          const upLabel = sprintf(__('Move “%s” up', 'wp-evo-manager'), title);
          /* translators: %s: card title */
          const downLabel = sprintf(__('Move “%s” down', 'wp-evo-manager'), title);
          return (
            <li key={w.id} className={`wpem-dash-layout__item ${w.hidden ? 'is-hidden' : ''}`} data-card={w.id}>
              <div className="wpem-dash-layout__main">
                <Checkbox checked={!w.hidden} onChange={(v) => toggle(i, v)} label={title} />
                <span className="wpem-dash-layout__meta">
                  {w.icon && <Icon name={w.icon} />}
                  <span className="wpem-badge">{COLUMN_LABELS[w.column] || w.column}</span>
                  <span className="wpem-muted">{audienceText(w.audience)}</span>
                  {!w.visible && <span className="wpem-muted">{__('(not shown to you)', 'wp-evo-manager')}</span>}
                  <code className="wpem-muted">{w.id}</code>
                </span>
              </div>
              <div className="wpem-dash-layout__moves">
                <Button icon="arrow-up-alt2" data-move="up" disabled={i === 0} onClick={() => move(i, 'up')} aria-label={upLabel} title={__('Move up', 'wp-evo-manager')} />
                <Button icon="arrow-down-alt2" data-move="down" disabled={i === widgets.length - 1} onClick={() => move(i, 'down')} aria-label={downLabel} title={__('Move down', 'wp-evo-manager')} />
              </div>
            </li>
          );
        })}
      </ol>
      <p className="screen-reader-text" role="status" aria-live="polite">
        {status}
      </p>
    </>
  );
}

function NoticeEditor({ notice, index, timezone, onChange, onRemove }) {
  const set = (k) => (e) => onChange({ ...notice, [k]: e.target.value });
  const id = `wpem-notice-${index}`;
  /* translators: %d: position of the notice in the list (1, 2, 3…) */
  const legend = sprintf(__('Notice %d', 'wp-evo-manager'), index + 1);
  /* translators: %s: time zone name */
  const expiresHelp = sprintf(__('Optional. In the site’s time zone (%s). The notice is hidden from this time on.', 'wp-evo-manager'), timezone);
  return (
    <fieldset className={`wpem-dash-notice-edit is-${notice.level}`} data-notice={index}>
      <legend>
        {legend}
        {notice.expired && <span className="wpem-badge wpem-badge--trash">{__('Expired', 'wp-evo-manager')}</span>}
      </legend>
      <Field label={__('Title', 'wp-evo-manager')} htmlFor={`${id}-title`}>
        <input id={`${id}-title`} type="text" className="wpem-input" value={notice.title} maxLength={200} onChange={set('title')} />
      </Field>
      <Field label={__('Message', 'wp-evo-manager')} htmlFor={`${id}-text`} help={__('Plain text only (HTML tags are removed).', 'wp-evo-manager')}>
        <textarea id={`${id}-text`} className="wpem-input" rows={2} value={notice.text} maxLength={1000} onChange={set('text')} />
      </Field>
      <Field label={__('Importance', 'wp-evo-manager')} htmlFor={`${id}-level`}>
        <select id={`${id}-level`} className="wpem-input" value={notice.level} onChange={set('level')}>
          {LEVELS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={__('Link', 'wp-evo-manager')} htmlFor={`${id}-href`} help={__('Optional. A URL starting with https:// (opens in a new tab), or a screen of Evo Manager such as #/log.', 'wp-evo-manager')}>
        <input id={`${id}-href`} type="text" className="wpem-input wpem-input--code" value={notice.href} placeholder="https://… / #/…" onChange={set('href')} />
      </Field>
      <Field label={__('Show until', 'wp-evo-manager')} htmlFor={`${id}-expires`} help={expiresHelp}>
        <input
          id={`${id}-expires`}
          type="datetime-local"
          className="wpem-input"
          value={(notice.expires || '').replace(' ', 'T')}
          onChange={(e) => onChange({ ...notice, expires: e.target.value.replace('T', ' '), expired: false })}
        />
      </Field>
      <Field label={__('Show to', 'wp-evo-manager')} htmlFor={`${id}-audience`}>
        <select id={`${id}-audience`} className="wpem-input" value={notice.audience} onChange={set('audience')}>
          {AUDIENCES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="wpem-inline">
        <Button icon="trash" onClick={onRemove}>
          {__('Remove this notice', 'wp-evo-manager')}
        </Button>
      </div>
    </fieldset>
  );
}

export default function DashboardSettings({ value, onChange, disabled }) {
  const notices = value.notices;
  const setNotices = (next) => onChange({ ...value, notices: next });
  const full = notices.length >= value.max_notices;
  /* translators: %d: maximum number of notices */
  const limitText = sprintf(__('You can add up to %d notices.', 'wp-evo-manager'), value.max_notices);
  return (
    // 保存中は入力できなくする（Settings.jsx の項目と同じ）
    <fieldset className="wpem-panel wpem-form wpem-dash-settings" disabled={disabled}>
      <h2 className="wpem-panel__title">{__('Dashboard', 'wp-evo-manager')}</h2>
      <h3 className="wpem-dash-settings__sub">{__('Cards', 'wp-evo-manager')}</h3>
      <p className="wpem-muted">
        {__('Choose which cards are shown on the home screen, and their order. Cards stay in the column they were registered for; within each column they are stacked in this order, and a full-width card divides the columns before and after it. Each card is still shown only to the users listed. Cards added later by plugins or the site’s code appear next to the cards with a similar priority.', 'wp-evo-manager')}
      </p>
      <CardList widgets={value.widgets} onChange={(widgets) => onChange({ ...value, widgets })} />

      <h3 className="wpem-dash-settings__sub">{__('Notices', 'wp-evo-manager')}</h3>
      <p className="wpem-muted">{__('Banners shown above the cards on the home screen. Notices added by the site’s code are shown after these.', 'wp-evo-manager')}</p>
      {notices.map((n, i) => (
        <NoticeEditor
          key={i}
          notice={n}
          index={i}
          timezone={value.timezone}
          onChange={(next) => setNotices(notices.map((x, k) => (k === i ? next : x)))}
          onRemove={() => setNotices(notices.filter((_, k) => k !== i))}
        />
      ))}
      <div className="wpem-inline">
        <Button icon="plus-alt2" disabled={full} onClick={() => setNotices([...notices, blankNotice()])}>
          {__('Add a notice', 'wp-evo-manager')}
        </Button>
        {full && <span className="wpem-muted">{limitText}</span>}
      </div>
    </fieldset>
  );
}
