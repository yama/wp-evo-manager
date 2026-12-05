/**
 * WP Evo Manager - 管理画面アプリのエントリーポイント。
 *
 * 画面構成は MODX Evolution 日本版（1.4 系）のシェルにならう:
 *   上部メニュー / 左: コンテンツツリー（幅を変更可）/ 右: 編集・一覧ペイン。
 * 右ペインだけをハッシュルーティングで切り替える。
 */
import { AppContext, parseHash, href } from './lib/app-context';
import { boot, updateBoot } from './lib/api';
import { Toasts, ConfirmDialog } from './components/ui';
import TopMenu from './components/TopMenu';
import Tree from './components/Tree';
import Router from './screens/Router';
import { isQuick, notifyParent, onParentMessage } from './lib/quick';
import { useIsNarrow } from './lib/viewport';
import { requestSave, onUnhandledEscape, useShortcut, useVimMode } from './lib/keys';
import { useVimKeys } from './components/use-vim-keys';
import KeyboardHelp from './components/KeyboardHelp';
import ShortcutHint from './components/ShortcutHint';
import ListPicker from './components/ListPicker';
import { storageGet, storageSet } from './lib/storage';
import { AppBoundary, ScreenBoundary } from './components/ErrorBoundary';

const { render, createRoot } = window.wp.element;
const { useState, useEffect, useRef, useCallback, useMemo } = window.wp.element;
const { __ } = window.wp.i18n;

const TREE_WIDTH_KEY = 'wpem.treeWidth';
// PC 幅でツリー欄を隠しているか（以前の wpem.treeCollapsed はスマホ幅で意味が逆だったため、別のキーにする）
const TREE_HIDDEN_KEY = 'wpem.treeHidden';
const DEFAULT_TREE_WIDTH = 280;

