/**
 * フィールドグループの作成・編集（#/elements/fields/new・#/elements/fields/:key）。
 *
 * ACF の画面を開かずに、フィールドグループの定義（題名・表示する条件・項目）を編集する。/wpem/v1/elements/fields/{key}
 * （includes/class-rest-field-groups.php。保存は ACF の PHP API で行うので、ACF の画面で保存したときと同じデータになる）。
 *   - 編集できるのは DB に保存されたグループ。コード・JSON のグループは、定義を読み取り専用で見せる
 *   - 項目の種類は、編集画面の「カスタムフィールド」タブが扱える種類と、見出し・説明の種類。ほかの種類の項目は読み取り専用で並べ、
 *     保存のときはそのまま残す（並び順だけ変えられる）
 *   - 保存は、グループ全体を 1 回で送る。検証はサーバーが行い、グループ・項目ごとのエラーを各入力欄に出す
 *   - 値が保存されている項目の名前を変えるときは、サーバーが確認を求めるので、確認してから送り直す
 */
import { api, errorMessage } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { useDirtyForm } from '../lib/hooks';
import { useSaveShortcut } from '../lib/keys';
import { Button, Icon, ScreenHeader, Spinner, Field, TextInput, Select, Checkbox, Collapsible } from '../components/ui';
import { Location, locationSentence } from './ElementsFields';
import { settingDefs, settingsForType, newField, newRule, emptyForm, toForm, toPayload, labeledRule, slugify, validName, copyName, nextId } from '../lib/field-group';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

const NO_ERRORS = { group: {}, fields: {}, general: [] };

function ErrorText({ children }) {
  return children ? (
    <p className="wpem-field__error" role="alert">
      {children}
    </p>
  ) : null;
}

/** グループ分けされた選択肢（<optgroup>）を持つ選択欄 */
function GroupedSelect({ value, onChange, choices, ...rest }) {
  const groups = [];
  choices.forEach((c) => {
    const last = groups[groups.length - 1];
    if (last && last.group === (c.group || '')) last.items.push(c);
    else groups.push({ group: c.group || '', items: [c] });
  });
  const option = (c) => (
    <option key={c.value} value={c.value}>
      {c.label}
    </option>
  );
  return (
    <select className="wpem-input" value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {groups.map((g, i) =>
        g.group ? (
          <optgroup key={`${g.group}-${i}`} label={g.group}>
            {g.items.map(option)}
          </optgroup>
        ) : (
          g.items.map(option)
        )
      )}
    </select>
  );
}

