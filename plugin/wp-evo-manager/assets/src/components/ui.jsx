/**
 * 共通 UI 部品。
 */
import { useApp } from '../lib/app-context';

const { useState, useEffect, useRef } = window.wp.element;

export function Icon({ name, className = '', title }) {
  return <span className={`dashicons dashicons-${name.replace(/^dashicons-/, '')} wpem-icon ${className}`} aria-hidden={title ? undefined : 'true'} title={title} />;
}

export function Button({ variant = 'default', icon, children, className = '', busy, ...rest }) {
  return (
    <button type="button" className={`wpem-btn wpem-btn--${variant} ${busy ? 'is-busy' : ''} ${className}`} disabled={busy || rest.disabled} {...rest}>
      {icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Spinner({ label = '読み込み中…' }) {
  return (
    <div className="wpem-spinner" role="status">
      <span className="wpem-spinner__dot" />
      {label}
    </div>
  );
}

export function StatusBadge({ status }) {
  const labels = { publish: '公開', future: '予約', draft: '下書き', pending: 'レビュー待ち', private: '非公開', trash: 'ゴミ箱', active: '有効', inactive: '無効' };
  return <span className={`wpem-badge wpem-badge--${status}`}>{labels[status] || status}</span>;
}

/** 画面の見出しと操作ボタンの帯（MODX の #actions に相当）。 */
/**
 * 上部に固定する帯の高さを、スクロール領域（.wpem-main-pane）の CSS 変数に書き込む。
 * 表の見出し行など、その下に固定したい要素の top に使う（帯は折り返すと高さが変わるため実測する）。
 */
export function useStickyHeight(varName) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const pane = el && el.closest('.wpem-main-pane');
    if (!pane) return undefined;
    const update = () => pane.style.setProperty(varName, `${el.offsetHeight}px`);
    update();
    const ro = window.ResizeObserver ? new window.ResizeObserver(update) : null;
    if (ro) ro.observe(el);
    return () => {
      if (ro) ro.disconnect();
      pane.style.removeProperty(varName);
    };
  }, [varName]);
  return ref;
}

