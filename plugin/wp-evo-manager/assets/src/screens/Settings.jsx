/**
 * WordPress の各種設定（一般・投稿・表示・ディスカッション・メディア・パーマリンク）と Evo 管理画面の設定。
 * 値の保存は /wpem/v1/settings（許可リスト＋sanitize_option）で行う。
 * ここにない設定項目は「標準画面で開く」から WordPress 標準の設定画面を使う。
 */
import { api, boot, errorMessage, updateBoot } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { useDirtyForm, useLoad } from '../lib/hooks';
import { Button, Icon, ScreenHeader, Tabs, Field, Checkbox, EmptyState, Notice, LoadState } from '../components/ui';
import RecoveryInfo from '../components/RecoveryInfo';
import DashboardSettings, { dashboardPayload } from '../components/dashboard/DashboardSettings';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

const WEEKDAYS = [__('Sunday', 'wp-evo-manager'), __('Monday', 'wp-evo-manager'), __('Tuesday', 'wp-evo-manager'), __('Wednesday', 'wp-evo-manager'), __('Thursday', 'wp-evo-manager'), __('Friday', 'wp-evo-manager'), __('Saturday', 'wp-evo-manager')].map((label, value) => ({ value, label }));

const PERMALINKS = [
  { value: '', label: __('Plain (?p=123)', 'wp-evo-manager') },
  { value: '/%year%/%monthnum%/%day%/%postname%/', label: __('Day and name', 'wp-evo-manager') },
  { value: '/%year%/%monthnum%/%postname%/', label: __('Month and name', 'wp-evo-manager') },
  { value: '/archives/%post_id%', label: __('Numeric', 'wp-evo-manager') },
  { value: '/%postname%/', label: __('Post name', 'wp-evo-manager') },
];

