/**
 * 編集画面の「カスタムフィールド」タブ（MODX のテンプレート変数にあたる）。
 *
 * /wpem/v1/fields/{id} が返す項目を、出どころごとのグループで表示する:
 *   ACF のフィールドグループ / 登録済みのメタ / カスタムフィールド（キーと値の行。標準の編集画面の欄と同じ）
 *
 * 保存は編集画面（ResourceEdit）の保存に含まれる。ここでは「変更した項目だけ」を draft に持ち、
 * apiRef 経由で isDirty() / save() を編集画面へ渡す。入力したら onDirty() で編集画面を未保存にする。
 * 保存の応答を待つ間の入力と、エラーになった項目の入力は、保存後も draft に残す。
 */
import { api, boot, errorMessage } from '../lib/api';
import { classicHref } from '../lib/app-context';
import { Button, Icon, Field, TextInput, Select, Checkbox, Spinner, EmptyState } from './ui';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

const emptyDraft = () => ({ acf: {}, meta: {}, rows: {}, added: [], deleted: [] });
const emptyErrors = () => ({ acf: {}, meta: {}, rows: {}, added: {}, general: [] });
const isEmptyDraft = (d) => !Object.keys(d.acf).length && !Object.keys(d.meta).length && !Object.keys(d.rows).length && !d.added.length && !d.deleted.length;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let tmpSeq = 0;

/** ACF の保存形式と、ブラウザの入力欄（date / datetime-local / time）の形式との変換 */
const toDateInput = (v) => (/^\d{8}$/.test(v || '') ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v || '');
const toDateTimeInput = (v) => (v || '').replace(' ', 'T').slice(0, 16);
const toTimeInput = (v) => (v || '').slice(0, 5);

