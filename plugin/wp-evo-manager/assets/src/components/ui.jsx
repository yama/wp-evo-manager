/**
 * 共通 UI 部品。
 */

import { storageGet, storageSet } from '../lib/storage';
import { STATUS_LABELS } from '../lib/api';
import { useEscapeLayer } from '../lib/keys';

const { useState, useEffect, useRef, useId } = window.wp.element;
const { __, _n, sprintf } = window.wp.i18n;

export function Icon({ name, className = '', title }) {
  return <span className={`dashicons dashicons-${name.replace(/^dashicons-/, '')} wpem-icon ${className}`} aria-hidden={title ? undefined : 'true'} title={title} />;
}

export function Button({ variant = 'default', icon, children, className = '', busy, disabled, ...rest }) {
  // 処理中（busy）は、呼び出し側の disabled の指定にかかわらず押せなくする（二重実行を防ぐ）
  return (
    <button type="button" className={`wpem-btn wpem-btn--${variant} ${busy ? 'is-busy' : ''} ${className}`} disabled={!!(busy || disabled)} {...rest}>
      {icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Spinner({ label = __('Loading…', 'wp-evo-manager') }) {
  return (
    <div className="wpem-spinner" role="status">
      <span className="wpem-spinner__dot" />
      {label}
    </div>
  );
}

/**
 * 画面内の知らせ（.wpem-notice）。type は 'error'・'warning' など（省略で既定の見た目）。
 * className・role などの残りの属性は、そのまま div に付ける。
 */
export function Notice({ type, className = '', children, ...rest }) {
  const cls = ['wpem-notice', type && `wpem-notice--${type}`, className].filter(Boolean).join(' ');
  return (
    <div className={cls} {...rest}>
      {children}
    </div>
  );
}

/**
 * 読み込みの状態の出し分け: エラーがあればエラーの知らせ、まだ読み込めていなければ（ready が偽）読み込み中、
 * 読み込めたら children を出す。children は関数でもよい（読み込めるまで中身を作らないため）。
 */
export function LoadState({ error, ready, children = null }) {
  if (error) return <Notice type="error">{error}</Notice>;
  if (!ready) return <Spinner />;
  return typeof children === 'function' ? children() : children;
}

export function StatusBadge({ status }) {
  return <span className={`wpem-badge wpem-badge--${status}`}>{STATUS_LABELS[status] || status}</span>;
}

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

/**
 * 一覧の一括操作の帯。画面の中身の最後に置き、スクロールしても画面の下に固定する
 *（一覧の上に差し込むと、選ぶたびに一覧が下にずれるため）
 */
export function SelectionDock({ children }) {
  // 帯の高さは、キーボードで移った行が帯に隠れないよう、スクロールの下の余白に使う（app.css の .wpem-main-pane）
  const ref = useStickyHeight('--wpem-dock-h');
  return (
    <div className="wpem-selection-dock" ref={ref} role="region" aria-label={__('Bulk actions', 'wp-evo-manager')}>
      {children}
    </div>
  );
}

/** 画面の見出しと操作ボタンの帯（MODX の #actions に相当）。 */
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
    const v = storageGet(key, null);
    return v === null ? defaultOpen : v === '1';
  });
  const toggle = () => {
    setOpen((v) => {
      storageSet(key, v ? '0' : '1');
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

// Field の見出しで名前を付ける入力欄（チェックボックス・ラジオボタンは、それぞれ自分のラベルを持つので除く）
const FIELD_CONTROL = 'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea';

/**
 * ラベル付きの入力行。htmlFor を渡さないときは、中の最初の入力欄に見出しを aria-labelledby で結び付ける
 * （中身は TextInput・Select・設定画面の入力欄の部品などさまざまで、id を毎回渡すのは漏れやすいため）。
 * 入力欄が自分の名前（id で結んだ label・aria-label・aria-labelledby）を持っていれば、そのままにする。
 */
export function Field({ label, help, children, wide, htmlFor }) {
  const labelId = useId();
  const controlRef = useRef(null);
  // 中身は読み込みの後に入れ替わることがあるので、描くたびに確かめる
  useEffect(() => {
    if (!label || htmlFor || !controlRef.current) return;
    const control = controlRef.current.querySelector(FIELD_CONTROL);
    if (!control || (control.labels && control.labels.length) || control.hasAttribute('aria-label') || control.hasAttribute('aria-labelledby')) return;
    control.setAttribute('aria-labelledby', labelId);
  });
  return (
    <div className={`wpem-field ${wide ? 'wpem-field--wide' : ''}`}>
      {label && (
        <label className="wpem-field__label" htmlFor={htmlFor} id={labelId}>
          {label}
        </label>
      )}
      <div className="wpem-field__control" ref={controlRef}>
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

/** 件数の表示（「12 件」） */
function itemCount(n) {
  /* translators: %d: number of items */
  return sprintf(_n('%d item', '%d items', n, 'wp-evo-manager'), n);
}

export function Pagination({ page, pages, onChange, total }) {
  if (pages <= 1) return total ? <div className="wpem-pagination"><span className="wpem-muted">{itemCount(total)}</span></div> : null;
  return (
    <nav className="wpem-pagination" aria-label={__('Pagination', 'wp-evo-manager')}>
      <span className="wpem-muted wpem-pagination__total">{total !== undefined ? itemCount(total) : ''}</span>
      <Button icon="arrow-left-alt2" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label={__('Previous page', 'wp-evo-manager')} />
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
            aria-label={
              /* translators: %d: page number */
              sprintf(__('Page %d', 'wp-evo-manager'), n)
            }
            onClick={() => n !== page && onChange(n)}
          >
            {n}
          </button>
        )
      )}
      <Button icon="arrow-right-alt2" disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label={__('Next page', 'wp-evo-manager')} />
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
  // Esc は、いちばん手前に開いているものだけが受ける（モーダルの上の右クリックメニューなど。lib/keys.js）
  useEscapeLayer(() => onClose && onClose(), !!onClose);
  // 開く前にフォーカスがあった場所（閉じたら戻す。キーボードで開いたときに、続きの操作ができるように）
  // （描画の後に調べる。右クリックメニューの項目から開いたときは、メニューが閉じてフォーカスがノードへ戻ってから）
  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    // 中身が指定した場所（data-autofocus）、入力欄か主ボタンへ。なければ（削除などの確認）最初のボタン＝「キャンセル」へ。
    // Enter の押しっぱなしで実行されないようにする
    // （data-autofocus は別に先に探す。1 つのセレクターにまとめると、文書の順で前にある入力欄が勝つため）
    const first = el && (el.querySelector('[data-autofocus]') || el.querySelector('input,select,textarea,button.wpem-btn--primary') || el.querySelector('.wpem-modal__footer button') || el);
    if (first) first.focus();
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || (el && el.contains(active));
      if (lost && opener && opener !== document.body && document.contains(opener) && opener.focus) opener.focus({ preventScroll: true });
    };
  }, []);
  // Tab でモーダルの外（後ろの画面）へフォーカスが出ないようにする
  const onKeyDown = (e) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const items = [...ref.current.querySelectorAll('a[href],iframe,button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div className="wpem-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}>
      <div className="wpem-modal" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1} onKeyDown={onKeyDown} style={width ? { width } : undefined}>
        <div className="wpem-modal__header">
          <h2>{title}</h2>
          {onClose && <Button variant="ghost" icon="no-alt" onClick={onClose} aria-label={__('Close', 'wp-evo-manager')} />}
        </div>
        {/* 中身が長いとスクロールするので、キーボードでもスクロールできるようにフォーカスを受ける（WCAG 2.1.1。
            キーボード操作の一覧のように、中に操作できるものがないときに必要） */}
        <div className="wpem-modal__body" tabIndex={0}>
          {children}
        </div>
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
          <button type="button" className="wpem-toast__close" aria-label={__('Close', 'wp-evo-manager')} onClick={() => onDismiss(t.id)}>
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
      title={options.title || __('Confirm', 'wp-evo-manager')}
      onClose={() => onResult(false)}
      footer={
        <>
          <Button onClick={() => onResult(false)}>{__('Cancel', 'wp-evo-manager')}</Button>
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
