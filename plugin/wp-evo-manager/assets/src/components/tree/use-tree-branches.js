/**
 * ツリーの枝の読み込みと開閉（components/Tree.jsx のツリーの中身）。ほかのツリーのフック（選択・ドラッグ＆ドロップ・キーボード操作）が頼る土台。
 *
 * - 読み込み: 子は枝を開いたときに読み込む（サーバーは一度に返す量を絞っている。class-rest-tree.php の children）。
 *   読み込み済みの枝は cache（'種類:親のID' → 枝）に持ち、表示の切り替え（ゴミ箱を表示・並び順）で読み込み直す
 * - 開閉: 開いている枝のキーをブラウザに保存する。「自動開閉」がオン（既定）なら、枝を開くとその祖先以外の枝を閉じる
 * - 右ペインからの要求（app.treeBus）: 再読み込み（refresh）・該当ノードの表示（reveal）。フォーカスの要求も同じ購読で受け、Tree.jsx へ渡す
 * cache・開いている枝の計算は lib/tree-branches.js の、状態を持たない関数。枝をたどる関数は lib/tree-cache.js。
 */
import { api, qs, errorMessage } from '../../lib/api';
import { storageGet, storageSet, storageGetJSON, storageSetJSON } from '../../lib/storage';
import { keyOf } from '../../lib/tree-cache';
import { parseBranchKey, branchLoading, branchLoaded, branchFailed, withTrashCount, withBranch, openedBranches, ancestorKeys, revealSteps } from '../../lib/tree-branches';

const { useState, useEffect, useRef, useCallback } = window.wp.element;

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

/**
 * @param {object} deps
 * @param {object} deps.app useApp() の値（treeBus の購読と、編集中のコンテンツ current を使う）
 * @param {object[]} deps.types 投稿タイプの一覧（boot.postTypes）
 * @param {() => void} deps.onRefresh 再読み込みの要求（treeBus の refresh）が来たときに、読み込み直しの前に呼ぶ（公開側の一覧の URL の取り直し）
 * @param {() => void} deps.onFocusTree ツリーへフォーカスを移す要求（treeBus の focus-tree）
 * @param {() => void} deps.onFocusSearch 検索欄へフォーカスを移す要求（treeBus の focus-search）
 *   3 つのコールバックは、最初の描画のときのものを使い続ける（treeBus の購読は 1 度だけ）。ref と、変わらない関数だけに頼ること
 * @returns {{
 *   cache: object,
 *   cacheRef: {current: object},
 *   expanded: Set<string>,
 *   load: (type: string, parent: number, opts?: {more?: boolean, include?: number}) => Promise<object[]>,
 *   reloadAll: (onlyType?: string) => void,
 *   setExpand: (key: string, on: boolean) => void,
 *   toggle: (type: string, id: number) => void,
 *   showTrash: boolean,
 *   setShowTrash: Function,
 *   orderby: string,
 *   setOrderby: Function,
 *   trashCounts: object,
 *   autoCollapse: boolean,
 *   toggleAutoCollapse: () => void,
 * }}
 *   cache              … 読み込み済みの枝（形は lib/tree-branches.js の先頭）
 *   cacheRef           … 同じものの ref（古い描画の関数・非同期の処理のあとから最新の枝を見るのに使う）
 *   expanded           … 開いている枝のキー
 *   load               … 枝を読み込む。more: 続きを足す、include: その ID を必ず含める。届いたノードを返す（失敗したら []）。変わらない関数
 *   reloadAll          … 読み込み済みの枝をすべて（onlyType があればその種類だけ）読み込み直す。変わらない関数
 *   setExpand          … 枝を 1 つ開く・閉じる（ほかの枝はそのまま。読み込みはしない）
 *   toggle             … 枝の開閉を切り替える（開くときは、自動開閉に従ってほかの枝を閉じ、読み込んでいなければ読み込む）
 *   showTrash・setShowTrash … ゴミ箱のものも表示するか（変えると、読み込み済みの枝を読み込み直す）
 *   orderby・setOrderby     … 並び順（同上）
 *   trashCounts        … 種類ごとのゴミ箱の件数（子の取得の応答の trashed。最後に届いたもの）
 *   autoCollapse・toggleAutoCollapse … 「自動開閉」と、その切り替え（ブラウザに保存する）
 */
