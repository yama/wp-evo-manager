/**
 * コンテンツツリー。
 *
 * - 固定ページ・階層型カスタム投稿タイプ: 実際の親子関係をツリーで表示（子は展開時に遅延読み込み）
 * - 投稿（「ブログ」）・非階層型カスタム投稿タイプ: 仮想ノード。クリックで一覧、展開で新しい順に表示
 * - ドラッグ＆ドロップ: ノードの上部 1/4 = 前へ、下部 1/4 = 後へ、中央 = 子として末尾へ
 * - 右クリック: コンテキストメニュー（MODX の DocumentMenu の項目構成にならう）
 * - 複数選択: Ctrl/Cmd+クリックで 1 件ずつ、Shift+クリックで範囲、右クリックメニューの「選択」で選択モード（タップで切り替え）。
 *   選択中はツリーの上に一括操作の帯（公開・下書きへ・ゴミ箱へ・移動）を出す。選択は 1 つの種類（投稿タイプ）の中だけ
 * - 状態の色分けは MODX の tree.css（unpublishedNode / deletedNode など）にならう
 */
import { api, boot, qs, typePath, errorMessage, STATUS_LABELS } from '../lib/api';
import { storageGetJSON, storageSetJSON } from '../lib/storage';
import { useApp, href } from '../lib/app-context';
import { Icon } from './ui';
import ContextMenu from './ContextMenu';
import { trashWithUndo, trashManyWithUndo, restore, deletePermanently } from '../lib/resource-actions';
import { setStatusManyWithUndo, moveManyWithUndo } from '../lib/bulk-actions';
import { useEscapeLayer } from '../lib/keys';

const { useState, useEffect, useRef, useCallback } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

const EXPANDED_KEY = 'wpem.tree.expanded';

const keyOf = (type, parent) => `${type}:${parent}`;

function loadExpanded() {
  const v = storageGetJSON(EXPANDED_KEY, null);
  return new Set(Array.isArray(v) ? v : ['page:0']);
}
function saveExpanded(set) {
  storageSetJSON(EXPANDED_KEY, [...set]);
}

function nodeIcon(node, expanded) {
  if (node.status === 'trash') return 'trash';
  // リンクだけのページ（MODX のウェブリンク）
  if (node.link_url) return 'admin-links';
  if (node.is_front) return 'admin-home';
  if (node.is_posts) return 'admin-post';
  if (node.children > 0) return expanded ? 'open-folder' : 'category';
  return 'media-default';
}

