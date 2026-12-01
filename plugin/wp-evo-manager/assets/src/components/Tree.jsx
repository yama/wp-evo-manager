/**
 * リソースツリー。
 *
 * - 固定ページ・階層型カスタム投稿タイプ: 実際の親子関係をツリーで表示（子は展開時に遅延読み込み）
 * - 投稿（「ブログ」）・非階層型カスタム投稿タイプ: 仮想ノード。クリックで一覧、展開で新しい順に表示
 * - ドラッグ＆ドロップ: ノードの上部 1/4 = 前へ、下部 1/4 = 後へ、中央 = 子として末尾へ
 * - 右クリック: コンテキストメニュー（MODX の DocumentMenu の項目構成にならう）
 * - 状態の色分けは MODX の tree.css（unpublishedNode / deletedNode など）にならう
 */
import { api, boot, qs, typePath, errorMessage, STATUS_LABELS } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Icon } from './ui';
import ContextMenu from './ContextMenu';

const { useState, useEffect, useRef, useCallback } = window.wp.element;

const EXPANDED_KEY = 'wpem.tree.expanded';

const keyOf = (type, parent) => `${type}:${parent}`;

function loadExpanded() {
  try {
    const v = JSON.parse(window.localStorage.getItem(EXPANDED_KEY) || 'null');
    if (Array.isArray(v)) return new Set(v);
  } catch (e) {
    /* noop */
  }
  return new Set(['page:0']);
}
function saveExpanded(set) {
  try {
    window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...set]));
  } catch (e) {
    /* noop */
  }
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
    `スラッグ: ${node.slug || '（未設定）'}`,
    `状態: ${STATUS_LABELS[node.status] || node.status}`,
    node.menu_order !== undefined ? `並び順: ${node.menu_order}` : '',
    node.password ? 'パスワード保護あり' : '',
    node.is_front ? 'フロントページ' : '',
    node.is_posts ? '投稿ページ' : '',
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
   * more: true で続きを追加読み込み、include: 指定 ID を必ず含める（編集中のリソースを表示するため）。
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
          // 指定がなければ、編集中のリソースがこの階層にあれば含めてもらう（サーバーが階層を確認する）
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
        app.toast('同じ種類のコンテンツを選んでください。', 'error');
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
        app.pick.onPick({ id: 0, title: '（ルート）', type: t.name });
        app.cancelPick();
      }
      return;
    }
    app.navigate(href(`list/${t.name}`));
  };

  const refreshParents = (type, parents) => app.refreshTree({ type, parents: [...new Set(parents)] });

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
              ...(r.failed || []).map((f) => `「${f.title}」（${f.message}）`),
              ...(r.skipped || []).map((title) => `「${title}」（編集する権限がない）`),
              // 閲覧できない子ページはタイトルを出さない
              ...(r.skipped_hidden ? [`閲覧できない子ページ ${r.skipped_hidden} 件`] : []),
            ];
            app.toast(`「${node.title}」を複製しましたが、次の子ページは複製できませんでした: ${lost.join('、')}`, 'error');
          } else {
            app.toast(`「${node.title}」を複製しました（下書き）。`, 'success');
          }
          refreshParents(node.type, [node.parent]);
          return app.navigate(href(`resource/${r.id}`));
        }
        case 'publish':
        case 'unpublish':
          await api({ path, method: 'POST', data: { status: kind === 'publish' ? 'publish' : 'draft' } });
          app.toast(kind === 'publish' ? '公開しました。' : '非公開（下書き）にしました。', 'success');
          return refreshParents(node.type, [node.parent]);
        case 'trash': {
          // 編集中のページで未保存の変更があれば、それも破棄されることを伝える（ゴミ箱の状態で読み込み直すため）
          const editingDirty = currentRef.current && currentRef.current.id === node.id && app.isDirty();
          const message = `「${node.title || '(無題)'}」をゴミ箱へ移動しますか？子ページはそのまま残ります。${editingDirty ? '編集中の保存されていない変更は破棄されます。' : ''}`;
          if (!(await app.confirm({ title: 'ゴミ箱へ移動', message, okLabel: 'ゴミ箱へ移動', danger: true }))) return undefined;
        }
          await api({ path, method: 'DELETE' });
          app.toast(`「${node.title || '(無題)'}」をゴミ箱へ移動しました。`, 'success', {
            action: {
              label: '元に戻す',
              onClick: async () => {
                try {
                  await api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: node.id } });
                  refreshParents(node.type, [node.parent]);
                  if (currentRef.current && currentRef.current.id === node.id) app.navigate(href(`resource/${node.id}`), { force: true });
                  app.toast('ゴミ箱から戻しました。', 'info');
                } catch (e2) {
                  app.toast(errorMessage(e2), 'error');
                }
              },
            },
          });
          // 編集中のリソースなら、ゴミ箱にある状態で読み込み直す（古い状態のまま保存されないように）
          if (currentRef.current && currentRef.current.id === node.id) app.navigate(href(`resource/${node.id}`), { force: true });
          return refreshParents(node.type, [node.parent]);
        case 'untrash':
          await api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: node.id } });
          app.toast('復元しました。', 'success');
          if (currentRef.current && currentRef.current.id === node.id) app.navigate(href(`resource/${node.id}`), { force: true });
          return refreshParents(node.type, [node.parent]);
        case 'delete':
          if (!(await app.confirm({ title: '完全に削除', message: `「${node.title || '(無題)'}」を完全に削除します。この操作は取り消せません。`, okLabel: '完全に削除', danger: true }))) return undefined;
          await api({ path: qs(path, { force: true }), method: 'DELETE' });
          app.toast('完全に削除しました。', 'success');
          // 編集中のリソースなら一覧へ移る
          if (currentRef.current && currentRef.current.id === node.id) app.navigate(href(`list/${node.type}`), { force: true });
          return refreshParents(node.type, [node.parent]);
        case 'front':
          await api({ path: '/wpem/v1/settings', method: 'POST', data: { show_on_front: 'page', page_on_front: node.id } });
          boot.site.frontPage = node.id;
          app.toast('フロントページに設定しました。', 'success');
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
          if (!(await app.confirm({ title: 'ゴミ箱を空にする', message: `${t.label} のゴミ箱の中身をすべて完全に削除します。この操作は取り消せません。`, okLabel: '空にする', danger: true }))) return undefined;
          const r = await api({ path: '/wpem/v1/tree/empty-trash', method: 'POST', data: { post_type: t.name } });
          app.toast(`${r.deleted} 件を削除しました。`, 'success');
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
    const items = [{ header: `${node.title || '(無題)'} (${node.id})` }];
    if (!trashed) {
      items.push({ id: 'edit', label: '編集', icon: 'edit', disabled: !node.can_edit });
      if (t.hierarchical) {
        items.push({ id: 'children', label: '子ページの一覧', icon: 'list-view' });
        items.push({ id: 'create', label: 'ここに子ページを作成', icon: 'plus-alt2', disabled: !t.caps.create });
      }
      items.push({ id: 'duplicate', label: '複製', icon: 'admin-page', disabled: !t.caps.create || !node.can_edit });
      if (t.hierarchical && node.children > 0) items.push({ id: 'duplicate-tree', label: '子ページも含めて複製', icon: 'admin-page', disabled: !t.caps.create || !node.can_edit });
      items.push({ sep: true });
      if (node.status === 'publish' || node.status === 'future' || node.status === 'private') {
        items.push({ id: 'unpublish', label: '公開を取り消す（下書きへ）', icon: 'hidden', disabled: !node.can_edit });
      } else {
        items.push({ id: 'publish', label: '公開する', icon: 'visibility', disabled: !node.can_edit || !node.can_publish });
      }
      items.push({ id: 'trash', label: 'ゴミ箱へ移動', icon: 'trash', danger: true, disabled: !node.can_delete });
      items.push({ sep: true });
      items.push({ id: 'view', label: 'サイトで表示', icon: 'external' });
      if (node.type === 'page' && boot.user.caps.manage_options && !node.is_front && node.status === 'publish') {
        items.push({ id: 'front', label: 'フロントページに設定', icon: 'admin-home' });
      }
      if (t.hierarchical) items.push({ id: 'refresh', label: '子を再読み込み', icon: 'update' });
    } else {
      items.push({ id: 'untrash', label: 'ゴミ箱から復元', icon: 'undo', disabled: !node.can_delete });
      items.push({ id: 'delete', label: '完全に削除', icon: 'dismiss', danger: true, disabled: !node.can_delete });
    }
    return items;
  };

  const rootMenuItems = (t) => {
    const c = cache[keyOf(t.name, 0)];
    return [
      { header: t.label },
      { id: 'root-new', label: `新規作成`, icon: 'plus-alt2', disabled: !t.caps.create },
      { id: 'root-list', label: '一覧を表示', icon: 'list-view' },
      { id: 'root-refresh', label: '再読み込み', icon: 'update' },
      { sep: true },
      { id: 'root-empty-trash', label: `ゴミ箱を空にする${c && c.trashed ? `（${c.trashed}）` : ''}`, icon: 'trash', danger: true, disabled: !t.caps.delete || !(c && c.trashed) },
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
      app.toast(`「${src.title}」を移動しました。`, 'success', {
        action: {
          label: '元に戻す',
          onClick: async () => {
            try {
              await api({ path: '/wpem/v1/tree/move', method: 'POST', data: { id: src.id, ...back } });
              refreshParents(src.type, parents);
              app.toast('移動を取り消しました。', 'info');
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
    if (!c || (c.loading && !c.loaded)) return <li className="wpem-tree__loading" style={{ '--depth': depth }}>読み込み中…</li>;
    if (c.error) return <li className="wpem-tree__error" style={{ '--depth': depth }}>{c.error}</li>;
    if (!c.nodes.length) return <li className="wpem-tree__empty" style={{ '--depth': depth }}>（なし）</li>;
    return (
      <>
        {c.nodes.map((node) => renderNode(t, node, depth))}
        {c.more > 0 && (
          <li className="wpem-tree__more-row" style={{ '--depth': depth }}>
            <button type="button" className="wpem-tree__more" disabled={c.loading} onClick={() => load(t.name, parent, { more: true })}>
              {t.hierarchical ? `残り ${c.more} 件を表示` : `さらに表示（残り ${c.more} 件）`}
            </button>
            <a className="wpem-tree__list-link" href={href(`list/${t.name}`, t.hierarchical && parent ? { parent } : undefined)}>
              一覧で見る（全 {c.total} 件）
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
            <button type="button" className="wpem-node__toggle" onClick={() => toggle(t.name, node.id)} aria-label={isOpen ? '折りたたむ' : '展開する'}>
              <Icon name="arrow-right" className={`wpem-node__arrow ${isOpen ? 'is-open' : ''}`} />
            </button>
          ) : (
            <span className="wpem-node__toggle is-leaf" />
          )}
          <button type="button" className="wpem-node__label" onClick={() => open(node)} onDoubleClick={() => hasChildren && toggle(t.name, node.id)}>
            <Icon name={nodeIcon(node, isOpen)} className="wpem-node__icon" />
            <span className="wpem-node__title">{node.title || '(無題)'}</span>
            <span className="wpem-node__id">({node.id})</span>
            {node.status === 'draft' && <Icon name="edit" className="wpem-node__flag" title="下書き" />}
            {node.status === 'pending' && <Icon name="flag" className="wpem-node__flag" title="レビュー待ち" />}
            {node.status === 'future' && <Icon name="clock" className="wpem-node__flag" title="予約" />}
            {node.status === 'private' && <Icon name="hidden" className="wpem-node__flag" title="非公開" />}
            {node.password && <Icon name="lock" className="wpem-node__flag" title="パスワード保護" />}
            {node.sticky && <Icon name="sticky" className="wpem-node__flag" title="先頭に固定" />}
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
          title={t.hierarchical ? `${t.label}（ドロップでルート直下へ移動）` : `${t.label}（クリックで一覧を表示）`}
          onDragOver={(e) => onRootDragOver(e, t)}
          onDragLeave={() => drop && drop.id === 0 && setDrop(null)}
          onDrop={(e) => doDrop(e, { id: 0, parent: 0 })}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, items: rootMenuItems(t), onSelect: (id) => action(id, {}, t) });
          }}
        >
          <button type="button" className="wpem-node__toggle" onClick={() => toggle(t.name, 0)} aria-label={isOpen ? '折りたたむ' : '展開する'}>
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

  return (
    <div className="wpem-tree-wrap">
      <div className="wpem-tree-toolbar" role="toolbar" aria-label="ツリーの操作">
        {pageType && (
          <button
            type="button"
            className="wpem-tree-btn"
            title={`${pageType.singular || pageType.label}を新規作成`}
            aria-label={`${pageType.singular || pageType.label}を新規作成`}
            onClick={() => app.navigate(href(`new/${pageType.name}`))}
          >
            <Icon name="plus-alt2" />
          </button>
        )}
        <button type="button" className="wpem-tree-btn" title="ツリーを再読み込み" onClick={() => reloadAll()}>
          <Icon name="update" />
        </button>
        <button type="button" className={`wpem-tree-btn ${showTrash ? 'is-active' : ''}`} aria-pressed={showTrash} title="ゴミ箱の中身を表示" onClick={() => setShowTrash((v) => !v)}>
          <Icon name="trash" />
        </button>
        <select className="wpem-tree-sort" value={orderby} onChange={(e) => setOrderby(e.target.value)} title="並び順" aria-label="並び順">
          <option value="menu_order">並び順</option>
          <option value="title">タイトル</option>
          <option value="date">公開日</option>
          <option value="modified">更新日</option>
          <option value="id">ID</option>
        </select>
      </div>
      <div className="wpem-tree-search">
        <Icon name="search" />
        <input type="search" placeholder="タイトル・ID で検索" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="コンテンツを検索" />
      </div>
      {app.pick && (
        <div className="wpem-tree-pick">
          <Icon name="location" />
          <span>{app.pick.label || 'ツリーで項目をクリックして選択してください'}</span>
          <button type="button" className="wpem-link-btn" onClick={() => app.cancelPick()}>
            取消
          </button>
        </div>
      )}
      {results ? (
        <ul className="wpem-tree wpem-tree--results" role="tree" aria-label="検索結果">
          {results.length === 0 && <li className="wpem-tree__empty">該当なし</li>}
          {results.map((node) => {
            const t = types.find((x) => x.name === node.type);
            return (
              <li key={node.id}>
                <div className={`wpem-node is-${node.status} ${selectedId === node.id ? 'is-selected' : ''}`} style={{ '--depth': 0 }} title={nodeTooltip(node)}>
                  <span className="wpem-node__toggle is-leaf" />
                  <button type="button" className="wpem-node__label" onClick={() => open(node)}>
                    <Icon name={t ? t.icon : 'media-default'} className="wpem-node__icon" />
                    <span className="wpem-node__title">{node.title || '(無題)'}</span>
                    <span className="wpem-node__id">({node.id})</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className={`wpem-tree ${app.pick ? 'is-picking' : ''}`} role="tree" aria-label="コンテンツツリー">
          {types.map(renderRoot)}
        </ul>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
