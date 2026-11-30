/**
 * エレメント（MODX の「エレメント管理」にあたる画面）。
 *
 * WordPress に既にある部品を、MODX のスニペット・チャンクのように一覧する。閲覧と挿入のための画面で、
 * ショートコードの中身（プラグインの PHP）は編集しない。パターン・フォームの編集は WordPress 標準の画面で行う。
 */
import { api, qs, errorMessage, formatDate } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { loadElements, groupByProvider, copyText, FILTER_THRESHOLD } from '../lib/elements';
import { Button, Icon, ScreenHeader, Tabs, Spinner, EmptyState, StatusBadge } from '../components/ui';

const { useState, useEffect, Fragment } = window.wp.element;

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
  const tab = TABS.find((t) => t.id === initialTab) ? initialTab : 'shortcodes';

  useEffect(() => {
    loadElements(true)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const q = filter.trim().toLowerCase();
  const match = (...texts) => !q || texts.some((t) => String(t || '').toLowerCase().includes(q));
  const current = TABS.find((t) => t.id === tab);

  return (
    <div className="wpem-screen wpem-elements">
      <ScreenHeader title="部品" icon="screenoptions" sub="ショートコード・パターン・フォーム（MODX のエレメントにあたります）">
        {tab === 'patterns' && (
          <a className="wpem-btn wpem-btn--default" href={classicHref(`${app.boot.site.admin}edit.php?post_type=wp_block`, 'パターン')}>
            <Icon name="wordpress" />
            <span>パターンの管理（標準画面）</span>
          </a>
        )}
      </ScreenHeader>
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
            MODX の「{current.modx}」に近いものです。本文エディタの「部品を挿入」から、カーソル位置に差し込めます。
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
                      <Icon name={g.provider.type === 'core' ? 'wordpress' : g.provider.type === 'theme' ? 'admin-appearance' : 'admin-plugins'} /> {g.provider.name}
                      <span className="wpem-muted"> {g.items.length}</span>
                    </th>
                  </tr>
                  {g.items.map((s) => (
                    <Fragment key={s.tag}>
                      <tr>
                        <td>
                          <code className="wpem-elements__code">{s.code}</code>
                        </td>
                        <td className="wpem-muted">{g.provider.type === 'core' ? 'WordPress 標準' : g.provider.name}</td>
                        <td className="wpem-col-actions">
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
