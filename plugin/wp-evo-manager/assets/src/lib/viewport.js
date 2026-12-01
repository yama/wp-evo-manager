/**
 * 画面幅の判定。スマホ幅の切り替え点は app.css の @media (max-width: 782px) と合わせる（切り替え点の一覧は app.css の先頭）
 * （782px は WordPress の管理画面がスマホ表示に切り替わる幅）。
 */
const { useEffect, useState } = window.wp.element;

export const NARROW_QUERY = '(max-width: 782px)';

/** いまスマホ幅か。 */
export function isNarrow() {
  return !!(window.matchMedia && window.matchMedia(NARROW_QUERY).matches);
}

/** スマホ幅か（幅が変わると更新される）。 */
export function useIsNarrow() {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}
