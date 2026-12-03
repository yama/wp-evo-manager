/**
 * コンテンツツリー。
 *
 * - 固定ページ・階層型カスタム投稿タイプ: 実際の親子関係をツリーで表示（子は展開時に遅延読み込み）
 * - 投稿（「ブログ」）・非階層型カスタム投稿タイプ: 仮想ノード。クリックで一覧、展開で新しい順に表示
 * - ドラッグ＆ドロップ: ノードの上部 1/4 = 前へ、下部 1/4 = 後へ、中央 = 子として末尾へ
 * - 右クリック: コンテキストメニュー（MODX の DocumentMenu の項目構成にならう）
 * - 複数選択: Ctrl/Cmd+クリックで 1 件ずつ、Shift+クリックで範囲、右クリックメニューの「選択」で選択モード（タップで切り替え）。
 *   選択中はツリーの上に一括操作の帯（公開・下書きへ・ゴミ箱へ・移動）を出す。選択は 1 つの種類（投稿タイプ）の中だけ
 * - キーボード: WAI-ARIA のツリービューにならう。Tab で入れるのは 1 項目だけ（roving tabindex）で、矢印キーで項目を移る。
 *   フォーカスは項目（li[role=treeitem]）に置き、中のボタンは Tab の順路から外す（マウスで押したときは、クリックのあとで項目へ移す）。
 *   ↑↓: 前後の項目 / →: 開く・最初の子へ / ←: 閉じる・親へ / Home・End / 文字: その文字で始まる項目へ /
 *   Enter: 開く（クリックと同じ）/ Space: 選択の切り替え / Shift+↑↓: 範囲選択 / Shift+F10・メニューキー: 右クリックメニュー /
 *   Delete: ゴミ箱へ（確認と「元に戻す」付き）
 * - 状態の色分けは MODX の tree.css（unpublishedNode / deletedNode など）にならう
 * - ほかのユーザーが編集中の項目には鍵の印（標準の一覧の印にあたる）。表示中の項目のロックを定期的に確かめる（lib/edit-lock.js の useLockMarks）
 */
import { api, boot, qs, errorMessage, STATUS_LABELS, formatDate, updateBoot } from '../lib/api';
import { storageGet, storageSet, storageGetJSON, storageSetJSON } from '../lib/storage';
import { useApp, href } from '../lib/app-context';
import { Icon } from './ui';
import ContextMenu from './ContextMenu';
import { trashWithUndo, trashManyWithUndo, restore, deletePermanently, setStatus, setStatusManyWithUndo, moveWithUndo, moveManyWithUndo, contentChanged } from '../lib/content-actions';
import { keyOf, nodesOfType, parentOf, ancestorsOf, isUnder, orderedNodes } from '../lib/tree-cache';
import { useEscapeLayer, useShortcut } from '../lib/keys';
import { useLockMarks } from '../lib/edit-lock';

const { Fragment, useState, useEffect, useLayoutEffect, useRef, useCallback } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

const EXPANDED_KEY = 'wpem.tree.expanded';

function loadExpanded() {
  const v = storageGetJSON(EXPANDED_KEY, null);
  return new Set(Array.isArray(v) ? v : ['page:0']);
}
function saveExpanded(set) {
  storageSetJSON(EXPANDED_KEY, [...set]);
}

// 「自動開閉」（Evo のツリーのピンのボタンにならう）。既定はオン（枝を開くと、その祖先以外の枝を閉じる。MODX 1.3 にならう）。
// オフにすると、ほかの枝を閉じない（いくつもの枝を開いたままにできる）
const AUTO_COLLAPSE_KEY = 'wpem.tree.autoCollapse';

function nodeIcon(node, expanded) {
  if (node.status === 'trash') return 'trash';
  // リンクだけのページ（MODX のウェブリンク）
  if (node.link_url) return 'admin-links';
  if (node.is_front) return 'admin-home';
  if (node.is_posts) return 'admin-post';
  if (node.children > 0) return expanded ? 'open-folder' : 'category';
  return 'media-default';
}

/** ほかのユーザーが編集中なら「〇〇さんが編集中です。」（lockedBy は /locks の値） */
function lockedText(lockedBy) {
  /* translators: %s: user display name */
  return lockedBy ? sprintf(__('%s is currently editing it.', 'wp-evo-manager'), lockedBy.name) : '';
}

function nodeTooltip(node, lockedBy) {
  return [
    `ID: ${node.id}`,
    /* translators: %s: slug */
    sprintf(__('Slug: %s', 'wp-evo-manager'), node.slug || __('(not set)', 'wp-evo-manager')),
    /* translators: %s: status */
    sprintf(__('Status: %s', 'wp-evo-manager'), STATUS_LABELS[node.status] || node.status),
    /* translators: %s: order number */
    node.menu_order !== undefined ? sprintf(__('Order: %s', 'wp-evo-manager'), node.menu_order) : '',
    node.password ? __('Protected by a password', 'wp-evo-manager') : '',
    node.hide_menu ? __('Hidden from menus', 'wp-evo-manager') : '',
    /* translators: %s: menu title */
    node.menu_title ? sprintf(__('Menu title: %s', 'wp-evo-manager'), node.menu_title) : '',
    node.is_front ? __('Front page', 'wp-evo-manager') : '',
    node.is_posts ? __('Posts page', 'wp-evo-manager') : '',
    /* translators: %s: URL the page redirects to */
    node.link_url ? sprintf(__('Link to: %s', 'wp-evo-manager'), node.link_url) : '',
    lockedText(lockedBy),
  ]
    .filter(Boolean)
    .join('\n');
}

/** 項目の読み上げ名（タイトルと、公開以外なら状態。ほかのユーザーが編集中ならそのことも） */
function nodeLabel(node, lockedBy) {
  let label = node.title || __('(no title)', 'wp-evo-manager');
  if (node.status && node.status !== 'publish' && STATUS_LABELS[node.status]) {
    /* translators: 1: name, 2: detail shown in parentheses (status, username…) */
    label = sprintf(__('%1$s (%2$s)', 'wp-evo-manager'), label, STATUS_LABELS[node.status]);
  }
  return lockedBy ? `${label} ${lockedText(lockedBy)}` : label;
}

/** 編集中の印（鍵）。読み上げは項目の名前（nodeLabel）に含める */
function LockFlag({ lockedBy }) {
  if (!lockedBy) return null;
  return <Icon name="lock" className="wpem-node__flag wpem-node__flag--locked" title={lockedText(lockedBy)} />;
}

// ---- 検索結果（Tree の results。Rest_Tree::search を参照） ----
/** 続きがあるか（タイトルの一致が残っている、または本文の一致の続きがある） */
function searchHasMore(r) {
  return !r.titleDone || r.bodyMore === true;
}
/** 検索結果の項目数（aria-setsize）。続きの件数が分からない間は -1 */
function searchSetSize(r) {
  return r.titleDone && r.bodyMore === false && !r.loading ? r.nodes.length : -1;
}
/** 「一覧で検索」のリンクを出す種類（結果に出ている順） */
function searchListTypes(r, types) {
  const names = [...new Set(r.nodes.map((n) => n.type))];
  return names.map((name) => types.find((t) => t.name === name)).filter(Boolean);
}
/**
 * 件数と、本文を探している間の知らせ（読み上げる）。読み上げの領域は先に置いておく必要があるので、
 * 検索していないときも空のまま残す（空なら場所を取らない。CSS の :empty）
 */
function SearchStatus({ results: r }) {
  let text = '';
  if (!r) {
    text = '';
  } else if (r.mode === 'id') {
    text = r.nodes.length ? __('Found by ID.', 'wp-evo-manager') : __('No matches.', 'wp-evo-manager');
  } else if (r.total > 0) {
    /* translators: %d: number of items whose title matches the search */
    text = sprintf(_n('%d item has a matching title.', '%d items have a matching title.', r.total, 'wp-evo-manager'), r.total);
  } else {
    text = r.nodes.length || r.loading ? __('No titles match.', 'wp-evo-manager') : __('No matches.', 'wp-evo-manager');
  }
  return (
    <div className="wpem-tree-search__status" role="status">
      {text}
      {r && r.loading && r.titleDone && ` ${__('Searching the body text…', 'wp-evo-manager')}`}
    </div>
  );
}

/** 文字の入力で項目を探すとき、続けて打った文字をひとまとまりとして扱う時間 */
const TYPE_AHEAD_MS = 700;

/**
 * 子の一覧の開閉アニメーション（MODX 1.3 のツリーにならう）。
 * 高さを 0 から中身の高さまで伸び縮みさせる（grid-template-rows: 0fr ⇔ 1fr）。閉じるときは縮み終わってから中身を外す。
 * 最初から開いている枝（前回の展開状態）は、アニメーションせずにそのまま表示する。
 */
