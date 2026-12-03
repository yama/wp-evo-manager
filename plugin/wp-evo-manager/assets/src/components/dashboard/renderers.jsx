/**
 * ホームの部品のデータを、型ごとに表示する（型と検証は includes/class-dashboard.php、説明は docs/dashboard.md）。
 *
 *   kpis  大きな数字（状態の印つき）
 *   bars  棒の一覧（いちばん大きい値を幅いっぱいにする）
 *   table 表（数だけの列は右に寄せる）
 *   list  項目の一覧（補足・バッジつき）
 *   html  HTML の断片（サーバーで wp_kses_post を通したもの）
 */
const { _x } = window.wp.i18n;

/** 状態の印の読み上げ用の名前 */
function stateLabel(state) {
  if (state === 'ok') return _x('OK', 'dashboard state', 'wp-evo-manager');
  if (state === 'warn') return _x('Warning', 'dashboard state', 'wp-evo-manager');
  if (state === 'ng') return _x('Problem', 'dashboard state', 'wp-evo-manager');
  return '';
}

/** 数は桁区切りで表示する（文字はそのまま） */
function formatValue(v) {
  return typeof v === 'number' ? v.toLocaleString() : v;
}

/** リンク（href が空なら文字だけ）。Evo 管理画面の中（#/…）はそのタブで、ほかは新しいタブで開く。お知らせのバナー（Dashboard.jsx）も使う */
export function MaybeLink({ href, className, children }) {
  if (!href) return className ? <span className={className}>{children}</span> : children;
  if (href.charAt(0) === '#') {
    return (
      <a className={className} href={href}>
        {children}
      </a>
    );
  }
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/** 状態の印（色の点と、読み上げ用の名前） */
function StateMark({ state }) {
  if (!state) return null;
  return (
    <span className={`wpem-state wpem-state--${state}`} title={stateLabel(state)}>
      <span className="screen-reader-text">{stateLabel(state)}</span>
    </span>
  );
}

function Kpis({ items }) {
  return (
    <div className="wpem-kpis">
      {items.map((k, i) => (
        <div key={i} className={`wpem-kpi${k.state ? ` is-${k.state}` : ''}`}>
          <div className="wpem-kpi__label">
            <StateMark state={k.state} />
            {k.label}
          </div>
          <MaybeLink href={k.href} className="wpem-kpi__value">
            {formatValue(k.value)}
            {k.unit && <span className="wpem-kpi__unit">{k.unit}</span>}
          </MaybeLink>
        </div>
      ))}
    </div>
  );
}

function Bars({ items }) {
  const max = Math.max(...items.map((b) => b.value), 0);
  return (
    <ul className="wpem-bars">
      {items.map((b, i) => (
        <li key={i} className="wpem-bars__row">
          <MaybeLink href={b.href} className="wpem-bars__label">
            {b.label}
          </MaybeLink>
          <span className="wpem-bars__track" aria-hidden="true">
            <span className="wpem-bars__fill" style={{ width: `${max > 0 ? Math.max(0, (b.value / max) * 100) : 0}%` }} />
          </span>
          <span className="wpem-bars__value">{formatValue(b.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 表のセル（文字・数、または { text, href, state }） */
function cellText(c) {
  return c && typeof c === 'object' ? c.text : c;
}

function Table({ columns, rows }) {
  // 数だけの列（見出しを除く）は右に寄せる
  const width = Math.max(columns.length, ...rows.map((r) => r.length));
  const numeric = Array.from({ length: width }, (_, i) => rows.every((r) => i >= r.length || typeof cellText(r[i]) === 'number'));
  return (
    <table className="wpem-table wpem-table--compact wpem-widget-table">
      {columns.length > 0 && (
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} className={numeric[i] ? 'wpem-col-num' : undefined}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri}>
            {r.map((c, ci) => (
              <td key={ci} className={numeric[ci] ? 'wpem-col-num' : undefined}>
                {c && typeof c === 'object' ? (
                  <>
                    <StateMark state={c.state} />
                    <MaybeLink href={c.href}>{formatValue(c.text)}</MaybeLink>
                  </>
                ) : (
                  formatValue(c)
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function List({ items }) {
  return (
    <ul className="wpem-widget-list">
      {items.map((it, i) => (
        <li key={i} className="wpem-widget-list__item">
          <MaybeLink href={it.href} className="wpem-widget-list__title">
            {it.title}
          </MaybeLink>
          {it.badge && <span className={`wpem-badge${it.state ? ` wpem-badge--${it.state}` : ''}`}>{it.badge}</span>}
          {it.meta && <span className="wpem-widget-list__meta wpem-muted">{it.meta}</span>}
        </li>
      ))}
    </ul>
  );
}

function Html({ html }) {
  // サーバー（Dashboard::normalize_block）で wp_kses_post を通したものだけが来る（投稿の本文と同じ許可のタグ。script などは消える。
  // tests/e2e/dashboard.spec.mjs で確かめている）
  // nosemgrep: react-dangerouslysetinnerhtml-prop, react-dangerouslysetinnerhtml
  // eslint-disable-next-line react/no-danger -- 上のとおり、サーバーで wp_kses_post を通した HTML だけを出す
  return <div className="wpem-widget-html" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 1 つのブロック */
function Block({ block }) {
  switch (block.type) {
    case 'kpis':
      return <Kpis items={block.items} />;
    case 'bars':
      return <Bars items={block.items} />;
    case 'table':
      return <Table columns={block.columns || []} rows={block.rows || []} />;
    case 'list':
      return <List items={block.items} />;
    case 'html':
      return <Html html={block.html} />;
    default:
      return null;
  }
}

/** 部品のデータ（ブロックの並び）を縦に並べる */
export function WidgetBlocks({ blocks }) {
  return (
    <div className="wpem-widget-blocks">
      {blocks.map((b, i) => (
        <div key={i} className={`wpem-widget-block wpem-widget-block--${b.type}`}>
          {b.title && <h3 className="wpem-widget-block__title">{b.title}</h3>}
          <Block block={b} />
        </div>
      ))}
    </div>
  );
}
