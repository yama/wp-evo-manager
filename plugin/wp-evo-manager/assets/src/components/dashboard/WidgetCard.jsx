/**
 * ホームの部品（カード）。
 *
 *   WidgetFrame  カードの枠: 見出し（アイコン）・見出しの右の注記。組み込みの部品（Dashboard.jsx）も使う
 *   WidgetCard   callback でデータを作る部品（サイトのコードと、組み込みのいつものフォルダ・エラーの記録）:
 *                GET /wpem/v1/dashboard/widgets/{id} を自分で読み込み、
 *                読み込み中・エラーを表示する。中身がなければ出さない。カードごとに並行して読み込む
 */
import { api, errorMessage } from '../../lib/api';
import { Icon, Spinner } from '../ui';
import { WidgetBlocks } from './renderers';

const { useState, useEffect, forwardRef } = window.wp.element;

export const WidgetFrame = forwardRef(function WidgetFrame({ widget, className = '', children }, ref) {
  return (
    <section ref={ref} className={`wpem-panel wpem-widget ${className}`} data-widget={widget.id}>
      <div className="wpem-widget__head">
        <h2 className="wpem-panel__title">
          {widget.icon && <Icon name={widget.icon} />} {widget.title}
        </h2>
        {widget.note && <span className="wpem-widget__note">{widget.note}</span>}
      </div>
      {children}
    </section>
  );
});

export default function WidgetCard({ widget }) {
  const [state, setState] = useState({ blocks: null, error: null });
  useEffect(() => {
    let alive = true;
    api(`/wpem/v1/dashboard/widgets/${encodeURIComponent(widget.id)}`)
      .then((r) => alive && setState({ blocks: r.blocks || [], error: null }))
      .catch((e) => alive && setState({ blocks: null, error: errorMessage(e) }));
    return () => {
      alive = false;
    };
  }, [widget.id]);

  // 中身のない部品は出さない（null・空を返したもの）
  if (state.blocks && state.blocks.length === 0) return null;
  return (
    <WidgetFrame widget={widget}>
      {state.error ? <div className="wpem-notice wpem-notice--error">{state.error}</div> : !state.blocks ? <Spinner /> : <WidgetBlocks blocks={state.blocks} />}
    </WidgetFrame>
  );
}