const SECTIONS = {
  general: {
    label: __('General', 'wp-evo-manager'),
    classic: 'options-general.php',
    fields: [
      { key: 'blogname', label: __('Site Title', 'wp-evo-manager') },
      { key: 'blogdescription', label: __('Tagline', 'wp-evo-manager') },
      { key: 'admin_email', label: __('Administration Email Address', 'wp-evo-manager'), type: 'email', help: __('Used for admin purposes. Unlike the standard admin, no confirmation email is sent and the change takes effect immediately.', 'wp-evo-manager') },
      { key: 'users_can_register', label: __('Membership', 'wp-evo-manager'), type: 'bool', text: __('Anyone can register', 'wp-evo-manager') },
      { key: 'default_role', label: __('New User Default Role', 'wp-evo-manager'), type: 'select', choices: 'roles' },
      { key: 'WPLANG', label: __('Site Language', 'wp-evo-manager'), type: 'select', choices: 'languages' },
      { key: 'timezone_string', label: __('Timezone', 'wp-evo-manager'), type: 'select', choices: 'timezones' },
      { key: 'date_format', label: __('Date Format', 'wp-evo-manager'), type: 'format', presets: ['Y年n月j日', 'Y-m-d', 'm/d/Y', 'd/m/Y'] },
      { key: 'time_format', label: __('Time Format', 'wp-evo-manager'), type: 'format', presets: ['g:i A', 'H:i'] },
      { key: 'start_of_week', label: __('Week Starts On', 'wp-evo-manager'), type: 'select', options: WEEKDAYS, int: true },
    ],
  },
  writing: {
    label: __('Writing', 'wp-evo-manager'),
    classic: 'options-writing.php',
    fields: [
      { key: 'default_category', label: __('Default Post Category', 'wp-evo-manager'), type: 'select', choices: 'categories', int: true },
      { key: 'default_post_format', label: __('Default Post Format', 'wp-evo-manager'), type: 'select', choices: 'formats' },
    ],
  },
  reading: {
    label: __('Reading', 'wp-evo-manager'),
    classic: 'options-reading.php',
    fields: [
      {
        key: 'show_on_front',
        label: __('Your homepage displays', 'wp-evo-manager'),
        type: 'radio',
        options: [
          { value: 'posts', label: __('Your latest posts', 'wp-evo-manager') },
          { value: 'page', label: __('A static page (select below)', 'wp-evo-manager') },
        ],
      },
      { key: 'page_on_front', label: __('Homepage', 'wp-evo-manager'), type: 'page', when: (v) => v.show_on_front === 'page' },
      { key: 'page_for_posts', label: __('Posts page', 'wp-evo-manager'), type: 'page', when: (v) => v.show_on_front === 'page' },
      { key: 'posts_per_page', label: __('Blog pages show at most', 'wp-evo-manager'), type: 'number' },
      { key: 'posts_per_rss', label: __('Syndication feeds show the most recent', 'wp-evo-manager'), type: 'number' },
      {
        key: 'rss_use_excerpt',
        label: __('For each post in a feed, include', 'wp-evo-manager'),
        type: 'radio',
        bool: true,
        options: [
          { value: false, label: __('Full text', 'wp-evo-manager') },
          { value: true, label: __('Excerpt', 'wp-evo-manager') },
        ],
      },
      { key: 'blog_public', label: __('Search engine visibility', 'wp-evo-manager'), type: 'bool', invert: true, text: __('Discourage search engines from indexing this site', 'wp-evo-manager') },
    ],
  },
  discussion: {
    label: __('Discussion', 'wp-evo-manager'),
    classic: 'options-discussion.php',
    fields: [
      { key: 'default_pingback_flag', label: __('Default post settings', 'wp-evo-manager'), type: 'bool', text: __('Attempt to notify any blogs linked to from the post', 'wp-evo-manager') },
      { key: 'default_ping_status', type: 'bool', text: __('Allow link notifications from other blogs (pingbacks and trackbacks) on new posts', 'wp-evo-manager') },
      { key: 'default_comment_status', type: 'bool', text: __('Allow people to submit comments on new posts', 'wp-evo-manager') },
      { key: 'require_name_email', label: __('Other comment settings', 'wp-evo-manager'), type: 'bool', text: __('Comment author must fill out name and email', 'wp-evo-manager') },
      { key: 'comment_registration', type: 'bool', text: __('Users must be registered and logged in to comment', 'wp-evo-manager') },
      { key: 'close_comments_for_old_posts', type: 'bool', text: __('Automatically close comments on old posts', 'wp-evo-manager') },
      { key: 'close_comments_days_old', label: __('Days before comments are closed', 'wp-evo-manager'), type: 'number' },
      { key: 'thread_comments', type: 'bool', text: __('Enable threaded (nested) comments', 'wp-evo-manager') },
      { key: 'comments_notify', label: __('Email me whenever', 'wp-evo-manager'), type: 'bool', text: __('Anyone posts a comment', 'wp-evo-manager') },
      { key: 'moderation_notify', type: 'bool', text: __('A comment is held for moderation', 'wp-evo-manager') },
      { key: 'comment_moderation', label: __('Before a comment appears', 'wp-evo-manager'), type: 'bool', text: __('Comment must be manually approved', 'wp-evo-manager') },
      { key: 'comment_previously_approved', type: 'bool', text: __('Allow comments from authors with a previously approved comment and hold all others for moderation', 'wp-evo-manager') },
      { key: 'show_avatars', label: __('Avatars', 'wp-evo-manager'), type: 'bool', text: __('Show Avatars', 'wp-evo-manager') },
    ],
  },
  media: {
    label: __('Media', 'wp-evo-manager'),
    classic: 'options-media.php',
    fields: [
      { key: 'thumbnail_size_w', label: __('Thumbnail width', 'wp-evo-manager'), type: 'number' },
      { key: 'thumbnail_size_h', label: __('Thumbnail height', 'wp-evo-manager'), type: 'number' },
      { key: 'thumbnail_crop', type: 'bool', text: __('Crop thumbnail to exact dimensions (normally thumbnails are proportional)', 'wp-evo-manager') },
      { key: 'medium_size_w', label: __('Medium size max width', 'wp-evo-manager'), type: 'number' },
      { key: 'medium_size_h', label: __('Medium size max height', 'wp-evo-manager'), type: 'number' },
      { key: 'large_size_w', label: __('Large size max width', 'wp-evo-manager'), type: 'number' },
      { key: 'large_size_h', label: __('Large size max height', 'wp-evo-manager'), type: 'number' },
      { key: 'uploads_use_yearmonth_folders', label: __('Uploading Files', 'wp-evo-manager'), type: 'bool', text: __('Organize my uploads into month- and year-based folders', 'wp-evo-manager') },
    ],
  },
  permalink: {
    label: __('Permalinks', 'wp-evo-manager'),
    classic: 'options-permalink.php',
    fields: [
      { key: 'permalink_structure', label: __('Permalink structure', 'wp-evo-manager'), type: 'permalink' },
      { key: 'category_base', label: __('Category base', 'wp-evo-manager'), help: __('Defaults to “category” when left blank.', 'wp-evo-manager') },
      { key: 'tag_base', label: __('Tag base', 'wp-evo-manager'), help: __('Defaults to “tag” when left blank.', 'wp-evo-manager') },
    ],
  },
  manager: {
    label: __('Evo Manager', 'wp-evo-manager'),
    fields: [
      {
        key: 'wpem_default_mode',
        label: __('Site default admin screen', 'wp-evo-manager'),
        type: 'radio',
        options: [
          { value: 'evo', label: __('Evo Manager (this plugin)', 'wp-evo-manager') },
          { value: 'classic', label: __('Standard WordPress admin', 'wp-evo-manager') },
        ],
        help: __('Used when a user has not chosen one themselves.', 'wp-evo-manager'),
      },
      // 本文エディタ（リッチテキスト）のスタイル。MODX の editor_css_path・editor_css_selectors にあたる
      {
        key: 'wpem_editor_css_mode',
        label: __('Theme editor styles', 'wp-evo-manager'),
        type: 'radio',
        options: [
          { value: 'theme', label: __('Use the theme’s editor styles, plus the stylesheets below', 'wp-evo-manager') },
          { value: 'custom', label: __('Use only the stylesheets below', 'wp-evo-manager') },
          { value: 'none', label: __('None (WordPress defaults only)', 'wp-evo-manager') },
        ],
        help: __('Styles applied to the content inside the rich text editor, so that it looks closer to the public page. The theme’s editor styles are the ones it registers with add_editor_style().', 'wp-evo-manager'),
      },
      {
        key: 'wpem_editor_css',
        label: __('Editor stylesheets', 'wp-evo-manager'),
        type: 'textarea',
        code: true,
        placeholder: '{theme}/editor-style.css',
        help: __('One URL per line. Only stylesheets on this site can be used. A path such as /wp-content/… is read from this site, and {theme} is replaced with the URL of the active theme’s folder.', 'wp-evo-manager'),
        when: (v) => v.wpem_editor_css_mode !== 'none',
      },
      {
        key: 'wpem_editor_style_formats',
        label: __('Style formats', 'wp-evo-manager'),
        type: 'textarea',
        code: true,
        placeholder: 'Note=note',
        help: __('One per line, as “Label=class”. They are listed in a “Formats” menu on the editor toolbar; choosing one wraps the selected text in a span with that class. Write “Label=tag.class” (for example “Lead=p.lead”) to add the class to the paragraph or other element at the cursor instead.', 'wp-evo-manager'),
      },
      // 並び順の方式（includes/class-rest-tree.php の OPTION_SPARSE）
      {
        key: 'wpem_sparse_order',
        label: __('Menu order values', 'wp-evo-manager'),
        type: 'bool',
        text: __('Store the order as spaced values (10, 20, 30…)', 'wp-evo-manager'),
        help: __('When on, moving a page in the tree rewrites only that page, which is much faster when a page has thousands of child pages, but the “Order” field shows values with gaps (such as 15 or 2505). New pages and pages moved to another parent are placed last, and duplicates right after the original. When off, the children of the destination are renumbered 0, 1, 2… on every move. Switching does not change existing values; they are renumbered the next time a sibling is moved.', 'wp-evo-manager'),
      },
      // 編集画面の AI アシスタント（includes/class-ai-assistant.php）
      {
        key: 'wpem_ai_enabled',
        label: __('AI assistant', 'wp-evo-manager'),
        type: 'bool',
        text: __('Show the AI assistant on the edit screen', 'wp-evo-manager'),
        help: __('Lets anyone who can edit an article ask AI to review or proofread it, suggest titles and excerpts, and help with writing. It uses the AI provider set up in Settings → Connectors (an API key from Anthropic, Google, OpenAI or another provider is required, and usage is billed by the provider). The article being edited is sent to that provider.', 'wp-evo-manager'),
      },
      {
        key: 'wpem_log_enabled',
        label: __('Activity log', 'wp-evo-manager'),
        type: 'bool',
        text: __('Record activity', 'wp-evo-manager'),
        help: __('Records who created, edited, published, trashed, restored, deleted or moved content, and logins. IP addresses are not stored. Entries are kept for up to 90 days and 5,000 entries. When turned off, nothing new is recorded.', 'wp-evo-manager'),
      },
      // サイトの停止（MODX の「サイトの状態: オフライン」にあたる。includes/class-maintenance.php）
      {
        key: 'wpem_site_status',
        label: __('Site status', 'wp-evo-manager'),
        type: 'radio',
        options: [
          { value: 'online', label: __('Online', 'wp-evo-manager') },
          { value: 'offline', label: __('Offline (visitors see a maintenance page)', 'wp-evo-manager') },
        ],
        help: __('While offline, visitors get an HTTP 503 response instead of the site (feeds, sitemaps and the REST API included). The admin screens and the login screen keep working.', 'wp-evo-manager'),
      },
      {
        key: 'wpem_offline_mode',
        label: __('Visitors see', 'wp-evo-manager'),
        type: 'radio',
        options: [
          { value: 'message', label: __('A message', 'wp-evo-manager') },
          { value: 'page', label: __('This page', 'wp-evo-manager') },
        ],
        when: (v) => v.wpem_site_status === 'offline',
      },
      {
        key: 'wpem_offline_message',
        label: __('Message', 'wp-evo-manager'),
        type: 'textarea',
        placeholder: __('The site is under maintenance. Please check back soon.', 'wp-evo-manager'),
        help: __('Leave blank to use the default message.', 'wp-evo-manager'),
        when: (v) => v.wpem_site_status === 'offline' && v.wpem_offline_mode !== 'page',
      },
      {
        key: 'wpem_offline_page',
        label: __('Page to show', 'wp-evo-manager'),
        type: 'page',
        published: true,
        help: __('The page is shown with the theme at every address. If no page is selected, or the page is no longer published, the message is shown instead.', 'wp-evo-manager'),
        when: (v) => v.wpem_site_status === 'offline' && v.wpem_offline_mode === 'page',
      },
      {
        key: 'wpem_offline_roles',
        label: __('Who can still see the site', 'wp-evo-manager'),
        type: 'roles',
        help: __('If none is selected, logged-in users who can edit posts (contributors and above) see the site as usual. Administrators can always see it.', 'wp-evo-manager'),
        when: (v) => v.wpem_site_status === 'offline',
      },
    ],
  },
};

