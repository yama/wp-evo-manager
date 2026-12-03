/**
 * 一覧・編集の画面で共通に使うフック。
 */
import { errorMessage } from './api';
import { href, useApp } from './app-context';

const { useEffect, useRef, useState } = window.wp.element;
const { __ } = window.wp.i18n;

/**
 * 一覧の取得。条件（deps）が変わるたびに fetcher() で取り直す。
 *   - 前の条件の応答が後から届いても反映しない（古い応答を捨てる）
 *   - 取り直すときはエラーを消す。取り直す間も前の一覧は表示したまま（loading: true）
 *   - reload() で同じ条件のまま取り直す。返す Promise は、取り直しが終わる（成功・失敗のどちらでも）と解決する
 *     （操作のあと、一覧を取り直し終えるまでボタンを処理中のままにするため）。
 *     setData() で一覧の一部を書き換える（保存・削除の結果を反映するなど）
 * @returns {{ data: any, error: string|null, loading: boolean, reload: Function, setData: Function }}
 */
export function useList(fetcher, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  // reload() を待っている呼び出し。後の条件で取り直しが始まったら、その取り直しの終わりまで待たせる
  const waiters = useRef([]);
  useLoad((alive) => {
    setState((s) => ({ ...s, error: null, loading: true }));
    fetcher()
      .then((data) => alive() && setState({ data, error: null, loading: false }))
      .catch((e) => alive() && setState((s) => ({ ...s, error: errorMessage(e), loading: false })))
      .finally(() => {
        if (!alive()) return;
        const done = waiters.current;
        waiters.current = [];
        done.forEach((resolve) => resolve());
      });
  }, [...deps, tick]);
  return {
    ...state,
    reload: () =>
      new Promise((resolve) => {
        waiters.current.push(resolve);
        setTick((n) => n + 1);
      }),
    setData: (fn) => setState((s) => ({ ...s, data: typeof fn === 'function' ? fn(s.data) : fn })),
  };
}

/**
 * 検索欄とページ番号。入力が ms ミリ秒止まってから、検索の言葉（term）を確定し、同時にページを 1 に戻す
 * （別々に更新すると「新しい言葉＋古いページ番号」でいったん取得してしまうため、1 つの状態として持つ）。
 */
export function useSearchPaging(initial = '', ms = 350, initialPage = 1) {
  const [search, setSearch] = useState(initial);
  const [query, setQuery] = useState({ term: initial.trim(), page: Math.max(1, parseInt(initialPage, 10) || 1) });
  useEffect(() => {
    const t = window.setTimeout(() => {
      const term = search.trim();
      setQuery((cur) => (cur.term === term ? cur : { term, page: 1 }));
    }, ms);
    return () => window.clearTimeout(t);
  }, [search, ms]);
  return {
    search,
    setSearch,
    term: query.term,
    page: query.page,
    setPage: (page) => setQuery((cur) => ({ ...cur, page })),
  };
}

/**
 * 一覧の条件（検索・絞り込み・ページなど）を URL（#/route?…）に残す。編集画面から戻ったときや再読み込みで同じ一覧を出すため。
 * 画面の切り替えは起こさないよう、履歴の置き換えだけを行う。空の値（'' / null / undefined）は URL に書かない。
 */
export function useHashQuery(route, query) {
  const app = useApp();
  const key = JSON.stringify(query);
  useEffect(() => {
    app.replaceHash(href(route, query));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- query は描画のたびに新しいオブジェクトなので、中身を文字列にした key で比べる。app も状態が変わるたびに新しくなる
  }, [route, key]);
}

/**
 * 編集フォームの値と「未保存」の状態。入力したら未保存にし、読み込み・保存したら未保存を消す
 * （画面を移るときの確認は app.setDirty の状態で行われる）。
 *   - field('name') … 1 項目を書き換える関数（入力欄の onChange に渡す）。未保存にする
 *   - change(patch | fn) … 複数項目を書き換える。未保存にする
 *   - setValues … 値だけを書き換える（未保存にしない。既定値の反映など）
 *   - load(values) … 読み込んだ値・保存後の値にする。未保存を消す
 *   - markDirty() / markSaved() … フォーム外の入力（パスワードなど）や保存・削除の完了を知らせる
 *   - confirmDiscard(message) … 画面内で別の項目に切り替える前に、入力を破棄してよいか確かめる（未保存がなければ true）
 */