function nodeTooltip(node) {
  return [
    `ID: ${node.id}`,
    /* translators: %s: slug */
    sprintf(__('Slug: %s', 'wp-evo-manager'), node.slug || __('(not set)', 'wp-evo-manager')),
    /* translators: %s: status */
    sprintf(__('Status: %s', 'wp-evo-manager'), STATUS_LABELS[node.status] || node.status),
    /* translators: %s: order number */
    node.menu_order !== undefined ? sprintf(__('Order: %s', 'wp-evo-manager'), node.menu_order) : '',
    node.password ? __('Protected by a password', 'wp-evo-manager') : '',
    node.is_front ? __('Front page', 'wp-evo-manager') : '',
    node.is_posts ? __('Posts page', 'wp-evo-manager') : '',
    /* translators: %s: URL the page redirects to */
    node.link_url ? sprintf(__('Link to: %s', 'wp-evo-manager'), node.link_url) : '',
  ]
    .filter(Boolean)
    .join('\n');
}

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
  const [orderby, setOrderby] = useState('menu_order');
  const [menu, setMenu] = useState(null);
  const [drop, setDrop] = useState(null); // { id, type, pos }
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
  // 複数選択: id → ノード（1 つの種類の中だけ）。selMode は選択モード（修飾キーなしのクリック・タップで切り替える）
  const [sel, setSel] = useState(() => new Map());
  const [selMode, setSelMode] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const anchorRef = useRef(null); // Shift+クリックの起点 { id, type }
  const dragRef = useRef(null);
  const cacheRef = useRef(cache);
  const reqRef = useRef({}); // 枝ごとの最新の要求の番号（load を参照）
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

  /** そのノードの祖先（見出しを含む）の展開キー。読み込み済みの子の一覧をたどって求める。 */
  const ancestorKeys = (type, id) => {
    const keys = [keyOf(type, 0)];
    const c = cacheRef.current;
    let cur = id;
    for (let guard = 0; cur && guard < 100; guard++) {
      const holder = Object.keys(c).find((k) => k.startsWith(`${type}:`) && c[k].nodes.some((n) => n.id === cur));
      if (!holder) break;
      const parent = parseInt(holder.split(':')[1], 10) || 0;
      if (!parent) break;
      keys.push(holder);
      cur = parent;
    }
    return keys;
  };

  const toggle = (type, id) => {
    const key = keyOf(type, id);
    const on = !expanded.has(key);
    if (on) {
      // 開きっぱなしにしない（MODX 1.3 にならう）: 別のノードを開いたら、その祖先以外で開いていた枝は閉じる
      const keep = new Set([...ancestorKeys(type, id), key]);
      setExpanded(() => {
        const n = new Set(keep);
        saveExpanded(n);
        return n;
      });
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
          if (!ev.type) return reloadAll();
          if (!ev.parents) return reloadAll(ev.type);
          ev.parents.forEach((p) => {
            const key = keyOf(ev.type, p);
            if (cacheRef.current[key] || p === 0) load(ev.type, p);
          });
        }
        if (ev.kind === 'reveal' && ev.id) {
          try {
            const r = await api(`/wpem/v1/tree/path/${ev.id}`);
            const t = types.find((x) => x.name === r.type);
            if (!t) return;
            const chain = t.hierarchical ? [0, ...r.ancestors] : [0];
            // 開きっぱなしにしない: 対象までの枝だけを開き、ほかに開いていた枝は閉じる（ノードを開いたときと同じ）
            setExpanded(() => {
              const n = new Set(chain.map((p) => keyOf(r.type, p)));
              saveExpanded(n);
              return n;
            });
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

  // 検索
  useEffect(() => {
    if (!search.trim()) {
      setResults(null);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      try {
        setResults(await api(qs('/wpem/v1/tree/search', { q: search.trim() })));
      } catch (e) {
        setResults([]);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // ---- 操作 ----
  const open = (node) => {
    if (app.pick) {
      if (app.pick.type && app.pick.type !== node.type) {
        app.toast(__('Select content of the same type.', 'wp-evo-manager'), 'error');
        return;
      }
      // onPick が false を返したら、選び直せるよう選択モードを続ける（移動できない移動先を選んだときなど）
      if (app.pick.onPick(node) !== false) app.cancelPick();
      return;
    }
    app.navigate(href(`resource/${node.id}`));
  };

  const openRoot = (t) => {
    if (app.pick) {
      if (app.pick.type === t.name && t.hierarchical) {
        if (app.pick.onPick({ id: 0, title: __('(Root)', 'wp-evo-manager'), type: t.name }) !== false) app.cancelPick();
      }
      return;
    }
    app.navigate(href(`list/${t.name}`));
  };

  const refreshParents = (type, parents) => app.refreshTree({ type, parents: [...new Set(parents)] });

  /** 編集画面で開いているコンテンツなら、読み込み直す */
  const reloadIfEditing = (node) => () => {
    if (currentRef.current && currentRef.current.id === node.id) app.navigate(href(`resource/${node.id}`), { force: true });
  };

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
  const clearSelection = resetSelection;

  // Esc: 移動先を選んでいる途中ならそれをやめ、そうでなければ選択を解除する
  useEscapeLayer(() => {
    if (app.pick && app.pick.bulk) app.cancelPick();
    else clearSelection();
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
    const live = new Map();
    Object.keys(cache).forEach((k) => cache[k].nodes.forEach((n) => live.set(n.id, n)));
    let changed = false;
    const next = new Map();
    sel.forEach((n, id) => {
      const cur = live.get(id);
      if (cur && cur.status !== 'trash') next.set(id, cur);
      if (cur !== n) changed = true;
    });
    if (changed) setSel(next);
  }, [cache]);

  /** その種類の読み込み済みのノード（id → ノード） */
  const loadedNodes = (type) => {
    const map = new Map();
    Object.keys(cacheRef.current).forEach((k) => {
      if (k.startsWith(`${type}:`)) cacheRef.current[k].nodes.forEach((n) => map.set(n.id, n));
    });
    return map;
  };

  /** ツリーの上から順のノード。visibleOnly: 開いている枝だけ（画面に見えているもの） */
  const orderedNodes = (type, visibleOnly) => {
    const out = [];
    const walk = (parent, guard) => {
      const c = cacheRef.current[keyOf(type, parent)];
      if (!c || guard > 100) return;
      c.nodes.forEach((n) => {
        out.push(n);
        if (!visibleOnly || expanded.has(keyOf(type, n.id))) walk(n.id, guard + 1);
      });
    };
    if (!visibleOnly || expanded.has(keyOf(type, 0))) walk(0, 0);
    return out;
  };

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
    const visible = orderedNodes(node.type, true);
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
    const order = new Map(orderedNodes(selType, false).map((n, i) => [n.id, i]));
    const at = (n) => (order.has(n.id) ? order.get(n.id) : Infinity);
    return [...sel.values()].sort((a, b) => at(a) - at(b));
  };

  /** 祖先も選ばれているものを除く（ゴミ箱・移動は、いちばん上のものだけを対象にする。子は親に付いていく） */
  const topMost = (items) => {
    const nodes = loadedNodes(selType);
    return items.filter((item) => {
      let p = item.parent;
      for (let guard = 0; p && guard < 100; guard++) {
        if (sel.has(p)) return false;
        p = nodes.has(p) ? nodes.get(p).parent : 0;
      }
      return true;
    });
  };

  /**
   * 編集画面で開いているコンテンツが含まれていれば、読み込み直す（古い状態のまま保存されないように）。
   * 未保存の変更があるときは入力を残し、その一括操作が変えた項目（fields。状態、または親と並び順）だけを編集画面に取り込んでもらう
   * （編集画面の保存はこれらの項目も送るので、古い値のままだと、保存したときに一括操作を黙って打ち消してしまう。
   * 一括操作が変えていない項目は取り込まない。未保存の状態の変更が、移動で消える、といったことがないように）
   */
  const reloadEditing = (items, { force = false, fields = [] } = {}) => {
    const cur = currentRef.current;
    if (!cur || !items.some((i) => i.id === cur.id)) return;
    if (force || !app.isDirty()) app.navigate(href(`resource/${cur.id}`), { force: true });
    else app.treeBus.emit({ kind: 'sync-editing', id: cur.id, fields });
  };

  const bulkStatus = async (status) => {
    cancelBulkPick();
    setBulkBusy(true);
    const n = await setStatusManyWithUndo(app, selectedItems(), status, { onChanged: (done) => reloadEditing(done, { fields: ['status'] }) });
    setBulkBusy(false);
    if (n) resetSelection();
  };

  const bulkTrash = async () => {
    const t = types.find((x) => x.name === selType) || {};
    cancelBulkPick();
    setBulkBusy(true);
    // 確認の文で、編集中の未保存の変更が破棄されることを伝えている（trashManyWithUndo）ので、読み込み直してよい
    const n = await trashManyWithUndo(app, topMost(selectedItems()), {
      extraMessage: t.hierarchical ? __('Child pages will be kept as they are.', 'wp-evo-manager') : '',
      onTrashed: (done) => reloadEditing(done, { force: true }),
      onRestored: (done) => reloadEditing(done, { force: true }),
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
        const nodes = loadedNodes(type);
        let p = dest.id;
        for (let guard = 0; p && guard < 100; guard++) {
          if (ids.has(p)) {
            app.toast(__('An item cannot be moved under itself or its descendants.', 'wp-evo-manager'), 'error');
            return false;
          }
          p = nodes.has(p) ? nodes.get(p).parent : 0;
        }
        // 移動先を選んでいる間に選択から外れたもの（右クリックメニューでゴミ箱へ移したものなど）は移さない
        const targets = items.filter((i) => selRef.current.has(i.id));
        if (!targets.length) return true;
        (async () => {
          setBulkBusy(true);
          const n = await moveManyWithUndo(app, targets, dest, {
            onMoved: (moved, affectedIds = []) => {
              // 移動先を開いて、移したものが見えるようにする
              if (dest.id) {
                setExpand(keyOf(type, dest.id), true);
                load(type, dest.id);
              }
              reloadEditing(moved, { fields: ['parent', 'menu_order'] });
              // 移していないが並び順が変わった兄弟ページ（編集中なら並び順だけを取り込む。親は変わっていない）
              const movedIds = new Set(moved.map((i) => i.id));
              const siblings = affectedIds.filter((id) => !movedIds.has(id)).map((id) => ({ id }));
              if (siblings.length) reloadEditing(siblings, { fields: ['menu_order'] });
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
    // 見出し（固定ページ・ブログなど）のメニューは node が空なので、投稿の REST パスは作らない
    // （作ると例外になり、見出しのメニューの操作がすべて動かなかった）
    const path = node.type ? `${typePath(node.type)}/${node.id}` : '';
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
          refreshParents(node.type, [node.parent]);
          return app.navigate(href(`resource/${r.id}`));
        }
        case 'publish':
        case 'unpublish':
          await api({ path, method: 'POST', data: { status: kind === 'publish' ? 'publish' : 'draft' } });
          app.toast(kind === 'publish' ? __('Published.', 'wp-evo-manager') : __('Unpublished (changed to draft).', 'wp-evo-manager'), 'success');
          return refreshParents(node.type, [node.parent]);
        case 'trash':
          // 編集中のコンテンツなら、ゴミ箱にある状態・戻した状態で読み込み直す（古い状態のまま保存されないように）
          return trashWithUndo(app, node, { extraMessage: __('Child pages will be kept as they are.', 'wp-evo-manager'), onTrashed: reloadIfEditing(node), onRestored: reloadIfEditing(node) });
        case 'untrash':
          return restore(app, node, { onRestored: reloadIfEditing(node) });
        case 'delete':
          // 編集中のコンテンツなら一覧へ移る
          return deletePermanently(app, node, {
            onDeleted: () => currentRef.current && currentRef.current.id === node.id && app.navigate(href(`list/${node.type}`), { force: true }),
          });
        case 'front':
          await api({ path: '/wpem/v1/settings', method: 'POST', data: { show_on_front: 'page', page_on_front: node.id } });
          boot.site.frontPage = node.id;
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
        case 'root-refresh':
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
          const r = await api({ path: '/wpem/v1/tree/empty-trash', method: 'POST', data: { post_type: t.name } });
          /* translators: %d: number of items */
          app.toast(sprintf(_n('%d item was deleted.', '%d items were deleted.', r.deleted, 'wp-evo-manager'), r.deleted), 'success');
          return reloadAll(t.name);
        }
        default:
          return undefined;
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      return undefined;
    }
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
    const c = cache[keyOf(t.name, 0)];
    return [
      { header: t.label },
      { id: 'root-new', label: __('Create new', 'wp-evo-manager'), icon: 'plus-alt2', disabled: !t.caps.create },
      ...(t.link ? [{ id: 'root-new-link', label: __('New link', 'wp-evo-manager'), icon: 'admin-links', disabled: !t.caps.create }] : []),
      { id: 'root-list', label: __('Show list', 'wp-evo-manager'), icon: 'list-view' },
      { id: 'root-refresh', label: __('Reload', 'wp-evo-manager'), icon: 'update' },
      { sep: true },
      {
        id: 'root-empty-trash',
        /* translators: %s: number of items in the trash */
        label: c && c.trashed ? sprintf(__('Empty trash (%s)', 'wp-evo-manager'), c.trashed) : __('Empty trash', 'wp-evo-manager'),
        icon: 'trash',
        danger: true,
        disabled: !t.caps.delete || !(c && c.trashed),
      },
    ];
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
    try {
      // 「元に戻す」の戻し先はサーバーが返す（表示の並び順ではなく保存されている順序で求め、元の親も確かめる）
      const moved = await api({ path: '/wpem/v1/tree/move', method: 'POST', data: { id: src.id, target: d.id, position: d.pos } });
      const back = moved.undo;
      if (d.pos === 'inside' && d.id) {
        // 子にした場合は移動先を展開して子を読み込む
        setExpand(keyOf(src.type, d.id), true);
        load(src.type, d.id);
      }
      // 移動元・移動先の親と、子の数が変わる祖父母を再読み込み
      const parents = [src.parent, newParent];
      const findParentOf = (id) => {
        for (const k of Object.keys(cacheRef.current)) {
          const n = cacheRef.current[k].nodes.find((x) => x.id === id);
          if (n) return n.parent;
        }
        return null;
      };
      [src.parent, newParent].forEach((p) => {
        if (p) {
          const gp = findParentOf(p);
          if (gp !== null) parents.push(gp);
        }
      });
      refreshParents(src.type, parents);
      /* translators: %s: content title */
      app.toast(sprintf(__('“%s” was moved.', 'wp-evo-manager'), src.title), 'success', {
        action: {
          label: __('Undo', 'wp-evo-manager'),
          onClick: async () => {
            try {
              await api({ path: '/wpem/v1/tree/move', method: 'POST', data: { id: src.id, ...back } });
              refreshParents(src.type, parents);
              app.toast(__('The move was undone.', 'wp-evo-manager'), 'info');
            } catch (e2) {
              app.toast(errorMessage(e2), 'error');
            }
          },
        },
      });
    } catch (err) {
      app.toast(errorMessage(err), 'error');
    }
  };

  // ---- 描画 ----
  const renderNodes = (t, parent, depth) => {
    const c = cache[keyOf(t.name, parent)];
    if (!c || (c.loading && !c.loaded)) return <li className="wpem-tree__loading" style={{ '--depth': depth }}>{__('Loading…', 'wp-evo-manager')}</li>;
    if (c.error) return <li className="wpem-tree__error" style={{ '--depth': depth }}>{c.error}</li>;
    if (!c.nodes.length) return <li className="wpem-tree__empty" style={{ '--depth': depth }}>{__('(None)', 'wp-evo-manager')}</li>;
    return (
      <>
        {c.nodes.map((node) => renderNode(t, node, depth))}
        {c.more > 0 && (
          <li className="wpem-tree__more-row" style={{ '--depth': depth }}>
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

  const renderNode = (t, node, depth) => {
    const key = keyOf(t.name, node.id);
    const isOpen = expanded.has(key);
    const hasChildren = t.hierarchical && node.children > 0;
    const dropCls = drop && drop.id === node.id && drop.type === node.type ? `is-drop-${drop.pos}` : '';
    const draggable = t.hierarchical && node.can_edit && !app.pick;
    const checked = sel.has(node.id);
    // aria-selected は複数選択の状態。右ペインで開いているもの（is-selected）は aria-current で伝える
    return (
      <li key={node.id} role="treeitem" aria-expanded={hasChildren ? isOpen : undefined} aria-selected={node.status === 'trash' ? undefined : checked} aria-current={selectedId === node.id ? 'page' : undefined}>
        <div
          className={`wpem-node is-${node.status} ${selectedId === node.id ? 'is-selected' : ''} ${checked ? 'is-checked' : ''} ${dropCls} ${dragRef.current && dragRef.current.id === node.id ? 'is-dragging' : ''}`}
          style={{ '--depth': depth }}
          data-node-id={node.id}
          title={nodeTooltip(node)}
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
            <button type="button" className="wpem-node__toggle" onClick={() => toggle(t.name, node.id)} aria-label={isOpen ? __('Collapse', 'wp-evo-manager') : __('Expand', 'wp-evo-manager')}>
              <Icon name="arrow-right" className={`wpem-node__arrow ${isOpen ? 'is-open' : ''}`} />
            </button>
          ) : (
            <span className="wpem-node__toggle is-leaf" />
          )}
          <button
            type="button"
            className="wpem-node__label"
            // Shift+クリックで画面の文字が範囲選択されないようにする
            onMouseDown={(e) => e.shiftKey && e.preventDefault()}
            onClick={(e) => onNodeClick(e, node)}
            onDoubleClick={() => hasChildren && toggle(t.name, node.id)}
          >
            <Icon name={nodeIcon(node, isOpen)} className="wpem-node__icon" />
            <span className="wpem-node__title">{node.title || __('(no title)', 'wp-evo-manager')}</span>
            <span className="wpem-node__id">({node.id})</span>
            {node.status === 'draft' && <Icon name="edit" className="wpem-node__flag" title={__('Draft', 'wp-evo-manager')} />}
            {node.status === 'pending' && <Icon name="flag" className="wpem-node__flag" title={__('Pending review', 'wp-evo-manager')} />}
            {node.status === 'future' && <Icon name="clock" className="wpem-node__flag" title={__('Scheduled', 'wp-evo-manager')} />}
            {node.status === 'private' && <Icon name="hidden" className="wpem-node__flag" title={__('Private', 'wp-evo-manager')} />}
            {node.password && <Icon name="lock" className="wpem-node__flag" title={__('Password protected', 'wp-evo-manager')} />}
            {node.sticky && <Icon name="sticky" className="wpem-node__flag" title={__('Sticky', 'wp-evo-manager')} />}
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
      <li key={t.name} role="treeitem" aria-expanded={isOpen} className="wpem-tree__root">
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
            setMenu({ x: e.clientX, y: e.clientY, items: rootMenuItems(t), onSelect: (id) => action(id, {}, t) });
          }}
        >
          <button type="button" className="wpem-node__toggle" onClick={() => toggle(t.name, 0)} aria-label={isOpen ? __('Collapse', 'wp-evo-manager') : __('Expand', 'wp-evo-manager')}>
            <Icon name="arrow-right" className={`wpem-node__arrow ${isOpen ? 'is-open' : ''}`} />
          </button>
          <button type="button" className="wpem-node__label" onClick={() => openRoot(t)}>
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
        <button type="button" className="wpem-tree-btn" title={__('Reload tree', 'wp-evo-manager')} onClick={() => reloadAll()}>
          <Icon name="update" />
        </button>
        <button type="button" className={`wpem-tree-btn ${showTrash ? 'is-active' : ''}`} aria-pressed={showTrash} title={__('Show items in the trash', 'wp-evo-manager')} onClick={() => setShowTrash((v) => !v)}>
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
      <div className="wpem-tree-search">
        <Icon name="search" />
        <input type="search" placeholder={__('Search by title or ID', 'wp-evo-manager')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={__('Search content', 'wp-evo-manager')} />
      </div>
      {(sel.size > 0 || selMode) && (
        <div className="wpem-tree-bulk" role="toolbar" aria-label={__('Bulk actions', 'wp-evo-manager')}>
          <div className="wpem-tree-bulk__head">
            <span className="wpem-tree-bulk__count" role="status">
              {sprintf(/* translators: %d: number of selected items */ _n('%d item selected', '%d items selected', sel.size, 'wp-evo-manager'), sel.size)}
            </span>
            <button type="button" className="wpem-link-btn" onClick={clearSelection}>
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
      {results ? (
        <ul className="wpem-tree wpem-tree--results" role="tree" aria-label={__('Search results', 'wp-evo-manager')}>
          {results.length === 0 && <li className="wpem-tree__empty">{__('No matches', 'wp-evo-manager')}</li>}
          {results.map((node) => {
            const t = types.find((x) => x.name === node.type);
            return (
              <li key={node.id}>
                <div className={`wpem-node is-${node.status} ${selectedId === node.id ? 'is-selected' : ''}`} style={{ '--depth': 0 }} title={nodeTooltip(node)}>
                  <span className="wpem-node__toggle is-leaf" />
                  <button type="button" className="wpem-node__label" onClick={() => open(node)}>
                    <Icon name={t ? t.icon : 'media-default'} className="wpem-node__icon" />
                    <span className="wpem-node__title">{node.title || __('(no title)', 'wp-evo-manager')}</span>
                    <span className="wpem-node__id">({node.id})</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className={`wpem-tree ${app.pick ? 'is-picking' : ''} ${selMode ? 'is-selecting' : ''}`} role="tree" aria-multiselectable={app.pick ? undefined : 'true'} aria-label={__('Content tree', 'wp-evo-manager')}>
          {types.map(renderRoot)}
        </ul>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