/**
 * 固定ページを選ぶ項目。全ページを選択肢として並べず（ページが数千件あると設定の API が大きくなるため）、
 * 編集画面の親の選択と同じく、ツリーのクリックで選ぶ（app.startPick）。いまの値はタイトルと ID で出す。
 * published: サイトの停止中に表示するページ（公開中・パスワードなし・投稿ページ以外。サーバーでも確かめる）
 */
function PageField({ f, value, onChange, titles, onTitle }) {
  const app = useApp();
  const picking = app.pick && app.pick.purpose === `setting-${f.key}`;
  const pick = () =>
    app.startPick({
      type: 'page',
      purpose: `setting-${f.key}`,
      label: __('Click the page to use in the tree', 'wp-evo-manager'),
      onPick: (node) => {
        let error = '';
        if (!node.id) error = __('Choose a page.', 'wp-evo-manager');
        else if (f.published && node.status !== 'publish') error = __('Choose a published page.', 'wp-evo-manager');
        else if (f.published && node.password) error = __('Choose a page that is not password protected.', 'wp-evo-manager');
        else if (f.published && node.is_posts) error = __('The posts page cannot be used.', 'wp-evo-manager');
        else if (!['publish', 'private', 'draft'].includes(node.status)) error = __('Choose a published, private or draft page.', 'wp-evo-manager');
        if (error) {
          app.toast(error, 'error');
          // 選び直せるよう、選ぶモードを続ける
          return false;
        }
        onTitle(node.id, node.title || __('(no title)', 'wp-evo-manager'));
        onChange(node.id);
        return undefined;
      },
    });
  // ほかの画面へ移ったら、選ぶモードをやめる（この画面の値へ書き込まないように）
  const appRef = useRef(app);
  appRef.current = app;
  useEffect(
    () => () => {
      const a = appRef.current;
      if (a.pick && a.pick.purpose === `setting-${f.key}`) a.cancelPick();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 画面から外れるときだけ動かす。f.key は項目ごとに決まった値で、最新の app は appRef で見る
    []
  );
  let label = __('(not selected)', 'wp-evo-manager');
  if (value && titles[value] !== undefined) label = `${titles[value] || __('(no title)', 'wp-evo-manager')} (${value})`;
  /* translators: %d: page ID */
  else if (value) label = sprintf(__('Page not found (ID %d)', 'wp-evo-manager'), value);
  return (
    <div className="wpem-parent-field" data-setting={f.key}>
      <span className="wpem-parent-field__value">
        <Icon name="admin-page" /> {label}
      </span>
      <Button icon="location" onClick={pick} variant={picking ? 'primary' : 'default'}>
        {__('Select from tree', 'wp-evo-manager')}
      </Button>
      {value > 0 && (
        <Button variant="ghost" onClick={() => onChange(0)}>
          {_x('Clear', 'page selection', 'wp-evo-manager')}
        </Button>
      )}
    </div>
  );
}

function FieldInput({ f, value, onChange, choices }) {
  const opts = f.options || (f.choices && choices[f.choices]) || [];
  switch (f.type) {
    case 'bool': {
      const checked = f.invert ? !value : !!value;
      return <Checkbox checked={checked} onChange={(c) => onChange(f.invert ? !c : c)} label={f.text} />;
    }
    case 'number':
      return <input type="number" className="wpem-input wpem-input--short" value={value} onChange={(e) => onChange(parseInt(e.target.value || '0', 10))} />;
    case 'textarea':
      // code: URL・クラス名など、等幅で書く項目（本文エディタのスタイル）
      return (
        <textarea
          id={`wpem-setting-${f.key}`}
          className={f.code ? 'wpem-input wpem-code' : 'wpem-input'}
          rows={f.code ? 4 : 3}
          spellCheck={f.code ? false : undefined}
          placeholder={f.placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'roles': {
      // 権限グループの複数選択（管理者は常に対象なので出さない）
      const list = Array.isArray(value) ? value : [];
      return (
        <div className="wpem-radios">
          {(choices.roles || [])
            .filter((o) => o.value !== 'administrator')
            .map((o) => (
              <Checkbox key={o.value} checked={list.includes(o.value)} label={o.label} onChange={(c) => onChange(c ? [...list, o.value] : list.filter((x) => x !== o.value))} />
            ))}
        </div>
      );
    }
    case 'email':
      return <input type="email" className="wpem-input" value={value} onChange={(e) => onChange(e.target.value)} />;
    case 'select':
      return (
        <select className="wpem-input" value={value} onChange={(e) => onChange(f.int ? parseInt(e.target.value, 10) : e.target.value)}>
          {f.empty && <option value={0}>{f.empty}</option>}
          {opts.map((o) => (
            <option key={String(o.value)} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'radio':
      return (
        <div className="wpem-radios">
          {opts.map((o) => (
            <label key={String(o.value)} className="wpem-check">
              <input type="radio" checked={value === o.value} onChange={() => onChange(o.value)} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      );
    case 'format':
      return (
        <div className="wpem-radios">
          {f.presets.map((p) => (
            <label key={p} className="wpem-check">
              <input type="radio" checked={value === p} onChange={() => onChange(p)} />
              <code>{p}</code>
            </label>
          ))}
          <label className="wpem-check">
            <input type="radio" checked={!f.presets.includes(value)} onChange={() => onChange(value)} />
            <span>{__('Custom:', 'wp-evo-manager')}</span>
            <input type="text" className="wpem-input wpem-input--short" value={value} onChange={(e) => onChange(e.target.value)} />
          </label>
        </div>
      );
    case 'permalink': {
      const preset = PERMALINKS.find((p) => p.value === value);
      return (
        <div className="wpem-radios">
          {PERMALINKS.map((p) => (
            <label key={p.value} className="wpem-check">
              <input type="radio" checked={value === p.value} onChange={() => onChange(p.value)} />
              <span>{p.label}</span> <code className="wpem-muted">{boot.site.home.replace(/\/$/, '')}{p.value || '/?p=123'}</code>
            </label>
          ))}
          <label className="wpem-check">
            <input type="radio" checked={!preset} onChange={() => onChange(value || '/%category%/%postname%/')} />
            <span>{__('Custom structure:', 'wp-evo-manager')}</span>
            <input type="text" className="wpem-input" value={value} onChange={(e) => onChange(e.target.value)} />
          </label>
        </div>
      );
    }
    default:
      return <input type="text" className="wpem-input" value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}

export default function Settings({ section }) {
  const app = useApp();
  const [data, setData] = useState(null);
  const editForm = useDirtyForm(null);
  const values = editForm.values;
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({}); // 保存できなかった項目（キー => 理由）
  const sec = SECTIONS[section];
  // Evo 管理画面の節の「ダッシュボード」（カードの並び・非表示とお知らせ）。GET/POST /wpem/v1/dashboard/settings。
  // 変えたときだけ、「保存」でほかの項目と一緒に保存する
  const [dash, setDash] = useState(null);
  const [dashDirty, setDashDirty] = useState(false);
  const [dashError, setDashError] = useState(null);

  // ページを選ぶ項目の、選んだページのタイトル（ID => タイトル）。読み込んだ値のものはサーバーが返し、ツリーで選んだら足す
  const [pageTitles, setPageTitles] = useState({});

  useLoad((alive) => {
    api('/wpem/v1/settings')
      .then((r) => {
        if (!alive()) return;
        setData(r);
        setPageTitles(r.page_titles || {});
        editForm.setValues(r.values);
      })
      .catch((e) => alive() && setError(errorMessage(e)));
  }, []);

  useLoad((alive) => {
    if (section !== 'manager' || dash) return;
    api('/wpem/v1/dashboard/settings')
      .then((r) => alive() && setDash(r))
      .catch((e) => alive() && setDashError(errorMessage(e)));
  }, [section]);
  const changeDash = (next) => {
    setDash(next);
    setDashDirty(true);
    editForm.markDirty();
  };

  if (!sec) return <EmptyState icon="warning">{__('Settings not found.', 'wp-evo-manager')}</EmptyState>;

  const tabs = Object.entries(SECTIONS).map(([id, s]) => ({ id, label: s.label }));

  const save = async () => {
    // ツリーからページを選んでいる途中なら、選ぶモードを終える（応答を待つ間に選んだ値が、保存の応答で消えないように。
    // 選び終えた値はそのまま送る）
    if (app.pick && String(app.pick.purpose || '').startsWith('setting-')) app.cancelPick();
    setSaving(true);
    // ダッシュボードの設定を先に保存する（お知らせのリンク先などが直せなければ、ほかの項目も保存せずに知らせる）
    if (section === 'manager' && dash && dashDirty) {
      try {
        setDash(await api({ path: '/wpem/v1/dashboard/settings', method: 'POST', data: dashboardPayload(dash) }));
        setDashDirty(false);
      } catch (e) {
        app.toast(errorMessage(e), 'error');
        setSaving(false);
        return;
      }
    }
    const payload = {};
    sec.fields.forEach((f) => {
      payload[f.key] = values[f.key];
    });
    try {
      const r = await api({ path: '/wpem/v1/settings', method: 'POST', data: payload });
      setData(r);
      setPageTitles((t) => ({ ...t, ...(r.page_titles || {}) }));
      const failed = r.errors || {};
      setFieldErrors(failed);
      const errs = Object.values(failed);
      if (errs.length) {
        // 保存できなかった項目は、入力を残して直せるようにする（未保存のまま）
        const kept = {};
        Object.keys(failed).forEach((k) => {
          if (k in payload) kept[k] = payload[k];
        });
        editForm.setValues({ ...r.values, ...kept });
        app.toast(errs.join(' / '), 'error');
      } else {
        editForm.load(r.values);
        app.toast(__('Settings saved.', 'wp-evo-manager'), 'success');
      }
      // 本文エディタのスタイルは、再読み込みなしで次に開くエディタから反映する
      if (r.editor) updateBoot('editor', r.editor);
      // AI アシスタントのオン・オフも、再読み込みなしで次に開く編集画面から反映する
      if (r.ai) updateBoot('ai', r.ai);
      // パーマリンクの変更で .htaccess に書き込めなかったときなど
      if (r.notice) app.toast(r.notice, 'error');
      if (section === 'manager') {
        app.setSiteOffline(r.values.wpem_site_status === 'offline');
        updateBoot('site', { sparseOrder: !!r.values.wpem_sparse_order });
      }
      if (section === 'reading') {
        // ツリーを読み直す前に書き換える（読み直したツリーと、そのあとに開く画面が新しい値で描くように）
        const pageFront = r.values.show_on_front === 'page';
        updateBoot('site', { frontPage: pageFront ? r.values.page_on_front : 0, postsPage: pageFront ? r.values.page_for_posts : 0 });
        app.refreshTree({ type: 'page' });
      }
      // パーマリンクが変わると、ツリーの「サイトで表示」「公開ページを表示」の URL も変わる
      if (section === 'permalink') app.refreshTree();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  /* translators: %s: settings section name */
  const title = sprintf(__('Settings: %s', 'wp-evo-manager'), sec.label);
  /* translators: %s: settings section name */
  const classicLabel = sprintf(__('Settings › %s', 'wp-evo-manager'), sec.label);

  return (
    <div className="wpem-screen">
      <ScreenHeader title={title} icon="admin-settings">
        <Button variant="primary" icon="saved" onClick={save} busy={saving} disabled={!values}>
          {__('Save', 'wp-evo-manager')}
        </Button>
        {sec.classic && (
          <a className="wpem-btn wpem-btn--ghost" href={classicHref(`${boot.site.admin}${sec.classic}`, classicLabel)}>
            <Icon name="wordpress" />
            <span>{__('Open in the standard admin', 'wp-evo-manager')}</span>
          </a>
        )}
      </ScreenHeader>
      <Tabs tabs={tabs} active={section} onChange={(id) => app.navigate(href(`settings/${id}`))} />
      <LoadState error={error} ready={!!values} />
      {values && (
        // 保存中は入力できなくする（送信後の入力が、保存の応答で上書きされて消えないように）
        <fieldset className="wpem-form wpem-panel" disabled={saving}>
          {sec.fields
            .filter((f) => !f.when || f.when(values))
            .map((f) => (
              <Field key={f.key} label={f.label} help={f.help}>
                {f.type === 'page' ? (
                  <PageField f={f} value={Number(values[f.key]) || 0} onChange={editForm.field(f.key)} titles={pageTitles} onTitle={(id, title) => setPageTitles((t) => ({ ...t, [id]: title }))} />
                ) : (
                  <FieldInput f={f} value={values[f.key]} choices={data.choices} onChange={editForm.field(f.key)} />
                )}
                {fieldErrors[f.key] && (
                  <p className="wpem-field__error" role="alert" data-error={f.key}>
                    {fieldErrors[f.key]}
                  </p>
                )}
              </Field>
            ))}
          {section !== 'manager' && <p className="wpem-muted">{__('Settings added by plugins can be edited via “Open in the standard admin”.', 'wp-evo-manager')}</p>}
        </fieldset>
      )}
      {section === 'manager' && dashError && <Notice type="error">{dashError}</Notice>}
      {section === 'manager' && dash && <DashboardSettings value={dash} onChange={changeDash} disabled={saving} />}
      {section === 'manager' && <ManagerExtras />}
    </div>
  );
}

function ManagerExtras() {
  const app = useApp();
  const switchMine = async () => {
    if (!(await app.confirm({ title: _x('Switch to the standard admin', 'dialog title', 'wp-evo-manager'), message: __('Your view will switch to the standard WordPress admin. You can switch back at any time from the admin bar.', 'wp-evo-manager'), okLabel: __('Switch', 'wp-evo-manager') }))) return;
    try {
      const r = await api({ path: '/wpem/v1/mode', method: 'POST', data: { mode: 'classic' } });
      window.location.href = r.redirect;
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };
  return (
    <div className="wpem-panel wpem-form">
      <h2 className="wpem-panel__title">{__('Your view', 'wp-evo-manager')}</h2>
      <p>{__('You are currently using Evo Manager.', 'wp-evo-manager')}</p>
      <div className="wpem-inline">
        <Button icon="wordpress" onClick={switchMine}>
          {__('Switch to the standard admin', 'wp-evo-manager')}
        </Button>
      </div>
      <h2 className="wpem-panel__title">{__('How to switch back if something goes wrong', 'wp-evo-manager')}</h2>
      <RecoveryInfo />
      <h2 className="wpem-panel__title">{__('To stop using this plugin', 'wp-evo-manager')}</h2>
      <p>{__('Deactivate and delete WP Evo Manager on the Plugins screen. Content you created or edited stays as it is. Deleting the plugin also erases its settings (such as each user’s view preference).', 'wp-evo-manager')}</p>
    </div>
  );
}
