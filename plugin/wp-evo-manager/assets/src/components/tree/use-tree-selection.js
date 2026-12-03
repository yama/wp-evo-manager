/**
 * ツリーの複数選択と一括操作（components/Tree.jsx の項目の選択と、ツリーの上の一括操作の帯）の状態と処理。
 *
 * Ctrl/Cmd+クリック・Space で 1 件ずつ、Shift+クリック・Shift+↑↓ で範囲、右クリックメニューの「選択」で選択モード。
 * 選択は 1 つの種類（投稿タイプ）の中だけ。一括操作（公開・下書きへ・ゴミ箱へ・移動）は lib/content-actions.js の
 * 「元に戻す」付きの処理を呼ぶ。選択の計算（範囲・並べ替え・差し替え）は lib/tree-selection.js の、状態を持たない関数。
 * クリック・キーの振り分け（開くか選ぶか）と、帯・行の描画は Tree.jsx が持つ。
 */
import { trashManyWithUndo, setStatusManyWithUndo, moveManyWithUndo } from '../../lib/content-actions';
import { keyOf, nodesOfType, isUnder, orderedNodes } from '../../lib/tree-cache';
import { useEscapeLayer } from '../../lib/keys';
import { selectionType, toggleInSelection, rangeBetween, sortByTreeOrder, topMost, syncSelection } from '../../lib/tree-selection';

const { useState, useEffect, useRef } = window.wp.element;
const { __ } = window.wp.i18n;

/**
 * @param {object} deps ツリーが持つもの
 * @param {object} deps.app useApp() の値（pick・startPick・cancelPick・toast と、一括操作へ渡す）
 * @param {object[]} deps.types 投稿タイプの一覧（boot.postTypes）
 * @param {object} deps.cache 読み込み済みの枝。読み込み直しのたびに選択を差し替えるので、値で受け取る
 * @param {{current: object}} deps.cacheRef 同じものの ref。一括操作・移動先を選んだあと（古い描画の関数）から最新の枝を見るのに使う
 * @param {Set<string>} deps.expanded 開いている枝のキー（範囲選択は、見えているノードだけを選ぶ）
 * @param {(type: string, parent: number) => Promise} deps.load 枝の読み込み（一括移動のあと、移動先を読み込む）
 * @param {(key: string, on: boolean) => void} deps.setExpand 枝の開閉（一括移動のあと、移動先を開く）
 * @returns {{
 *   sel: Map<number, object>,
 *   selMode: boolean,
 *   bulkBusy: boolean,
 *   bulkType: object|null,
 *   toggleSelect: (node: object) => void,
 *   selectRange: (node: object) => void,
 *   extendSelection: (from: object, to: object) => void,
 *   startSelectMode: (node: object) => void,
 *   resetSelection: () => void,
 *   bulkStatus: (status: string) => Promise<void>,
 *   bulkTrash: () => Promise<void>,
 *   bulkMove: () => void,
 * }}
 *   sel             … 選択中のノード（id → ノード）
 *   selMode         … 選択モードか（修飾キーなしのクリック・タップで選択を切り替える）
 *   bulkBusy        … 一括操作の処理中か
 *   bulkType        … 選択中の種類の情報（何も選んでいなければ null）
 *   toggleSelect    … そのノードの選択を切り替える（ゴミ箱のものは選べない。ほかの種類を選んでいたら選択をやり直す）。範囲選択の起点にもなる
 *   selectRange     … 起点からそのノードまでの、見えているノードを選ぶ（Shift+クリック）
 *   extendSelection … 範囲選択を広げる（Shift+↑↓。起点がなければ from を起点にして、to まで）
 *   startSelectMode … 選択モードに入り、そのノードの選択を切り替える（右クリックメニューの「選択」）
 *   resetSelection  … 選択をやめる（選択モード・移動先の選択も終える）
 *   bulkStatus      … 選択したものの状態を変える（'publish'・'draft'）
 *   bulkTrash       … 選択したものをすべてゴミ箱へ移す
 *   bulkMove        … 移動先をツリーで選んでもらい、選択したもの（いちばん上のものだけ）をその末尾へ移す
 */
