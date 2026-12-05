/**
 * 右クリックメニュー（MODX の #mx_contextmenu にならい、見出し＋区切り付きの項目）。
 *
 * キーボード: 開くと最初の項目にフォーカスを移す。↑↓（端で反対側へ）・Home・End で項目を移り、Enter・Space で選ぶ。
 * Esc・Tab で閉じる。閉じたら、開く前にフォーカスがあった場所（ツリーのノードなど）へ戻す。
 * 画面全体のショートカット（? など）を押したら、先に閉じて開く前の場所へフォーカスを戻してから、ショートカットを動かす。
 */
import { Icon } from './ui';
import { useEscapeLayer, completesShortcut } from '../lib/keys';

const { useEffect, useRef, useState, useLayoutEffect } = window.wp.element;

export default function ContextMenu({ x, y, items, onSelect, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  // 開く前にフォーカスがあった場所
  const [opener] = useState(() => document.activeElement);

  useLayoutEffect(() => {
    // 画面からはみ出さない位置に補正
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(0, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(0, Math.min(y, window.innerHeight - r.height - 8)),
    });
    const first = el.querySelector('button:not([disabled])');
    if (first) first.focus();
  }, [x, y]);

  // 閉じるとき: フォーカスがメニューの中（または行き場がない状態）なら、開く前の場所へ戻す。
  // 外をクリックして閉じたときは、このあとブラウザがクリックした場所へフォーカスを移す
  useLayoutEffect(
    () => () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || (ref.current && ref.current.contains(active));
      if (lost && opener && opener !== document.body && document.contains(opener) && opener.focus) opener.focus({ preventScroll: true });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 閉じるとき（画面から外れるとき）だけ動かす。opener は開いたときに覚えた要素（useState の初期値）で変わらない
    []
  );

  useEscapeLayer(onClose);

  /** 開く前の場所へフォーカスを戻す */
  const restoreFocus = () => {
    if (opener && opener !== document.body && document.contains(opener) && opener.focus) opener.focus({ preventScroll: true });
  };

  // 画面全体のショートカット（? など）: ショートカットが動く前（document で受ける前。lib/keys.js）に閉じて、フォーカスを開く前の場所へ戻す。
  // メニューの項目にフォーカスがあるままだと、キーボード操作の一覧がその項目を戻し先として覚え、
  // 項目はメニューと一緒に消えるため、一覧を閉じたときにフォーカスの行き場がなくなる
  const onKeyDown = (e) => {
    if (!completesShortcut(e)) return;
    restoreFocus();
    onClose();
  };

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    // 矢印キーなどで項目を移る（Esc は useEscapeLayer で受ける）
    const onKey = (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const btns = [...ref.current.querySelectorAll('button:not([disabled])')];
      const i = btns.indexOf(document.activeElement);
      let next = 0;
      if (e.key === 'ArrowDown') next = (i + 1) % btns.length;
      else if (e.key === 'ArrowUp') next = (i - 1 + btns.length) % btns.length;
      else if (e.key === 'End') next = btns.length - 1;
      if (btns[next]) btns[next].focus();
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
    // メニューの上では、ブラウザの右クリックメニューを出さない（キーボードで開いたとき、キーを離すと項目の上に出てしまう）。
    // フォーカスがほかへ移ったら（「/」で検索欄へ移ったときなど）閉じる
    <div className="wpem-ctx" ref={ref} style={{ left: pos.left, top: pos.top }} role="menu" onContextMenu={(e) => e.preventDefault()} onKeyDown={onKeyDown} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && onClose()}>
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