export function useTreeBranches({ app, types, onRefresh, onFocusTree, onFocusSearch }) {
  const [cache, setCache] = useState({});
  const [expanded, setExpanded] = useState(loadExpanded);
  const [showTrash, setShowTrash] = useState(false);
  const [trashCounts, setTrashCounts] = useState({});
  const [orderby, setOrderby] = useState('menu_order');
  // load は変わらない関数（useCallback）なので、最新の値は ref から読む。この 5 つはひとまとまり
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const reqRef = useRef({}); // 枝ごとの最新の要求の番号（load を参照）
  // ゴミ箱の件数の要求の番号（種類ごと）。issued: 最後に送った要求、applied: 件数を反映した要求。
  // どの枝の応答も件数を返すので、枝をまたいで、反映済みより古い要求の応答では件数を上書きしない
  const trashSeqRef = useRef({ issued: {}, applied: {} });
  const optsRef = useRef({ showTrash, orderby });
  optsRef.current = { showTrash, orderby };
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
    const trashSeq = (trashSeqRef.current.issued[type] || 0) + 1;
    trashSeqRef.current.issued[type] = trashSeq;
    const prev = cacheRef.current[key];
    const offset = more && prev ? prev.nextOffset || 0 : 0;
    setCache((c) => branchLoading(c, key));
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
        setTrashCounts((m) => withTrashCount(m, type, r.trashed));
      }
      if (!latest()) return r.nodes;
      setCache((c) => branchLoaded(c, key, r, more));
      return r.nodes;
    } catch (e) {
      if (latest()) setCache((c) => branchFailed(c, key, errorMessage(e)));
      return [];
    }
  }, []);

  // 初回: 展開状態のノードを読み込む
  useEffect(() => {
    expanded.forEach((k) => {
      const { type, parent } = parseBranchKey(k);
      if (types.find((t) => t.name === type)) load(type, parent);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 初回に 1 度だけ読み込む（開閉のたびに読み直さない）
  }, []);

  // 表示オプション変更時は読み込み済みをすべて再取得
  const reloadAll = useCallback(
    (onlyType) => {
      Object.keys(cacheRef.current).forEach((k) => {
        const { type, parent } = parseBranchKey(k);
        if (!onlyType || onlyType === type) load(type, parent);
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
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 表示の切り替え（showTrash・orderby）のときだけ読み直す。load・reloadAll は変わらない関数（useCallback）
  }, [showTrash, orderby]);

  const setExpand = (key, on) => {
    setExpanded((s) => {
      const n = withBranch(s, key, on);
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

  /** 枝を開く。自動開閉がオンなら、開く枝（keys）だけを残してほかに開いていた枝を閉じる。オフなら、今の展開に足す */
  const openBranches = (keys) => {
    setExpanded((s) => {
      const n = openedBranches(s, keys, autoCollapseRef.current);
      saveExpanded(n);
      return n;
    });
  };

  const toggle = (type, id) => {
    const key = keyOf(type, id);
    const on = !expanded.has(key);
    if (on) {
      // 自動開閉がオン（既定）なら開きっぱなしにしない（MODX 1.3 にならう）: 別のノードを開いたら、その祖先以外で開いていた枝は閉じる。
      // オフなら、開いている枝はそのまま
      openBranches([...ancestorKeys(cacheRef.current, type, id), key]);
    } else {
      setExpand(key, false);
    }
    if (on && !cache[key]) load(type, id);
  };

  // 右ペインからの要求（再読み込み・該当ノードの表示・フォーカスの移動）。購読は 1 つ（要求を受ける順を、ほかの購読との間で変えない）
  useEffect(
    () =>
      app.treeBus.on(async (ev) => {
        if (ev.kind === 'refresh') {
          // 投稿ページの変更（公開・スラッグ）や表示の設定は、固定ページの再読み込みと一緒に知らされる
          onRefresh();
          if (!ev.type) return reloadAll();
          if (!ev.parents) return reloadAll(ev.type);
          ev.parents.forEach((p) => {
            const key = keyOf(ev.type, p);
            if (cacheRef.current[key] || p === 0) load(ev.type, p);
          });
        }
        // キーボードのショートカット（index.jsx がツリーを見える状態にしてから知らせる）
        if (ev.kind === 'focus-tree') onFocusTree();
        if (ev.kind === 'focus-search') onFocusSearch();
        if (ev.kind === 'reveal' && ev.id) {
          try {
            const r = await api(`/wpem/v1/tree/path/${ev.id}`);
            const t = types.find((x) => x.name === r.type);
            if (!t) return;
            const steps = revealSteps(t.hierarchical, r.ancestors, r.id);
            // 対象までの枝を開く。自動開閉がオン（既定）ならほかに開いていた枝は閉じ、オフなら今の展開に足す（ノードを開いたときと同じ）
            openBranches(steps.map((s) => keyOf(r.type, s.parent)));
            // 各階層で、次に開く子（最後は対象そのもの）が読み込まれていなければ、それを含めて読み込む
            for (let i = 0; i < steps.length; i++) {
              const { parent, want } = steps[i];
              const c = cacheRef.current[keyOf(r.type, parent)];
              if (!c || !c.nodes.some((n) => n.id === want)) await load(r.type, parent, { include: want });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 購読は 1 つを使い続ける（購読し直すと、要求を受ける順がほかの購読との間で変わる）。最初の描画の関数を使い、最新の値は ref で見る
    [reloadAll, load]
  );

  return { cache, cacheRef, expanded, load, reloadAll, setExpand, toggle, showTrash, setShowTrash, orderby, setOrderby, trashCounts, autoCollapse, toggleAutoCollapse };
}