/** 画面の間で出来事（ev.kind）を伝える簡易イベントバス。ツリーの再読み込み・ノードの表示のほか、ツリーの操作を開いている編集画面へ知らせるのにも使う。 */
function createBus() {
  const subs = new Set();
  return {
    on(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    emit(ev) {
      subs.forEach((fn) => fn(ev));
    },
  };
}

function App() {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const [pick, setPick] = useState(null);
  const [treeWidth, setTreeWidth] = useState(() => parseInt(storageGet(TREE_WIDTH_KEY, DEFAULT_TREE_WIDTH), 10) || DEFAULT_TREE_WIDTH);
  // ツリーの表示は幅によって仕組みが違うので、状態を分けて持つ
  //   PC 幅: ツリー欄を隠すか（treeHidden。次回も同じ状態で開くよう保存する）
  //   スマホ幅: 本文に重なる引き出しを開いているか（drawerOpen。保存しない）
  const narrow = useIsNarrow();
  const [treeHidden, setTreeHidden] = useState(() => storageGet(TREE_HIDDEN_KEY, '0') === '1');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const treeShown = narrow ? drawerOpen : !treeHidden;
  // サイトを停止中か（上部メニューの「サイト停止中」。設定の保存で変わる）
  const [siteOffline, setSiteOffline] = useState(() => !!boot.site.offline);
  const [current, setCurrent] = useState(null); // 右ペインで開いているコンテンツ { id, type }
  const [helpOpen, setHelpOpen] = useState(false); // キーボード操作の一覧
  const [listPickerOpen, setListPickerOpen] = useState(false); // 「g」「l」の、一覧へ移る種類を選ぶ画面
  const dirtyRef = useRef(false);
  const lastHashRef = useRef(window.location.hash);
  const busRef = useRef(createBus());

  // 初回セットアップ（既存サイトへの導入時）
  useEffect(() => {
    // 起動の見張り（class-admin-page.php の render_fallback）に起動完了を知らせる
    window.wpemMounted = true;
    // 初回は「はじめに」（操作の要点と、困ったときの戻し方）を表示
    if (boot.welcome && boot.welcome.needed && !window.location.hash && !isQuick) {
      window.location.hash = '#/welcome';
    }
    if (!isQuick) return undefined;
    // クイック編集: 公開ページの「保存して閉じる」を、画面の保存操作（Ctrl+S と同じ）として受ける。
    // 保存できる画面でなければ、待ち続けないよう公開ページへ知らせる
    const off = onParentMessage((m) => {
      if (m.type === 'save' && !requestSave()) notifyParent('save-failed');
    });
    // パネル内で押した Esc は公開ページに届かないため、閉じる操作として知らせる。
    // モーダルやメニューが開いていれば、それを閉じる Esc なので回ってこない（lib/keys.js）。
    // WordPress のメディア選択画面や TinyMCE のメニューは自前で Esc を受けるため、開いていれば除く
    const offEsc = onUnhandledEscape(() => {
      if (document.querySelector('.media-modal:not([style*="display: none"]), .mce-floatpanel')) return;
      notifyParent('close');
    });
    return () => {
      off();
      offEsc();
    };
  }, []);

  /** 未保存の変更があれば、破棄して移動してよいか確かめる（false なら移動しない）。 */
  const confirmLeave = useCallback(() => {
    if (!dirtyRef.current) return true;
    // eslint-disable-next-line no-alert -- 画面を離れる前に同期で答えを待つ（ConfirmDialog は非同期で、ハッシュの変更を止められない）
    if (!window.confirm(__('You have unsaved changes. Discard them and leave?', 'wp-evo-manager'))) return false;
    dirtyRef.current = false;
    return true;
  }, []);

  /** 画面を切り替える（ハッシュの変更・同じハッシュへの移動・履歴の置き換えのすべてがここを通る）。 */
  const showRoute = useCallback((hash) => {
    lastHashRef.current = hash;
    // スマホ幅ではツリーは本文に重なる引き出しなので、画面を移ったら閉じる
    setDrawerOpen(false);
    // seq: 同じ URL への移動でも画面を作り直す（一覧のページ番号は replaceState で URL に書くため）
    setRoute({ ...parseHash(hash), seq: Date.now() });
    setPick(null);
  }, []);

  // ハッシュ変更と未保存の検知
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== lastHashRef.current && !confirmLeave()) {
        window.history.replaceState(null, '', lastHashRef.current || '#/');
        return;
      }
      showRoute(window.location.hash);
    };
    const onBeforeUnload = (e) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [confirmLeave, showRoute]);

  /**
   * 通知。options.action = { label, onClick } で「元に戻す」などの操作ボタンを付けられる（その場合は長めに表示）。
   */
  const toast = useCallback((message, type = 'info', options = {}) => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list, { id, message, type, action: options.action }]);
    const ms = options.action ? 9000 : type === 'error' ? 8000 : 3500;
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), ms);
  }, []);

  const confirm = useCallback(
    (options) =>
      new Promise((resolve) => {
        setConfirmState({ options: typeof options === 'string' ? { message: options } : options, resolve });
      }),
    []
  );

  const app = useMemo(
    () => ({
      boot,
      route,
      /**
       * 画面の移動。force: 未保存の確認をしない（保存直後など）。replace: 履歴を増やさない（振り替えなど、「戻る」で戻らせたくない移動）
       */
      navigate(hash, { force, replace } = {}) {
        if (force) dirtyRef.current = false;
        const same = window.location.hash === hash;
        if (!same && !replace) {
          window.location.hash = hash; // hashchange で onHash が未保存の確認をする
          return;
        }
        // 同じ画面への移動（作り直し）や履歴の置き換えは hashchange が起きないので、ここで確認する
        if (!confirmLeave()) return;
        if (!same) window.history.replaceState(null, '', hash);
        showRoute(hash);
      },
      toast,
      confirm,
      setDirty(v) {
        if (dirtyRef.current !== !!v) notifyParent('dirty', { dirty: !!v });
        dirtyRef.current = !!v;
      },
      isDirty() {
        return dirtyRef.current;
      },
      /**
       * 画面を切り替えずに URL だけを置き換える（一覧の条件を残す・新規作成後に ID の URL にするなど）。
       * 未保存の確認で移動を取り消したときに戻す先（lastHashRef）も合わせて更新する。
       * 直接 history.replaceState を呼ぶと、取り消したときに置き換える前の URL へ戻ってしまう
       */
      replaceHash(hash) {
        if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
        lastHashRef.current = hash;
      },
      /** ツリーの再読み込み: { type, parents: [親ID...] } / 省略で全体 */
      refreshTree(ev = {}) {
        busRef.current.emit({ kind: 'refresh', ...ev });
      },
      /** ツリーで該当ノードまで展開して選択 */
      revealInTree(id, type) {
        busRef.current.emit({ kind: 'reveal', id, type });
      },
      treeBus: busRef.current,
      setSiteOffline(v) {
        updateBoot('site', { offline: !!v });
        setSiteOffline(!!v);
      },
      current,
      setCurrent,
      /** ツリーのクリックで値を選ぶモード（親ページの選択など） */
      pick,
      startPick(options) {
        setPick(options);
        // ツリーを見える状態にする
        if (narrow) setDrawerOpen(true);
        else setTreeHidden(false);
      },
      cancelPick() {
        setPick(null);
        // スマホ幅では選び終えたら引き出しを閉じて編集画面に戻す
        setDrawerOpen(false);
      },
    }),
    [route, toast, confirm, current, pick, narrow, confirmLeave, showRoute]
  );

  // ツリーの幅の変更（MODX の evoTreeResizer にならう: ドラッグで変更、ダブルクリックで既定幅）
  const onResizeStart = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = treeWidth;
    document.body.classList.add('wpem-resizing');
    const move = (ev) => {
      const w = Math.max(180, Math.min(640, startW + ev.clientX - startX));
      setTreeWidth(w);
    };
    const up = (ev) => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.classList.remove('wpem-resizing');
      const w = Math.max(180, Math.min(640, startW + ev.clientX - startX));
      storageSet(TREE_WIDTH_KEY, String(w));
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  };
  /** ツリーの表示・非表示（PC 幅はツリー欄、スマホ幅は引き出し） */
  const toggleTree = () => {
    if (narrow) {
      setDrawerOpen((v) => !v);
      return;
    }
    setTreeHidden((v) => {
      storageSet(TREE_HIDDEN_KEY, v ? '0' : '1');
      return !v;
    });
  };

  // ---- 画面全体のショートカット（キーの割り当ては lib/keys.js の SHORTCUTS） ----
  /** ツリーを見える状態にする（PC 幅: ツリー欄、スマホ幅: 引き出し） */
  const showTree = () => {
    if (narrow) {
      setDrawerOpen(true);
      return;
    }
    setTreeHidden(false);
    storageSet(TREE_HIDDEN_KEY, '0');
  };
  // g t: ツリーへ / 「/」: ツリーの検索欄へ（フォーカスを移すのはツリーの側。見える状態になってから移す）
  useShortcut(
    'tree',
    () => {
      showTree();
      busRef.current.emit({ kind: 'focus-tree' });
    },
    !isQuick
  );
  useShortcut(
    'search',
    () => {
      showTree();
      busRef.current.emit({ kind: 'focus-search' });
    },
    !isQuick
  );
  // g m: 右ペインの見出しへ（見出しのない画面は右ペインそのものへ）
  useShortcut('main', () => {
    setDrawerOpen(false);
    const main = document.getElementById('wpem-main');
    const el = (main && main.querySelector('.wpem-screen-title')) || main;
    if (!el) return false;
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus();
    return true;
  });
  // 「?」: キーボード操作の一覧
  useShortcut('help', () => setHelpOpen(true));
  const postTypes = boot.postTypes || [];
  // g h: ホーム / g s: 設定（設定を変えられる人だけ） / g l: 種類を選んで一覧へ
  useShortcut('home', () => app.navigate(href('')), !isQuick);
  useShortcut('settings', () => app.navigate(href('settings/general')), !isQuick && !!boot.user.caps.manage_options);
  useShortcut('list', () => setListPickerOpen(true), !isQuick && postTypes.length > 0);
  // vim 風のキー（設定でオンのとき）: 一覧の行を j・k などで操作し、ほかの画面・メニューでは h・j・k・l を矢印キーとして渡す。
  // ツリーの中は Tree.jsx の側で受ける
  useVimKeys(useVimMode() && !isQuick);

  const shellClass = ['wpem-shell', isQuick && 'is-quick', !isQuick && treeHidden && 'is-tree-hidden', !isQuick && drawerOpen && 'is-drawer-open'].filter(Boolean).join(' ');

  return (
    <AppContext.Provider value={app}>
      <div className={shellClass} style={{ '--wpem-tree-width': `${treeWidth}px` }}>
        {/* クイック編集（公開ページのパネル内）では、上部メニューとツリーを出さず編集画面だけにする */}
        {!isQuick && (
          <>
            <TopMenu onToggleTree={toggleTree} treeShown={treeShown} siteOffline={siteOffline} />
            <aside className="wpem-tree-pane" aria-label={__('Content tree', 'wp-evo-manager')}>
              <Tree />
            </aside>
            {/* スマホ幅でツリーを開いているときの背景（タップで閉じる。PC 幅では表示しない） */}
            <div className="wpem-tree-backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />

            {/* 幅の変更はマウスだけの操作なので、role="separator" は付けない（キーボードで動かせない区切りを
                読み上げても操作できず、中の開閉ボタンも「区切りの中のボタン」として扱われなくなるため）。
                キーボードでは中の開閉ボタンでツリーを隠せる */}
            <div
              className="wpem-resizer"
              title={__('Drag to resize, double-click to restore the width, click to collapse', 'wp-evo-manager')}
              onMouseDown={onResizeStart}
              onDoubleClick={() => {
                setTreeWidth(DEFAULT_TREE_WIDTH);
                storageSet(TREE_WIDTH_KEY, String(DEFAULT_TREE_WIDTH));
              }}
            >
              <button type="button" className="wpem-resizer__toggle" onClick={toggleTree} aria-label={treeHidden ? __('Show tree', 'wp-evo-manager') : __('Hide tree', 'wp-evo-manager')}>
                <span className={`dashicons dashicons-arrow-${treeHidden ? 'right' : 'left'}-alt2`} />
              </button>
            </div>
          </>
        )}
        <main className="wpem-main-pane" id="wpem-main">
          <ScreenBoundary key={route.raw}>
            <Router route={route} />
          </ScreenBoundary>
        </main>
        {helpOpen && <KeyboardHelp onClose={() => setHelpOpen(false)} />}
        {listPickerOpen && (
          <ListPicker
            types={postTypes}
            onClose={() => setListPickerOpen(false)}
            onPick={(t) => {
              setListPickerOpen(false);
              app.navigate(href(`list/${t.name}`));
            }}
          />
        )}
        <ShortcutHint />
        <Toasts items={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
        {confirmState && (
          <ConfirmDialog
            options={confirmState.options}
            onResult={(ok) => {
              confirmState.resolve(ok);
              setConfirmState(null);
            }}
          />
        )}
      </div>
    </AppContext.Provider>
  );
}

function mount() {
  const el = document.getElementById('wpem-root');
  if (!el) return;
  // Evo 管理画面が iframe 内に読み込まれた場合（標準画面からの遷移など）は親の画面に任せる。
  try {
    if (window.top !== window.self && window.top.wpemManager && window.top.location.pathname === window.location.pathname) {
      window.wpemMounted = true; // 見張りの画面を出さない
      window.top.location.hash = window.location.hash || '#/';
      el.innerHTML = '';
      return;
    }
  } catch (e) {
    /* 別オリジンの場合は何もしない */
  }
  if (createRoot) {
    createRoot(el).render(
      <AppBoundary>
        <App />
      </AppBoundary>
    );
  } else {
    render(
      <AppBoundary>
        <App />
      </AppBoundary>,
      el
    );
  }
}

window.wp.domReady(mount);