/** 表示する条件の入力（「または」でつなぐ組の中に、「かつ」でつなぐ条件を並べる） */
function LocationBuilder({ location, options, onChange, readOnly }) {
  const params = options.location.params;
  const setRule = (i, j, patch) => onChange(location.map((and, a) => (a === i ? and.map((r, b) => (b === j ? { ...r, ...patch } : r)) : and)));
  const removeRule = (i, j) => onChange(location.map((and, a) => (a === i ? and.filter((r, b) => b !== j) : and)).filter((and) => and.length));
  const addRule = (i) => onChange(location.map((and, a) => (a === i ? [...and, newRule(options, and.some((r) => r.param === 'post_type') ? 'post_status' : 'post_type')] : and)));
  const addSet = () => onChange([...location, [newRule(options, 'post_type')]]);
  return (
    <div className="wpem-fg-location">
      {location.map((and, i) => (
        <div key={and[0].id} className="wpem-fg-location__set" data-set={i}>
          {i > 0 && <div className="wpem-fg-location__or">{_x('or', 'between two sets of conditions', 'wp-evo-manager')}</div>}
          <div className="wpem-fg-location__rules">
            {and.map((rule, j) => {
              const param = params.find((p) => p.param === rule.param);
              return (
                <div key={rule.id} className="wpem-fg-location__rule" data-rule={j}>
                  <span className="wpem-fg-location__and">{j > 0 ? _x('and', 'between two conditions', 'wp-evo-manager') : ''}</span>
                  {rule.fixed || !param ? (
                    // 当画面の入力欄で編集できない条件（ユーザーの種類・個別の投稿など）。文にして出し、保存のときはそのまま残す
                    <span className="wpem-fg-location__fixed" title={__('This condition cannot be changed here. It is kept as it is when you save.', 'wp-evo-manager')}>
                      {locationSentence([labeledRule(rule, options)])}
                    </span>
                  ) : (
                    <>
                      <select
                        className="wpem-input"
                        data-input="param"
                        aria-label={__('What to look at', 'wp-evo-manager')}
                        value={rule.param}
                        onChange={(e) => {
                          const next = params.find((p) => p.param === e.target.value);
                          setRule(i, j, { param: next.param, value: next.choices[0] ? next.choices[0].value : '' });
                        }}
                      >
                        {params.map((p) => (
                          <option key={p.param} value={p.param}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <select className="wpem-input" data-input="operator" aria-label={__('How to compare', 'wp-evo-manager')} value={rule.operator} onChange={(e) => setRule(i, j, { operator: e.target.value })}>
                        <option value="==">{_x('is', 'condition: equals', 'wp-evo-manager')}</option>
                        <option value="!=">{_x('is not', 'condition: does not equal', 'wp-evo-manager')}</option>
                      </select>
                      <GroupedSelect data-input="value" aria-label={__('Value', 'wp-evo-manager')} value={rule.value} onChange={(v) => setRule(i, j, { value: v })} choices={param.choices} />
                    </>
                  )}
                  {!readOnly && (location.length > 1 || and.length > 1) && (
                    <Button variant="ghost" icon="no-alt" onClick={() => removeRule(i, j)} aria-label={__('Remove this condition', 'wp-evo-manager')} title={__('Remove this condition', 'wp-evo-manager')} />
                  )}
                </div>
              );
            })}
          </div>
          {!readOnly && (
            <Button variant="ghost" icon="plus-alt2" className="wpem-fg-location__add" data-action="add-rule" onClick={() => addRule(i)}>
              {__('Add a condition (and)', 'wp-evo-manager')}
            </Button>
          )}
        </div>
      ))}
      {!readOnly && (
        <Button icon="plus-alt2" data-action="add-set" onClick={addSet}>
          {__('Add another set of conditions (or)', 'wp-evo-manager')}
        </Button>
      )}
    </div>
  );
}

/** 種類ごとの設定の入力欄 */
function TypeSettings({ field, onChange, errors }) {
  const set = (name) => (value) => onChange({ settings: { ...field.settings, [name]: value } });
  return settingDefs(field.type, field.settings).map((def) => {
    const id = `wpem-fg-${field.uid}-${def.name}`;
    const value = field.settings[def.name];
    if (def.control === 'check') {
      return (
        <Field key={def.name} label="">
          <Checkbox checked={!!value} onChange={set(def.name)} label={def.label} data-input={def.name} />
          {def.help && <p className="wpem-field__help">{def.help}</p>}
          <ErrorText>{errors[def.name]}</ErrorText>
        </Field>
      );
    }
    // グループのある選択肢は、ここでは変えられない（保存されているままにする）
    if (def.name === 'choices' && field.groupedChoices && field.type === field.originalType) {
      return (
        <Field key={def.name} label={def.label} htmlFor={id} help={__('These choices are divided into groups, which cannot be edited here. They are kept as they are; change them on ACF’s screen.', 'wp-evo-manager')}>
          <textarea id={id} className="wpem-input" rows={def.rows || 3} value={value ?? ''} readOnly data-input={def.name} />
        </Field>
      );
    }
    let control;
    if (def.control === 'select') control = <Select id={id} value={value} onChange={set(def.name)} options={def.options} data-input={def.name} />;
    else if (def.control === 'textarea') control = <textarea id={id} className="wpem-input" rows={def.rows || 3} value={value ?? ''} onChange={(e) => set(def.name)(e.target.value)} data-input={def.name} />;
    else if (def.control === 'number') control = <TextInput id={id} type="number" step="any" min={def.min} className="wpem-input wpem-fg-short" value={value} onChange={set(def.name)} data-input={def.name} />;
    else control = <TextInput id={id} value={value} onChange={set(def.name)} data-input={def.name} />;
    return (
      <Field key={def.name} label={def.label} htmlFor={id} help={def.help}>
        {control}
        <ErrorText>{errors[def.name]}</ErrorText>
      </Field>
    );
  });
}

/** 項目 1 つ（見出しの行と、開いたときの設定） */
function FieldCard({ field, index, count, options, readOnly, errors, isOpen, onToggle, onChange, onMove, onDuplicate, onDelete, acfUrl, groupTitle, drag }) {
  const type = options.types.find((t) => t.type === field.type);
  const layout = !!(type && type.layout);
  const typeLabel = type ? type.label : field.typeLabel || field.type;
  const hasError = Object.keys(errors).length > 0;
  const id = (name) => `wpem-fg-${field.uid}-${name}`;
  const renamed = !!field.key && !layout && field.originalName && field.name !== field.originalName && field.valueCount > 0;
  const groups = [
    { label: __('Inputs', 'wp-evo-manager'), items: options.types.filter((t) => !t.layout) },
    { label: __('Headings and explanations (no value is saved)', 'wp-evo-manager'), items: options.types.filter((t) => t.layout) },
  ];
  return (
    <li
      className={`wpem-fg-field ${isOpen ? 'is-open' : ''} ${hasError ? 'has-error' : ''} ${field.supported ? '' : 'is-locked'} ${drag.over === field.uid ? 'is-drop' : ''}`}
      data-field={field.uid}
      data-name={field.name}
      onDragOver={(e) => {
        if (!drag.from) return;
        e.preventDefault();
        drag.setOver(field.uid);
      }}
      onDrop={(e) => {
        e.preventDefault();
        drag.drop(field.uid);
      }}
    >
      <div className="wpem-fg-field__head">
        {!readOnly && (
          <span
            className="wpem-fg-field__handle"
            draggable
            title={__('Drag to reorder', 'wp-evo-manager')}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', field.uid);
              drag.start(field.uid);
            }}
            onDragEnd={drag.end}
          >
            <Icon name="menu" />
          </span>
        )}
        <span className="wpem-fg-field__no">{index + 1}</span>
        {field.supported ? (
          <button type="button" className="wpem-fg-field__title" aria-expanded={isOpen} onClick={onToggle}>
            <Icon name={isOpen ? 'arrow-down-alt2' : 'arrow-right-alt2'} />
            <strong>{field.label || (layout ? __('(end of section)', 'wp-evo-manager') : __('(no label)', 'wp-evo-manager'))}</strong>
            {field.required && (
              <span className="wpem-fields__required" title={__('Required', 'wp-evo-manager')}>
                *
              </span>
            )}
          </button>
        ) : (
          <span className="wpem-fg-field__title">
            <Icon name="lock" />
            <strong>{field.label || __('(no label)', 'wp-evo-manager')}</strong>
          </span>
        )}
        {field.name && <code className="wpem-elements__code">{field.name}</code>}
        <span className="wpem-muted wpem-fg-field__type">{typeLabel}</span>
        {!field.supported && (
          <span className="wpem-fg-field__locked">
            <span className="wpem-badge" title={__('This type of field cannot be edited in this screen. It is kept exactly as it is when you save.', 'wp-evo-manager')}>
              {__('Kept as it is', 'wp-evo-manager')}
            </span>
            {field.subCount > 0 && (
              <span className="wpem-muted">
                {
                  /* translators: %d: number of fields inside a field (sub fields) */
                  sprintf(_n('%d field inside', '%d fields inside', field.subCount, 'wp-evo-manager'), field.subCount)
                }
              </span>
            )}
            {acfUrl && (
              <a className="wpem-fields__acf-link" href={classicHref(acfUrl, groupTitle)}>
                {__('Edit on ACF’s screen', 'wp-evo-manager')}
              </a>
            )}
          </span>
        )}
        {!readOnly && (
          <span className="wpem-fg-field__actions">
            <Button variant="ghost" icon="arrow-up-alt2" disabled={index === 0} onClick={() => onMove(-1)} aria-label={__('Move up', 'wp-evo-manager')} title={__('Move up', 'wp-evo-manager')} data-action="up" />
            <Button variant="ghost" icon="arrow-down-alt2" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={__('Move down', 'wp-evo-manager')} title={__('Move down', 'wp-evo-manager')} data-action="down" />
            {field.supported && (
              <>
                <Button variant="ghost" icon="admin-page" onClick={onDuplicate} aria-label={__('Duplicate', 'wp-evo-manager')} title={__('Duplicate', 'wp-evo-manager')} data-action="duplicate" />
                <Button variant="danger-ghost" icon="trash" onClick={onDelete} aria-label={__('Delete', 'wp-evo-manager')} title={__('Delete', 'wp-evo-manager')} data-action="delete" />
              </>
            )}
          </span>
        )}
      </div>
      {field.supported && isOpen && (
        <fieldset className="wpem-form wpem-fg-field__body" disabled={readOnly}>
          <Field label={__('Label', 'wp-evo-manager')} htmlFor={id('label')} help={__('The name of the input, shown to the people who edit the content.', 'wp-evo-manager')}>
            <TextInput
              id={id('label')}
              data-input="label"
              value={field.label}
              onChange={(v) => onChange(field.autoName && !layout ? { label: v, name: slugify(v) || field.name } : { label: v })}
            />
            <ErrorText>{errors.label}</ErrorText>
          </Field>
          {!layout && (
            <Field
              label={__('Name', 'wp-evo-manager')}
              htmlFor={id('name')}
              help={__('The key the value is saved under; the theme reads the value with it, as in get_field( \'name\' ). Lowercase letters, digits, and underscores.', 'wp-evo-manager')}
            >
              <TextInput id={id('name')} data-input="name" className="wpem-input wpem-fg-code" value={field.name} placeholder="subtitle" spellCheck="false" autoComplete="off" onChange={(v) => onChange({ name: v, autoName: false })} />
              {field.name && !validName(field.name) && !errors.name && <p className="wpem-field__error">{__('Use only lowercase letters, digits, and underscores.', 'wp-evo-manager')}</p>}
              {renamed && (
                <div className="wpem-notice wpem-notice--warning wpem-fg-rename">
                  {sprintf(
                    /* translators: 1: number of saved values, 2: old field name */
                    _n(
                      '%1$d value is already saved under the old name “%2$s”. It does not move to the new name, so it will no longer appear in this field.',
                      '%1$d values are already saved under the old name “%2$s”. They do not move to the new name, so they will no longer appear in this field.',
                      field.valueCount,
                      'wp-evo-manager'
                    ),
                    field.valueCount,
                    field.originalName
                  )}
                </div>
              )}
              <ErrorText>{errors.name}</ErrorText>
            </Field>
          )}
          <Field label={__('Type', 'wp-evo-manager')} htmlFor={id('type')} help={__('The kind of input. Called “field type” in ACF.', 'wp-evo-manager')}>
            <select
              id={id('type')}
              className="wpem-input"
              data-input="type"
              value={field.type}
              onChange={(e) => {
                const next = options.types.find((t) => t.type === e.target.value);
                onChange({ type: next.type, settings: settingsForType(next.type, field.settings, options.date_formats), ...(next.layout ? { name: '', required: false } : field.autoName ? { name: slugify(field.label) } : {}) });
              }}
            >
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <ErrorText>{errors.type}</ErrorText>
          </Field>
          {!layout && (
            <>
              <Field label={__('Help text', 'wp-evo-manager')} htmlFor={id('instructions')} help={__('A note for the people who edit the content, shown with the input. Called “instructions” in ACF.', 'wp-evo-manager')}>
                <textarea id={id('instructions')} data-input="instructions" className="wpem-input" rows={2} value={field.instructions} onChange={(e) => onChange({ instructions: e.target.value })} />
                <ErrorText>{errors.instructions}</ErrorText>
              </Field>
              <Field label="">
                <Checkbox checked={field.required} onChange={(v) => onChange({ required: v })} label={__('Required (the content cannot be saved while this is empty)', 'wp-evo-manager')} data-input="required" />
              </Field>
            </>
          )}
          <TypeSettings field={field} onChange={onChange} errors={errors} />
        </fieldset>
      )}
    </li>
  );
}

export default function FieldGroupEdit({ groupKey }) {
  const app = useApp();
  const [key, setKey] = useState(groupKey === 'new' ? '' : groupKey);
  const isNew = !key;
  const [options, setOptions] = useState(null);
  const [group, setGroup] = useState(null); // 保存されている定義（新規は null）
  const [loadError, setLoadError] = useState(null);
  const editForm = useDirtyForm(null);
  const form = editForm.values;
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState(NO_ERRORS);
  const [open, setOpen] = useState({}); // 開いている項目（uid => true）
  const [dragFrom, setDragFrom] = useState(null);
  const [dragOver, setDragOver] = useState(null);
  const focusField = useRef(null); // 追加・複製した項目（ラベルの入力欄にフォーカスする）
  const saving = useRef(false); // 保存の二重実行を防ぐ（Ctrl+S の連打など）
  // この編集画面がまだ表示されているか（保存・ゴミ箱の応答が、離れたあとの画面の未保存の状態や URL を変えないように）
  const aliveRef = useRef(true);
  useEffect(
    () => () => {
      aliveRef.current = false;
    },
    []
  );

  useEffect(() => {
    let alive = true;
    Promise.all([api('/wpem/v1/elements/fields/options'), groupKey === 'new' ? null : api(`/wpem/v1/elements/fields/${encodeURIComponent(groupKey)}`)])
      .then(([o, g]) => {
        if (!alive) return;
        setOptions(o);
        setGroup(g);
        editForm.load(g ? toForm(g) : emptyForm(o));
      })
      .catch((e) => alive && setLoadError(e || {}));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!focusField.current) return;
    const el = document.getElementById(`wpem-fg-${focusField.current}-label`);
    focusField.current = null;
    if (el) el.focus();
  });

  const readOnly = !!group && !group.editable;
  const change = (patch) => {
    editForm.change(patch);
    setDirty(true);
  };
  const setFields = (fn) => change((f) => ({ fields: fn(f.fields) }));
  const fieldLabel = (f) => f.label || f.name || __('(no label)', 'wp-evo-manager');

  const applySaved = (saved) => {
    setGroup(saved);
    editForm.load(toForm(saved));
    setDirty(false);
    setErrors(NO_ERRORS);
    setOpen({});
  };

  const save = async (confirmRename = []) => {
    if (saving.current || readOnly || !form) return;
    saving.current = true;
    setBusy(true);
    try {
      const saved = await api({ path: isNew ? '/wpem/v1/elements/fields' : `/wpem/v1/elements/fields/${encodeURIComponent(key)}`, method: 'POST', data: toPayload(form, group ? group.modified : '', confirmRename) });
      app.toast(
        isNew
          ? sprintf(/* translators: %s: field group title */ __('Field group “%s” was created.', 'wp-evo-manager'), saved.title)
          : sprintf(/* translators: %s: field group title */ __('Field group “%s” was saved.', 'wp-evo-manager'), saved.title),
        'success',
      );
      // 応答を待つ間に別の画面へ移っていたら、その画面の未保存の状態や URL は変えない（保存できたことだけ知らせる）
      if (!aliveRef.current) return;
      applySaved(saved);
      if (isNew) {
        // 画面は作り直さず、URL だけを編集の URL にする
        setKey(saved.key);
        app.replaceHash(href(`elements/fields/${saved.key}`));
      }
    } catch (e) {
      if (!aliveRef.current) {
        app.toast(errorMessage(e), 'error');
        return;
      }
      const data = (e && e.data) || {};
      if (e && e.code === 'wpem_confirm_rename' && Array.isArray(data.fields)) {
        saving.current = false;
        setBusy(false);
        const ok = await app.confirm({
          title: __('Rename fields that have saved values?', 'wp-evo-manager'),
          message: (
            <>
              <p>{__('The values are saved under the old name. They are not moved to the new name: they stay in the database, but no longer appear in the field, and the theme no longer gets them with the new name.', 'wp-evo-manager')}</p>
              <ul className="wpem-fg-renames">
                {data.fields.map((f) => (
                  <li key={f.key}>
                    <strong>{f.label}</strong>: <code>{f.old}</code> → <code>{f.new}</code>{' '}
                    <span className="wpem-muted">
                      {
                        /* translators: %d: number of saved values */
                        sprintf(_n('(%d saved value)', '(%d saved values)', f.count, 'wp-evo-manager'), f.count)
                      }
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ),
          okLabel: __('Rename and save', 'wp-evo-manager'),
          danger: true,
        });
        if (ok) await save([...confirmRename, ...data.fields.map((f) => f.key)]);
        return;
      }
      if (e && e.code === 'wpem_invalid_field_group' && data.errors) {
        const next = { group: data.errors.group || {}, fields: data.errors.fields || {}, general: data.errors.general || [] };
        setErrors(next);
        // エラーのある項目は開いて見せる
        setOpen((o) => ({ ...o, ...Object.fromEntries(Object.keys(next.fields).map((uid) => [uid, true])) }));
      }
      app.toast(errorMessage(e), 'error');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  useSaveShortcut(() => save(), !!form && !readOnly);

  const trash = async () => {
    const ok = await app.confirm({
      title: __('Move field group to trash', 'wp-evo-manager'),
      message: sprintf(
        /* translators: %s: field group title */
        __('Move “%s” to the trash? Its fields disappear from the edit screens. The values already saved stay in the database, and appear again if you restore the group.', 'wp-evo-manager'),
        group.title
      ),
      okLabel: __('Move to trash', 'wp-evo-manager'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api({ path: `/wpem/v1/elements/fields/${encodeURIComponent(key)}`, method: 'DELETE' });
      const stay = aliveRef.current; // 応答を待つ間に別の画面へ移っていたら、その画面の状態と URL は変えない
      if (stay) editForm.markSaved();
      /* translators: %s: title of the item (content, field group…) */
      app.toast(sprintf(__('“%s” was moved to the trash.', 'wp-evo-manager'), res.title), 'success', {
        action: {
          label: __('Undo', 'wp-evo-manager'),
          onClick: async () => {
            try {
              const back = await api({ path: '/wpem/v1/elements/fields/restore', method: 'POST', data: { id: res.id } });
              app.toast(__('Restored from the trash.', 'wp-evo-manager'), 'success');
              app.navigate(href(`elements/fields/${back.key}`));
            } catch (e) {
              app.toast(errorMessage(e), 'error');
            }
          },
        },
      });
      if (stay) app.navigate(href('elements/fields'), { force: true });
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      if (aliveRef.current) setBusy(false);
    }
  };

  const back = (
    <a className="wpem-btn wpem-btn--default" href={href('elements/fields')}>
      <Icon name="arrow-left-alt2" />
      <span>{__('Back to the list', 'wp-evo-manager')}</span>
    </a>
  );
  const baseTitle = isNew ? __('Create field group', 'wp-evo-manager') : readOnly ? __('Field group (read-only)', 'wp-evo-manager') : __('Edit field group', 'wp-evo-manager');

  if (loadError || !form || !options) {
    let body = <Spinner />;
    if (loadError) {
      const denied = loadError.code === 'rest_forbidden' || (loadError.data && loadError.data.status === 403);
      body = <div className={`wpem-notice ${denied || loadError.code === 'wpem_not_found' ? 'wpem-notice--warning' : 'wpem-notice--error'}`}>{denied ? __('You do not have permission to manage field groups.', 'wp-evo-manager') : errorMessage(loadError)}</div>;
    }
    return (
      <div className="wpem-screen">
        <ScreenHeader title={baseTitle} icon="forms">
          {back}
        </ScreenHeader>
        {body}
      </div>
    );
  }

  const updateField = (uid, patch) => setFields((list) => list.map((f) => (f.uid === uid ? { ...f, ...patch } : f)));
  const moveField = (uid, to) =>
    setFields((list) => {
      const from = list.findIndex((f) => f.uid === uid);
      if (from < 0 || to < 0 || to >= list.length || from === to) return list;
      const next = list.slice();
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  const addField = () => {
    const f = newField('text', options.date_formats);
    setFields((list) => [...list, f]);
    setOpen((o) => ({ ...o, [f.uid]: true }));
    focusField.current = f.uid;
  };
  const duplicateField = (field) => {
    const copy = {
      ...field,
      uid: nextId('new'),
      key: '',
      /* translators: %s: name of the original item (post title, field label…) */
      label: field.label ? sprintf(__('%s (copy)', 'wp-evo-manager'), field.label) : '',
      name: copyName(field.name, form.fields),
      autoName: false,
      settings: { ...field.settings },
      originalName: '',
      valueCount: 0,
      // 保存されている項目の写しは、サーバーで元の項目の設定（当画面が扱わない条件付きの表示・幅なども）を引き継ぐ
      copyOf: field.key || field.copyOf || '',
      // グループのある選択肢も、元の項目から引き継ぐ（元が保存されている項目のときだけ）
      groupedChoices: !!(field.key || field.copyOf) && field.groupedChoices,
    };
    setFields((list) => {
      const i = list.findIndex((f) => f.uid === field.uid);
      return [...list.slice(0, i + 1), copy, ...list.slice(i + 1)];
    });
    setOpen((o) => ({ ...o, [copy.uid]: true }));
    focusField.current = copy.uid;
  };
  const deleteField = async (field) => {
    // まだ保存していない項目は、確かめずに消す
    if (field.key) {
      const ok = await app.confirm({
        title: __('Delete field', 'wp-evo-manager'),
        message:
          sprintf(
            /* translators: %s: field label */
            __('Delete the field “%s”? It disappears from the edit screens when you save this group.', 'wp-evo-manager'),
            fieldLabel(field)
          ) +
          ' ' +
          (field.valueCount > 0
            ? sprintf(
                /* translators: %d: number of saved values */
                _n('%d value already saved for it stays in the database (it is not deleted), but can no longer be seen or edited here.', '%d values already saved for it stay in the database (they are not deleted), but can no longer be seen or edited here.', field.valueCount, 'wp-evo-manager'),
                field.valueCount
              )
            : __('Values already saved for it stay in the database (they are not deleted).', 'wp-evo-manager')),
        okLabel: __('Delete', 'wp-evo-manager'),
        danger: true,
      });
      if (!ok) return;
    }
    change((f) => ({ fields: f.fields.filter((x) => x.uid !== field.uid), deleted: field.key ? [...f.deleted, field.key] : f.deleted }));
  };
  const drag = {
    from: dragFrom,
    over: dragOver,
    start: setDragFrom,
    setOver: setDragOver,
    end: () => {
      setDragFrom(null);
      setDragOver(null);
    },
    drop: (targetUid) => {
      if (dragFrom && dragFrom !== targetUid) moveField(dragFrom, form.fields.findIndex((f) => f.uid === targetUid));
      setDragFrom(null);
      setDragOver(null);
    },
  };

  const preview = form.location.map((and) => and.map((r) => labeledRule(r, options)));
  const inputCount = form.fields.filter((f) => !(options.types.find((t) => t.type === f.type) || {}).layout).length;
  const positionLabels = {
    normal: __('Below the content (standard)', 'wp-evo-manager'),
    acf_after_title: __('Right below the title', 'wp-evo-manager'),
    side: __('In the side column', 'wp-evo-manager'),
  };

  return (
    <div className="wpem-screen wpem-fg">
      <ScreenHeader title={baseTitle} icon="forms" sub={isNew ? '' : group.title}>
        {dirty && (
          <span className="wpem-dirty" role="status">
            <span className="wpem-dirty__dot" aria-hidden="true" />
            {__('You have unsaved changes', 'wp-evo-manager')}
          </span>
        )}
        {!readOnly && (
          <Button variant="primary" icon="saved" busy={busy} onClick={() => save()} title={__('Save (Ctrl+S)', 'wp-evo-manager')}>
            {isNew ? __('Create', 'wp-evo-manager') : __('Save', 'wp-evo-manager')}
          </Button>
        )}
        {!isNew && !readOnly && (
          <Button variant="danger" icon="trash" disabled={busy} onClick={trash}>
            {__('Move to trash', 'wp-evo-manager')}
          </Button>
        )}
        {readOnly ? (
          back
        ) : (
          <Button icon="no-alt" onClick={() => app.navigate(href('elements/fields'))}>
            {__('Cancel', 'wp-evo-manager')}
          </Button>
        )}
      </ScreenHeader>
      <nav className="wpem-crumbs" aria-label={__('Breadcrumb', 'wp-evo-manager')}>
        <a href={href('elements')}>{__('Elements', 'wp-evo-manager')}</a>
        <span aria-hidden="true">›</span>
        <a href={href('elements/fields')}>{__('Custom fields', 'wp-evo-manager')}</a>
        <span aria-hidden="true">›</span>
        <span>{isNew ? __('Create field group', 'wp-evo-manager') : group.title}</span>
      </nav>

      {readOnly && (
        <div className="wpem-notice wpem-fg-readonly">
          {group.source === 'json'
            ? __('This field group is defined in a JSON file (acf-json) of the theme, so it cannot be changed here. This is its definition. To change it, edit the file, or sync it on ACF’s screen first.', 'wp-evo-manager')
            : __('This field group is defined in PHP code by a plugin or the theme, so it cannot be changed here. This is its definition. To change it, edit the code that registers it.', 'wp-evo-manager')}
        </div>
      )}
      {errors.general.map((message, i) => (
        <div key={i} className="wpem-notice wpem-notice--error">
          {message}
        </div>
      ))}

      <div className="wpem-fieldgroup-edit" data-group={key || 'new'}>
        <fieldset className="wpem-form wpem-panel" disabled={busy || readOnly}>
          <h2 className="wpem-panel__title">{__('Field group', 'wp-evo-manager')}</h2>
          <Field label={__('Title', 'wp-evo-manager')} htmlFor="wpem-fg-title" help={__('The heading shown above these fields on the edit screen, for example “Product details”.', 'wp-evo-manager')}>
            <TextInput id="wpem-fg-title" value={form.title} onChange={(v) => change({ title: v })} maxLength={200} />
            <ErrorText>{errors.group.title}</ErrorText>
          </Field>
          <Field label="">
            <Checkbox checked={form.active} onChange={(v) => change({ active: v })} label={__('Active (show these fields on the edit screens)', 'wp-evo-manager')} data-input="active" />
            <p className="wpem-field__help">{__('Turn this off to hide the fields without deleting anything. The saved values stay.', 'wp-evo-manager')}</p>
          </Field>
        </fieldset>

        <fieldset className="wpem-form wpem-panel" disabled={busy || readOnly}>
          <h2 className="wpem-panel__title">{__('Where to show', 'wp-evo-manager')}</h2>
          <p className="wpem-muted wpem-fg-lead">
            {__('Choose which content gets these fields. Conditions joined by “and” must all match; if there are several sets, matching any one set is enough. ACF calls these “location rules”.', 'wp-evo-manager')}
          </p>
          <LocationBuilder location={form.location} options={options} readOnly={readOnly} onChange={(location) => change({ location })} />
          <ErrorText>{errors.group.location}</ErrorText>
          <div className="wpem-fg-preview">
            <span className="wpem-muted">{__('Shown:', 'wp-evo-manager')}</span>
            <Location location={preview} />
          </div>
        </fieldset>

        <div className="wpem-panel wpem-fg-fields">
          <h2 className="wpem-panel__title">
            {__('Fields', 'wp-evo-manager')}{' '}
            <span className="wpem-muted wpem-fg-count">
              {
                /* translators: %d: number of fields */
                sprintf(_n('%d field', '%d fields', inputCount, 'wp-evo-manager'), inputCount)
              }
            </span>
          </h2>
          {form.fields.length === 0 ? (
            <p className="wpem-muted wpem-fg-lead">{readOnly ? __('This group has no fields.', 'wp-evo-manager') : __('There are no fields yet. Add the inputs you want on the edit screen.', 'wp-evo-manager')}</p>
          ) : (
            <ul className="wpem-fg-list">
              {form.fields.map((f, i) => (
                <FieldCard
                  key={f.uid}
                  field={f}
                  index={i}
                  count={form.fields.length}
                  options={options}
                  readOnly={readOnly || busy}
                  errors={errors.fields[f.uid] || {}}
                  isOpen={!!open[f.uid]}
                  onToggle={() => setOpen((o) => ({ ...o, [f.uid]: !o[f.uid] }))}
                  onChange={(patch) => updateField(f.uid, patch)}
                  onMove={(delta) => moveField(f.uid, i + delta)}
                  onDuplicate={() => duplicateField(f)}
                  onDelete={() => deleteField(f)}
                  acfUrl={group ? group.acf_url : ''}
                  groupTitle={group ? group.title : ''}
                  drag={drag}
                />
              ))}
            </ul>
          )}
          {!readOnly && (
            <Button icon="plus-alt2" disabled={busy} data-action="add-field" onClick={addField}>
              {__('Add field', 'wp-evo-manager')}
            </Button>
          )}
          {form.fields.some((f) => !f.supported) && (
            <p className="wpem-muted wpem-fg-note">
              {__('Fields marked “Kept as it is” are of a type this screen cannot edit (such as a repeater or a link to other content). They stay exactly as they are when you save; only their position can be changed here.', 'wp-evo-manager')}
            </p>
          )}
        </div>

        <div className="wpem-panel wpem-fg-advanced">
          <Collapsible id="fieldgroup-advanced" title={__('Advanced settings', 'wp-evo-manager')} summary={__('Description, position, order, and label placement', 'wp-evo-manager')}>
           <fieldset className="wpem-form" disabled={busy || readOnly}>
            <Field label={__('Description', 'wp-evo-manager')} htmlFor="wpem-fg-description" help={__('A note for yourself, shown in the list of field groups.', 'wp-evo-manager')}>
              <TextInput id="wpem-fg-description" value={form.description} onChange={(v) => change({ description: v })} />
              <ErrorText>{errors.group.description}</ErrorText>
            </Field>
            <Field
              label={__('Position', 'wp-evo-manager')}
              htmlFor="wpem-fg-position"
              help={__('Where the fields go on WordPress’s standard edit screen. In this admin screen they are always on the “Custom fields” tab.', 'wp-evo-manager')}
            >
              <Select id="wpem-fg-position" value={form.position} onChange={(v) => change({ position: v })} options={Object.keys(positionLabels).map((value) => ({ value, label: positionLabels[value] }))} />
              <ErrorText>{errors.group.position}</ErrorText>
            </Field>
            <Field label={__('Order', 'wp-evo-manager')} htmlFor="wpem-fg-order" help={__('When several field groups are shown on the same content, the group with the smaller number comes first.', 'wp-evo-manager')}>
              <TextInput id="wpem-fg-order" type="number" min={0} className="wpem-input wpem-fg-short" value={form.menu_order} onChange={(v) => change({ menu_order: v })} />
              <ErrorText>{errors.group.menu_order}</ErrorText>
            </Field>
            <Field label={__('Label placement', 'wp-evo-manager')} htmlFor="wpem-fg-label-placement" help={__('Used on WordPress’s standard edit screen.', 'wp-evo-manager')}>
              <Select
                id="wpem-fg-label-placement"
                value={form.label_placement}
                onChange={(v) => change({ label_placement: v })}
                options={[
                  { value: 'top', label: __('Above the input', 'wp-evo-manager') },
                  { value: 'left', label: __('To the left of the input', 'wp-evo-manager') },
                ]}
              />
              <ErrorText>{errors.group.label_placement}</ErrorText>
            </Field>
            <Field label={__('Help text placement', 'wp-evo-manager')} htmlFor="wpem-fg-instruction-placement" help={__('Used on WordPress’s standard edit screen.', 'wp-evo-manager')}>
              <Select
                id="wpem-fg-instruction-placement"
                value={form.instruction_placement}
                onChange={(v) => change({ instruction_placement: v })}
                options={[
                  { value: 'label', label: __('Below the label', 'wp-evo-manager') },
                  { value: 'field', label: __('Below the input', 'wp-evo-manager') },
                ]}
              />
              <ErrorText>{errors.group.instruction_placement}</ErrorText>
            </Field>
            <p className="wpem-muted wpem-fg-note">
              {__('Other settings of ACF (hiding parts of the standard edit screen, conditional display of a field, the width of a field, and so on) cannot be changed here. They are kept as they are when you save.', 'wp-evo-manager')}
            </p>
           </fieldset>
          </Collapsible>
        </div>
      </div>
    </div>
  );
}
