/**
 * 部品（MODX の「エレメント管理」にあたる画面）。
 *
 * WordPress に既にある部品を、MODX のスニペット・チャンクのように一覧する。
 * 他のプラグイン等のショートコード（中身は PHP）は閲覧と挿入のみ。パターン・フォームの編集は WordPress 標準の画面で行う。
 * この管理画面で作る HTML の断片のショートコード（MODX のチャンクにあたる）だけは、ここで追加・編集できる。
 * 「カスタムフィールド」のタブ（MODX のテンプレート変数の一覧にあたる）は ElementsFields.jsx。定義の一覧だけで、取得も別の API。
 */
import { api, boot, qs, errorMessage, formatDate } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { loadElements, groupByProvider, copyText, FILTER_THRESHOLD } from '../lib/elements';
import { Button, Icon, ScreenHeader, Tabs, Spinner, EmptyState, StatusBadge, Modal, Field, TextInput } from '../components/ui';
import { HtmlEditor } from '../components/ContentEditor';
import FieldsOverview, { canManageAcf, fieldsCount } from './ElementsFields';

const { useState, useEffect, useRef, Fragment, createInterpolateElement } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

/** 名前が未入力のときに、挿入例などへ出す仮の名前 */
const placeholderName = () => _x('name', 'shortcode name placeholder', 'wp-evo-manager');

const canEditShortcodes = () => !!(boot.user && boot.user.caps && boot.user.caps.edit_theme_options);

