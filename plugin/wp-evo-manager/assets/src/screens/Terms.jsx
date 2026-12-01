/**
 * カテゴリー・タグ・カスタムタクソノミーの管理。コア REST /wp/v2/{rest_base} を使う。
 */
import { api, apiList, qs, taxonomy, taxPath, errorMessage, decodeEntities } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Field, TextInput, Select, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect, useMemo } = window.wp.element;

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

const EMPTY = { name: '', slug: '', parent: 0, description: '' };

/** 階層型は親子順に並べ、深さを付ける。 */
function orderAsTree(terms) {
  const byParent = {};
  terms.forEach((t) => {
    (byParent[t.parent] = byParent[t.parent] || []).push(t);
  });
  const out = [];
  const seen = new Set();
  const walk = (parent, depth) => {
    (byParent[parent] || []).forEach((t) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      out.push({ ...t, depth });
      walk(t.id, depth + 1);
    });
  };
  walk(0, 0);
  // 親が取得範囲外の孤立ターム
  terms.forEach((t) => !seen.has(t.id) && out.push({ ...t, depth: 0 }));
  return out;
}

/** 子孫の ID（親に自分自身や子孫を選べないようにする）。 */
function descendantsOf(id, terms) {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    terms.forEach((t) => {
      if (ids.has(t.parent) && !ids.has(t.id)) {
        ids.add(t.id);
        grew = true;
      }
    });
  }
  return ids;
}

