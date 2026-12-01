/**
 * 右クリックメニュー（MODX の #mx_contextmenu にならい、見出し＋区切り付きの項目）。
 */
import { Icon } from './ui';
import { useEscapeLayer } from '../lib/keys';

const { useEffect, useRef, useState, useLayoutEffect } = window.wp.element;

export default function ContextMenu({ x, y, items, onSelect, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    // 画面からはみ出さない位置に補正
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.min(x, window.innerWidth - r.width - 8),
      top: Math.min(y, window.innerHeight - r.height - 8),
    });
    const first = el.querySelector('button:not([disabled])');
    if (first) first.focus();
  }, [x, y]);

  useEscapeLayer(onClose);

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    // 矢印キーで項目を移る（Esc は useEscapeLayer で受ける）
    const onKey = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const btns = [...ref.current.querySelectorAll('button:not([disabled])')];
        const i = btns.indexOf(document.activeElement);
        const next = e.key === 'ArrowDown' ? (i + 1) % btns.length : (i - 1 + btns.length) % btns.length;
        if (btns[next]) btns[next].focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return (
    <div className="wpem-ctx" ref={ref} style={{ left: pos.left, top: pos.top }} role="menu">
      {items.map((it, i) => {
        if (it.header) return <div key={i} className="wpem-ctx__header">{it.header}</div>;
        if (it.sep) return <div key={i} className="wpem-ctx__sep" role="separator" />;
        return (
          <button key={i} type="button" role="menuitem" className={`wpem-ctx__item ${it.danger ? 'is-danger' : ''}`} disabled={it.disabled} onClick={() => onSelect(it.id)}>
            {it.icon && <Icon name={it.icon} />}
            <span>{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}
