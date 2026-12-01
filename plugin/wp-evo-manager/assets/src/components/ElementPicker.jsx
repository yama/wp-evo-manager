/**
 * 本文エディタの「部品を挿入」（MODX のエレメントにあたる）。ショートコード・パターン・フォームを選んで、カーソル位置に差し込む。
 */
import { errorMessage } from '../lib/api';
import { loadElements, groupByProvider, FILTER_THRESHOLD } from '../lib/elements';
import { Modal, Tabs, Spinner, Icon } from './ui';

const { useState, useEffect } = window.wp.element;
const { __ } = window.wp.i18n;

export default function ElementPicker({ onPick, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('forms');
  const [q, setQ] = useState('');

  useEffect(() => {
    loadElements()
      .then((d) => {
        setData(d);
        // よく使うもの（フォーム → パターン → ショートコード）で、中身のあるタブを最初に開く
        setTab(d.forms.length ? 'forms' : d.patterns.length ? 'patterns' : 'shortcodes');
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const query = q.trim().toLowerCase();
  const match = (...t) => !query || t.some((x) => String(x || '').toLowerCase().includes(query));

  const item = (key, title, sub, code) => (
    <button key={key} type="button" className="wpem-picker__item" onClick={() => onPick(code)}>
      {title && <strong>{title}</strong>}
      {sub && <span className="wpem-muted">{sub}</span>}
      <code>{code.length > 80 ? `${code.slice(0, 80)}…` : code}</code>
    </button>
  );

  return (
    <Modal title={__('Insert element', 'wp-evo-manager')} onClose={onClose} width="min(720px, 96vw)">
      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}
      {!data && !error && <Spinner />}
      {data && (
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
                    {g.items.map((s) => item(s.tag, '', '', s.code))}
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
