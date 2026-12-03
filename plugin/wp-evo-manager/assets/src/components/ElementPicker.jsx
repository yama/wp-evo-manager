/**
 * 本文エディタの「部品を挿入」（MODX のエレメントにあたる）。ショートコード・パターン・フォームを選んで、カーソル位置に差し込む。
 */
import { boot, errorMessage, postType } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useLoad } from '../lib/hooks';
import { loadElements, groupByProvider, FILTER_THRESHOLD } from '../lib/elements';
import { isQuick } from '../lib/quick';
import { Modal, Tabs, Icon, Button, Field, Select, LoadState } from './ui';

const { useState, useEffect } = window.wp.element;
const { __, sprintf } = window.wp.i18n;

/** ツリーからのメニュー・一覧（[wpem_menu]・[wpem_list]）の、フォームの内容から挿入するコードを作る */
export function treeShortcodeCode(f) {
  const attrs = [];
  if (f.tag === 'wpem_list') {
    attrs.push(`type="${f.type}"`);
    if (f.parent !== '') attrs.push(`parent="${f.parent}"`);
    if (f.parent !== '' && f.depth > 1) attrs.push(`depth="${f.depth}"`);
    attrs.push(`limit="${f.limit}"`);
  } else {
    if (f.parent !== '' && f.parent !== 'root') attrs.push(`parent="${f.parent}"`);
    if (f.depth !== 2) attrs.push(`depth="${f.depth}"`);
  }
  return `[${[f.tag, ...attrs].join(' ')}]`;
}

/** [wpem_menu]・[wpem_list] の属性を選ぶ小さなフォーム（親はツリーのクリックでも選べる） */
function TreeShortcodeForm({ item, form, setForm, onInsert, onBack, onPickParent }) {
  const isList = form.tag === 'wpem_list';
  const t = postType(form.type);
  const hierarchical = !!(t && t.hierarchical);
  const number = (v, min, max) => Math.max(min, Math.min(max, parseInt(v, 10) || min));
  const parentOptions = [
    ...(isList ? [{ value: '', label: __('All items of this type', 'wp-evo-manager') }] : []),
    { value: 'root', label: __('Top level', 'wp-evo-manager') },
    { value: 'current', label: __('The page being viewed', 'wp-evo-manager') },
    /* translators: 1: page title, 2: page ID */
    ...(form.picked ? [{ value: String(form.picked.id), label: sprintf(__('%1$s (ID: %2$s)', 'wp-evo-manager'), form.picked.title || __('(no title)', 'wp-evo-manager'), form.picked.id) }] : []),
  ];
  return (
    <div className="wpem-picker wpem-picker-form">
      <p className="wpem-muted">{item.description}</p>
      {isList && (
        <Field label={__('Type', 'wp-evo-manager')} htmlFor="wpem-ts-type">
          <Select
            id="wpem-ts-type"
            value={form.type}
            onChange={(v) => setForm({ ...form, type: v, parent: '', picked: null })}
            options={(boot.postTypes || []).filter((x) => x.public).map((x) => ({ value: x.name, label: x.label }))}
          />
        </Field>
      )}
      {(!isList || hierarchical) && (
        <Field label={isList ? __('Parent', 'wp-evo-manager') : __('Start from', 'wp-evo-manager')} htmlFor="wpem-ts-parent">
          <div className="wpem-inline">
            <Select id="wpem-ts-parent" value={form.parent} onChange={(v) => setForm({ ...form, parent: v })} options={parentOptions} />
            {!isQuick && (
              <Button icon="location" onClick={onPickParent}>
                {__('Select from tree', 'wp-evo-manager')}
              </Button>
            )}
          </div>
        </Field>
      )}
      {(!isList || (hierarchical && form.parent !== '')) && (
        <Field label={__('Depth', 'wp-evo-manager')} htmlFor="wpem-ts-depth" help={isList ? __('1 lists children only; 2 or more includes descendants.', 'wp-evo-manager') : __('How many levels to show (up to 10).', 'wp-evo-manager')}>
          <input id="wpem-ts-depth" type="number" min={1} max={10} className="wpem-input wpem-input--short" value={form.depth} onChange={(e) => setForm({ ...form, depth: number(e.target.value, 1, 10) })} />
        </Field>
      )}
      {isList && (
        <Field label={__('Number of items', 'wp-evo-manager')} htmlFor="wpem-ts-limit">
          <input id="wpem-ts-limit" type="number" min={1} max={100} className="wpem-input wpem-input--short" value={form.limit} onChange={(e) => setForm({ ...form, limit: number(e.target.value, 1, 100) })} />
        </Field>
      )}
      <Field label={__('Code to insert', 'wp-evo-manager')} help={__('Other attributes are described on the “Elements” screen.', 'wp-evo-manager')}>
        <code className="wpem-elements__code wpem-picker-form__code">{treeShortcodeCode(form)}</code>
      </Field>
      <div className="wpem-inline wpem-picker-form__actions">
        <Button onClick={onBack}>{__('Back', 'wp-evo-manager')}</Button>
        <Button variant="primary" icon="plus-alt2" onClick={onInsert}>
          {__('Insert', 'wp-evo-manager')}
        </Button>
      </div>
    </div>
  );
}

