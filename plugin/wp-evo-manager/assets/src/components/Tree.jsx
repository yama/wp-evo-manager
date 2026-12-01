/**
 * コンテンツツリー。
 *
 * - 固定ページ・階層型カスタム投稿タイプ: 実際の親子関係をツリーで表示（子は展開時に遅延読み込み）
 * - 投稿（「ブログ」）・非階層型カスタム投稿タイプ: 仮想ノード。クリックで一覧、展開で新しい順に表示
 * - ドラッグ＆ドロップ: ノードの上部 1/4 = 前へ、下部 1/4 = 後へ、中央 = 子として末尾へ
 * - 右クリック: コンテキストメニュー（MODX の DocumentMenu の項目構成にならう）
 * - 状態の色分けは MODX の tree.css（unpublishedNode / deletedNode など）にならう
 */
import { api, boot, qs, typePath, errorMessage, STATUS_LABELS } from '../lib/api';
import { storageGetJSON, storageSetJSON } from '../lib/storage';
import { useApp, href } from '../lib/app-context';
import { Icon } from './ui';
import ContextMenu from './ContextMenu';
import { trashWithUndo, restore, deletePermanently } from '../lib/resource-actions';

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
  const dragRef = useRef(null);
  const cacheRef = useRef(cache);
  const reqRef = useRef({}); // 枝ごとの最新の要求の番号（load を参照）
  cacheRef.current = cache;
  const optsRef = useRef({ showTrash, orderby });
  optsRef.current = { showTrash, orderby };

  const selectedId = app.current && app.current.id;
  const currentRef = useRef(app.current);
  currentRef.current = app.current;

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
      app.pick.onPick(node);
      app.cancelPick();
      return;
    }
    app.navigate(href(`resource/${node.id}`));
  };

  const openRoot = (t) => {
    if (app.pick) {
      if (app.pick.type === t.name && t.hierarchical) {
        app.pick.onPick({ id: 0, title: __('(Root)', 'wp-evo-manager'), type: t.name });
        app.cancelPick();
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
        // ルート（投稿タイプ）用
        case 'root-new':
          return app.navigate(href(`new/${t.name}`));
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
      if (t.hierarchical) {
        items.push({ id: 'children', label: __('List child pages', 'wp-evo-manager'), icon: 'list-view' });
        items.push({ id: 'create', label: __('Create a child page here', 'wp-evo-manager'), icon: 'plus-alt2', disabled: !t.caps.create });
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
    return (
      <li key={node.id} role="treeitem" aria-expanded={hasChildren ? isOpen : undefined} aria-selected={selectedId === node.id}>
        <div
          className={`wpem-node is-${node.status} ${selectedId === node.id ? 'is-selected' : ''} ${dropCls} ${dragRef.current && dragRef.current.id === node.id ? 'is-dragging' : ''}`}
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
          <button type="button" className="wpem-node__label" onClick={() => open(node)} onDoubleClick={() => hasChildren && toggle(t.name, node.id)}>
            <Icon name={nodeIcon(node, isOpen)} className="wpem-node__icon" />
            <span className="wpem-node__title">{node.title || __('(no title)', 'wp-evo-manager')}</span>
            <span className="wpem-node__id">({node.id})</span>
            {node.status === 'draft' && <Icon name="edit" className="wpem-node__flag" title={__('Draft', 'wp-evo-manager')} />}
            {node.status === 'pending' && <Icon name="flag" className="wpem-node__flag" title={__('Pending review', 'wp-evo-manager')} />}
            {node.status === 'future' && <Icon name="clock" className="wpem-node__flag" title={__('Scheduled', 'wp-evo-manager')} />}
            {node.status === 'private' && <Icon name="hidden" className="wpem-node__flag" title={__('Private', 'wp-evo-manager')} />}
            {node.password && <Icon name="lock" className="wpem-node__flag" title={__('Password protected', 'wp-evo-manager')} />}
            {node.sticky && <Icon name="sticky" className="wpem-node__flag" title={__('Sticky', 'wp-evo-manager')} />}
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
        <ul className={`wpem-tree ${app.pick ? 'is-picking' : ''}`} role="tree" aria-label={__('Content tree', 'wp-evo-manager')}>
          {types.map(renderRoot)}
        </ul>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