const COLLAPSE_MS = 200;
function TreeCollapse({ open, children }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  const [settled, setSettled] = useState(open);
  useEffect(() => {
    let raf = 0;
    let timer = 0;
    if (open) {
      setMounted(true);
      // 閉じた状態で一度描いてから開く（そうしないと伸びるアニメーションにならない）
      raf = window.requestAnimationFrame(() => {
        raf = window.requestAnimationFrame(() => setShown(true));
      });
      timer = window.setTimeout(() => setSettled(true), COLLAPSE_MS + 50);
    } else {
      setSettled(false);
      setShown(false);
      timer = window.setTimeout(() => setMounted(false), COLLAPSE_MS);
    }
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [open]);
  if (!mounted) return null;
  // 開ききったら overflow を戻す（ドラッグ＆ドロップの挿入線などがはみ出せるように）
  return (
    <div className={`wpem-tree__collapse ${shown ? 'is-open' : ''} ${settled ? 'is-settled' : ''}`}>
      <div className="wpem-tree__collapse-inner">{children}</div>
    </div>
  );
}

export default function Tree() {
  const app = useApp();
  const types = boot.postTypes || [];
  const [cache, setCache] = useState({});
  const [expanded, setExpanded] = useState(loadExpanded);
  const [showTrash, setShowTrash] = useState(false);
  // 種類ごとのゴミ箱の件数（子の取得の応答の trashed。最後に届いたもの）
  const [trashCounts, setTrashCounts] = useState({});
  const [emptying, setEmptying] = useState(false);
  const [orderby, setOrderby] = useState('menu_order');
  const [menu, setMenu] = useState(null);
  // 種類ごとの公開側の一覧のページ（見出しの右クリックの「公開ページを表示」。ないときは null）。
  // 起動データの値から始め、表示・パーマリンクの設定や投稿ページが変わりうるとき（ツリーの再読み込み・見出しのメニューを開いたとき）に取り直す
  const [archiveLinks, setArchiveLinks] = useState(() => Object.fromEntries(types.map((t) => [t.name, t.archiveLink || null])));
  const archiveTimer = useRef(0);
  const refreshArchiveLinks = useCallback(() => {
    window.clearTimeout(archiveTimer.current);
    archiveTimer.current = window.setTimeout(() => {
      api({ path: '/wpem/v1/tree/archive-links' })
        .then((r) => setArchiveLinks((prev) => ({ ...prev, ...(r || {}) })))
        .catch(() => {});
    }, 200);
  }, []);
  useEffect(() => () => window.clearTimeout(archiveTimer.current), []);
  const [drop, setDrop] = useState(null); // { id, type, pos }
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
  // 複数選択: id → ノード（1 つの種類の中だけ）。selMode は選択モード（修飾キーなしのクリック・タップで切り替える）
  const [sel, setSel] = useState(() => new Map());
  const [selMode, setSelMode] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const anchorRef = useRef(null); // Shift+クリックの起点 { id, type }
  // キーボード操作: Tab で入る項目（枝のキーと同じ「種類:ID」。見出しは ID が 0）
  const [focusKey, setFocusKey] = useState(null);
  const treeRef = useRef(null);
  const searchRef = useRef(null);
  const treeFocusRef = useRef(false); // フォーカスがツリーの中にあるか（項目が消えたときに、代わりの項目へ移すため）
  const prevVisibleRef = useRef({ results: false, keys: [] });
  const activeKeyRef = useRef(null);
  const typeRef = useRef({ buf: '', timer: 0 });
  const dragRef = useRef(null);
  const cacheRef = useRef(cache);
  const reqRef = useRef({}); // 枝ごとの最新の要求の番号（load を参照）
  // ゴミ箱の件数の要求の番号（種類ごと）。issued: 最後に送った要求、applied: 件数を反映した要求。
  // どの枝の応答も件数を返すので、枝をまたいで、反映済みより古い要求の応答では件数を上書きしない
  const trashSeqRef = useRef({ issued: {}, applied: {} });
  cacheRef.current = cache;
  const optsRef = useRef({ showTrash, orderby });
  optsRef.current = { showTrash, orderby };

  const selectedId = app.current && app.current.id;
  const currentRef = useRef(app.current);
  currentRef.current = app.current;
  // いまの「値を選ぶモード」（一括操作の完了後など、古い描画の関数からも最新の状態を見るため）
  const pickRef = useRef(app.pick);
  pickRef.current = app.pick;

  /**
   * 子の読み込み。サーバーは一度に返す量を絞っている（class-rest-tree.php の children）。
   * more: true で続きを追加読み込み、include: 指定 ID を必ず含める（編集中のコンテンツを表示するため）。
   */
  const load = useCallback(async (type, parent, { more = false, include = 0 } = {}) => {
    const key = keyOf(type, parent);
    // 枝ごとに要求の番号を振り、最新の要求の応答だけを反映する（ゴミ箱の表示切替などで、古い応答が後から届いても上書きしない）
    const req = (reqRef.current[key] || 0) + 1;
    reqRef.current[key] = req;
    const latest = () => reqRef.current[key] === req;
    const trashSeq = (trashSeqRef.current.issued[type] || 0) + 1;
    trashSeqRef.current.issued[type] = trashSeq;
    const prev = cacheRef.current[key];
    const offset = more && prev ? prev.nextOffset || 0 : 0;
    setCache((c) => ({ ...c, [key]: { ...(c[key] || { nodes: [] }), loading: true } }));
    try {
      const r = await api(
        qs('/wpem/v1/tree/children', {
          post_type: type,
          parent,
          offset,
          // 指定がなければ、編集中のコンテンツがこの階層にあれば含めてもらう（サーバーが階層を確認する）
          include: include || (currentRef.current && currentRef.current.type === type ? currentRef.current.id : undefined),
          show_trash: optsRef.current.showTrash ? 1 : 0,
          orderby: optsRef.current.orderby,
        })
      );
      if (typeof r.trashed === 'number' && trashSeq > (trashSeqRef.current.applied[type] || 0)) {
        trashSeqRef.current.applied[type] = trashSeq;
        setTrashCounts((m) => (m[type] === r.trashed ? m : { ...m, [type]: r.trashed }));
      }
      if (!latest()) return r.nodes;
      setCache((c) => {
        const before = more && c[key] ? c[key].nodes : [];
        const seen = new Set(before.map((n) => n.id));
        const nodes = [...before, ...r.nodes.filter((n) => !seen.has(n.id))];
        return { ...c, [key]: { nodes, total: r.total, more: r.more, nextOffset: r.next_offset, large: r.large, trashed: r.trashed, loading: false, loaded: true } };
      });
      return r.nodes;
    } catch (e) {
      if (latest()) setCache((c) => ({ ...c, [key]: { nodes: [], loading: false, loaded: true, error: errorMessage(e) } }));
      return [];
    }
  }, []);

  // 初回: 展開状態のノードを読み込む
  useEffect(() => {
    expanded.forEach((k) => {
      const [type, parent] = k.split(':');
      if (types.find((t) => t.name === type)) load(type, parseInt(parent, 10) || 0);
    });
  }, []);

  // 表示オプション変更時は読み込み済みをすべて再取得
  const reloadAll = useCallback(
    (onlyType) => {
      Object.keys(cacheRef.current).forEach((k) => {
        const [type, parent] = k.split(':');
        if (!onlyType || onlyType === type) load(type, parseInt(parent, 10) || 0);
      });
    },
    [load]
  );
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    reloadAll();
    // ゴミ箱の表示に切り替えたら、まだ読み込んでいない種類の件数も知るため、見出しの直下を読み込んでおく（開きはしない）
    if (showTrash) {
      types.forEach((t) => {
        if (!cacheRef.current[keyOf(t.name, 0)]) load(t.name, 0);
      });
    }
  }, [showTrash, orderby]);

  const setExpand = (key, on) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      saveExpanded(n);
      return n;
    });
  };

  // 「自動開閉」の切り替え（ツールバーのピンのボタン）。右ペインからの reveal（treeBus の購読）でも読むので ref にも持つ
  const [autoCollapse, setAutoCollapse] = useState(() => storageGet(AUTO_COLLAPSE_KEY, '1') !== '0');
  const autoCollapseRef = useRef(autoCollapse);
  autoCollapseRef.current = autoCollapse;
  useEffect(() => {
    storageSet(AUTO_COLLAPSE_KEY, autoCollapse ? '1' : '0');
  }, [autoCollapse]);
  const toggleAutoCollapse = () => setAutoCollapse((v) => !v);

  /**
   * 枝を開く。自動開閉がオン（既定。開きっぱなしにしない。MODX 1.3 にならう）なら、開く枝（keys）だけを残してほかに開いていた枝を閉じる。
   * オフなら、今の展開に足す
   */
  const openBranches = (keys) => {
    setExpanded((s) => {
      const n = autoCollapseRef.current ? new Set(keys) : new Set([...s, ...keys]);
      saveExpanded(n);
      return n;
    });
  };

  /** そのノードの祖先（見出しを含む）の展開キー。読み込み済みの子の一覧をたどって求める。 */
  const ancestorKeys = (type, id) => [0, ...ancestorsOf(cacheRef.current, type, id)].map((p) => keyOf(type, p));

  const toggle = (type, id) => {
    const key = keyOf(type, id);
    const on = !expanded.has(key);
    if (on) {
      // 自動開閉がオン（既定）なら開きっぱなしにしない（MODX 1.3 にならう）: 別のノードを開いたら、その祖先以外で開いていた枝は閉じる。
      // オフなら、開いている枝はそのまま
      openBranches([...ancestorKeys(type, id), key]);
    } else {
      setExpand(key, false);
    }
    if (on && !cache[key]) load(type, id);
  };

  // 右ペインからの要求（再読み込み・該当ノードの表示）
  useEffect(
    () =>
      app.treeBus.on(async (ev) => {
        if (ev.kind === 'refresh') {
          // 投稿ページの変更（公開・スラッグ）や表示の設定は、固定ページの再読み込みと一緒に知らされる
          refreshArchiveLinks();
          if (!ev.type) return reloadAll();
          if (!ev.parents) return reloadAll(ev.type);
          ev.parents.forEach((p) => {
            const key = keyOf(ev.type, p);
            if (cacheRef.current[key] || p === 0) load(ev.type, p);
          });
        }
        // キーボードのショートカット（index.jsx がツリーを見える状態にしてから知らせる）
        if (ev.kind === 'focus-tree') window.setTimeout(() => focusDom(activeKeyRef.current), 0);
        if (ev.kind === 'focus-search') {
          window.setTimeout(() => {
            if (!searchRef.current) return;
            searchRef.current.focus();
            searchRef.current.select();
          }, 0);
        }
        if (ev.kind === 'reveal' && ev.id) {
          try {
            const r = await api(`/wpem/v1/tree/path/${ev.id}`);
            const t = types.find((x) => x.name === r.type);
            if (!t) return;
            const chain = t.hierarchical ? [0, ...r.ancestors] : [0];
            // 対象までの枝を開く。自動開閉がオン（既定）ならほかに開いていた枝は閉じ、オフなら今の展開に足す（ノードを開いたときと同じ）
            openBranches(chain.map((p) => keyOf(r.type, p)));
            // 各階層で、次に開く子（最後は対象そのもの）が読み込まれていなければ、それを含めて読み込む
            const targets = [...chain.slice(1), r.id];
            for (let i = 0; i < chain.length; i++) {
              const c = cacheRef.current[keyOf(r.type, chain[i])];
              const want = targets[i];
              if (!c || !c.nodes.some((n) => n.id === want)) await load(r.type, chain[i], { include: want });
            }
            window.setTimeout(() => {
              const el = document.querySelector(`.wpem-tree [data-node-id="${r.id}"]`);
              if (el) el.scrollIntoView({ block: 'nearest' });
            }, 50);
          } catch (e) {
            /* 権限がない場合などは無視 */
          }
        }
        return undefined;
      }),
    [reloadAll, load]
  );

  // 検索。タイトルに一致するもの（件数つき）を先に出し、出し切ったら本文にだけ一致するものを続ける（PHP の Rest_Tree::search）。
  // results: { q, mode, nodes, total（タイトルの一致の件数）, titleNext, titleDone, bodyNext, bodyMore（null は本文をまだ探していない）, loading }
  const searchSeqRef = useRef(0);
  const runSearch = useCallback(async (q, prev) => {
    const seq = ++searchSeqRef.current;
    let cur = prev;
    try {
      for (;;) {
        const scope = cur && cur.titleDone ? 'body' : 'title';
        const offset = cur ? (scope === 'body' ? cur.bodyNext : cur.titleNext) : 0;
        const r = await api(qs('/wpem/v1/tree/search', { q, scope, offset: offset || undefined }));
        if (seq !== searchSeqRef.current) return;
        const before = cur ? cur.nodes : [];
        const seen = new Set(before.map((n) => keyOf(n.type, n.id)));
        const isTitle = scope === 'title';
        cur = {
          q,
          mode: r.mode,
          nodes: [...before, ...r.nodes.filter((n) => !seen.has(keyOf(n.type, n.id)))],
          total: isTitle ? r.total : cur.total,
          titleNext: isTitle ? r.next_offset : cur.titleNext,
          titleDone: isTitle ? !r.more : true,
          bodyNext: isTitle ? 0 : r.next_offset,
          bodyMore: isTitle ? (r.mode === 'id' ? false : null) : r.more,
        };
        // タイトルの一致を出し切ったら、先に表示してから本文を探す
        const bodyNext = cur.titleDone && cur.bodyMore === null;
        setResults({ ...cur, loading: bodyNext });
        if (!bodyNext) return;
      }
    } catch (e) {
      if (seq !== searchSeqRef.current) return;
      setResults(cur ? { ...cur, titleDone: true, bodyMore: false, loading: false } : { q, mode: 'text', nodes: [], total: 0, titleDone: true, bodyMore: false, loading: false });
    }
  }, []);
  useEffect(() => {
    const q = search.trim();
    if (!q) {
      ++searchSeqRef.current;
      setResults(null);
      return undefined;
    }
    const timer = window.setTimeout(() => runSearch(q, null), 300);
    return () => window.clearTimeout(timer);
  }, [search, runSearch]);
  const searchMore = () => {
    if (!results || results.loading) return;
    setResults({ ...results, loading: true });
    runSearch(results.q, results);
  };

  // ---- 操作 ----
  /**
   * 値を選ぶモード（親の選択・一括移動の移動先）なら、そのノードを選んで true を返す（選べないノードでも true。画面は移らない）。
   * 見出し（id が 0）は、選ぶ種類の、階層のある見出しだけを「ルート直下」として選べる
   */
  const tryPick = (node) => {
    const pick = app.pick;
    if (!pick) return false;
    if (!node.id) {
      const t = types.find((x) => x.name === node.type);
      if (pick.type !== node.type || !t || !t.hierarchical) return true;
    } else if (pick.type && pick.type !== node.type) {
      app.toast(__('Select content of the same type.', 'wp-evo-manager'), 'error');
      return true;
    }
    // onPick が false を返したら、選び直せるよう選択モードを続ける（移動できない移動先を選んだときなど）
    if (pick.onPick(node) !== false) app.cancelPick();
    return true;
  };

  const open = (node) => {
    if (!tryPick(node)) app.navigate(href(`resource/${node.id}`));
  };

  const openRoot = (t) => {
    if (!tryPick({ id: 0, title: __('(Root)', 'wp-evo-manager'), type: t.name })) app.navigate(href(`list/${t.name}`));
  };

  const refreshParents = (type, parents) => app.refreshTree({ type, parents: [...new Set(parents)] });

  // ---- 複数選択と一括操作 ----
  const selType = sel.size ? sel.values().next().value.type : null;

  /** 一括移動の移動先を選んでいる途中なら、それをやめる（編集画面の「ツリーから選択」など、ほかの選択はやめない） */
  const cancelBulkPick = () => {
    if (pickRef.current && pickRef.current.bulk) app.cancelPick();
  };

  /**
   * 選択をやめる（選択モードも終える）。移動先を選んでいる途中なら、それもやめる
   * （選択だけが消えて移動先の選択が残ると、次のクリックで、もう選んでいないものを移動してしまう）
   */
  const resetSelection = () => {
    setSel(new Map());
    setSelMode(false);
    anchorRef.current = null;
    cancelBulkPick();
  };

  // Esc: 移動先を選んでいる途中ならそれをやめ、そうでなければ選択を解除する
  useEscapeLayer(() => {
    if (app.pick && app.pick.bulk) app.cancelPick();
    else resetSelection();
  }, sel.size > 0 || selMode);

  // 選択がなくなったら（右クリックメニューでゴミ箱へ移した・再読み込みでなくなったなど）、移動先の選択もやめる
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    if (!sel.size) cancelBulkPick();
  }, [sel]);

  // 再読み込みでツリーからなくなったもの・ゴミ箱へ移ったものは選択から外し、残りは新しい内容（状態など）に差し替える
  useEffect(() => {
    if (!sel.size) return;
    const live = nodesOfType(cache, selType);
    let changed = false;
    const next = new Map();
    sel.forEach((n, id) => {
      const cur = live.get(id);
      if (cur && cur.status !== 'trash') next.set(id, cur);
      if (cur !== n) changed = true;
    });
    if (changed) setSel(next);
  }, [cache]);

  const toggleSelect = (node) => {
    if (node.status === 'trash') return;
    const other = selType && selType !== node.type;
    if (other) app.toast(__('Only content of the same type can be selected together. The selection was started again.', 'wp-evo-manager'), 'info');
    setSel((prev) => {
      const next = new Map(other ? [] : prev);
      if (next.has(node.id)) next.delete(node.id);
      else next.set(node.id, node);
      return next;
    });
    anchorRef.current = { id: node.id, type: node.type };
  };

  /** Shift+クリック: 起点からそのノードまでの、見えているノードを選ぶ（同じ種類の中だけ） */
  const selectRange = (node) => {
    if (node.status === 'trash') return;
    const anchor = anchorRef.current;
    const visible = orderedNodes(cacheRef.current, node.type, (key) => expanded.has(key));
    const from = anchor && anchor.type === node.type ? visible.findIndex((n) => n.id === anchor.id) : -1;
    const to = visible.findIndex((n) => n.id === node.id);
    if (from < 0 || to < 0) {
      setSel(new Map([[node.id, node]]));
      anchorRef.current = { id: node.id, type: node.type };
      return;
    }
    const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1).filter((n) => n.status !== 'trash');
    setSel(new Map(range.map((n) => [n.id, n])));
  };

  const onNodeClick = (e, node) => {
    // 値を選ぶモード（親の選択・一括移動の移動先）では、修飾キーにかかわらずそのノードを選ぶ
    if (app.pick) return open(node);
    if (e.shiftKey) return selectRange(node);
    if (e.ctrlKey || e.metaKey || selMode) return toggleSelect(node);
    return open(node);
  };

  /** 選択中のノードを、ツリーの上から順に並べたもの */
  const selectedItems = () => {
    if (!selType) return [];
    const order = new Map(orderedNodes(cacheRef.current, selType).map((n, i) => [n.id, i]));
    const at = (n) => (order.has(n.id) ? order.get(n.id) : Infinity);
    return [...sel.values()].sort((a, b) => at(a) - at(b));
  };

  /** 祖先も選ばれているものを除く（移動は、いちばん上のものだけを対象にする。子は親に付いていく） */
  const topMost = (items) => items.filter((item) => !isUnder(cacheRef.current, selType, item.parent, sel));

  // 一括操作が変えたコンテンツを編集画面で開いていたときの追従（読み込み直す・変えた項目だけを取り込む）は、
  // 操作の側（lib/content-actions.js の contentChanged）が編集画面へ知らせて行う

  const bulkStatus = async (status) => {
    cancelBulkPick();
    setBulkBusy(true);
    const n = await setStatusManyWithUndo(app, selectedItems(), status);
    setBulkBusy(false);
    if (n) resetSelection();
  };

  /**
   * ゴミ箱は、親と子の両方を選んでいれば両方を移す（移動と違い、子は親に付いていかない。ゴミ箱へ移した親の子は公開されたまま残る）。
   * 移す順はツリーの下から（子 → 親）。途中でできないものがあっても、ゴミ箱の親の下に公開の子が残る時間・場合を少なくするため。
   * 「元に戻す」はその逆（親 → 子。trashManyWithUndo）で、戻した子がゴミ箱の親の下に出ないようにする。
   * ゴミ箱へ移しても・戻しても親と並び順は変わらないので、順序で位置は変わらない
   */
  const bulkTrash = async () => {
    const t = types.find((x) => x.name === selType) || {};
    cancelBulkPick();
    setBulkBusy(true);
    const n = await trashManyWithUndo(app, selectedItems().reverse(), {
      extraMessage: t.hierarchical ? __('Child pages that are not selected will be kept as they are.', 'wp-evo-manager') : '',
    });
    setBulkBusy(false);
    if (n) resetSelection();
  };

  /** 移動先をツリーのクリックで選んでもらい（編集画面の「ツリーから選択」と同じ仕組み）、その末尾へ移す */
  const bulkMove = () => {
    const type = selType;
    const items = topMost(selectedItems());
    const ids = new Set(items.map((i) => i.id));
    app.startPick({
      type,
      bulk: true,
      label: __('Choose a destination: click the page to move under in the tree (click the heading to move to the top level)', 'wp-evo-manager'),
      onPick: (dest) => {
        if (dest.status === 'trash') {
          app.toast(__('Invalid destination.', 'wp-evo-manager'), 'error');
          return false;
        }
        // 自分自身・自分の子孫の下へは移せない（サーバーも断るが、選び直せるようここで知らせる）
        if (isUnder(cacheRef.current, type, dest.id, ids)) {
          app.toast(__('An item cannot be moved under itself or its descendants.', 'wp-evo-manager'), 'error');
          return false;
        }
        // 移動先を選んでいる間に選択から外れたもの（右クリックメニューでゴミ箱へ移したものなど）は移さない
        const targets = items.filter((i) => selRef.current.has(i.id));
        if (!targets.length) return true;
        (async () => {
          setBulkBusy(true);
          const n = await moveManyWithUndo(app, targets, dest, {
            onMoved: () => {
              // 移動先を開いて、移したものが見えるようにする
              if (dest.id) {
                setExpand(keyOf(type, dest.id), true);
                load(type, dest.id);
              }
            },
          });
          setBulkBusy(false);
          if (n) resetSelection();
        })();
        return true;
      },
    });
  };

  const action = async (kind, node, t) => {
    setMenu(null);
    try {
      switch (kind) {
        case 'edit':
          return app.navigate(href(`resource/${node.id}`));
        case 'view':
          return window.open(node.link, '_blank', 'noopener');
        case 'create':
          return app.navigate(href(`new/${node.type}`, { parent: node.id }));
        case 'create-link':
          return app.navigate(href(`new/${node.type}`, { parent: node.id, link: 1 }));
        case 'children':
          return app.navigate(href(`list/${node.type}`, { parent: node.id }));
        case 'duplicate':
        case 'duplicate-tree': {
          const r = await api({ path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: node.id, children: kind === 'duplicate-tree' } });
          if (r.partial) {
            // 子の一部を複製できなかった（作成できた分は下書きとして残っている）
            const lost = [
              /* translators: 1: page title, 2: reason */
              ...(r.failed || []).map((f) => sprintf(__('“%1$s” (%2$s)', 'wp-evo-manager'), f.title, f.message)),
              /* translators: %s: page title */
              ...(r.skipped || []).map((title) => sprintf(__('“%s” (no permission to edit)', 'wp-evo-manager'), title)),
              // 閲覧できない子ページはタイトルを出さない
              /* translators: %d: number of child pages */
              ...(r.skipped_hidden ? [sprintf(_n('%d child page that you cannot view', '%d child pages that you cannot view', r.skipped_hidden, 'wp-evo-manager'), r.skipped_hidden)] : []),
            ];
            app.toast(
              sprintf(
                /* translators: 1: page title, 2: list of child pages */
                __('“%1$s” was duplicated, but the following child pages could not be duplicated: %2$s', 'wp-evo-manager'),
                node.title,
                /* translators: used between list items, there is a space after the comma */
                lost.join(__(', ', 'wp-evo-manager'))
              ),
              'error'
            );
          } else {
            /* translators: %s: page title */
            app.toast(sprintf(__('“%s” was duplicated (as a draft).', 'wp-evo-manager'), node.title), 'success');
          }
          // 複製はできたが、元のすぐ後ろに並べられなかった（並び順の書き込みの失敗。間隔のある値の設定のとき）
          /* translators: %s: reason */
          if (r.order_error) app.toast(sprintf(__('The copy could not be placed right after the original: %s', 'wp-evo-manager'), r.order_error), 'error');
          refreshParents(node.type, [node.parent]);
          return app.navigate(href(`resource/${r.id}`));
        }
        case 'publish':
        case 'unpublish':
          await setStatus(app, node, kind === 'publish' ? 'publish' : 'draft');
          app.toast(kind === 'publish' ? __('Published.', 'wp-evo-manager') : __('Unpublished (changed to draft).', 'wp-evo-manager'), 'success');
          return refreshParents(node.type, [node.parent]);
        case 'trash':
          // 編集中のコンテンツなら、編集画面がゴミ箱にある状態・戻した状態で読み込み直す。完全に削除したら一覧へ移る
          // （古い状態のまま保存されないように。lib/content-actions.js の contentChanged）
          return trashWithUndo(app, node, { extraMessage: __('Child pages will be kept as they are.', 'wp-evo-manager') });
        case 'untrash':
          return restore(app, node);
        case 'delete':
          return deletePermanently(app, node);
        case 'front':
          await api({ path: '/wpem/v1/settings', method: 'POST', data: { show_on_front: 'page', page_on_front: node.id } });
          updateBoot('site', { frontPage: node.id });
          app.toast(__('Set as the front page.', 'wp-evo-manager'), 'success');
          return app.refreshTree({ type: 'page' });
        case 'refresh':
          return load(node.type, node.id);
        case 'select':
          // 選択モードに入る（修飾キーのないタッチ操作でも、タップで選択を切り替えられる）
          setSelMode(true);
          return toggleSelect(node);
        // ルート（投稿タイプ）用
        case 'root-new':
          return app.navigate(href(`new/${t.name}`));
        case 'root-new-link':
          return app.navigate(href(`new/${t.name}`, { link: 1 }));
        case 'root-list':
          return app.navigate(href(`list/${t.name}`));
        case 'root-view':
          return archiveLinks[t.name] ? window.open(archiveLinks[t.name], '_blank', 'noopener') : undefined;
        case 'root-refresh':
          refreshArchiveLinks();
          return reloadAll(t.name);
        case 'root-empty-trash': {
          const ok = await app.confirm({
            title: __('Empty trash', 'wp-evo-manager'),
            /* translators: %s: post type name */
            message: sprintf(__('Everything in the trash for %s will be permanently deleted. This action cannot be undone.', 'wp-evo-manager'), t.label),
            okLabel: __('Empty', 'wp-evo-manager'),
            danger: true,
          });
          if (!ok) return undefined;
          return emptyTrash([t]);
        }
        default:
          return undefined;
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      return undefined;
    }
  };

  /**
   * ゴミ箱を空にする（確認は呼ぶ側で済ませる）。サーバーは 1 回に 500 件まで削除するので、続きがある間は繰り返し呼ぶ
   * （Rest_Tree::empty_trash）。削除できないもの（ほかの人の投稿など）が残ったら、その件数も知らせる
   */
  const emptyTrash = async (targetTypes) => {
    setEmptying(true);
    let deleted = 0;
    let skipped = 0;
    try {
      for (const t of targetTypes) {
        // 念のための上限（1 回に 500 件なので 10 万件分）。削除が進まなければ止める
        for (let i = 0; i < 200; i++) {
          const r = await api({ path: '/wpem/v1/tree/empty-trash', method: 'POST', data: { post_type: t.name } });
          deleted += r.deleted;
          // 開いている編集画面のものを削除したら、一覧へ移る（lib/content-actions.js の contentChanged）
          contentChanged(app, 'delete', r.ids || [], t.name);
          if (!r.more || r.deleted === 0) {
            skipped += r.skipped;
            break;
          }
        }
      }
      /* translators: %d: number of items */
      const done = sprintf(_n('%d item was deleted.', '%d items were deleted.', deleted, 'wp-evo-manager'), deleted);
      if (skipped > 0) {
        /* translators: %d: number of items */
        const left = sprintf(_n('%d item could not be deleted because you do not have permission.', '%d items could not be deleted because you do not have permission.', skipped, 'wp-evo-manager'), skipped);
        app.toast(`${done} ${left}`, 'info');
      } else {
        app.toast(done, 'success');
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setEmptying(false);
      targetTypes.forEach((t) => {
        reloadAll(t.name);
        // 見出しを読み込んでいなければ件数が更新されないので、見出しの直下も読み込む
        if (!cacheRef.current[keyOf(t.name, 0)]) load(t.name, 0);
      });
    }
  };

  // ゴミ箱の表示中に出す帯: ゴミ箱に何かある種類と、そのうち削除できる種類
  const trashTypes = types.filter((t) => trashCounts[t.name] > 0);
  const trashTotal = trashTypes.reduce((sum, t) => sum + trashCounts[t.name], 0);
  const trashDeletable = trashTypes.filter((t) => t.caps.delete);
  const trashLine = (t) =>
    /* translators: 1: post type name, 2: number of items in the trash */
    sprintf(_n('%1$s: %2$d item', '%1$s: %2$d items', trashCounts[t.name], 'wp-evo-manager'), t.label, trashCounts[t.name]);
  const emptyAllTrash = async () => {
    if (!trashDeletable.length) return;
    const ok = await app.confirm({
      title: __('Empty trash', 'wp-evo-manager'),
      message: (
        <Fragment>
          <p>{__('Everything in the trash below will be permanently deleted. This action cannot be undone.', 'wp-evo-manager')}</p>
          <ul className="wpem-confirm-list">
            {trashDeletable.map((t) => (
              <li key={t.name}>{trashLine(t)}</li>
            ))}
          </ul>
        </Fragment>
      ),
      okLabel: __('Empty', 'wp-evo-manager'),
      danger: true,
    });
    if (!ok) return;
    await emptyTrash(trashDeletable);
  };

  const nodeMenuItems = (node) => {
    const t = types.find((x) => x.name === node.type) || {};
    const trashed = node.status === 'trash';
    const items = [{ header: `${node.title || __('(no title)', 'wp-evo-manager')} (${node.id})` }];
    if (!trashed) {
      items.push({ id: 'edit', label: __('Edit', 'wp-evo-manager'), icon: 'edit', disabled: !node.can_edit });
      if (!app.pick) {
        items.push({
          id: 'select',
          label: sel.has(node.id) ? _x('Deselect', 'remove the item from the selection in the tree', 'wp-evo-manager') : _x('Select', 'add the item to the selection in the tree', 'wp-evo-manager'),
          icon: sel.has(node.id) ? 'no-alt' : 'yes',
        });
      }
      if (t.hierarchical) {
        items.push({ id: 'children', label: __('List child pages', 'wp-evo-manager'), icon: 'list-view' });
        items.push({ id: 'create', label: __('Create a child page here', 'wp-evo-manager'), icon: 'plus-alt2', disabled: !t.caps.create });
        if (t.link) items.push({ id: 'create-link', label: __('Create a link here', 'wp-evo-manager'), icon: 'admin-links', disabled: !t.caps.create });
      }
      items.push({ id: 'duplicate', label: __('Duplicate', 'wp-evo-manager'), icon: 'admin-page', disabled: !t.caps.create || !node.can_edit });
      if (t.hierarchical && node.children > 0) items.push({ id: 'duplicate-tree', label: __('Duplicate including child pages', 'wp-evo-manager'), icon: 'admin-page', disabled: !t.caps.create || !node.can_edit });
      items.push({ sep: true });
      if (node.status === 'publish' || node.status === 'future' || node.status === 'private') {
        items.push({ id: 'unpublish', label: __('Unpublish (back to draft)', 'wp-evo-manager'), icon: 'hidden', disabled: !node.can_edit });
      } else {
        items.push({ id: 'publish', label: __('Publish', 'wp-evo-manager'), icon: 'visibility', disabled: !node.can_edit || !node.can_publish });
      }
      items.push({ id: 'trash', label: __('Move to trash', 'wp-evo-manager'), icon: 'trash', danger: true, disabled: !node.can_delete });
      items.push({ sep: true });
      items.push({ id: 'view', label: __('View on site', 'wp-evo-manager'), icon: 'external' });
      if (node.type === 'page' && boot.user.caps.manage_options && !node.is_front && node.status === 'publish') {
        items.push({ id: 'front', label: __('Set as front page', 'wp-evo-manager'), icon: 'admin-home' });
      }
      if (t.hierarchical) items.push({ id: 'refresh', label: __('Reload children', 'wp-evo-manager'), icon: 'update' });
    } else {
      items.push({ id: 'untrash', label: __('Restore from trash', 'wp-evo-manager'), icon: 'undo', disabled: !node.can_delete });
      items.push({ id: 'delete', label: __('Delete permanently', 'wp-evo-manager'), icon: 'dismiss', danger: true, disabled: !node.can_delete });
    }
    return items;
  };

  const rootMenuItems = (t) => {
    const n = trashCounts[t.name] || 0;
    return [
      { header: t.label },
      { id: 'root-new', label: __('Create new', 'wp-evo-manager'), icon: 'plus-alt2', disabled: !t.caps.create },
      ...(t.link ? [{ id: 'root-new-link', label: __('New link', 'wp-evo-manager'), icon: 'admin-links', disabled: !t.caps.create }] : []),
      { id: 'root-list', label: __('Show list', 'wp-evo-manager'), icon: 'list-view' },
      // 公開側の一覧（ブログの投稿ページ・カスタム投稿タイプのアーカイブ）。新しいタブで開く（項目の「サイトで表示」と同じ）
      ...(archiveLinks[t.name] ? [{ id: 'root-view', label: __('View public page', 'wp-evo-manager'), icon: 'external' }] : []),
      { id: 'root-refresh', label: __('Reload', 'wp-evo-manager'), icon: 'update' },
      { sep: true },
      {
        id: 'root-empty-trash',
        /* translators: %s: number of items in the trash */
        label: n ? sprintf(__('Empty trash (%s)', 'wp-evo-manager'), n) : __('Empty trash', 'wp-evo-manager'),
        icon: 'trash',
        danger: true,
        disabled: !t.caps.delete || !n || emptying,
      },
    ];
  };

  /** 見出しの右クリックメニュー。標準の管理画面（iframe）で設定を変えた場合に備え、次に開くときのために公開ページの URL を取り直す */
  const openRootMenu = (at, t) => {
    setMenu({ ...at, items: rootMenuItems(t), onSelect: (id) => action(id, {}, t) });
    refreshArchiveLinks();
  };

  // ---- ドラッグ＆ドロップ ----
  const onDragStart = (e, node) => {
    dragRef.current = node;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(node.id));
  };
  const onDragEnd = () => {
    dragRef.current = null;
    setDrop(null);
  };
  const onDragOver = (e, node) => {
    const src = dragRef.current;
    if (!src || src.type !== node.type || src.id === node.id) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    const pos = node.status === 'trash' ? (y < 0.5 ? 'before' : 'after') : y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
    if (!drop || drop.id !== node.id || drop.pos !== pos) setDrop({ id: node.id, type: node.type, pos });
  };
  const onRootDragOver = (e, t) => {
    const src = dragRef.current;
    if (!src || src.type !== t.name || !t.hierarchical) return;
    e.preventDefault();
    if (!drop || drop.id !== 0 || drop.type !== t.name) setDrop({ id: 0, type: t.name, pos: 'inside' });
  };
  const doDrop = async (e, target) => {
    e.preventDefault();
    const src = dragRef.current;
    const d = drop;
    onDragEnd();
    if (!src || !d) return;
    const newParent = d.pos === 'inside' ? d.id : target.parent;
    // 移動元・移動先の親と、子の数が変わる祖父母を再読み込みする（移したあとと、元に戻したあと）
    let parents;
    const refreshMoved = () => {
      if (!parents) {
        parents = [src.parent, newParent];
        [src.parent, newParent].forEach((p) => {
          const gp = p ? parentOf(cacheRef.current, src.type, p) : null;
          if (gp !== null) parents.push(gp);
        });
      }
      refreshParents(src.type, parents);
    };
    // 編集画面で開いているコンテンツ（移したもの・並び順が振り直された兄弟）への追従は moveWithUndo が知らせる
    const moved = await moveWithUndo(app, src, { target: d.id, position: d.pos }, { onMoved: refreshMoved });
    if (moved && d.pos === 'inside' && d.id) {
      // 子にした場合は移動先を展開して子を読み込む
      setExpand(keyOf(src.type, d.id), true);
      load(src.type, d.id);
    }
  };

  // ---- キーボード操作 ----
  // 見えている項目を上から順に並べたもの（見出しとノード。検索中は検索結果）。
  // 矢印キーの行き先と、Tab で入る 1 項目（roving tabindex）を決めるのに使う
  const visible = [];
  if (results) {
    results.nodes.forEach((node) => visible.push({ key: keyOf(node.type, node.id), kind: 'result', node, t: types.find((x) => x.name === node.type), parentKey: null }));
  } else {
    types.forEach((t) => {
      const rootKey = keyOf(t.name, 0);
      visible.push({ key: rootKey, kind: 'root', t, parentKey: null, expandable: true });
      const walk = (parent, parentKey, guard) => {
        const c = cache[keyOf(t.name, parent)];
        if (!c || guard > 100 || !expanded.has(keyOf(t.name, parent))) return;
        c.nodes.forEach((node) => {
          const key = keyOf(t.name, node.id);
          const expandable = !!(t.hierarchical && node.children > 0);
          visible.push({ key, kind: 'node', t, node, parentKey, expandable });
          if (expandable) walk(node.id, key, guard + 1);
        });
      };
      walk(0, rootKey, 0);
    });
  }
  const visibleKeys = visible.map((v) => v.key);
  // 表示中の項目のうち、ほかのユーザーが編集中のもの（id → ユーザー）
  const locks = useLockMarks(visible.filter((v) => v.node).map((v) => v.node.id));
  // Tab で入る項目。覚えている項目が見えなくなっていたら代わりを決める:
  //   閉じた枝の中にある → 見えているいちばん近い祖先 / なくなった（ゴミ箱へ移したなど）→ 同じ位置に来た項目 /
  //   どちらでもない（最初など）→ 右ペインで開いているもの、なければ先頭
  let activeKey = focusKey;
  if (!visibleKeys.includes(activeKey)) {
    activeKey = null;
    const prev = prevVisibleRef.current;
    if (focusKey && prev.results === !!results) {
      const [type, idStr] = focusKey.split(':');
      const id = parseInt(idStr, 10) || 0;
      if (!results && id && parentOf(cache, type, id) !== null) {
        const up = [...ancestorsOf(cache, type, id), 0].map((a) => keyOf(type, a)).find((k) => visibleKeys.includes(k));
        if (up) activeKey = up;
      }
      const was = prev.keys.indexOf(focusKey);
      if (!activeKey && was >= 0 && visibleKeys.length) activeKey = visibleKeys[Math.min(was, visibleKeys.length - 1)];
    }
    const cur = app.current ? keyOf(app.current.type, app.current.id) : null;
    if (!activeKey) activeKey = cur && visibleKeys.includes(cur) ? cur : visibleKeys[0] || null;
  }
  activeKeyRef.current = activeKey;

  /** その項目へフォーカスを移す（li は子の一覧も含むので、スクロールは行だけを見える位置へ） */
  const focusDom = (key) => {
    const el = key && treeRef.current && [...treeRef.current.querySelectorAll('[role="treeitem"]')].find((x) => x.dataset.key === key);
    if (!el) return;
    el.focus({ preventScroll: true });
    const row = el.querySelector('.wpem-node');
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  };
  const focusItem = (key) => {
    setFocusKey(key);
    focusDom(key);
  };

  useLayoutEffect(() => {
    prevVisibleRef.current = { results: !!results, keys: visibleKeys };
    if (activeKey !== focusKey) setFocusKey(activeKey);
    // フォーカスのあった項目がなくなった・閉じた枝に隠れたら、代わりの項目へ移す（フォーカスが行き場をなくさないように）
    if (!treeFocusRef.current || !activeKey) return;
    const a = document.activeElement;
    const inTree = a && treeRef.current && treeRef.current.contains(a);
    const gone = !a || a === document.body || (inTree && a.matches('[role="treeitem"]') && !visibleKeys.includes(a.dataset.key));
    if (gone) focusDom(activeKey);
  });

  const onTreeFocus = (e) => {
    treeFocusRef.current = true;
    const li = e.target.closest('[role="treeitem"]');
    if (!li) return;
    // 中のボタンをマウスで押したときも、Tab で入る項目はその項目にする
    if (e.target !== li && !e.target.matches('.wpem-node__label, .wpem-node__toggle')) return;
    if (li.dataset.key !== focusKey) setFocusKey(li.dataset.key);
  };
  /** 行の中のボタンにフォーカスがあれば、その項目（li）を返す */
  const itemOfButton = (el) => (el && el.matches && el.matches('.wpem-node__label, .wpem-node__toggle') ? el.closest('[role="treeitem"]') : null);
  // 中のボタンをクリックしたあとは、項目へフォーカスを移す（続けて矢印キーなどで操作できる）。
  // 押した時点（mousedown）で移すと、ブラウザがドラッグを始めなくなるので、クリックが済んでから移す
  const onTreeClick = (e) => {
    const li = itemOfButton(e.target.closest('button'));
    if (li && li.isConnected && treeRef.current && treeRef.current.contains(document.activeElement)) li.focus({ preventScroll: true });
  };
  const onTreeBlur = (e) => {
    // ツリーの外へ移った（Tab・クリック）ときだけ「ツリーの外」とする。項目が消えてフォーカスを失ったときは、代わりの項目へ移す
    const to = e.relatedTarget;
    if (to ? !e.currentTarget.contains(to) : e.target.isConnected && document.activeElement !== e.target) treeFocusRef.current = false;
  };

  /** キーボードで右クリックメニューを開く（項目の行のすぐ下に出す） */
  const openMenuFor = (item, li) => {
    if (item.kind === 'result') return;
    const label = li.querySelector('.wpem-node__label');
    const r = (label || li).getBoundingClientRect();
    const at = { x: r.left + 16, y: r.bottom };
    if (item.kind === 'root') openRootMenu(at, item.t);
    else setMenu({ ...at, items: nodeMenuItems(item.node), onSelect: (id) => action(id, item.node, item.t) });
  };

  /** Delete: ゴミ箱へ。選択の中の 1 つにいるときは選択全体（一括操作の「ゴミ箱へ移動」と同じ） */
  const trashFocused = (item) => {
    if (item.kind !== 'node' || app.pick || item.node.status === 'trash') return undefined;
    const many = sel.size > 1 && sel.has(item.node.id);
    if (many && bulkBusy) return undefined;
    if (many ? !(bulkType && bulkType.caps.delete) : !item.node.can_delete) {
      return app.toast(__('You do not have permission to move this to the trash.', 'wp-evo-manager'), 'error');
    }
    return many ? bulkTrash() : action('trash', item.node, item.t);
  };

  /** Shift+↑↓: 範囲選択を広げる（Shift+クリックと同じ。起点がなければ、いまの項目を起点にする） */
  const extendSelection = (from, to) => {
    const anchor = anchorRef.current;
    if (!anchor || anchor.type !== to.type || !sel.size) anchorRef.current = { id: from.id, type: from.type };
    selectRange(to);
  };

  /** 文字の入力: その文字（続けて打った文字）で始まる次の項目へ。同じ文字の連打は、その文字で始まる項目を順に巡る */
  const typeAhead = (ch, idx) => {
    const ta = typeRef.current;
    window.clearTimeout(ta.timer);
    ta.buf += ch.toLocaleLowerCase();
    ta.timer = window.setTimeout(() => {
      ta.buf = '';
    }, TYPE_AHEAD_MS);
    const chars = [...ta.buf];
    const same = chars.every((c) => c === chars[0]);
    const q = same ? chars[0] : ta.buf;
    const start = same ? idx + 1 : idx;
    const titleOf = (v) => String(v.kind === 'root' ? v.t.label : v.node.title || '').toLocaleLowerCase();
    for (let i = 0; i < visible.length; i++) {
      const v = visible[(start + i) % visible.length];
      if (titleOf(v).startsWith(q)) {
        focusItem(v.key);
        return;
      }
    }
  };

  const onTreeKeyDown = (e) => {
    let li = e.target;
    if (e.isComposing || !li.matches) return;
    // 行の中のボタンにフォーカスが残っているとき（ドラッグしたあとなど）は、項目へ移してから受ける
    const owner = itemOfButton(li);
    if (owner) {
      owner.focus({ preventScroll: true });
      li = owner;
    }
    if (!li.matches('[role="treeitem"]')) return;
    const idx = visibleKeys.indexOf(li.dataset.key);
    if (idx < 0) return;
    const item = visible[idx];
    const { node, t } = item;
    const mod = e.ctrlKey || e.metaKey || e.altKey;
    // macOS のノート型には Delete キーがないので、Cmd+Backspace（Finder と同じ）でも受ける
    if ((e.key === 'Delete' && !mod && !e.shiftKey) || (e.key === 'Backspace' && e.metaKey && !e.ctrlKey && !e.altKey)) {
      e.preventDefault();
      trashFocused(item);
      return;
    }
    if ((e.key === 'F10' && e.shiftKey && !mod) || e.key === 'ContextMenu') {
      e.preventDefault();
      openMenuFor(item, li);
      return;
    }
    if (mod) return;
    const isOpen = item.expandable && expanded.has(item.key);
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        const next = visible[idx + (e.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return;
        if (e.shiftKey && !app.pick && item.kind === 'node' && next.kind === 'node' && next.t === t) extendSelection(node, next.node);
        focusItem(next.key);
        return;
      }
      case 'ArrowRight':
        e.preventDefault();
        if (!item.expandable) return;
        if (!isOpen) toggle(t.name, node ? node.id : 0);
        else if (visible[idx + 1] && visible[idx + 1].parentKey === item.key) focusItem(visible[idx + 1].key);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        if (isOpen) toggle(t.name, node ? node.id : 0);
        else if (item.parentKey) focusItem(item.parentKey);
        return;
      case 'Home':
        e.preventDefault();
        focusItem(visibleKeys[0]);
        return;
      case 'End':
        e.preventDefault();
        focusItem(visibleKeys[visibleKeys.length - 1]);
        return;
      case 'Enter':
        e.preventDefault();
        if (item.kind === 'root') openRoot(t);
        else if (item.kind === 'result') open(node);
        else onNodeClick({}, node);
        return;
      case ' ':
        e.preventDefault();
        if (item.kind === 'node' && !app.pick) toggleSelect(node);
        return;
      default:
    }
    // 「/」「?」は画面全体のショートカット（lib/keys.js）に任せる
    if (e.key.length === 1 && e.key !== '/' && e.key !== '?') {
      e.preventDefault();
      typeAhead(e.key, idx);
    }
  };

  // メニューキー・Shift+F10 を離したときにブラウザが出す右クリックメニューを止め、自前のメニューを出す
  const onTreeContextMenu = (e) => {
    const li = e.target;
    if (!li.matches || !li.matches('[role="treeitem"]')) return;
    e.preventDefault();
    const item = visible.find((v) => v.key === li.dataset.key);
    if (item && !menu) openMenuFor(item, li);
  };

  const treeProps = { ref: treeRef, onKeyDown: onTreeKeyDown, onClick: onTreeClick, onFocus: onTreeFocus, onBlur: onTreeBlur, onContextMenu: onTreeContextMenu };
  /** 項目（li[role=treeitem]）に共通の属性。Tab で入れるのは 1 つだけ */
  const itemProps = (key) => ({ 'data-key': key, tabIndex: key === activeKey ? 0 : -1 });

  // 値を選ぶモード（親の選択・一括移動の移動先）: 始まったらツリーへフォーカスを移し（Enter で選ぶ）、終わったら元の場所へ戻す。
  // 編集画面の「ツリーから選択」は Esc でやめられる（一括移動の移動先の Esc は、上の選択の解除と同じ層で受ける）
  const picking = !!app.pick;
  useEscapeLayer(() => app.cancelPick(), picking && !app.pick.bulk);
  useEffect(() => {
    if (!picking) return undefined;
    const opener = document.activeElement;
    focusDom(activeKeyRef.current);
    return () => {
      const a = document.activeElement;
      const lost = !a || a === document.body || (treeRef.current && treeRef.current.contains(a));
      if (lost && opener && opener !== document.body && document.contains(opener) && !opener.disabled) opener.focus({ preventScroll: true });
    };
  }, [picking]);

  // Alt+N: 新規作成。ツリーの項目にフォーカスがあればその種類、なければ「＋」ボタンと同じ種類
  useShortcut('new', () => {
    const a = document.activeElement;
    const item = a && treeRef.current && treeRef.current.contains(a) ? visible.find((v) => v.key === a.dataset.key) : null;
    const t = item && item.t && item.t.caps.create ? item.t : pageType;
    if (!t) return false;
    app.navigate(href(`new/${t.name}`));
    return true;
  });

  // ---- 描画 ----
  const renderNodes = (t, parent, depth) => {
    const c = cache[keyOf(t.name, parent)];
    if (!c || (c.loading && !c.loaded)) return <li role="none" className="wpem-tree__loading" style={{ '--depth': depth }}>{__('Loading…', 'wp-evo-manager')}</li>;
    if (c.error) return <li role="none" className="wpem-tree__error" style={{ '--depth': depth }}>{c.error}</li>;
    if (!c.nodes.length) return <li role="none" className="wpem-tree__empty" style={{ '--depth': depth }}>{__('(None)', 'wp-evo-manager')}</li>;
    return (
      <>
        {c.nodes.map((node, i) => renderNode(t, node, depth, i + 1, c.nodes.length + (c.more > 0 ? c.more : 0)))}
        {c.more > 0 && (
          <li role="none" className="wpem-tree__more-row" style={{ '--depth': depth }}>
            <button type="button" className="wpem-tree__more" disabled={c.loading} onClick={() => load(t.name, parent, { more: true })}>
              {t.hierarchical
                ? /* translators: %d: number of remaining items */
                  sprintf(_n('Show %d more item', 'Show %d more items', c.more, 'wp-evo-manager'), c.more)
                : /* translators: %d: number of remaining items */
                  sprintf(_n('Show more (%d item remaining)', 'Show more (%d items remaining)', c.more, 'wp-evo-manager'), c.more)}
            </button>
            <a className="wpem-tree__list-link" href={href(`list/${t.name}`, t.hierarchical && parent ? { parent } : undefined)}>
              {sprintf(/* translators: %d: total number of items */ _n('View as a list (%d item in total)', 'View as a list (%d items in total)', c.total, 'wp-evo-manager'), c.total)}
            </a>
          </li>
        )}
      </>
    );
  };

  const renderNode = (t, node, depth, pos, size) => {
    const key = keyOf(t.name, node.id);
    const isOpen = expanded.has(key);
    const hasChildren = t.hierarchical && node.children > 0;
    const dropCls = drop && drop.id === node.id && drop.type === node.type ? `is-drop-${drop.pos}` : '';
    const draggable = t.hierarchical && node.can_edit && !app.pick;
    const checked = sel.has(node.id);
    // aria-selected は複数選択の状態。右ペインで開いているもの（is-selected）は aria-current で伝える。
    // li は子の一覧も含むので、読み上げ名は aria-label で付ける（付けないと子孫のタイトルまで名前になる）
    return (
      <li
        key={node.id}
        role="treeitem"
        {...itemProps(key)}
        aria-label={nodeLabel(node, locks[node.id])}
        aria-level={depth + 1}
        aria-posinset={pos}
        aria-setsize={size}
        aria-expanded={hasChildren ? isOpen : undefined}
        aria-selected={node.status === 'trash' ? undefined : checked}
        aria-current={selectedId === node.id ? 'page' : undefined}
      >
        <div
          className={`wpem-node is-${node.status} ${selectedId === node.id ? 'is-selected' : ''} ${checked ? 'is-checked' : ''} ${dropCls} ${dragRef.current && dragRef.current.id === node.id ? 'is-dragging' : ''}`}
          style={{ '--depth': depth }}
          data-node-id={node.id}
          title={nodeTooltip(node, locks[node.id])}
          draggable={draggable}
          onDragStart={(e) => onDragStart(e, node)}
          onDragEnd={onDragEnd}
          onDragOver={(e) => onDragOver(e, node)}
          onDragLeave={() => drop && drop.id === node.id && setDrop(null)}
          onDrop={(e) => doDrop(e, node)}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, items: nodeMenuItems(node), onSelect: (id) => action(id, node, t) });
          }}
        >
          {hasChildren ? (
            <button type="button" tabIndex={-1} className="wpem-node__toggle" onClick={() => toggle(t.name, node.id)} aria-label={isOpen ? __('Collapse', 'wp-evo-manager') : __('Expand', 'wp-evo-manager')}>
              <Icon name="arrow-right" className={`wpem-node__arrow ${isOpen ? 'is-open' : ''}`} />
            </button>
          ) : (
            <span className="wpem-node__toggle is-leaf" />
          )}
          <button
            type="button"
            tabIndex={-1}
            className="wpem-node__label"
            // Shift+クリックで画面の文字が範囲選択されないようにする
            onMouseDown={(e) => e.shiftKey && e.preventDefault()}
            onClick={(e) => onNodeClick(e, node)}
            onDoubleClick={() => hasChildren && toggle(t.name, node.id)}
          >
            <Icon name={nodeIcon(node, isOpen)} className="wpem-node__icon" />
            <span className="wpem-node__title">{node.title || __('(no title)', 'wp-evo-manager')}</span>
            <span className="wpem-node__id">({node.id})</span>
            <LockFlag lockedBy={locks[node.id]} />
            {node.status === 'draft' && <Icon name="edit" className="wpem-node__flag" title={__('Draft', 'wp-evo-manager')} />}
            {node.status === 'pending' && <Icon name="flag" className="wpem-node__flag" title={__('Pending review', 'wp-evo-manager')} />}
            {node.status === 'future' && <Icon name="clock" className="wpem-node__flag" title={__('Scheduled', 'wp-evo-manager')} />}
            {node.status === 'private' && <Icon name="hidden" className="wpem-node__flag" title={__('Private', 'wp-evo-manager')} />}
            {node.unpublish && <Icon name="hourglass" className="wpem-node__flag wpem-node__flag--unpublish" title={sprintf(/* translators: %s: date and time */ __('Unpublishes on %s', 'wp-evo-manager'), formatDate(node.unpublish))} />}
            {node.password && <Icon name="lock" className="wpem-node__flag" title={__('Password protected', 'wp-evo-manager')} />}
            {node.sticky && <Icon name="sticky" className="wpem-node__flag" title={__('Sticky', 'wp-evo-manager')} />}
            {node.hide_menu && <Icon name="menu-alt" className="wpem-node__flag wpem-node__flag--nomenu" title={__('Hidden from menus', 'wp-evo-manager')} />}
            {checked && <Icon name="yes" className="wpem-node__check" />}
          </button>
        </div>
        {hasChildren && (
          <TreeCollapse open={isOpen}>
            <ul role="group" className="wpem-tree__group">
              {renderNodes(t, node.id, depth + 1)}
            </ul>
          </TreeCollapse>
        )}
      </li>
    );
  };

  const renderRoot = (t) => {
    const key = keyOf(t.name, 0);
    const isOpen = expanded.has(key);
    const c = cache[key];
    const active = app.route.name === 'list' && app.route.parts[0] === t.name && !app.route.query.parent;
    const dropCls = drop && drop.id === 0 && drop.type === t.name ? 'is-drop-inside' : '';
    return (
      <li
        key={t.name}
        role="treeitem"
        {...itemProps(key)}
        aria-label={t.label}
        aria-level={1}
        aria-posinset={types.indexOf(t) + 1}
        aria-setsize={types.length}
        aria-expanded={isOpen}
        aria-current={active ? 'page' : undefined}
        className="wpem-tree__root"
      >
        <div
          className={`wpem-node wpem-node--root ${t.hierarchical ? '' : 'is-virtual'} ${active ? 'is-selected' : ''} ${dropCls} ${app.pick && app.pick.type === t.name ? 'is-pickable' : ''}`}
          style={{ '--depth': 0 }}
          title={
            t.hierarchical
              ? /* translators: %s: post type name */
                sprintf(__('%s (drop here to move to the top level)', 'wp-evo-manager'), t.label)
              : /* translators: %s: post type name */
                sprintf(__('%s (click to show the list)', 'wp-evo-manager'), t.label)
          }
          onDragOver={(e) => onRootDragOver(e, t)}
          onDragLeave={() => drop && drop.id === 0 && setDrop(null)}
          onDrop={(e) => doDrop(e, { id: 0, parent: 0 })}
          onContextMenu={(e) => {
            e.preventDefault();
            openRootMenu({ x: e.clientX, y: e.clientY }, t);
          }}
        >
          <button type="button" tabIndex={-1} className="wpem-node__toggle" onClick={() => toggle(t.name, 0)} aria-label={isOpen ? __('Collapse', 'wp-evo-manager') : __('Expand', 'wp-evo-manager')}>
            <Icon name="arrow-right" className={`wpem-node__arrow ${isOpen ? 'is-open' : ''}`} />
          </button>
          <button type="button" tabIndex={-1} className="wpem-node__label" onClick={() => openRoot(t)}>
            <Icon name={t.icon} className="wpem-node__icon" />
            <span className="wpem-node__title">{t.label}</span>
            {c && c.loaded && <span className="wpem-node__count">{c.total}</span>}
          </button>
        </div>
        <TreeCollapse open={isOpen}>
          <ul role="group" className="wpem-tree__group">
            {renderNodes(t, 0, 1)}
          </ul>
        </TreeCollapse>
      </li>
    );
  };

  // 「＋」で作る種類: ツリーで選んでいる見出し（一覧）や、開いているコンテンツの種類。どれでもなければ固定ページ
  const routeType = ['list', 'new'].includes(app.route.name) ? app.route.parts[0] : app.current && app.current.type;
  const pageType = [routeType, 'page']
    .map((name) => types.find((t) => t.name === name))
    .find((t) => t && t.caps.create) || types.find((t) => t.caps.create);
  // 一括操作の帯: 選択中の種類と、押せない状態（何も選んでいない・処理中）
  const bulkType = selType ? types.find((t) => t.name === selType) : null;
  const bulkOff = !bulkType || bulkBusy;
  // 移動先を選んでいる間は、ほかの一括操作を押せない（「キャンセル」か Esc でやめてから）
  const bulkPicking = !!(app.pick && app.pick.bulk);

  const autoCollapseLabel = autoCollapse
    ? __('Auto expand/collapse: on (opening a branch collapses the others)', 'wp-evo-manager')
    : __('Auto expand/collapse: off (other branches stay open)', 'wp-evo-manager');
  /* translators: %s: post type name */
  const newLabel = pageType ? sprintf(__('Create new %s', 'wp-evo-manager'), pageType.singular || pageType.label) : '';

  return (
    <div className="wpem-tree-wrap">
      <div className="wpem-tree-toolbar" role="toolbar" aria-label={__('Tree actions', 'wp-evo-manager')}>
        {pageType && (
          <button
            type="button"
            className="wpem-tree-btn"
            title={newLabel}
            aria-label={newLabel}
            onClick={() => app.navigate(href(`new/${pageType.name}`))}
          >
            <Icon name="plus-alt2" />
          </button>
        )}
        {/* リンクだけのページの新規作成（MODX のツリーの「ウェブリンクを作成」にあたる） */}
        {pageType && pageType.link && pageType.caps.create && (
          <button type="button" className="wpem-tree-btn wpem-tree-btn--link" title={__('New link', 'wp-evo-manager')} aria-label={__('New link', 'wp-evo-manager')} onClick={() => app.navigate(href(`new/${pageType.name}`, { link: 1 }))}>
            <Icon name="admin-links" />
          </button>
        )}
        {/* 自動開閉（Evo のツリーのピンのボタンにならう。既定はオン）。押されていない（オフの）間は、枝を開いても・右ペインで項目を開いても、ほかの枝を閉じない */}
        <button
          type="button"
          className={`wpem-tree-btn wpem-tree-btn--auto-collapse ${autoCollapse ? 'is-active' : ''}`}
          aria-pressed={autoCollapse}
          title={autoCollapseLabel}
          aria-label={__('Auto expand/collapse', 'wp-evo-manager')}
          onClick={toggleAutoCollapse}
        >
          <Icon name="location" />
        </button>
        <button type="button" className="wpem-tree-btn" title={__('Reload tree', 'wp-evo-manager')} onClick={() => reloadAll()}>
          <Icon name="update" />
        </button>
        <button type="button" className={`wpem-tree-btn wpem-tree-btn--trash ${showTrash ? 'is-active' : ''}`} aria-pressed={showTrash} title={__('Show items in the trash', 'wp-evo-manager')} onClick={() => setShowTrash((v) => !v)}>
          <Icon name="trash" />
        </button>
        <select className="wpem-tree-sort" value={orderby} onChange={(e) => setOrderby(e.target.value)} title={__('Order', 'wp-evo-manager')} aria-label={__('Order', 'wp-evo-manager')}>
          <option value="menu_order">{__('Order', 'wp-evo-manager')}</option>
          <option value="title">{__('Title', 'wp-evo-manager')}</option>
          <option value="date">{__('Publish date', 'wp-evo-manager')}</option>
          <option value="modified">{__('Modified date', 'wp-evo-manager')}</option>
          <option value="id">ID</option>
        </select>
      </div>
      {showTrash && (
        <div className="wpem-tree-trash" role="group" aria-label={__('Trash', 'wp-evo-manager')}>
          <div className="wpem-tree-trash__counts" role="status">
            {trashTotal > 0 ? (
              <ul>
                {trashTypes.map((t) => (
                  <li key={t.name} data-type={t.name}>
                    {trashLine(t)}
                  </li>
                ))}
              </ul>
            ) : (
              __('The trash is empty.', 'wp-evo-manager')
            )}
          </div>
          <button
            type="button"
            className="wpem-tree-bulk__btn is-danger"
            disabled={emptying || !trashDeletable.length}
            title={trashTotal > 0 && !trashDeletable.length ? __('You do not have permission to delete these items.', 'wp-evo-manager') : undefined}
            onClick={emptyAllTrash}
          >
            <Icon name="trash" />
            <span>{__('Empty trash', 'wp-evo-manager')}</span>
          </button>
        </div>
      )}
      <div className="wpem-tree-search">
        <Icon name="search" />
        <input ref={searchRef} type="search" placeholder={__('Search by title or ID', 'wp-evo-manager')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={__('Search content', 'wp-evo-manager')} />
      </div>
      {(sel.size > 0 || selMode) && (
        <div className="wpem-tree-bulk" role="toolbar" aria-label={__('Bulk actions', 'wp-evo-manager')}>
          <div className="wpem-tree-bulk__head">
            <span className="wpem-tree-bulk__count" role="status">
              {sprintf(/* translators: %d: number of selected items */ _n('%d item selected', '%d items selected', sel.size, 'wp-evo-manager'), sel.size)}
            </span>
            <button type="button" className="wpem-link-btn" onClick={resetSelection}>
              {__('Clear selection', 'wp-evo-manager')}
            </button>
          </div>
          <div className="wpem-tree-bulk__actions">
            {(!bulkType || bulkType.caps.publish) && (
              <button type="button" className="wpem-tree-bulk__btn" disabled={bulkOff || bulkPicking} onClick={() => bulkStatus('publish')}>
                <Icon name="visibility" />
                <span>{_x('Publish', 'bulk action', 'wp-evo-manager')}</span>
              </button>
            )}
            <button type="button" className="wpem-tree-bulk__btn" disabled={bulkOff || bulkPicking} onClick={() => bulkStatus('draft')}>
              <Icon name="hidden" />
              <span>{__('Move to draft', 'wp-evo-manager')}</span>
            </button>
            {(!bulkType || bulkType.caps.delete) && (
              <button type="button" className="wpem-tree-bulk__btn is-danger" disabled={bulkOff || bulkPicking} onClick={bulkTrash}>
                <Icon name="trash" />
                <span>{_x('Move to trash', 'bulk action', 'wp-evo-manager')}</span>
              </button>
            )}
            <button
              type="button"
              className={`wpem-tree-bulk__btn ${app.pick && app.pick.bulk ? 'is-active' : ''}`}
              disabled={bulkOff || !bulkType.hierarchical}
              title={bulkType && !bulkType.hierarchical ? __('This type of content has no parent and child structure, so it cannot be moved.', 'wp-evo-manager') : undefined}
              onClick={bulkMove}
            >
              <Icon name="migrate" />
              <span>{__('Move to…', 'wp-evo-manager')}</span>
            </button>
          </div>
        </div>
      )}
      {app.pick && (
        <div className="wpem-tree-pick">
          <Icon name="location" />
          <span>{app.pick.label || __('Click an item in the tree to select it', 'wp-evo-manager')}</span>
          <button type="button" className="wpem-link-btn" onClick={() => app.cancelPick()}>
            {_x('Cancel', 'picking in the tree', 'wp-evo-manager')}
          </button>
        </div>
      )}
      <SearchStatus results={results} />
      {results ? (
        <ul {...treeProps} className="wpem-tree wpem-tree--results" role="tree" aria-label={__('Search results', 'wp-evo-manager')} aria-busy={results.loading || undefined}>
          {results.nodes.length === 0 && !results.loading && <li role="none" className="wpem-tree__empty">{__('No matches', 'wp-evo-manager')}</li>}
          {results.nodes.map((node, i) => {
            const t = types.find((x) => x.name === node.type);
            return (
              <Fragment key={keyOf(node.type, node.id)}>
                {node.match === 'body' && (i === 0 || results.nodes[i - 1].match !== 'body') && (
                  <li role="none" className="wpem-tree__match-heading">
                    {__('Matches in the body text', 'wp-evo-manager')}
                  </li>
                )}
                <li
                  role="treeitem"
                  {...itemProps(keyOf(node.type, node.id))}
                  aria-label={nodeLabel(node, locks[node.id])}
                  aria-level={1}
                  aria-posinset={i + 1}
                  aria-setsize={searchSetSize(results)}
                  aria-current={selectedId === node.id ? 'page' : undefined}
                >
                  <div className={`wpem-node is-${node.status} ${selectedId === node.id ? 'is-selected' : ''}`} style={{ '--depth': 0 }} title={nodeTooltip(node, locks[node.id])}>
                    <span className="wpem-node__toggle is-leaf" />
                    <button type="button" tabIndex={-1} className="wpem-node__label" onClick={() => open(node)}>
                      <Icon name={t ? t.icon : 'media-default'} className="wpem-node__icon" />
                      <span className="wpem-node__title">{node.title || __('(no title)', 'wp-evo-manager')}</span>
                      <span className="wpem-node__id">({node.id})</span>
                      <LockFlag lockedBy={locks[node.id]} />
                    </button>
                  </div>
                </li>
              </Fragment>
            );
          })}
          {results.loading && <li role="none" className="wpem-tree__loading">{__('Loading…', 'wp-evo-manager')}</li>}
          {!results.loading && searchHasMore(results) && (
            <li role="none" className="wpem-tree__more-row">
              <button type="button" className="wpem-tree__more" onClick={searchMore}>
                {results.titleDone
                  ? __('Show more', 'wp-evo-manager')
                  : /* translators: %d: number of remaining items whose title matches */
                    sprintf(_n('Show more (%d title match remaining)', 'Show more (%d title matches remaining)', results.total - results.titleNext, 'wp-evo-manager'), results.total - results.titleNext)}
              </button>
              {searchListTypes(results, types).map((t) => (
                <a key={t.name} className="wpem-tree__list-link" href={href(`list/${t.name}`, { s: results.q })}>
                  {sprintf(/* translators: %s: content type name (plural) */ __('Search %s in the list', 'wp-evo-manager'), t.label)}
                </a>
              ))}
            </li>
          )}
        </ul>
      ) : (
        <ul {...treeProps} className={`wpem-tree ${app.pick ? 'is-picking' : ''} ${selMode ? 'is-selecting' : ''}`} role="tree" aria-multiselectable={app.pick ? undefined : 'true'} aria-label={__('Content tree', 'wp-evo-manager')}>
          {types.map(renderRoot)}
        </ul>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