export default function CustomFields({ postId, title, disabled, apiRef, onDirty, onLoaded }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [draft, setDraftState] = useState(emptyDraft);
  const [errors, setErrors] = useState(emptyErrors);
  // 選び直した画像・ファイルの表示用の情報（フィールドのキー => 情報）
  const [picked, setPicked] = useState({});
  // 削除を送信して応答を待っている行（meta_id）。応答までは「元に戻す」を止める（サーバーではもう消えているかもしれないため）
  const [deleting, setDeletingState] = useState([]);
  const deletingRef = useRef(deleting);
  const setDeleting = (next) => {
    deletingRef.current = next;
    setDeletingState(next);
  };
  const draftRef = useRef(draft);
  const setDraft = (next) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const edit = (fn) => {
    setDraft(fn(draftRef.current));
    if (onDirty) onDirty();
  };

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setDraft(emptyDraft());
    setErrors(emptyErrors());
    setDeleting([]);
    api(`/wpem/v1/fields/${postId}`)
      .then((r) => {
        if (!alive) return;
        setData(r);
        if (onLoaded) onLoaded(r.groups.length > 0 || r.custom.supported);
      })
      .catch((e) => {
        if (!alive) return;
        setError(errorMessage(e));
        if (onLoaded) onLoaded(false);
      });
    return () => {
      alive = false;
    };
  }, [postId]);

  // 編集画面の保存から呼ばれる
  if (apiRef) {
    apiRef.current = {
      isDirty: () => !isEmptyDraft(draftRef.current),
      /**
       * 項目の定義と値を読み直す（本体の保存のあと。ページテンプレート・親・分類などで、当てはまる ACF のフィールドグループが変わるため）。
       * 入力中の値は残す。当てはまらなくなった ACF の項目の入力は捨てる（保存しても受け付けられないため）
       */
      reload: async () => {
        const r = await api(`/wpem/v1/fields/${postId}`);
        const keys = {};
        r.groups.forEach((g) => g.fields.forEach((f) => (keys[`${g.source}:${f.key || f.name}`] = true)));
        const cur = draftRef.current;
        const acf = {};
        Object.keys(cur.acf).forEach((k) => keys[`acf:${k}`] && (acf[k] = cur.acf[k]));
        setData(r);
        setDraft({ ...cur, acf });
        if (onLoaded) onLoaded(r.groups.length > 0 || r.custom.supported);
      },
      /** 変更した項目を保存する。戻り値: { ok: 項目ごとのエラーがない, dirty: 未保存の入力が残っている }。通信の失敗は例外 */
      save: async () => {
        const sent = draftRef.current;
        // 名前も値も空の追加行は送らない
        const sentAdded = sent.added.filter((a) => a.key.trim() !== '' || a.value !== '');
        // 送信した削除は、応答が返るまで取り消せない（取り消しても行は消えていて、取り消したことだけが失われるため）。
        // 失敗した削除は、応答のあとも「削除する」のまま残るので、そこで取り消せる
        setDeleting(sent.deleted);
        let r;
        try {
          r = await api({
            path: `/wpem/v1/fields/${postId}`,
            method: 'POST',
            data: {
              acf: sent.acf,
              meta: sent.meta,
              custom: {
                update: Object.entries(sent.rows)
                  .filter(([mid]) => !sent.deleted.includes(Number(mid)))
                  .map(([mid, row]) => ({ meta_id: Number(mid), key: row.key, value: row.value })),
                add: sentAdded.map((a) => ({ key: a.key, value: a.value })),
                delete: sent.deleted,
              },
            },
          });
        } finally {
          setDeleting([]);
        }
        const errs = emptyErrors();
        Object.assign(errs.acf, r.errors.acf);
        Object.assign(errs.meta, r.errors.meta);
        const deleteFailed = [];
        (r.errors.custom || []).forEach((e) => {
          if (e.op === 'add' && sentAdded[e.index]) errs.added[sentAdded[e.index].tmp] = e.message;
          else if (e.op === 'update' || e.op === 'delete') {
            errs.rows[e.meta_id] = e.message;
            if (e.op === 'delete') deleteFailed.push(e.meta_id);
          } else errs.general.push(e.message);
        });
        // 送信後に入力した項目と、エラーになった項目は残す
        const cur = draftRef.current;
        const next = emptyDraft();
        ['acf', 'meta'].forEach((src) => {
          Object.keys(cur[src]).forEach((k) => {
            if (errs[src][k] || !(k in sent[src]) || !same(cur[src][k], sent[src][k])) next[src][k] = cur[src][k];
          });
        });
        Object.keys(cur.rows).forEach((mid) => {
          if (errs.rows[mid] || !(mid in sent.rows) || !same(cur.rows[mid], sent.rows[mid])) next.rows[mid] = cur.rows[mid];
        });
        next.deleted = cur.deleted.filter((mid) => !sent.deleted.includes(mid) || deleteFailed.includes(mid));
        // 追加できた行は、サーバーが返した meta_id の行になる。送信後にさらに編集していたら、その行の更新として残す
        // （追加行のまま残すと、次の保存でもう一度追加して重複する）
        const addedId = {};
        (r.added || []).forEach((a) => {
          if (sentAdded[a.index]) addedId[sentAdded[a.index].tmp] = a.meta_id;
        });
        next.added = cur.added.filter((a) => {
          const s = sent.added.find((x) => x.tmp === a.tmp);
          if (!s) return true;
          if (addedId[a.tmp]) {
            if (!same(a, s)) next.rows[addedId[a.tmp]] = { key: a.key, value: a.value };
            return false;
          }
          return !!errs.added[a.tmp] || !same(a, s);
        });
        setData(r);
        setErrors(errs);
        setDraft(next);
        setPicked({});
        return { ok: !r.has_errors, dirty: !isEmptyDraft(next) };
      },
    };
  }

  if (error) return <div className="wpem-notice wpem-notice--error">{error}</div>;
  if (!data) return <Spinner />;

  const classicUrl = classicHref(`${boot.site.admin}post.php?post=${postId}&action=edit`, title);
  const setValue = (src, key, value) => edit((d) => ({ ...d, [src]: { ...d[src], [key]: value } }));

  const pickMedia = (field) => {
    const image = field.type === 'image';
    const frame = window.wp.media({
      title: image ? __('Select image', 'wp-evo-manager') : __('Select file', 'wp-evo-manager'),
      library: image ? { type: 'image' } : {},
      multiple: false,
      button: { text: _x('Set', 'verb', 'wp-evo-manager') },
    });
    frame.on('select', () => {
      const a = frame.state().get('selection').first().toJSON();
      setPicked((p) => ({ ...p, [field.key]: { id: a.id, title: a.title, filename: a.filename, url: a.url, thumb: a.type === 'image' ? (a.sizes && a.sizes.medium ? a.sizes.medium.url : a.url) : '' } }));
      setValue('acf', field.key, a.id);
    });
    frame.open();
  };

  const renderInput = (src, field, id) => {
    const value = field.key in draft[src] ? draft[src][field.key] : field.value;
    const set = (v) => setValue(src, field.key, v);
    const choices = field.choices || [];
    switch (field.type) {
      case 'textarea':
      case 'wysiwyg':
        return <textarea id={id} className="wpem-input" rows={field.type === 'wysiwyg' ? 6 : 3} value={value} maxLength={field.maxlength || undefined} onChange={(e) => set(e.target.value)} />;
      case 'number':
      case 'integer':
        return <input id={id} type="number" className="wpem-input wpem-input--short" value={value} min={field.min} max={field.max} step={field.step || 'any'} onChange={(e) => set(e.target.value)} />;
      case 'email':
        return <TextInput id={id} type="email" value={value} onChange={set} />;
      case 'url':
        return <TextInput id={id} type="url" value={value} onChange={set} placeholder="https://" />;
      case 'select':
        if (field.multiple) {
          return (
            <select id={id} className="wpem-input wpem-cf-multi" multiple size={Math.min(8, Math.max(3, choices.length))} value={value} onChange={(e) => set(Array.from(e.target.selectedOptions).map((o) => o.value))}>
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          );
        }
        return <Select id={id} value={value} onChange={set} options={[...(field.allow_null || value === '' || !choices.some((c) => c.value === value) ? [{ value: '', label: __('— Select —', 'wp-evo-manager') }] : []), ...choices]} />;
      case 'checkbox':
        return (
          <div className="wpem-radios" id={id}>
            {choices.map((c) => (
              <Checkbox key={c.value} checked={value.includes(c.value)} label={c.label} onChange={(on) => set(on ? [...value.filter((v) => v !== c.value), c.value] : value.filter((v) => v !== c.value))} />
            ))}
          </div>
        );
      case 'radio':
      case 'button_group':
        return (
          <div className="wpem-radios" id={id} role="radiogroup">
            {choices.map((c) => (
              <label key={c.value} className="wpem-check">
                <input type="radio" name={id} checked={value === c.value} onChange={() => set(c.value)} />
                <span>{c.label}</span>
              </label>
            ))}
            {field.allow_null && !field.required && value !== '' && (
              <Button variant="ghost" className="wpem-cf-clear" onClick={() => set('')}>
                {__('Clear', 'wp-evo-manager')}
              </Button>
            )}
          </div>
        );
      case 'true_false':
      case 'boolean':
        return <Checkbox id={id} checked={!!value} onChange={(v) => set(src === 'acf' ? (v ? 1 : 0) : v)} label={field.message || field.label} />;
      case 'date_picker':
        return <input id={id} type="date" className="wpem-input wpem-input--date" value={toDateInput(value)} onChange={(e) => set(e.target.value)} />;
      case 'date_time_picker':
        return <input id={id} type="datetime-local" className="wpem-input wpem-input--date" value={toDateTimeInput(value)} onChange={(e) => set(e.target.value)} />;
      case 'time_picker':
        return <input id={id} type="time" className="wpem-input wpem-input--date" value={toTimeInput(value)} onChange={(e) => set(e.target.value)} />;
      case 'color_picker':
        return (
          <div className="wpem-inline">
            <TextInput id={id} className="wpem-input wpem-input--short" value={value} onChange={set} placeholder="#000000" />
            <input type="color" className="wpem-cf-color" aria-label={__('Pick a color', 'wp-evo-manager')} value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={(e) => set(e.target.value)} />
          </div>
        );
      case 'image':
      case 'file': {
        const media = value ? picked[field.key] || (field.media && field.media.id === value ? field.media : null) : null;
        return (
          <div className="wpem-featured wpem-cf-media" id={id}>
            {media && media.thumb && <img src={media.thumb} alt="" />}
            {media && !media.thumb && (
              <a href={media.url} target="_blank" rel="noreferrer" className="wpem-cf-media__file">
                <Icon name="media-default" /> {media.filename || media.title}
              </a>
            )}
            {value > 0 && !media && <span className="wpem-muted">ID: {value}</span>}
            <div className="wpem-inline">
              <Button icon={field.type === 'image' ? 'format-image' : 'media-default'} onClick={() => pickMedia(field)} disabled={!window.wp.media}>
                {value ? __('Change', 'wp-evo-manager') : field.type === 'image' ? __('Select image', 'wp-evo-manager') : __('Select file', 'wp-evo-manager')}
              </Button>
              {value > 0 && (
                <Button variant="ghost" onClick={() => set(0)}>
                  {__('Remove', 'wp-evo-manager')}
                </Button>
              )}
            </div>
          </div>
        );
      }
      default:
        // 登録済みのメタで、選べる値が決まっているもの（スキーマの enum）
        if (src === 'meta' && choices.length) {
          return <Select id={id} value={value} onChange={set} options={[...(choices.some((c) => c.value === value) ? [] : [{ value: '', label: __('— Select —', 'wp-evo-manager') }]), ...choices]} />;
        }
        // text・string
        return <TextInput id={id} value={value} maxLength={field.maxlength || undefined} onChange={set} />;
    }
  };

  const renderField = (src, field) => {
    const id = `wpem-cf-${field.key}`;
    const label = (
      <>
        {field.label}
        {field.required && (
          <span className="wpem-cf-required" title={__('Required', 'wp-evo-manager')}>
            {' '}
            *
          </span>
        )}
        {src === 'acf' && field.label !== field.name && <code className="wpem-cf-name">{field.name}</code>}
      </>
    );
    const err = errors[src][field.key];
    const help = [field.instructions, field.type === 'wysiwyg' && field.editable ? __('Enter as HTML.', 'wp-evo-manager') : ''].filter(Boolean).join(' ');
    const grouped = ['checkbox', 'radio', 'button_group', 'image', 'file', 'true_false', 'boolean'].includes(field.type);
    return (
      <div key={field.key} className={`wpem-cf-field ${err ? 'has-error' : ''}`} data-field={field.key}>
        <Field label={label} help={help} htmlFor={grouped || !field.editable ? undefined : id}>
          {field.editable ? (
            renderInput(src, field, id)
          ) : (
            <p className="wpem-cf-readonly">
              <span className="wpem-muted">
                {'value' in field
                  ? __('You do not have permission to edit this field.', 'wp-evo-manager')
                  : /* translators: %s: field type name (e.g. repeater) */
                    sprintf(__('This type of field (%s) cannot be edited on this screen.', 'wp-evo-manager'), field.type)}
              </span>{' '}
              {!('value' in field) && <a href={classicUrl}>{__('Open in the standard editor', 'wp-evo-manager')}</a>}
            </p>
          )}
          {err && (
            <p className="wpem-field__error wpem-cf-error" role="alert">
              {err}
            </p>
          )}
        </Field>
      </div>
    );
  };

  /** タブ・アコーディオンを見出しにして、続く項目を区切る */
  const sections = (fields) => {
    const out = [{ key: 'top', label: '', items: [] }];
    fields.forEach((f) => {
      if (f.layout === 'section' || f.layout === 'section_end') out.push({ key: f.key, label: f.layout === 'section' ? f.label : '', items: [] });
      else out[out.length - 1].items.push(f);
    });
    return out.filter((s) => s.label || s.items.length);
  };

  const custom = data.custom;
  const rowValue = (row) => (draft.rows[row.meta_id] ? draft.rows[row.meta_id] : { key: row.key, value: row.value });
  const editRow = (row, patch) => edit((d) => ({ ...d, rows: { ...d.rows, [row.meta_id]: { ...rowValue(row), ...patch } } }));
  const toggleDelete = (mid) => {
    if (deletingRef.current.includes(mid)) return;
    edit((d) => ({ ...d, deleted: d.deleted.includes(mid) ? d.deleted.filter((x) => x !== mid) : [...d.deleted, mid] }));
  };
  const addRow = () => {
    tmpSeq += 1;
    const tmp = `new${tmpSeq}`;
    edit((d) => ({ ...d, added: [...d.added, { tmp, key: '', value: '' }] }));
    window.setTimeout(() => {
      const el = document.getElementById(`wpem-cf-key-${tmp}`);
      if (el) el.focus();
    }, 0);
  };
  const editAdded = (tmp, patch) => edit((d) => ({ ...d, added: d.added.map((a) => (a.tmp === tmp ? { ...a, ...patch } : a)) }));
  const removeAdded = (tmp) => edit((d) => ({ ...d, added: d.added.filter((a) => a.tmp !== tmp) }));

  if (!data.groups.length && !custom.supported) {
    return <EmptyState icon="editor-table">{__('There are no custom fields for this content.', 'wp-evo-manager')}</EmptyState>;
  }

  return (
    <fieldset className="wpem-cf" disabled={disabled}>
      {errors.general.map((m, i) => (
        <div key={i} className="wpem-notice wpem-notice--error" role="alert">
          {m}
        </div>
      ))}
      {data.groups.map((group) => (
        <div key={group.key} className="wpem-form wpem-panel wpem-cf-group" data-group={group.key}>
          <h2 className="wpem-panel__title">{group.source === 'meta' ? __('Registered fields', 'wp-evo-manager') : group.title}</h2>
          {sections(group.fields).map((section) => (
            <div key={section.key} className="wpem-cf-section">
              {section.label && <h3 className="wpem-section-title wpem-cf-section__title">{section.label}</h3>}
              {section.items.map((f) =>
                f.layout === 'message' ? (
                  <div key={f.key} className="wpem-cf-message" data-field={f.key}>
                    {f.label && <strong>{f.label}</strong>}
                    <p>{f.message}</p>
                  </div>
                ) : (
                  renderField(group.source, f)
                )
              )}
            </div>
          ))}
        </div>
      ))}

      {custom.supported && (
        <div className="wpem-panel wpem-cf-group wpem-cf-custom" data-group="custom">
          <h2 className="wpem-panel__title">{__('Custom fields', 'wp-evo-manager')}</h2>
          <p className="wpem-muted wpem-cf-custom__intro">{__('Pairs of a name and a value saved with this content (the same as the “Custom Fields” box on the standard edit screen).', 'wp-evo-manager')}</p>
          {custom.rows.length + draft.added.length > 0 && (
            <div className="wpem-cf-rows">
              <div className="wpem-cf-row wpem-cf-row--head" aria-hidden="true">
                <span>{__('Name', 'wp-evo-manager')}</span>
                <span>{__('Value', 'wp-evo-manager')}</span>
                <span />
              </div>
              {custom.rows.map((row) => {
                const v = rowValue(row);
                const deleted = draft.deleted.includes(row.meta_id);
                const err = errors.rows[row.meta_id];
                return (
                  <div key={row.meta_id} className={`wpem-cf-row ${deleted ? 'is-deleted' : ''} ${err ? 'has-error' : ''}`} data-meta-id={row.meta_id}>
                    <TextInput value={v.key} onChange={(key) => editRow(row, { key })} disabled={!row.editable || deleted} aria-label={__('Name', 'wp-evo-manager')} />
                    <div>
                      <textarea className="wpem-input" rows={v.value.includes('\n') ? 3 : 1} value={v.value} onChange={(e) => editRow(row, { value: e.target.value })} disabled={!row.editable || deleted} aria-label={__('Value', 'wp-evo-manager')} />
                      {!row.editable && <p className="wpem-field__help">{__('You do not have permission to edit this field.', 'wp-evo-manager')}</p>}
                      {deleted && <p className="wpem-field__help">{__('This field will be deleted when you save.', 'wp-evo-manager')}</p>}
                      {err && (
                        <p className="wpem-field__error wpem-cf-error" role="alert">
                          {err}
                        </p>
                      )}
                    </div>
                    {deleted ? (
                      <Button variant="ghost" icon="undo" onClick={() => toggleDelete(row.meta_id)} disabled={deleting.includes(row.meta_id)}>
                        {__('Undo', 'wp-evo-manager')}
                      </Button>
                    ) : (
                      <Button variant="danger-ghost" icon="trash" onClick={() => toggleDelete(row.meta_id)} disabled={!row.editable}>
                        {__('Delete', 'wp-evo-manager')}
                      </Button>
                    )}
                  </div>
                );
              })}
              {draft.added.map((a) => (
                <div key={a.tmp} className={`wpem-cf-row is-new ${errors.added[a.tmp] ? 'has-error' : ''}`}>
                  <TextInput id={`wpem-cf-key-${a.tmp}`} value={a.key} onChange={(key) => editAdded(a.tmp, { key })} aria-label={__('Name', 'wp-evo-manager')} placeholder={__('Name', 'wp-evo-manager')} />
                  <div>
                    <textarea className="wpem-input" rows={a.value.includes('\n') ? 3 : 1} value={a.value} onChange={(e) => editAdded(a.tmp, { value: e.target.value })} aria-label={__('Value', 'wp-evo-manager')} placeholder={__('Value', 'wp-evo-manager')} />
                    {errors.added[a.tmp] && (
                      <p className="wpem-field__error wpem-cf-error" role="alert">
                        {errors.added[a.tmp]}
                      </p>
                    )}
                  </div>
                  <Button variant="danger-ghost" icon="trash" onClick={() => removeAdded(a.tmp)}>
                    {__('Delete', 'wp-evo-manager')}
                  </Button>
                </div>
              ))}
            </div>
          )}
          <p className="wpem-cf-custom__add">
            <Button icon="plus-alt2" onClick={addRow}>
              {__('Add field', 'wp-evo-manager')}
            </Button>
          </p>
        </div>
      )}
    </fieldset>
  );
}
