/**
 * WordPress の各種設定（一般・投稿・表示・ディスカッション・メディア・パーマリンク）と Evo 管理画面の設定。
 * 値の保存は /wpem/v1/settings（許可リスト＋sanitize_option）で行う。
 * ここにない設定項目は「標準画面で開く」から WordPress 標準の設定画面を使う。
 */
import { api, boot, errorMessage } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Button, Icon, ScreenHeader, Tabs, Field, Spinner, Checkbox, EmptyState } from '../components/ui';

const { useState, useEffect } = window.wp.element;

const WEEKDAYS = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'].map((label, value) => ({ value, label }));

const PERMALINKS = [
  { value: '', label: '基本（?p=123）' },
  { value: '/%year%/%monthnum%/%day%/%postname%/', label: '日付と投稿名' },
  { value: '/%year%/%monthnum%/%postname%/', label: '月と投稿名' },
  { value: '/archives/%post_id%', label: '数字ベース' },
  { value: '/%postname%/', label: '投稿名' },
];

const SECTIONS = {
  general: {
    label: '一般',
    classic: 'options-general.php',
    fields: [
      { key: 'blogname', label: 'サイトのタイトル' },
      { key: 'blogdescription', label: 'キャッチフレーズ' },
      { key: 'admin_email', label: '管理者メールアドレス', type: 'email', help: '管理目的で使われます。標準画面と異なり確認メールは送られず、すぐに変更されます。' },
      { key: 'users_can_register', label: 'メンバーシップ', type: 'bool', text: 'だれでもユーザー登録ができるようにする' },
      { key: 'default_role', label: '新規ユーザーのデフォルト権限グループ', type: 'select', choices: 'roles' },
      { key: 'WPLANG', label: 'サイトの言語', type: 'select', choices: 'languages' },
      { key: 'timezone_string', label: 'タイムゾーン', type: 'select', choices: 'timezones' },
      { key: 'date_format', label: '日付形式', type: 'format', presets: ['Y年n月j日', 'Y-m-d', 'm/d/Y', 'd/m/Y'] },
      { key: 'time_format', label: '時刻形式', type: 'format', presets: ['g:i A', 'H:i'] },
      { key: 'start_of_week', label: '週の始まり', type: 'select', options: WEEKDAYS, int: true },
    ],
  },
  writing: {
    label: '投稿',
    classic: 'options-writing.php',
    fields: [
      { key: 'default_category', label: '投稿用カテゴリーの初期設定', type: 'select', choices: 'categories', int: true },
      { key: 'default_post_format', label: '投稿フォーマットの初期設定', type: 'select', choices: 'formats' },
    ],
  },
  reading: {
    label: '表示',
    classic: 'options-reading.php',
    fields: [
      {
        key: 'show_on_front',
        label: 'ホームページの表示',
        type: 'radio',
        options: [
          { value: 'posts', label: '最新の投稿' },
          { value: 'page', label: '固定ページ（以下で選択）' },
        ],
      },
      { key: 'page_on_front', label: 'ホームページ', type: 'select', choices: 'pages', int: true, empty: '— 選択 —', when: (v) => v.show_on_front === 'page' },
      { key: 'page_for_posts', label: '投稿ページ', type: 'select', choices: 'pages', int: true, empty: '— 選択 —', when: (v) => v.show_on_front === 'page' },
      { key: 'posts_per_page', label: '1ページに表示する最大投稿数', type: 'number' },
      { key: 'posts_per_rss', label: 'RSS/Atom フィードで表示する最新の投稿数', type: 'number' },
      {
        key: 'rss_use_excerpt',
        label: 'フィードの各投稿に含める内容',
        type: 'radio',
        bool: true,
        options: [
          { value: false, label: '全文を表示' },
          { value: true, label: '抜粋' },
        ],
      },
      { key: 'blog_public', label: '検索エンジンでの表示', type: 'bool', invert: true, text: '検索エンジンがサイトをインデックスしないようにする' },
    ],
  },
  discussion: {
    label: 'ディスカッション',
    classic: 'options-discussion.php',
    fields: [
      { key: 'default_pingback_flag', label: '投稿のデフォルト設定', type: 'bool', text: '投稿中からリンクしたすべてのブログへの通知を試みる' },
      { key: 'default_ping_status', type: 'bool', text: '新しい投稿に対し他のブログからの通知（ピンバック・トラックバック）を受け付ける' },
      { key: 'default_comment_status', type: 'bool', text: '新しい投稿へのコメントを許可' },
      { key: 'require_name_email', label: '他のコメント設定', type: 'bool', text: 'コメントの投稿者の名前とメールアドレスの入力を必須にする' },
      { key: 'comment_registration', type: 'bool', text: 'ユーザー登録してログインしたユーザーのみコメントをつけられるようにする' },
      { key: 'close_comments_for_old_posts', type: 'bool', text: '古い投稿のコメントフォームを自動的に閉じる' },
      { key: 'close_comments_days_old', label: 'コメントを閉じるまでの日数', type: 'number' },
      { key: 'thread_comments', type: 'bool', text: 'コメントを入れ子（スレッド形式）にする' },
      { key: 'comments_notify', label: 'メール送信', type: 'bool', text: 'コメントが投稿されたとき' },
      { key: 'moderation_notify', type: 'bool', text: 'コメントがモデレーションのために保留されたとき' },
      { key: 'comment_moderation', label: 'コメント表示条件', type: 'bool', text: 'コメントを手動で承認する' },
      { key: 'comment_previously_approved', type: 'bool', text: 'すでに承認されたコメントの投稿者のコメントを許可し、それ以外のコメントを承認待ちにする' },
      { key: 'show_avatars', label: 'アバター', type: 'bool', text: 'アバターを表示する' },
    ],
  },
  media: {
    label: 'メディア',
    classic: 'options-media.php',
    fields: [
      { key: 'thumbnail_size_w', label: 'サムネイルの幅', type: 'number' },
      { key: 'thumbnail_size_h', label: 'サムネイルの高さ', type: 'number' },
      { key: 'thumbnail_crop', type: 'bool', text: 'サムネイルを実寸法にトリミングする（通常は相対的な縮小）' },
      { key: 'medium_size_w', label: '中サイズの最大幅', type: 'number' },
      { key: 'medium_size_h', label: '中サイズの最大高さ', type: 'number' },
      { key: 'large_size_w', label: '大サイズの最大幅', type: 'number' },
      { key: 'large_size_h', label: '大サイズの最大高さ', type: 'number' },
      { key: 'uploads_use_yearmonth_folders', label: 'ファイルアップロード', type: 'bool', text: 'アップロードしたファイルを年月ベースのフォルダーに整理' },
    ],
  },
  permalink: {
    label: 'パーマリンク',
    classic: 'options-permalink.php',
    fields: [
      { key: 'permalink_structure', label: 'パーマリンク構造', type: 'permalink' },
      { key: 'category_base', label: 'カテゴリーベース', help: '空欄なら「category」' },
      { key: 'tag_base', label: 'タグベース', help: '空欄なら「tag」' },
    ],
  },
  manager: {
    label: 'Evo 管理画面',
    fields: [
      {
        key: 'wpem_default_mode',
        label: 'サイト既定の管理画面',
        type: 'radio',
        options: [
          { value: 'evo', label: 'Evo 管理画面（このプラグイン）' },
          { value: 'classic', label: 'WordPress 標準の管理画面' },
        ],
        help: '各ユーザーが自分で切り替えていない場合に使われます。',
      },
    ],
  },
};