export function useDirtyForm(initial) {
  const app = useApp();
  const [values, setValues] = useState(initial);
  const markDirty = () => app.setDirty(true);
  const markSaved = () => app.setDirty(false);
  return {
    values,
    setValues,
    field: (k) => (v) => {
      setValues((f) => ({ ...f, [k]: v }));
      markDirty();
    },
    change: (patch) => {
      setValues((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }));
      markDirty();
    },
    load: (next) => {
      setValues(next);
      markSaved();
    },
    markDirty,
    markSaved,
    confirmDiscard: async (message) => {
      if (!app.isDirty()) return true;
      const ok = await app.confirm({ title: __('You have unsaved changes', 'wp-evo-manager'), message, okLabel: __('Discard', 'wp-evo-manager'), danger: true });
      if (ok) markSaved();
      return ok;
    },
  };
}

/**
 * 状態と、その「いまの値」を持つ ref の組。描画を待たずに最新の値を読みたいとき
 * （await のあとの処理・続けて呼ばれるイベントハンドラーなど）に、ref.current を読む。
 * @returns {[any, Function, { current: any }]} [value, set, ref]。set(next) は ref をすぐに書き換え、再描画を頼む
 */
export function useRefState(initial) {
  const [value, setValue] = useState(initial);
  const ref = useRef(value);
  const set = (next) => {
    ref.current = next;
    setValue(next);
  };
  return [value, set, ref];
}

/**
 * 行き違う要求（読み込み・読み直し・保存）の応答を、古いものから捨てるための通し番号。
 *   - begin() … 要求を始める。応答が届いたときに渡す札（t）を返す
 *   - isMounted() … この画面がまだある
 *   - isGone(t) … この画面がもうない、または対象（scope。投稿の ID など）がほかのものに変わった
 *   - isStale(t) … isGone(t)、または t より後に始めた要求の応答を、すでに反映している
 *   - accept(t) … 応答を反映してよければ true を返し、反映済みとして記録する（isStale(t) なら false）
 */
export function useRequestTracker(scope) {
  const seq = useRef(0);
  const applied = useRef(0);
  const mounted = useRef(true);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isGone = (t) => !mounted.current || t.scope !== scopeRef.current;
  const isStale = (t) => isGone(t) || t.seq <= applied.current;
  return {
    begin: () => {
      seq.current += 1;
      return { seq: seq.current, scope };
    },
    isMounted: () => mounted.current,
    isGone,
    isStale,
    accept: (t) => {
      if (isStale(t)) return false;
      applied.current = t.seq;
      return true;
    },
  };
}

/**
 * 読み込み（deps が変わるたびに run を呼ぶ）。run(alive) の alive() は、その読み込みの応答をまだ反映してよいか:
 * 画面を離れた、または deps が変わって次の読み込みを始めたら false になる（後から届いた古い応答で画面を上書きしない）。
 * run が関数を返したら、次の読み込みの前と画面を離れるときに呼ぶ（async の run は Promise を返すので呼ばない）。
 * 取得した値・エラーの持ち方は画面ごとに違うため、このフックは持たない（一覧の取得は useList を使う）。
 */
export function useLoad(run, deps) {
  useEffect(() => {
    let alive = true;
    const cleanup = run(() => alive);
    return () => {
      alive = false;
      if (typeof cleanup === 'function') cleanup();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- useEffect と同じ決まりのフックで、依存は呼び出し側が deps で渡す。run は描画のたびに作り直す関数
  }, deps);
}

/**
 * この画面がまだ表示されているかを持つ ref（ref.current が false なら、もう画面を離れている）。
 * 保存・削除の応答が、離れたあとの画面（移った先の画面の未保存の状態や URL）を変えないように確かめる。
 */
export function useMountedRef() {
  const ref = useRef(true);
  useEffect(
    () => () => {
      ref.current = false;
    },
    []
  );
  return ref;
}