/** ひな形の {属性名} から、挿入例を作る（サーバーの Custom_Shortcodes::sample_code と同じ規則） */
function sampleCode(tag, template) {
  const attrs = {};
  let enclose = false;
  (template || '').replace(/\{([a-z0-9_-]+)(?:\|([^{}]*))?\}/gi, (m, name, def) => {
    const n = name.toLowerCase();
    if (n === 'content') enclose = true;
    else if (!(n in attrs)) attrs[n] = def || '';
    return m;
  });
  const code = `[${tag || placeholderName()}${Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`)
    .join('')}]`;
  return enclose ? `${code}…[/${tag || placeholderName()}]` : code;
}

/** 自作のショートコードの作成・編集（HTML の断片。PHP は実行しない） */
function ShortcodeEditor({ item, onClose, onSaved }) {
  const app = useApp();
  const [tag, setTag] = useState(item ? item.tag : '');
  const [description, setDescription] = useState(item ? item.description : '');
  const [template, setTemplate] = useState(item ? item.template : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editorApi = useRef(null);

  const save = async () => {
    const latest = editorApi.current ? editorApi.current() : template;
    setBusy(true);
    setError('');
    try {
      const saved = await api({ path: item ? `/wpem/v1/shortcodes/${item.id}` : '/wpem/v1/shortcodes', method: 'POST', data: { tag: tag.trim(), description, template: latest } });
      /* translators: %s: shortcode tag */
      app.toast(sprintf(__('[%s] was saved.', 'wp-evo-manager'), saved.tag), 'success');
      onSaved(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={
        item
          ? /* translators: %s: shortcode tag */
            sprintf(__('Edit shortcode — [%s]', 'wp-evo-manager'), item.tag)
          : __('Create shortcode', 'wp-evo-manager')
      }
      onClose={onClose}
      width="min(880px, 96vw)"
      footer={
        <>
          <Button onClick={onClose}>{__('Cancel', 'wp-evo-manager')}</Button>
          <Button variant="primary" icon="saved" onClick={save} busy={busy}>
            {__('Save', 'wp-evo-manager')}
          </Button>
        </>
      }
    >
      <div className="wpem-shortcode-editor">
        {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
        <Field label={__('Name', 'wp-evo-manager')} htmlFor="wpem-sc-tag" help={__('Lowercase letters, digits, hyphens, and underscores. You cannot use the name of an existing shortcode.', 'wp-evo-manager')}>
          <div className="wpem-shortcode-editor__tag">
            <span aria-hidden="true">[</span>
            <TextInput id="wpem-sc-tag" value={tag} onChange={(v) => setTag(v.toLowerCase())} placeholder="cta_button" maxLength={50} />
            <span aria-hidden="true">]</span>
          </div>
        </Field>
        <Field label={__('Description', 'wp-evo-manager')} htmlFor="wpem-sc-desc">
          <TextInput id="wpem-sc-desc" value={description} onChange={setDescription} placeholder={__('e.g. A button linking to the contact page', 'wp-evo-manager')} />
        </Field>
        <Field
          label={__('Content (HTML)', 'wp-evo-manager')}
          help={createInterpolateElement(
            __('<code>{attribute}</code> is replaced with the value of the attribute. Use <code>{attribute|default}</code> to set the value used when it is omitted, and <code>{content}</code> to insert the content enclosed in [name]…[/name]. PHP and other code is not executed.', 'wp-evo-manager'),
            { code: <code /> }
          )}
        >
          <HtmlEditor id="wpem-sc-template" label={__('Content (HTML)', 'wp-evo-manager')} initial={template} onChange={setTemplate} apiRef={editorApi} height={240} />
        </Field>
        <Field label={__('How to use', 'wp-evo-manager')}>
          <code className="wpem-elements__code">{sampleCode(tag.trim(), template)}</code>
        </Field>
        <div className="wpem-notice wpem-notice--warning">
          {sprintf(/* translators: %s: shortcode tag */ __('If this plugin is deactivated or deleted, [%s] in your content will not be expanded and will be displayed as is.', 'wp-evo-manager'), tag.trim() || placeholderName())}
        </div>
      </div>
    </Modal>
  );
}

const TABS = [
  {
    id: 'shortcodes',
    label: __('Shortcodes', 'wp-evo-manager'),
    icon: 'shortcode',
    hint: __('These are similar to MODX “snippets” and “chunks”. Use “Create shortcode” to make an HTML fragment that accepts attributes. You can insert them at the cursor position from “Insert element” in the content editor.', 'wp-evo-manager'),
  },
  {
    id: 'patterns',
    label: __('Patterns', 'wp-evo-manager'),
    icon: 'block-default',
    hint: __('These are similar to MODX “chunks”. You can insert them at the cursor position from “Insert element” in the content editor.', 'wp-evo-manager'),
  },
  {
    id: 'forms',
    label: __('Forms', 'wp-evo-manager'),
    icon: 'feedback',
    hint: __('These are similar to MODX “snippet calls”. You can insert them at the cursor position from “Insert element” in the content editor.', 'wp-evo-manager'),
  },
  {
    id: 'fields',
    label: __('Custom fields', 'wp-evo-manager'),
    icon: 'forms',
    hint: __('These are similar to MODX “template variables”. This is a list of the definitions; the values are edited on the “Custom fields” tab of each edit screen.', 'wp-evo-manager'),
  },
];

/** 使用箇所（クリックで開く） */
function Usage({ kind, keyName }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api(qs('/wpem/v1/elements/usage', { kind, key: keyName }))
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [kind, keyName]);
  if (error) return <div className="wpem-notice wpem-notice--error">{error}</div>;
  if (!data) return <span className="wpem-muted">{__('Searching…', 'wp-evo-manager')}</span>;
  if (!data.items.length) return <span className="wpem-muted">{__('No content uses this.', 'wp-evo-manager')}</span>;
  return (
    <ul className="wpem-usage">
      {data.items.map((n) => (
        <li key={n.id}>
          <a className={`wpem-title-link is-${n.status}`} href={href(`resource/${n.id}`)}>
            {n.title || __('(no title)', 'wp-evo-manager')}
          </a>{' '}
          <span className="wpem-muted">({n.id})</span> <StatusBadge status={n.status} />
        </li>
      ))}
      {data.more && <li className="wpem-muted">{__('There are more (only the latest 50 are shown).', 'wp-evo-manager')}</li>}
    </ul>
  );
}

/** ツリーからのメニュー・一覧（[wpem_menu]・[wpem_list]）の使い方: 属性の一覧と、コピーできる使用例 */
function BuiltinDocs({ item }) {
  return (
    <div className="wpem-elements__docs">
      <table className="wpem-table wpem-elements__attrs">
        <thead>
          <tr>
            <th>{__('Attribute', 'wp-evo-manager')}</th>
            <th>{__('Default', 'wp-evo-manager')}</th>
            <th>{__('Description', 'wp-evo-manager')}</th>
          </tr>
        </thead>
        <tbody>
          {item.attributes.map(([name, def, text]) => (
            <tr key={name}>
              <td>
                <code>{name}</code>
              </td>
              <td>{def ? <code>{def}</code> : <span className="wpem-muted">—</span>}</td>
              <td>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {item.notes.map((n) => (
        <p key={n} className="wpem-muted">
          {n}
        </p>
      ))}
      <strong>{__('Examples', 'wp-evo-manager')}</strong>
      <ul className="wpem-elements__examples">
        {item.examples.map((code) => (
          <li key={code}>
            <code className="wpem-elements__code">{code}</code> <CopyButton text={code} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function CopyButton({ text }) {
  const app = useApp();
  return (
    <Button
      variant="ghost"
      icon="clipboard"
      onClick={async () => app.toast((await copyText(text)) ? __('Copied.', 'wp-evo-manager') : __('Could not copy.', 'wp-evo-manager'), 'info')}
    >
      {__('Copy', 'wp-evo-manager')}
    </Button>
  );
}

export default function Elements({ tab: initialTab }) {
  const app = useApp();
  const [data, setData] = useState(null);
  const [fields, setFields] = useState(null); // カスタムフィールドの定義（そのタブを開いたときだけ読む）
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(null); // 使用箇所を開いている要素
  const [editing, setEditing] = useState(null); // 自作のショートコードの編集: 'new' | 定義
  const [docs, setDocs] = useState(null); // 使い方を開いている組み込みのショートコード
  const tab = TABS.find((t) => t.id === initialTab) ? initialTab : 'shortcodes';

  const reload = () =>
    loadElements(true)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  const reloadFields = () =>
    api('/wpem/v1/elements/fields')
      .then(setFields)
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    reload();
    if (tab === 'fields') reloadFields();
  }, []);

  const editShortcode = async (id) => {
    try {
      const list = await api('/wpem/v1/shortcodes');
      const item = list.find((x) => x.id === id);
      if (item) setEditing(item);
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };
  const deleteShortcode = async (s) => {
    const ok = await app.confirm({
      title: __('Delete shortcode', 'wp-evo-manager'),
      /* translators: %1$s: shortcode tag (used twice) */
      message: sprintf(__('Delete [%1$s]? Where it is used in content, it will no longer be expanded and [%1$s] will be displayed as is. Check “Where used” first.', 'wp-evo-manager'), s.tag),
      okLabel: __('Delete', 'wp-evo-manager'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api({ path: `/wpem/v1/shortcodes/${s.custom}`, method: 'DELETE' });
      /* translators: %s: shortcode tag */
      app.toast(sprintf(__('[%s] was deleted.', 'wp-evo-manager'), s.tag), 'success');
      reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const q = filter.trim().toLowerCase();
  const match = (...texts) => !q || texts.some((t) => String(t || '').toLowerCase().includes(q));
  const current = TABS.find((t) => t.id === tab);
  const badge = (id) => {
    if (id === 'fields') return fields ? fieldsCount(fields) : undefined;
    return data ? data[id].length : undefined;
  };
  // 絞り込み欄を出すか（数件なら一覧を見たほうが早い）
  const filterable = tab === 'fields' ? fields && fieldsCount(fields) > FILTER_THRESHOLD : data && data[tab].length > FILTER_THRESHOLD;

  return (
    <div className="wpem-screen wpem-elements">
      <ScreenHeader title={__('Elements', 'wp-evo-manager')} icon="screenoptions" sub={__('Shortcodes, patterns, forms, and custom fields (the MODX equivalent of elements)', 'wp-evo-manager')}>
        {tab === 'shortcodes' && canEditShortcodes() && (
          <Button variant="primary" icon="plus-alt2" onClick={() => setEditing('new')}>
            {__('Create shortcode', 'wp-evo-manager')}
          </Button>
        )}
        {tab === 'patterns' && (
          <>
            <a className="wpem-btn wpem-btn--primary" href={classicHref(`${app.boot.site.admin}post-new.php?post_type=wp_block`, __('Create pattern', 'wp-evo-manager'))}>
              <Icon name="plus-alt2" />
              <span>{__('Create pattern', 'wp-evo-manager')}</span>
            </a>
            <a className="wpem-btn wpem-btn--default" href={classicHref(`${app.boot.site.admin}edit.php?post_type=wp_block`, __('Patterns', 'wp-evo-manager'))}>
              <Icon name="wordpress" />
              <span>{__('Manage patterns (standard admin)', 'wp-evo-manager')}</span>
            </a>
          </>
        )}
        {tab === 'fields' && canManageAcf(fields) && (
          <>
            <a className="wpem-btn wpem-btn--primary" href={href('elements/fields/new')}>
              <Icon name="plus-alt2" />
              <span>{__('Create field group', 'wp-evo-manager')}</span>
            </a>
          </>
        )}
      </ScreenHeader>
      {editing && (
        <ShortcodeEditor
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      <Tabs
        tabs={TABS.map((t) => ({ id: t.id, label: t.label, badge: badge(t.id) }))}
        active={tab}
        onChange={(id) => {
          setFilter('');
          app.navigate(href(`elements/${id}`));
        }}
      />
      <div className="wpem-panel wpem-panel--flush">
        <div className="wpem-elements__head">
          <span className="wpem-muted">{current.hint}</span>
          {filterable && (
            <input type="search" className="wpem-input wpem-elements__filter" placeholder={__('Filter', 'wp-evo-manager')} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={__('Filter', 'wp-evo-manager')} />
          )}
        </div>
        {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
        {!(tab === 'fields' ? fields : data) && !error && <Spinner />}

        {tab === 'fields' && fields && <FieldsOverview fields={fields} filter={filter} onChanged={reloadFields} />}

        {data && tab === 'shortcodes' && (
          <table className="wpem-table">
            <tbody>
              {groupByProvider(data.shortcodes.filter((s) => match(s.tag, s.provider.name))).map((g) => (
                <Fragment key={g.key}>
                  <tr className="wpem-elements__group">
                    <th colSpan={3}>
                      <Icon name={g.provider.type === 'core' ? 'wordpress' : g.provider.type === 'theme' ? 'admin-appearance' : g.provider.type === 'custom' ? 'edit' : g.provider.type === 'builtin' ? 'networking' : 'admin-plugins'} /> {g.provider.name}
                      <span className="wpem-muted"> {g.items.length}</span>
                    </th>
                  </tr>
                  {g.items.map((s) => (
                    <Fragment key={s.tag}>
                      <tr>
                        <td>
                          <code className="wpem-elements__code">{s.code}</code>
                        </td>
                        <td className="wpem-muted">{s.builtin ? s.description : s.custom ? s.description || __('(no description)', 'wp-evo-manager') : g.provider.type === 'core' ? __('WordPress built-in', 'wp-evo-manager') : g.provider.name}</td>
                        <td className="wpem-col-actions">
                          {s.custom && canEditShortcodes() && (
                            <>
                              <Button variant="ghost" icon="edit" onClick={() => editShortcode(s.custom)}>
                                {__('Edit', 'wp-evo-manager')}
                              </Button>
                              <Button variant="danger-ghost" icon="trash" onClick={() => deleteShortcode(s)}>
                                {__('Delete', 'wp-evo-manager')}
                              </Button>
                            </>
                          )}
                          {s.builtin && (
                            <Button variant="ghost" icon="editor-help" aria-expanded={docs === s.tag} onClick={() => setDocs(docs === s.tag ? null : s.tag)}>
                              {__('How to use', 'wp-evo-manager')}
                            </Button>
                          )}
                          <Button variant="ghost" icon="search" onClick={() => setOpen(open === s.tag ? null : s.tag)}>
                            {__('Where used', 'wp-evo-manager')}
                          </Button>
                          <CopyButton text={s.code} />
                        </td>
                      </tr>
                      {s.builtin && docs === s.tag && (
                        <tr className="wpem-elements__usage">
                          <td colSpan={3}>
                            <BuiltinDocs item={s} />
                          </td>
                        </tr>
                      )}
                      {open === s.tag && (
                        <tr className="wpem-elements__usage">
                          <td colSpan={3}>
                            <Usage kind="shortcode" keyName={s.tag} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}

        {data && tab === 'patterns' &&
          (data.patterns.length === 0 ? (
            <EmptyState icon="block-default">
              {__('There are no patterns yet. “Patterns” (formerly reusable blocks) created in the block editor are listed here.', 'wp-evo-manager')}
            </EmptyState>
          ) : (
            <table className="wpem-table">
              <thead>
                <tr>
                  <th>{__('Pattern', 'wp-evo-manager')}</th>
                  <th>{__('Type', 'wp-evo-manager')}</th>
                  <th>{__('Updated', 'wp-evo-manager')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.patterns
                  .filter((p) => match(p.title, p.preview))
                  .map((p) => (
                    <Fragment key={p.id}>
                      <tr>
                        <td>
                          <strong>{p.title || __('(no title)', 'wp-evo-manager')}</strong> <span className="wpem-muted">({p.id})</span>
                          <div className="wpem-muted wpem-elements__preview">{p.preview}</div>
                        </td>
                        <td>{p.synced ? <span className="wpem-badge wpem-badge--info" title={__('Editing it in one place updates every page that uses it', 'wp-evo-manager')}>{__('Synced (like a chunk)', 'wp-evo-manager')}</span> : <span className="wpem-badge">{__('Not synced (template)', 'wp-evo-manager')}</span>}</td>
                        <td className="wpem-muted wpem-nowrap">{formatDate(p.modified)}</td>
                        <td className="wpem-col-actions">
                          {p.synced && (
                            <Button variant="ghost" icon="search" onClick={() => setOpen(open === `p${p.id}` ? null : `p${p.id}`)}>
                              {__('Where used', 'wp-evo-manager')}
                            </Button>
                          )}
                          <a className="wpem-btn wpem-btn--ghost" href={classicHref(p.edit_url, p.title)}>
                            <Icon name="edit" />
                            <span>{__('Edit', 'wp-evo-manager')}</span>
                          </a>
                          <CopyButton text={p.code} />
                        </td>
                      </tr>
                      {open === `p${p.id}` && (
                        <tr className="wpem-elements__usage">
                          <td colSpan={4}>
                            <Usage kind="pattern" keyName={String(p.id)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
              </tbody>
            </table>
          ))}

        {data && tab === 'forms' &&
          (data.forms.length === 0 ? (
            <EmptyState icon="feedback">{__('There are no forms (Contact Form 7 forms are listed here).', 'wp-evo-manager')}</EmptyState>
          ) : (
            <table className="wpem-table">
              <tbody>
                {data.forms
                  .filter((f) => match(f.title, f.code))
                  .map((f) => (
                    <Fragment key={f.id}>
                      <tr>
                        <td>
                          <strong>{f.title}</strong> <span className="wpem-muted">{f.provider}</span>
                          <div>
                            <code className="wpem-elements__code">{f.code}</code>
                          </div>
                        </td>
                        <td className="wpem-col-actions">
                          <Button variant="ghost" icon="search" onClick={() => setOpen(open === `f${f.id}` ? null : `f${f.id}`)}>
                            {__('Where used', 'wp-evo-manager')}
                          </Button>
                          <a className="wpem-btn wpem-btn--ghost" href={classicHref(f.edit_url, f.title)}>
                            <Icon name="edit" />
                            <span>{__('Edit', 'wp-evo-manager')}</span>
                          </a>
                          <CopyButton text={f.code} />
                        </td>
                      </tr>
                      {open === `f${f.id}` && (
                        <tr className="wpem-elements__usage">
                          <td colSpan={2}>
                            <Usage kind="shortcode" keyName={f.tag} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
              </tbody>
            </table>
          ))}
      </div>
    </div>
  );
}