export function useTreeSelection({ app, types, cache, cacheRef, expanded, load, setExpand }) {
  const [sel, setSel] = useState(() => new Map());
  const [selMode, setSelMode] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const anchorRef = useRef(null); // 範囲選択の起点 { id, type }
  // いまの「値を選ぶモード」（一括操作の完了後など、古い描画の関数からも最新の状態を見るため）
  const pickRef = useRef(app.pick);
  pickRef.current = app.pick;

  const selType = selectionType(sel);
  const bulkType = selType ? types.find((t) => t.name === selType) : null;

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

  // Esc: 移動先を選んでいる途中ならそれをやめ、そうでなければ選択を解除する
  useEscapeLayer(() => {
    if (app.pick && app.pick.bulk) app.cancelPick();
    else resetSelection();
  }, sel.size > 0 || selMode);

  // 選択がなくなったら（右クリックメニューでゴミ箱へ移した・再読み込みでなくなったなど）、移動先の選択もやめる
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    if (!sel.size) cancelBulkPick();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 選択（sel）が変わったときだけ確かめる。cancelBulkPick は描画のたびに作り直す関数で、中では ref を見る
  }, [sel]);

  // 再読み込みでツリーからなくなったもの・ゴミ箱へ移ったものは選択から外し、残りは新しい内容（状態など）に差し替える
  useEffect(() => {
    if (!sel.size) return;
    const next = syncSelection(sel, nodesOfType(cache, selType));
    if (next !== sel) setSel(next);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ツリーの中身（cache）が変わったときだけ合わせ直す。sel・selType を足すと、選ぶたびにも動く
  }, [cache]);

  const toggleSelect = (node) => {
    if (node.status === 'trash') return;
    const other = selType && selType !== node.type;
    if (other) app.toast(__('Only content of the same type can be selected together. The selection was started again.', 'wp-evo-manager'), 'info');
    setSel((prev) => toggleInSelection(prev, node, other));
    anchorRef.current = { id: node.id, type: node.type };
  };

  const selectRange = (node) => {
    if (node.status === 'trash') return;
    const visible = orderedNodes(cacheRef.current, node.type, (key) => expanded.has(key));
    const range = rangeBetween(visible, anchorRef.current, node);
    if (!range) {
      // 起点がない・見えていない: そのノードだけを選び、起点にする
      setSel(new Map([[node.id, node]]));
      anchorRef.current = { id: node.id, type: node.type };
      return;
    }
    setSel(new Map(range.map((n) => [n.id, n])));
  };

  const extendSelection = (from, to) => {
    const anchor = anchorRef.current;
    if (!anchor || anchor.type !== to.type || !sel.size) anchorRef.current = { id: from.id, type: from.type };
    selectRange(to);
  };

  const startSelectMode = (node) => {
    // 選択モードに入る（修飾キーのないタッチ操作でも、タップで選択を切り替えられる）
    setSelMode(true);
    toggleSelect(node);
  };

  /** 選択中のノードを、ツリーの上から順に並べたもの */
  const selectedItems = () => (selType ? sortByTreeOrder([...sel.values()], orderedNodes(cacheRef.current, selType)) : []);

  // 一括操作が変えたコンテンツを編集画面で開いていたときの追従（読み込み直す・変えた項目だけを取り込む）は、
  // 操作の側（lib/content-actions.js の contentChanged）が編集画面へ知らせて行う

  const bulkStatus = async (status) => {
    cancelBulkPick();
    setBulkBusy(true);
    const n = await setStatusManyWithUndo(app, selectedItems(), status);
    setBulkBusy(false);
    if (n) resetSelection();
  };

  /**
   * ゴミ箱は、親と子の両方を選んでいれば両方を移す（移動と違い、子は親に付いていかない。ゴミ箱へ移した親の子は公開されたまま残る）。
   * 移す順はツリーの下から（子 → 親）。途中でできないものがあっても、ゴミ箱の親の下に公開の子が残る時間・場合を少なくするため。
   * 「元に戻す」はその逆（親 → 子。trashManyWithUndo）で、戻した子がゴミ箱の親の下に出ないようにする。
   * ゴミ箱へ移しても・戻しても親と並び順は変わらないので、順序で位置は変わらない
   */
  const bulkTrash = async () => {
    const t = types.find((x) => x.name === selType) || {};
    cancelBulkPick();
    setBulkBusy(true);
    const n = await trashManyWithUndo(app, selectedItems().reverse(), {
      extraMessage: t.hierarchical ? __('Child pages that are not selected will be kept as they are.', 'wp-evo-manager') : '',
    });
    setBulkBusy(false);
    if (n) resetSelection();
  };

  /** 移動先をツリーのクリックで選んでもらい（編集画面の「ツリーから選択」と同じ仕組み）、その末尾へ移す */
  const bulkMove = () => {
    const type = selType;
    const items = topMost(cacheRef.current, type, selectedItems(), sel);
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
        if (isUnder(cacheRef.current, type, dest.id, ids)) {
          app.toast(__('An item cannot be moved under itself or its descendants.', 'wp-evo-manager'), 'error');
          return false;
        }
        // 移動先を選んでいる間に選択から外れたもの（右クリックメニューでゴミ箱へ移したものなど）は移さない
        const targets = items.filter((i) => selRef.current.has(i.id));
        if (!targets.length) return true;
        (async () => {
          setBulkBusy(true);
          const n = await moveManyWithUndo(app, targets, dest, {
            onMoved: () => {
              // 移動先を開いて、移したものが見えるようにする
              if (dest.id) {
                setExpand(keyOf(type, dest.id), true);
                load(type, dest.id);
              }
            },
          });
          setBulkBusy(false);
          if (n) resetSelection();
        })();
        return true;
      },
    });
  };

  return { sel, selMode, bulkBusy, bulkType, toggleSelect, selectRange, extendSelection, startSelectMode, resetSelection, bulkStatus, bulkTrash, bulkMove };
}