function FieldInput({ f, value, onChange, choices }) {
  const opts = f.options || (f.choices && choices[f.choices]) || [];
  switch (f.type) {
    case 'bool': {
      const checked = f.invert ? !value : !!value;
      return <Checkbox checked={checked} onChange={(c) => onChange(f.invert ? !c : c)} label={f.text} />;
    }
    case 'number':
      return <input type="number" className="wpem-input wpem-input--short" value={value} onChange={(e) => onChange(parseInt(e.target.value || '0', 10))} />;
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
            <span>カスタム:</span>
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
            <span>カスタム構造:</span>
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
  const [values, setValues] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const sec = SECTIONS[section];

  useEffect(() => {
    api('/wpem/v1/settings')
      .then((r) => {
        setData(r);
        setValues(r.values);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  if (!sec) return <EmptyState icon="warning">設定が見つかりません。</EmptyState>;

  const tabs = Object.entries(SECTIONS).map(([id, s]) => ({ id, label: s.label }));

  const save = async () => {
    setSaving(true);
    const payload = {};
    sec.fields.forEach((f) => {
      payload[f.key] = values[f.key];
    });
    try {
      const r = await api({ path: '/wpem/v1/settings', method: 'POST', data: payload });
      setData(r);
      setValues(r.values);
      app.setDirty(false);
      const errs = Object.values(r.errors || {});
      if (errs.length) app.toast(errs.join(' / '), 'error');
      else app.toast('設定を保存しました。', 'success');
      if (section === 'reading') {
        boot.site.frontPage = r.values.show_on_front === 'page' ? r.values.page_on_front : 0;
        boot.site.postsPage = r.values.show_on_front === 'page' ? r.values.page_for_posts : 0;
        app.refreshTree({ type: 'page' });
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="wpem-screen">
      <ScreenHeader title={`設定: ${sec.label}`} icon="admin-settings">
        <Button variant="primary" icon="saved" onClick={save} busy={saving} disabled={!values}>
          保存
        </Button>
        {sec.classic && (
          <a className="wpem-btn wpem-btn--ghost" href={classicHref(`${boot.site.admin}${sec.classic}`, `設定 › ${sec.label}`)}>
            <Icon name="wordpress" />
            <span>標準画面で開く</span>
          </a>
        )}
      </ScreenHeader>
      <Tabs tabs={tabs} active={section} onChange={(id) => app.navigate(href(`settings/${id}`))} />
      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
      {!values && !error && <Spinner />}
      {values && (
        <div className="wpem-form wpem-panel">
          {sec.fields
            .filter((f) => !f.when || f.when(values))
            .map((f) => (
              <Field key={f.key} label={f.label} help={f.help}>
                <FieldInput
                  f={f}
                  value={values[f.key]}
                  choices={data.choices}
                  onChange={(v) => {
                    setValues((cur) => ({ ...cur, [f.key]: v }));
                    app.setDirty(true);
                  }}
                />
              </Field>
            ))}
          {section !== 'manager' && <p className="wpem-muted">プラグインが追加した設定項目は「標準画面で開く」から編集できます。</p>}
        </div>
      )}
      {section === 'manager' && <ManagerExtras />}
    </div>
  );
}

function ManagerExtras() {
  const app = useApp();
  const switchMine = async () => {
    if (!(await app.confirm({ title: '標準の管理画面に切り替え', message: 'あなたの表示を WordPress 標準の管理画面に切り替えます。管理バーからいつでも戻せます。', okLabel: '切り替える' }))) return;
    try {
      const r = await api({ path: '/wpem/v1/mode', method: 'POST', data: { mode: 'classic' } });
      window.location.href = r.redirect;
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };
  return (
    <div className="wpem-panel wpem-form">
      <h2 className="wpem-panel__title">あなたの表示</h2>
      <p>現在、Evo 管理画面を使用しています。</p>
      <div className="wpem-inline">
        <Button icon="wordpress" onClick={switchMine}>
          標準の管理画面に切り替える
        </Button>
      </div>
      <h2 className="wpem-panel__title">復帰手段（不具合が起きたとき）</h2>
      <ul className="wpem-list">
        <li>
          URL <code>{boot.site.admin}?wpem=classic</code> を開くと、ログイン中のユーザーの表示が標準の管理画面に戻ります。
        </li>
        <li>
          <code>wp-config.php</code> に <code>define( 'WPEM_DISABLE', true );</code> を追加すると、全ユーザーで Evo 管理画面を無効にできます。
        </li>
        <li>
          それでも管理画面に入れない場合は、<code>wp-content/plugins/wp-evo-manager</code> のフォルダー名を変更するとプラグインが無効になります。
        </li>
      </ul>
      {boot.user.caps.activate_plugins && (
        <>
          <h2 className="wpem-panel__title">導入前の状態・利用の終了</h2>
          <p>
            <a href={href('setup')}>導入・復元（セットアップ）</a> から、導入前のプラグイン有効化状態への復元や、このプラグインの利用終了ができます。
          </p>
        </>
      )}
    </div>
  );
}