export function ScreenHeader({ title, icon, sub, children }) {
  const ref = useStickyHeight('--wpem-header-h');
  return (
    <div className="wpem-screen-header" ref={ref}>
      <h1 className="wpem-screen-title">
        {icon && <Icon name={icon} />}
        <span>{title}</span>
        {sub && <small className="wpem-screen-sub">{sub}</small>}
      </h1>
      {children && <div className="wpem-actions">{children}</div>}
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="wpem-tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          className={`wpem-tab ${active === t.id ? 'is-active' : ''}`}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.badge ? <span className="wpem-tab__badge">{t.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * 畳める項目グループ（MODX の <details> による項目グループにならう）。
 * 開閉状態はブラウザごとに記憶する。畳んでいる間は summary（現在の値の要約）を見出しの横に表示する。
 */
export function Collapsible({ id, title, summary, defaultOpen = false, children }) {
  const key = `wpem.collapse.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      const v = window.localStorage.getItem(key);
      return v === null ? defaultOpen : v === '1';
    } catch (e) {
      return defaultOpen;
    }
  });
  const toggle = () => {
    setOpen((v) => {
      try {
        window.localStorage.setItem(key, v ? '0' : '1');
      } catch (e) {
        /* noop */
      }
      return !v;
    });
  };
  return (
    <div className={`wpem-collapsible ${open ? 'is-open' : ''}`}>
      <button type="button" className="wpem-collapsible__head" aria-expanded={open} aria-controls={`wpem-collapse-${id}`} onClick={toggle}>
        <Icon name={open ? 'arrow-down-alt2' : 'arrow-right-alt2'} />
        <span className="wpem-collapsible__title">{title}</span>
        {!open && summary && <span className="wpem-collapsible__summary">{summary}</span>}
      </button>
      <div id={`wpem-collapse-${id}`} className="wpem-collapsible__body" hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** ラベル付きの入力行。 */
export function Field({ label, help, children, wide, htmlFor }) {
  return (
    <div className={`wpem-field ${wide ? 'wpem-field--wide' : ''}`}>
      {label && (
        <label className="wpem-field__label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      <div className="wpem-field__control">
        {children}
        {help && <p className="wpem-field__help">{help}</p>}
      </div>
    </div>
  );
}

export function TextInput({ value, onChange, ...rest }) {
  return <input type="text" className="wpem-input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function Select({ value, onChange, options, ...rest }) {
  return (
    <select className="wpem-input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      {options.map((o) => (
        <option key={String(o.value)} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Checkbox({ checked, onChange, label, ...rest }) {
  return (
    <label className="wpem-check">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} {...rest} />
      <span>{label}</span>
    </label>
  );
}

/** 表示するページ番号（先頭・末尾・現在の前後 2 ページ。間は「…」） */
function pageWindow(page, pages) {
  const set = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= pages));
  const nums = [...set].sort((a, b) => a - b);
  const out = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push('…');
    out.push(n);
  });
  return out;
}

export function Pagination({ page, pages, onChange, total }) {
  if (pages <= 1) return total ? <div className="wpem-pagination"><span className="wpem-muted">{total} 件</span></div> : null;
  return (
    <nav className="wpem-pagination" aria-label="ページ送り">
      <span className="wpem-muted wpem-pagination__total">{total !== undefined ? `${total} 件` : ''}</span>
      <Button icon="arrow-left-alt2" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="前のページ" />
      {pageWindow(page, pages).map((n, i) =>
        n === '…' ? (
          <span key={`gap${i}`} className="wpem-pagination__gap" aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            className={`wpem-pagination__num ${n === page ? 'is-current' : ''}`}
            aria-current={n === page ? 'page' : undefined}
            aria-label={`${n} ページ目`}
            onClick={() => n !== page && onChange(n)}
          >
            {n}
          </button>
        )
      )}
      <Button icon="arrow-right-alt2" disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="次のページ" />
    </nav>
  );
}

export function EmptyState({ icon = 'info-outline', children }) {
  return (
    <div className="wpem-empty">
      <Icon name={icon} />
      <div>{children}</div>
    </div>
  );
}

/** モーダル（Esc で閉じる）。 */
export function Modal({ title, onClose, children, footer, width }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose && onClose();
    document.addEventListener('keydown', onKey);
    const first = ref.current && ref.current.querySelector('input,select,textarea,button.wpem-btn--primary');
    if (first) first.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="wpem-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}>
      <div className="wpem-modal" role="dialog" aria-modal="true" aria-label={title} ref={ref} style={width ? { width } : undefined}>
        <div className="wpem-modal__header">
          <h2>{title}</h2>
          {onClose && <Button variant="ghost" icon="no-alt" onClick={onClose} aria-label="閉じる" />}
        </div>
        <div className="wpem-modal__body">{children}</div>
        {footer && <div className="wpem-modal__footer">{footer}</div>}
      </div>
    </div>
  );
}

/** 通知（トースト）の表示領域。 */
export function Toasts({ items, onDismiss }) {
  return (
    <div className="wpem-toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`wpem-toast wpem-toast--${t.type}`} role={t.type === 'error' ? 'alert' : 'status'}>
          <Icon name={t.type === 'error' ? 'warning' : t.type === 'success' ? 'yes-alt' : 'info'} />
          <span className="wpem-toast__message">{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="wpem-toast__action"
              onClick={() => {
                onDismiss(t.id);
                t.action.onClick();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="wpem-toast__close" aria-label="閉じる" onClick={() => onDismiss(t.id)}>
            <Icon name="no-alt" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** 確認ダイアログ。app.confirm() から使う。 */
export function ConfirmDialog({ options, onResult }) {
  const [checked, setChecked] = useState(false);
  return (
    <Modal
      title={options.title || '確認'}
      onClose={() => onResult(false)}
      footer={
        <>
          <Button onClick={() => onResult(false)}>キャンセル</Button>
          <Button variant={options.danger ? 'danger' : 'primary'} disabled={options.requireCheck && !checked} onClick={() => onResult(true)}>
            {options.okLabel || 'OK'}
          </Button>
        </>
      }
    >
      <div className="wpem-confirm-message">{options.message}</div>
      {options.requireCheck && <Checkbox checked={checked} onChange={setChecked} label={options.requireCheck} />}
    </Modal>
  );
}

/** 「保存しました」等の結果に応じた通知を出しつつ処理を実行するヘルパー。 */
export function useRunner() {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const run = async (fn, success) => {
    setBusy(true);
    try {
      const r = await fn();
      if (success) app.toast(success, 'success');
      return r;
    } catch (e) {
      app.toast(e && e.message ? e.message : String(e), 'error');
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return [busy, run];
}
