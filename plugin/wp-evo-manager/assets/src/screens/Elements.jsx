/**
 * 部品（MODX の「エレメント管理」にあたる画面）。
 *
 * WordPress に既にある部品を、MODX のスニペット・チャンクのように一覧する。
 * 他のプラグイン等のショートコード（中身は PHP）は閲覧と挿入のみ。パターン・フォームの編集は WordPress 標準の画面で行う。
 * この管理画面で作る HTML の断片のショートコード（MODX のチャンクにあたる）だけは、ここで追加・編集できる。
 */
import { api, boot, qs, errorMessage, formatDate } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { loadElements, groupByProvider, copyText, FILTER_THRESHOLD } from '../lib/elements';
import { Button, Icon, ScreenHeader, Tabs, Spinner, EmptyState, StatusBadge, Modal, Field, TextInput } from '../components/ui';
import { HtmlEditor } from '../components/ContentEditor';

const { useState, useEffect, useRef, Fragment } = window.wp.element;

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
  const code = `[${tag || '名前'}${Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`)
    .join('')}]`;
  return enclose ? `${code}…[/${tag || '名前'}]` : code;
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
      app.toast(`[${saved.tag}] を保存しました。`, 'success');
      onSaved(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={item ? `ショートコードの編集 — [${item.tag}]` : 'ショートコードを作成'}
      onClose={onClose}
      width="min(880px, 96vw)"
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button variant="primary" icon="saved" onClick={save} busy={busy}>
            保存
          </Button>
        </>
      }
    >
      <div className="wpem-shortcode-editor">
        {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
        <Field label="名前" htmlFor="wpem-sc-tag" help="半角の英小文字・数字・ハイフン・アンダースコア。既にあるショートコードと同じ名前は使えません。">
          <div className="wpem-shortcode-editor__tag">
            <span aria-hidden="true">[</span>
            <TextInput id="wpem-sc-tag" value={tag} onChange={(v) => setTag(v.toLowerCase())} placeholder="cta_button" maxLength={50} />
            <span aria-hidden="true">]</span>
          </div>
        </Field>
        <Field label="説明" htmlFor="wpem-sc-desc">
          <TextInput id="wpem-sc-desc" value={description} onChange={setDescription} placeholder="例: お問い合わせへのボタン" />
        </Field>
        <Field
          label="中身（HTML）"
          help={
            <>
              <code>{'{属性名}'}</code> の位置に属性の値が入ります。<code>{'{属性名|既定値}'}</code> で省略したときの値、<code>{'{content}'}</code> で [名前]…[/名前] で囲んだ中身を入れられます。PHP などのコードは実行されません。
            </>
          }
        >
          <HtmlEditor id="wpem-sc-template" initial={template} onChange={setTemplate} apiRef={editorApi} height={240} />
        </Field>
        <Field label="使い方">
          <code className="wpem-elements__code">{sampleCode(tag.trim(), template)}</code>
        </Field>
        <div className="wpem-notice wpem-notice--warning">
          このプラグインを停止・削除すると、本文中の [{tag.trim() || '名前'}] は展開されず、そのまま表示されます。
        </div>
      </div>
    </Modal>
  );
}

const TABS = [
  { id: 'shortcodes', label: 'ショートコード', icon: 'shortcode', modx: 'スニペット' },
  { id: 'patterns', label: 'パターン', icon: 'block-default', modx: 'チャンク' },
  { id: 'forms', label: 'フォーム', icon: 'feedback', modx: 'スニペットの呼び出し' },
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
  if (!data) return <span className="wpem-muted">検索中…</span>;
  if (!data.items.length) return <span className="wpem-muted">使用しているコンテンツはありません。</span>;
  return (
    <ul className="wpem-usage">
      {data.items.map((n) => (
        <li key={n.id}>
          <a className={`wpem-title-link is-${n.status}`} href={href(`resource/${n.id}`)}>
            {n.title || '(無題)'}
          </a>{' '}
          <span className="wpem-muted">({n.id})</span> <StatusBadge status={n.status} />
        </li>
      ))}
      {data.more && <li className="wpem-muted">ほかにもあります（最新の 50 件まで表示）</li>}
    </ul>
  );
}

function CopyButton({ text }) {
  const app = useApp();
  return (
    <Button
      variant="ghost"
      icon="clipboard"
      onClick={async () => app.toast((await copyText(text)) ? 'コピーしました。' : 'コピーできませんでした。', 'info')}
    >
      コピー
    </Button>
  );
}

export default function Elements({ tab: initialTab }) {
  const app = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(null); // 使用箇所を開いている要素
  const [editing, setEditing] = useState(null); // 自作のショートコードの編集: 'new' | 定義
  const tab = TABS.find((t) => t.id === initialTab) ? initialTab : 'shortcodes';

  const reload = () =>
    loadElements(true)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    reload();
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
      title: 'ショートコードを削除',
      message: `[${s.tag}] を削除しますか？ 本文で使っている箇所は展開されず、[${s.tag}] がそのまま表示されるようになります。先に「使用箇所」を確認してください。`,
      okLabel: '削除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api({ path: `/wpem/v1/shortcodes/${s.custom}`, method: 'DELETE' });
      app.toast(`[${s.tag}] を削除しました。`, 'success');
      reload();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const q = filter.trim().toLowerCase();
  const match = (...texts) => !q || texts.some((t) => String(t || '').toLowerCase().includes(q));
  const current = TABS.find((t) => t.id === tab);

  return (
    <div className="wpem-screen wpem-elements">
      <ScreenHeader title="部品" icon="screenoptions" sub="ショートコード・パターン・フォーム（MODX のエレメントにあたります）">
        {tab === 'shortcodes' && canEditShortcodes() && (
          <Button variant="primary" icon="plus-alt2" onClick={() => setEditing('new')}>
            ショートコードを作成
          </Button>
        )}
        {tab === 'patterns' && (
          <>
            <a className="wpem-btn wpem-btn--primary" href={classicHref(`${app.boot.site.admin}post-new.php?post_type=wp_block`, 'パターンを作成')}>
              <Icon name="plus-alt2" />
              <span>パターンを作成</span>
            </a>
            <a className="wpem-btn wpem-btn--default" href={classicHref(`${app.boot.site.admin}edit.php?post_type=wp_block`, 'パターン')}>
              <Icon name="wordpress" />
              <span>パターンの管理（標準画面）</span>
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
        tabs={TABS.map((t) => ({ id: t.id, label: t.label, badge: data ? data[t.id].length : undefined }))}
        active={tab}
        onChange={(id) => {
          setFilter('');
          app.navigate(href(`elements/${id}`));
        }}
      />
      <div className="wpem-panel wpem-panel--flush">
        <div className="wpem-elements__head">
          <span className="wpem-muted">
            {tab === 'shortcodes'
              ? 'MODX の「スニペット」「チャンク」に近いものです。「ショートコードを作成」で、属性を差し込める HTML の断片を作れます。'
              : `MODX の「${current.modx}」に近いものです。`}
            本文エディタの「部品を挿入」から、カーソル位置に差し込めます。
          </span>
          {data && data[tab].length > FILTER_THRESHOLD && (
            <input type="search" className="wpem-input wpem-elements__filter" placeholder="絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="絞り込み" />
          )}
        </div>
        {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
        {!data && !error && <Spinner />}

        {data && tab === 'shortcodes' && (
          <table className="wpem-table">
            <tbody>
              {groupByProvider(data.shortcodes.filter((s) => match(s.tag, s.provider.name))).map((g) => (
                <Fragment key={g.key}>
                  <tr className="wpem-elements__group">
                    <th colSpan={3}>
                      <Icon name={g.provider.type === 'core' ? 'wordpress' : g.provider.type === 'theme' ? 'admin-appearance' : g.provider.type === 'custom' ? 'edit' : 'admin-plugins'} /> {g.provider.name}
                      <span className="wpem-muted"> {g.items.length}</span>
                    </th>
                  </tr>
                  {g.items.map((s) => (
                    <Fragment key={s.tag}>
                      <tr>
                        <td>
                          <code className="wpem-elements__code">{s.code}</code>
                        </td>
                        <td className="wpem-muted">{s.custom ? s.description || '（説明なし）' : g.provider.type === 'core' ? 'WordPress 標準' : g.provider.name}</td>
                        <td className="wpem-col-actions">
                          {s.custom && canEditShortcodes() && (
                            <>
                              <Button variant="ghost" icon="edit" onClick={() => editShortcode(s.custom)}>
                                編集
                              </Button>
                              <Button variant="danger-ghost" icon="trash" onClick={() => deleteShortcode(s)}>
                                削除
                              </Button>
                            </>
                          )}
                          <Button variant="ghost" icon="search" onClick={() => setOpen(open === s.tag ? null : s.tag)}>
                            使用箇所
                          </Button>
                          <CopyButton text={s.code} />
                        </td>
                      </tr>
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
              パターンはまだありません。ブロックエディターで作成した「パターン」（旧: 再利用ブロック）がここに表示されます。
            </EmptyState>
          ) : (
            <table className="wpem-table">
              <thead>
                <tr>
                  <th>パターン</th>
                  <th>種類</th>
                  <th>更新</th>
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
                          <strong>{p.title || '(無題)'}</strong> <span className="wpem-muted">({p.id})</span>
                          <div className="wpem-muted wpem-elements__preview">{p.preview}</div>
                        </td>
                        <td>{p.synced ? <span className="wpem-badge wpem-badge--info" title="1 か所直すと、使っているすべてのページに反映されます">同期（チャンク相当）</span> : <span className="wpem-badge">非同期（ひな形）</span>}</td>
                        <td className="wpem-muted wpem-nowrap">{formatDate(p.modified)}</td>
                        <td className="wpem-col-actions">
                          {p.synced && (
                            <Button variant="ghost" icon="search" onClick={() => setOpen(open === `p${p.id}` ? null : `p${p.id}`)}>
                              使用箇所
                            </Button>
                          )}
                          <a className="wpem-btn wpem-btn--ghost" href={classicHref(p.edit_url, p.title)}>
                            <Icon name="edit" />
                            <span>編集</span>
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
            <EmptyState icon="feedback">フォームはありません（Contact Form 7 のフォームがここに表示されます）。</EmptyState>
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
                            使用箇所
                          </Button>
                          <a className="wpem-btn wpem-btn--ghost" href={classicHref(f.edit_url, f.title)}>
                            <Icon name="edit" />
                            <span>編集</span>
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
