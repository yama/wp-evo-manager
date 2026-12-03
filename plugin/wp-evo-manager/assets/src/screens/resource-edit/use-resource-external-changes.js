/**
 * 編集画面（screens/ResourceEdit.jsx）の、画面の外からの操作への追従。
 *
 * この画面の外からの操作（ツリーのドラッグ＆ドロップ・右クリックメニュー・一括操作と、その「元に戻す」）が、この画面のコンテンツを変えたとき
 * （lib/content-actions.js の contentChanged が知らせる。操作ごとの追従のしかたは、そこの CHANGES を参照）:
 *   - もう開けない（完全に削除した）: 一覧へ移る
 *   - ゴミ箱へ移した・ゴミ箱から戻した、または未保存の変更がない: 画面ごと読み込み直す
 *   - 未保存の変更がある: 入力中の内容は残したまま、その操作が変えた項目（ev.fields。状態、親と並び順、並び順だけ）だけをサーバーの値に合わせる。
 *     保存はこれらの項目も送る（buildPayload。親と並び順は、この画面で変えたとき）ので、合わせないと、保存したときに古い値で操作を打ち消してしまう。
 *     操作が変えていない項目は、未保存の変更かもしれないので触らない（状態を変えて未保存のまま移動しても、状態の変更は残る）
 * 取り込む項目を選ぶところ・当てる patch を作るところは lib/resource-external.js（状態を持たない関数）。
 */
import { api, qs, typePath } from '../../lib/api';
import { href } from '../../lib/app-context';
import { externalFields, externalPatch, EXTERNAL_REST_FIELDS } from '../../lib/resource-external';

const { useEffect } = window.wp.element;

/**
 * 購読は 1 度だけ（依存なし）で、最初の描画のときの引数を使い続ける。ref と、変わらない関数（useState の setter）だけを渡すこと。
 * 描画の値（res・dirty）や、毎回の描画で作り直す関数（patchRes・markDirty）を渡すと、最初の描画のものに固定される。
 * 未保存かどうかは、知らせが届いたときの app.isDirty() で見る。
 * @param {object} deps
 * @param {object} deps.app useApp() の値（treeBus の購読・navigate・isDirty を使う）
 * @param {{ current: object|null }} deps.resRef 編集中のコンテンツの最新の値（useResourceLoad）
 * @param {{ current: boolean }} deps.aliveRef この編集画面がまだ表示されているか（useMountedRef）
 * @param {Function} deps.setRes 画面の値の setter（useResourceLoad）
 * @param {Function} deps.setOrig 比較の相手の setter（useResourceLoad）。同じ patch を両方に当てるので、取り込んだ項目は未保存の変更にならない
 */
export function useResourceExternalChanges({ app, resRef, aliveRef, setRes, setOrig }) {
  useEffect(
    () =>
      app.treeBus.on(async (ev) => {
        const cur = resRef.current;
        if (ev.kind !== 'content-changed' || !cur || !cur.id || !ev.ids.includes(cur.id)) return;
        if (ev.gone) {
          app.navigate(href(`list/${cur.type}`), { force: true });
          return;
        }
        if (ev.reload || !app.isDirty()) {
          app.navigate(href(`resource/${cur.id}`), { force: true });
          return;
        }
        const fields = externalFields(ev);
        if (!fields.length) return;
        try {
          const r = await api(qs(`${typePath(cur.type)}/${cur.id}`, { context: 'edit', _fields: EXTERNAL_REST_FIELDS }));
          if (!aliveRef.current || !resRef.current || resRef.current.id !== r.id) return;
          const patch = externalPatch(fields, r);
          setRes((prev) => (prev ? { ...prev, ...patch } : prev));
          setOrig((prev) => (prev ? { ...prev, ...patch } : prev));
        } catch (e) {
          /* 取り込めなくても、入力中の内容はそのまま残す */
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 購読は 1 度だけ。渡すのは ref と変わらない関数だけで、最初の描画の引数を使い続ける（上のコメント）
    []
  );
}