export default function ElementPicker({ onPick, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('forms');
  const [q, setQ] = useState('');
  const app = useApp();
  // ツリーからのメニュー・一覧の属性を選ぶフォーム（選んだショートコード）
  const [form, setForm] = useState(null);
  // 親をツリーのクリックで選んでいる間は、ツリーを押せるようにこの画面を隠す
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    // 選び終えた・やめた（ツリーの「キャンセル」）ら、フォームへ戻る
    if (picking && !app.pick) setPicking(false);
  }, [app.pick, picking]);

  const pickParent = () => {
    setPicking(true);
    app.startPick({
      type: form.type,
      label: __('Click the page to start from in the tree (click the heading for the top level)', 'wp-evo-manager'),
      onPick: (node) => setForm((f) => (node.id ? { ...f, parent: String(node.id), picked: { id: node.id, title: node.title } } : { ...f, parent: 'root' })),
    });
  };
  useLoad((alive) => {
    loadElements()
      .then((d) => {
        if (!alive()) return;
        setData(d);
        // よく使うもの（フォーム → パターン → ショートコード）で、中身のあるタブを最初に開く
        setTab(d.forms.length ? 'forms' : d.patterns.length ? 'patterns' : 'shortcodes');
      })
      .catch((e) => alive() && setError(errorMessage(e)));
  }, []);

  const query = q.trim().toLowerCase();
  const match = (...t) => !query || t.some((x) => String(x || '').toLowerCase().includes(query));

  const item = (key, title, sub, code, onClick) => (
    <button key={key} type="button" className="wpem-picker__item" onClick={onClick || (() => onPick(code))}>
      {title && <strong>{title}</strong>}
      {sub && <span className="wpem-muted">{sub}</span>}
      <code>{code.length > 80 ? `${code.slice(0, 80)}…` : code}</code>
    </button>
  );

  if (picking) return null;
  const formItem = form && data ? data.shortcodes.find((s) => s.tag === form.tag) : null;

  return (
    <Modal title={formItem ? `${__('Insert element', 'wp-evo-manager')} — [${form.tag}]` : __('Insert element', 'wp-evo-manager')} onClose={onClose} width="min(720px, 96vw)">
      <LoadState error={error} ready={!!data} />
      {formItem && <TreeShortcodeForm item={formItem} form={form} setForm={setForm} onInsert={() => onPick(treeShortcodeCode(form))} onBack={() => setForm(null)} onPickParent={pickParent} />}
      {data && !formItem && (
        <>
          <Tabs
            tabs={[
              { id: 'shortcodes', label: __('Shortcodes', 'wp-evo-manager'), badge: data.shortcodes.length || undefined },
              { id: 'patterns', label: __('Patterns', 'wp-evo-manager'), badge: data.patterns.length || undefined },
              { id: 'forms', label: __('Forms', 'wp-evo-manager'), badge: data.forms.length || undefined },
            ]}
            active={tab}
            onChange={(id) => {
              setTab(id);
              setQ('');
            }}
          />
          <div className="wpem-picker">
            {data[tab].length > FILTER_THRESHOLD && (
            <div className="wpem-picker__search">
              <Icon name="search" />
              <input className="wpem-input" type="search" placeholder={__('Filter', 'wp-evo-manager')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={__('Filter', 'wp-evo-manager')} />
            </div>
            )}
            <div className="wpem-picker__list">
              {tab === 'forms' && (data.forms.length ? data.forms.filter((f) => match(f.title)).map((f) => item(`f${f.id}`, f.title, f.provider, f.code)) : <p className="wpem-muted">{__('There are no forms.', 'wp-evo-manager')}</p>)}
              {tab === 'patterns' &&
                (data.patterns.length ? (
                  data.patterns.filter((p) => match(p.title, p.preview)).map((p) => item(`p${p.id}`, p.title || __('(no title)', 'wp-evo-manager'), p.synced ? __('Synced pattern (inserted as a reference)', 'wp-evo-manager') : __('Unsynced pattern (its content is inserted)', 'wp-evo-manager'), p.code))
                ) : (
                  <p className="wpem-muted">{__('There are no patterns.', 'wp-evo-manager')}</p>
                ))}
              {tab === 'shortcodes' &&
                groupByProvider(data.shortcodes.filter((s) => match(s.tag, s.provider.name))).map((g) => (
                  <div key={g.key} className="wpem-picker__group">
                    <div className="wpem-picker__group-title">{g.provider.name}</div>
                    {g.items.map((s) =>
                      s.builtin
                        ? item(s.tag, '', s.description, s.code, () => setForm({ tag: s.tag, type: s.tag === 'wpem_list' ? 'post' : 'page', parent: s.tag === 'wpem_list' ? '' : 'root', picked: null, depth: s.tag === 'wpem_list' ? 1 : 2, limit: 5 }))
                        : item(s.tag, '', '', s.code)
                    )}
                  </div>
                ))}
            </div>
            <p className="wpem-muted wpem-picker__note">{__('For shortcode arguments (attributes), refer to the documentation of the plugin that provides the shortcode and add them yourself.', 'wp-evo-manager')}</p>
          </div>
        </>
      )}
    </Modal>
  );
}
