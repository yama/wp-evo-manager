/**
 * 編集画面の分類（カテゴリー・タグ・カスタムタクソノミー）入力。
 * 階層型はチェックボックスのツリー、非階層型はタグ入力。
 */
import { api, apiList, qs, taxonomy, taxPath, errorMessage, decodeEntities } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Field, Button, Icon } from './ui';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

async function fetchAllTerms(tax) {
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const r = await apiList(qs(taxPath(tax), { per_page: 100, page, orderby: 'name', context: 'view', _fields: 'id,name,parent' }));
    all.push(...r.items);
    if (page >= r.pages) break;
  }
  return all.map((t) => ({ ...t, name: decodeEntities(t.name) }));
}

/** 親子順に並べ、深さを付ける */
export function sortTermsAsTree(terms) {
  const byParent = {};
  terms.forEach((t) => {
    (byParent[t.parent || 0] = byParent[t.parent || 0] || []).push(t);
  });
  const out = [];
  const walk = (parent, depth) => {
    (byParent[parent] || []).forEach((t) => {
      out.push({ ...t, depth });
      walk(t.id, depth + 1);
    });
  };
  walk(0, 0);
  // 親が見えない孤立ターム
  terms.forEach((t) => {
    if (!out.find((o) => o.id === t.id)) out.push({ ...t, depth: 0 });
  });
  return out;
}

export default function TermsField({ taxonomy: taxName, value, onChange }) {
  const app = useApp();
  const tax = taxonomy(taxName);
  const [terms, setTerms] = useState(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // 作成の完了時は、その時点の最新の選択に追加する（作成中にほかの項目を選んでも消さないように）
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!tax) return;
    fetchAllTerms(taxName)
      .then(setTerms)
      .catch(() => setTerms([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- tax は taxName から引く値なので、taxName が変わったときだけ読み直せば足りる
  }, [taxName]);

  if (!tax) return null;

  const addTerm = async (name, parent = 0) => {
    name = name.trim();
    if (!name) return;
    const existing = (terms || []).find((t) => t.name === name);
    if (existing) {
      if (!value.includes(existing.id)) onChange([...value, existing.id]);
      setInput('');
      return;
    }
    if (!tax.caps.edit && !tax.caps.manage) {
      /* translators: %s: taxonomy name */
      app.toast(sprintf(__('You do not have permission to add %s.', 'wp-evo-manager'), tax.label), 'error');
      return;
    }
    setBusy(true);
    try {
      const created = await api({ path: taxPath(taxName), method: 'POST', data: { name, parent: tax.hierarchical ? parent : undefined } });
      const term = { id: created.id, name: decodeEntities(created.name), parent: created.parent || 0 };
      setTerms((list) => [...(list || []), term]);
      const latest = valueRef.current || [];
      if (!latest.includes(term.id)) onChange([...latest, term.id]);
      setInput('');
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!terms) {
    return (
      <Field label={tax.label}>
        <span className="wpem-muted">{__('Loading…', 'wp-evo-manager')}</span>
      </Field>
    );
  }

  if (tax.hierarchical) {
    return (
      <Field label={tax.label}>
        <div className="wpem-term-checklist">
          {terms.length === 0 && <span className="wpem-muted">{__('None yet', 'wp-evo-manager')}</span>}
          {sortTermsAsTree(terms).map((t) => (
            <label key={t.id} className="wpem-check" style={{ paddingLeft: `${t.depth * 18}px` }}>
              <input type="checkbox" checked={value.includes(t.id)} onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} />
              <span>{t.name}</span>
            </label>
          ))}
        </div>
        <div className="wpem-inline wpem-term-add">
          <input
            className="wpem-input"
            value={input}
            placeholder={
              /* translators: %s: taxonomy name */
              sprintf(_x('New %s', 'taxonomy term', 'wp-evo-manager'), tax.singular || tax.label)
            }
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTerm(input);
              }
            }}
          />
          <Button icon="plus-alt2" onClick={() => addTerm(input)} busy={busy}>
            {__('Add', 'wp-evo-manager')}
          </Button>
        </div>
      </Field>
    );
  }

  const selected = value.map((id) => terms.find((t) => t.id === id)).filter(Boolean);
  /* translators: %s: term name */
  const removeLabel = (name) => sprintf(__('Remove %s', 'wp-evo-manager'), name);
  /* translators: %s: taxonomy name */
  const inputPlaceholder = sprintf(__('Enter %s', 'wp-evo-manager'), tax.singular || tax.label);
  const suggestions = input.trim() ? terms.filter((t) => t.name.includes(input.trim()) && !value.includes(t.id)).slice(0, 8) : [];
  return (
    <Field label={tax.label} help={__('Press Enter or type a comma to add.', 'wp-evo-manager')}>
      <div className="wpem-tags">
        {selected.map((t) => (
          <span key={t.id} className="wpem-tag">
            {t.name}
            <button type="button" aria-label={removeLabel(t.name)} onClick={() => onChange(value.filter((x) => x !== t.id))}>
              <Icon name="no-alt" />
            </button>
          </span>
        ))}
        <input
          className="wpem-tags__input"
          value={input}
          disabled={busy}
          placeholder={selected.length ? '' : inputPlaceholder}
          onChange={(e) => {
            const v = e.target.value;
            if (v.endsWith(',') || v.endsWith('、')) addTerm(v.slice(0, -1));
            else setInput(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addTerm(input);
            } else if (e.key === 'Backspace' && !input && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
        />
      </div>
      {suggestions.length > 0 && (
        <div className="wpem-tags__suggest">
          {suggestions.map((t) => (
            <button key={t.id} type="button" className="wpem-link-btn" onClick={() => addTerm(t.name)}>
              {t.name}
            </button>
          ))}
        </div>
      )}
    </Field>
  );
}