export default function Terms({ taxonomy: taxName }) {
  const app = useApp();
  const tax = taxonomy(taxName);
  const [terms, setTerms] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(null); // null = 新規追加
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!tax) return;
    try {
      const all = [];
      for (let page = 1; page <= 10; page++) {
        // 編集用（context=edit）の取得は管理する権限が必要。権限がなければ閲覧用で一覧だけ表示する
        const r = await apiList(qs(taxPath(taxName), { context: tax.caps.manage ? 'edit' : 'view', per_page: 100, page, orderby: 'name', hide_empty: false }));
        all.push(...r.items);
        if (page >= r.pages) break;
      }
      setTerms(all);
      setError('');
    } catch (e) {
      setTerms([]);
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    load();
  }, [taxName]);

  const ordered = useMemo(() => {
    if (!terms) return [];
    const list = tax && tax.hierarchical ? orderAsTree(terms) : terms.map((t) => ({ ...t, depth: 0 }));
    const f = filter.trim().toLowerCase();
    if (!f) return list;
    return list.filter((t) => decodeEntities(t.name).toLowerCase().includes(f) || (t.slug || '').toLowerCase().includes(f));
  }, [terms, filter]);

  if (!tax) {
    return (
      <div className="wpem-screen">
        <EmptyState icon="warning">このタクソノミーは利用できません。</EmptyState>
      </div>
    );
  }

  const set = (k) => (v) => {
    setForm((f) => ({ ...f, [k]: v }));
    app.setDirty(true);
  };

  const startEdit = async (t) => {
    // 保存中は切り替えない。入力中の内容があれば、破棄してよいか確かめる（画面内の切り替えなので移動時の確認は効かない）
    if (busy) return;
    if (app.isDirty()) {
      const ok = await app.confirm({ title: '未保存の変更があります', message: '入力中の内容は保存されていません。破棄して別の項目を編集しますか？', okLabel: '破棄する', danger: true });
      if (!ok) return;
    }
    setEditing(t);
    setForm({ name: decodeEntities(t.name), slug: safeDecode(t.slug || ''), parent: t.parent || 0, description: t.description || '' });
    app.setDirty(false);
  };
  const reset = () => {
    setEditing(null);
    setForm(EMPTY);
    app.setDirty(false);
  };

  const save = async () => {
    if (!form.name.trim()) {
      app.toast('名前を入力してください。', 'error');
      return;
    }
    const data = { name: form.name.trim(), description: form.description };
    if (form.slug.trim()) data.slug = form.slug.trim();
    if (tax.hierarchical) data.parent = parseInt(form.parent, 10) || 0;
    setBusy(true);
    try {
      await api({ path: editing ? `${taxPath(taxName)}/${editing.id}` : taxPath(taxName), method: 'POST', data });
      app.toast(editing ? `「${data.name}」を更新しました。` : `「${data.name}」を追加しました。`, 'success');
      reset();
      load();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (t) => {
    const ok = await app.confirm({
      title: `${tax.singular || tax.label}を削除`,
      message: `「${decodeEntities(t.name)}」を削除します。${tax.hierarchical ? '子の項目は親の階層へ移動します。' : ''}割り当てられていたコンテンツからは外れます（コンテンツは削除されません）。`,
      okLabel: '削除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api({ path: qs(`${taxPath(taxName)}/${t.id}`, { force: true }), method: 'DELETE' });
      app.toast('削除しました。', 'success');
      if (editing && editing.id === t.id) reset();
      load();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const parentOptions = () => {
    const exclude = editing ? descendantsOf(editing.id, terms || []) : new Set();
    return [
      { value: 0, label: 'なし（最上位）' },
      ...orderAsTree(terms || [])
        .filter((t) => !exclude.has(t.id))
        .map((t) => ({ value: t.id, label: `${'— '.repeat(t.depth)}${decodeEntities(t.name)}` })),
    ];
  };

  const canEdit = tax.caps.edit;
  const canManage = tax.caps.manage;

  return (
    <div className="wpem-screen">
      <ScreenHeader title={tax.label} icon={tax.hierarchical ? 'category' : 'tag'} sub={terms ? `${terms.length} 件` : ''} />
      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
      <div className="wpem-split">
        <div className="wpem-panel">
          {canManage || (editing && canEdit) ? (
            // 保存中は入力できなくする（保存後の初期化で、送信後の入力が消えないように）
            <fieldset className="wpem-form" disabled={busy}>
              <h2 className="wpem-section-title">{editing ? `「${decodeEntities(editing.name)}」を編集` : `新規${tax.singular || tax.label}を追加`}</h2>
              <Field label="名前">
                <TextInput value={form.name} onChange={set('name')} onKeyDown={(e) => e.key === 'Enter' && save()} />
              </Field>
              <Field label="スラッグ" help="URL に使われる文字列です。空欄の場合は名前から自動生成されます。">
                <TextInput value={form.slug} onChange={set('slug')} />
              </Field>
              {tax.hierarchical && (
                <Field label="親">
                  <Select value={form.parent} onChange={set('parent')} options={parentOptions()} />
                </Field>
              )}
              <Field label="説明">
                <textarea className="wpem-input" rows={4} value={form.description} onChange={(e) => set('description')(e.target.value)} />
              </Field>
              <div className="wpem-form__actions">
                <Button variant="primary" icon={editing ? 'saved' : 'plus-alt2'} busy={busy} onClick={save}>
                  {editing ? '更新' : '追加'}
                </Button>
                {editing && <Button onClick={reset}>キャンセル</Button>}
              </div>
            </fieldset>
          ) : (
            <p className="wpem-muted">項目を追加する権限がありません。</p>
          )}
        </div>

        <div>
          <div className="wpem-toolbar">
            <input type="search" className="wpem-input" placeholder="絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="絞り込み" />
          </div>
          <div className="wpem-panel">
            {!terms ? (
              <Spinner />
            ) : ordered.length === 0 ? (
              <EmptyState icon={tax.hierarchical ? 'category' : 'tag'}>{filter ? '該当する項目はありません。' : 'まだ登録されていません。'}</EmptyState>
            ) : (
              <table className="wpem-table">
                <thead>
                  <tr>
                    <th>名前</th>
                    <th className="wpem-hide-sm">スラッグ</th>
                    <th className="wpem-num">件数</th>
                    <th className="wpem-hide-sm">説明</th>
                  </tr>
                </thead>
                <tbody>
                  {ordered.map((t) => (
                    <tr key={t.id} className={editing && editing.id === t.id ? 'is-selected' : ''}>
                      <td>
                        <span className="wpem-term-name" style={{ paddingLeft: `${t.depth * 1.2}em` }}>
                          {t.depth > 0 && <span className="wpem-muted">{'— '.repeat(t.depth)}</span>}
                          {canEdit ? (
                            <button type="button" className="wpem-link-btn" onClick={() => startEdit(t)}>
                              <strong>{decodeEntities(t.name)}</strong>
                            </button>
                          ) : (
                            <strong>{decodeEntities(t.name)}</strong>
                          )}
                        </span>
                        <div className="wpem-row-actions" style={{ paddingLeft: `${t.depth * 1.2}em` }}>
                          {canEdit && (
                            <button type="button" className="wpem-link-btn" onClick={() => startEdit(t)}>
                              編集
                            </button>
                          )}
                          {tax.caps.delete && (
                            <button type="button" className="wpem-link-btn is-danger" onClick={() => remove(t)}>
                              削除
                            </button>
                          )}
                          {t.link && (
                            <a href={t.link} target="_blank" rel="noreferrer">
                              表示 <Icon name="external" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="wpem-hide-sm">{safeDecode(t.slug || '')}</td>
                      <td className="wpem-num">{t.count}</td>
                      <td className="wpem-muted wpem-hide-sm">{t.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
