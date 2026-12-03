/**
 * ツリーの検索（components/Tree.jsx の検索欄と検索結果）の状態と取得。
 *
 * タイトルに一致するもの（件数つき）を先に出し、出し切ったら本文にだけ一致するものを続ける（PHP の Rest_Tree::search）。
 * 結果の組み立て（応答を足す・次に取る位置）は lib/tree-search.js の、状態を持たない関数。
 * 検索欄の DOM（ref・フォーカス）と結果の描画は Tree.jsx が持つ。
 */
import { api, qs } from '../../lib/api';
import { nextSearchScope, nextSearchOffset, mergeSearchPage, shouldSearchBody, failedSearch } from '../../lib/tree-search';

const { useState, useEffect, useRef, useCallback } = window.wp.element;

/** 入力が止まってから検索を始めるまでの時間 */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * 受け取るものはない（ツリーのほかの状態に頼らない）。
 * @returns {{
 *   search: string,
 *   setSearch: (value: string) => void,
 *   results: object|null,
 *   searchMore: () => void,
 * }}
 *   search     … 検索欄の値（入力そのまま。前後の空白を除いたものが空なら検索しない）
 *   setSearch  … 検索欄の値を変える。入力が止まって SEARCH_DEBOUNCE_MS たつと検索を始め、空にするとすぐ結果を消す
 *   results    … 検索結果（形は lib/tree-search.js の先頭）。検索していないときは null（ツリーを表示する）
 *   searchMore … 続きを取る（「さらに表示」）。取得中は何もしない
 */
export function useTreeSearch() {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
  // 検索の要求の番号。最新の要求の応答だけを反映する（言葉を変えた・消したあとに届いた古い応答を捨てる）
  const searchSeqRef = useRef(0);

  const runSearch = useCallback(async (q, prev) => {
    const seq = ++searchSeqRef.current;
    let cur = prev;
    try {
      for (;;) {
        const scope = nextSearchScope(cur);
        const r = await api(qs('/wpem/v1/tree/search', { q, scope, offset: nextSearchOffset(cur, scope) || undefined }));
        if (seq !== searchSeqRef.current) return;
        cur = mergeSearchPage(cur, q, scope, r);
        // タイトルの一致を出し切ったら、先に表示してから本文を探す
        const bodyNext = shouldSearchBody(cur);
        setResults({ ...cur, loading: bodyNext });
        if (!bodyNext) return;
      }
    } catch (e) {
      if (seq !== searchSeqRef.current) return;
      setResults(failedSearch(cur, q));
    }
  }, []);

  useEffect(() => {
    const q = search.trim();
    if (!q) {
      ++searchSeqRef.current;
      setResults(null);
      return undefined;
    }
    const timer = window.setTimeout(() => runSearch(q, null), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search, runSearch]);

  const searchMore = () => {
    if (!results || results.loading) return;
    setResults({ ...results, loading: true });
    runSearch(results.q, results);
  };

  return { search, setSearch, results, searchMore };
}
