/**
 * 一覧画面で共通に使うフック。
 */
import { errorMessage } from './api';

const { useEffect, useState } = window.wp.element;

/**
 * 一覧の取得。条件（deps）が変わるたびに fetcher() で取り直す。
 *   - 前の条件の応答が後から届いても反映しない（古い応答を捨てる）
 *   - 取り直すときはエラーを消す。取り直す間も前の一覧は表示したまま（loading: true）
 *   - reload() で同じ条件のまま取り直す。setData() で一覧の一部を書き換える（保存・削除の結果を反映するなど）
 * @returns {{ data: any, error: string|null, loading: boolean, reload: Function, setData: Function }}
 */
export function useList(fetcher, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, error: null, loading: true }));
    fetcher()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((e) => alive && setState((s) => ({ ...s, error: errorMessage(e), loading: false })));
    return () => {
      alive = false;
    };
  }, [...deps, tick]);
  return {
    ...state,
    reload: () => setTick((n) => n + 1),
    setData: (fn) => setState((s) => ({ ...s, data: typeof fn === 'function' ? fn(s.data) : fn })),
  };
}

/**
 * 検索欄とページ番号。入力が ms ミリ秒止まってから、検索の言葉（term）を確定し、同時にページを 1 に戻す
 * （別々に更新すると「新しい言葉＋古いページ番号」でいったん取得してしまうため、1 つの状態として持つ）。
 */
export function useSearchPaging(initial = '', ms = 350) {
  const [search, setSearch] = useState(initial);
  const [query, setQuery] = useState({ term: initial.trim(), page: 1 });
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
