/**
 * 編集画面（screens/ResourceEdit.jsx）の「保存」。
 *
 * 保存は WordPress コアの REST API（/wp/v2/{rest_base}）への POST で、順は次のとおり（変えない）:
 *   保存前の確かめ（本文エディタの最新の内容・公開終了日時）→ タイトルが空の確認 → 保存中の印（saving・savingRef）
 *   → 編集ロックの確認（lockAllowsWrite）→ POST → カスタムフィールドの保存か読み直し → 結果の反映（3 とおり）
 * 持つ状態は、保存中か（saving と、二重実行を防ぐ savingRef）・「保存後の動作」（afterSave。ブラウザに覚える）と、
 * 保存のときに読む部品の口（本文エディタの editorApi・カスタムフィールドの fieldsApi）。エフェクトは持たない。
 * 送る本体と保存前の検証は lib/resource-payload.js、結果を 3 とおりのどれにするか・送信後の入力を残すときの値・保存のあとの行き先は
 * lib/resource-save.js の、状態を持たない関数。
 * save は毎回の描画で作り直す関数で、古い描画のものが呼ばれても最新の値を見るよう、画面の値は resRef、画面がまだあるかは aliveRef、
 * 二重実行は savingRef、送信後の入力は editGenRef で見る（描画の値に置き換えない）。
 * このフックは、読み込み前（res・t がない）の描画でも呼ばれる。t に触れるのは、save の中で画面の値があると分かったあとだけにする。
 */
import { api, boot, typePath, qs, errorMessage, formatDate } from '../../lib/api';
import { href } from '../../lib/app-context';
import { isQuick, notifyParent } from '../../lib/quick';
import { storageGet, storageSet, rememberEditorMode } from '../../lib/storage';
import { buildPayload, validateUnpublish, UNPUBLISH_NOT_FUTURE, UNPUBLISH_NOT_AFTER_PUBLISH } from '../../lib/resource-payload';
import { withLatestContent, saveOutcome, keepLaterInput, afterSaveRoute } from '../../lib/resource-save';
import { resourceFromRest } from './use-resource-load';

const { useState, useRef } = window.wp.element;
const { __, sprintf } = window.wp.i18n;

const AFTER_SAVE_KEY = 'wpem.afterSave';

/** サイトの時刻の「いま」（datetime-local と同じ "YYYY-MM-DDTHH:MM"）。ブラウザの時刻帯によらない */
const siteNow = () => new Date(Date.now() + (boot.site.gmtOffset || 0) * 3600000).toISOString().slice(0, 16);

/**
 * 公開終了日時の検証の文言。問題がなければ ''。保存前の確かめと、公開設定のタブの欄の表示の両方が使う。
 * @param {object} res 画面の値
 * @param {object} ctx
 * @param {?object} ctx.orig 読み込んだとき・最後に保存したときの値
 * @param {boolean} ctx.dateTouched 公開日時の欄を触ったか
 */
export function unpublishError(res, { orig, dateTouched }) {
  const problem = validateUnpublish(res, { orig, dateTouched, now: siteNow() });
  if (problem === UNPUBLISH_NOT_FUTURE) return __('The unpublish date must be in the future.', 'wp-evo-manager');
  if (problem === UNPUBLISH_NOT_AFTER_PUBLISH) return __('The unpublish date must be later than the publish date.', 'wp-evo-manager');
  return '';
}

/**
 * @param {object} deps
 * @param {object} deps.app useApp() の値（toast・confirm・navigate・replaceHash・refreshTree・revealInTree）
 * @param {object|undefined} deps.t 投稿タイプの情報（postType() の形。読み込み前はないことがある）
 * @param {object|null} deps.orig 読み込んだとき・最後に保存したときの値（「変えたときだけ送る」の比較の相手・移動前の親）
 * @param {{ current: object|null }} deps.resRef いつも最新の画面の値（読み込み前は null）
 * @param {{ current: boolean }} deps.aliveRef この編集画面がまだ表示されているか
 * @param {Function} deps.setRes 画面の値の setter（useResourceLoad）
 * @param {Function} deps.setOrig 比較の相手の setter（useResourceLoad）
 * @param {string} deps.editorMode 本文エディタの種類（保存したコンテンツの種類として覚える）
 * @param {boolean} deps.dateTouched 公開日時の欄を触ったか
 * @param {Function} deps.setDateTouched その setter（保存できたら false に戻す）
 * @param {Function} deps.setTab タブを切り替える（検証で止めたら「公開設定」、カスタムフィールドが保存できなかったら「カスタムフィールド」）
 * @param {(dirty: boolean) => void} deps.markDirty 未保存を付ける・消す（useResourceDirty）
 * @param {{ current: number }} deps.editGenRef 入力の世代（useResourceDirty。送る前と応答のあとで比べる）
 * @param {() => Promise<boolean>} deps.lockAllowsWrite 書き込みの直前の、編集ロックの確認（useResourceLock。毎回の描画の関数のまま受け取る）
 * @returns {{
 *   save: (overrides?: { status?: string }) => Promise<void>,
 *   saving: boolean,
 *   afterSave: string,
 *   chooseAfterSave: (value: string) => void,
 *   editorApi: { current: ?Function },
 *   fieldsApi: { current: ?object },
 * }}
 *   save            … 保存する。overrides.status を渡すと、その状態にして保存する（「公開」のボタン）。読み込み前・保存中は何もしない
 *   saving          … 保存中か（ボタンの表示用。二重実行の判定は中の savingRef も見る）
 *   afterSave       … 「保存後の動作」（'stay'・'new'・'close'）
 *   chooseAfterSave … 「保存後の動作」を選ぶ（ブラウザにも覚える）
 *   editorApi       … 本文エディタ（components/ContentEditor.jsx）の apiRef に渡す。保存の直前に、最新の本文を読む
 *   fieldsApi       … カスタムフィールド（components/CustomFields.jsx）の apiRef に渡す。変更した項目は部品の側で持ち、保存はこの保存に含める
 */
export function useResourceSave({ app, t, orig, resRef, aliveRef, setRes, setOrig, editorMode, dateTouched, setDateTouched, setTab, markDirty, editGenRef, lockAllowsWrite }) {
  const [saving, setSaving] = useState(false);
  // 保存の二重実行を防ぐ（Ctrl+S が本文エディタと画面の両方で拾われる場合など）
  const savingRef = useRef(false);
  const [afterSave, setAfterSave] = useState(() => storageGet(AFTER_SAVE_KEY, 'stay'));
  const editorApi = useRef(null);
  const fieldsApi = useRef(null);

  const chooseAfterSave = (value) => {
    setAfterSave(value);
    storageSet(AFTER_SAVE_KEY, value);
  };

  // 保存の前の確かめ（読み込み前とタイトルの確認を除く）。保存してよければ送る内容（エディタの最新の本文を反映したもの）を、やめるなら null を返す。
  // やめるときは、クイック編集の「保存して閉じる」が待ち続けないよう save-failed を知らせる。
  // 二重実行の防止（savingRef）が効く前に間が空かないよう、ここでは待たない（タイトルが空のときだけ confirmEmptyTitle で確認を待つ）
  const checkBeforeSave = (cur) => {
    // エディタの最新の内容を反映
    cur = withLatestContent(cur, editorApi.current ? editorApi.current() : undefined);
    const unpublishProblem = unpublishError(cur, { orig, dateTouched });
    if (unpublishProblem) {
      notifyParent('save-failed');
      setTab('settings');
      app.toast(unpublishProblem, 'error');
      return null;
    }
    return cur;
  };

  // タイトルが空のまま保存してよいか確かめる。やめたら save-failed を知らせ、タイトルの欄に移って false を返す
  const confirmEmptyTitle = async () => {
    const ok = await app.confirm({
      title: __('The title is empty', 'wp-evo-manager'),
      message: __('Save without a title? It will be shown as “(no title)” in the tree and lists.', 'wp-evo-manager'),
      okLabel: __('Save anyway', 'wp-evo-manager'),
    });
    if (!ok) {
      notifyParent('save-failed');
      const el = document.getElementById('wpem-title');
      if (el) el.focus();
    }
    return ok;
  };

  // カスタムフィールドの変更を保存する（本体の保存が成功したあと）。
  // 保存できなかった・保存後も未保存の入力が残ったときは、その通知（{ message, type, showTab, dirty: 未保存の入力が残っている }）を返す
  const saveCustomFields = async () => {
    try {
      const fr = await fieldsApi.current.save();
      if (!fr.ok) return { message: __('Saved, but some custom fields could not be saved. Check the messages on the “Custom fields” tab.', 'wp-evo-manager'), type: 'error', showTab: true, dirty: fr.dirty };
      if (fr.dirty) return { message: __('Saved. Changes made after saving have not been saved yet.', 'wp-evo-manager'), type: 'info', dirty: true };
      return null;
    } catch (e) {
      /* translators: %s: error message */
      return { message: sprintf(__('The content was saved, but the custom fields could not be saved: %s', 'wp-evo-manager'), errorMessage(e)), type: 'error', dirty: true };
    }
  };

  // 項目に変更がなくても、本体の変更（ページテンプレート・親・分類など）で当てはまる ACF のフィールドグループが変わるため読み直す
  // （変更があったときは、保存の応答が保存後の定義を返す）
  // 読み直せなかったら、本体の保存の成功とは別に知らせる（画面の項目は保存前の条件のままで、編集しても受け付けられないことがある）。
  // 再試行は「カスタムフィールド」タブのボタンから
  const reloadCustomFields = () => {
    fieldsApi.current.reload().catch(() => {
      if (aliveRef.current) app.toast(__('Saved, but the custom fields could not be reloaded. You can retry on the “Custom fields” tab.', 'wp-evo-manager'), 'error');
    });
  };

  // 保存の結果を画面に反映する（3 とおり。どれにするかは lib/resource-save.js の saveOutcome）。cur は送った内容、saved は REST の応答、
  // next はそれを画面の形にしたもの、refreshTree はツリーの更新（移動前・移動後の親）
  const result = {
    // 送信後にさらに入力していた: その入力は残す（応答の内容で上書きしない。未保存のまま、自動の移動もしない）
    keepLaterInput: ({ cur, next, saved, refreshTree }, fieldsLeft) => {
      setRes((prev) => keepLaterInput(prev, cur, next));
      setOrig(next);
      if (!cur.id) app.replaceHash(href(`resource/${next.id}`));
      if (fieldsLeft && fieldsLeft.type === 'error') app.toast(fieldsLeft.message, 'error');
      app.toast(__('Saved. Changes made after saving have not been saved yet.', 'wp-evo-manager'), 'info');
      refreshTree();
      notifyParent('saved', { id: next.id, status: next.status, link: saved.link, dirty: true });
    },
    // 本体は保存できたが、カスタムフィールドに未保存の入力が残った: 本体は保存後の内容にし、未保存のまま（自動の移動もしない）。
    // 保存できなかった入力がもう残っていないとき（当てはまらなくなった項目の入力。タブの通知に移している）は、未保存にはしない
    fieldsLeft: ({ next, saved, refreshTree }, fieldsLeft) => {
      setRes(next);
      setOrig(next);
      setDateTouched(false);
      if (!fieldsLeft.dirty) markDirty(false);
      if (fieldsLeft.showTab) setTab('fields');
      app.toast(fieldsLeft.message, fieldsLeft.type);
      refreshTree();
      // クイック編集には未保存として知らせる（「保存して閉じる」で、タブの通知を見ないままパネルが閉じないように）
      notifyParent('saved', { id: next.id, status: next.status, link: saved.link, dirty: true });
    },
    // すべて保存できた: 未保存を消し、「保存後の動作」に従う（行き先は lib/resource-save.js の afterSaveRoute）
    done: ({ cur, next, saved, refreshTree }) => {
      markDirty(false);
      setDateTouched(false);
      /* translators: %s: publish date */
      app.toast(next.status === 'future' ? sprintf(__('Scheduled (will be published on %s).', 'wp-evo-manager'), formatDate(next.date)) : __('Saved.', 'wp-evo-manager'), 'success');
      refreshTree();
      // クイック編集: 公開ページへ保存を知らせる（閉じると再読み込みして反映）
      notifyParent('saved', { id: next.id, status: next.status, link: saved.link });
      const route = afterSaveRoute({ afterSave, quick: isQuick, wasNew: !cur.id, hierarchical: t.hierarchical, next });
      if (route) {
        app.navigate(href(route.path, route.params), { force: true });
      } else {
        setRes(next);
        setOrig(next);
        app.revealInTree(next.id, next.type);
      }
    },
  };

  const save = async (overrides = {}) => {
    let cur = resRef.current;
    if (cur && overrides.status) cur = { ...cur, status: overrides.status };
    // 保存中の二重実行は無視する（進行中の保存の結果がクイック編集にも届く）
    if (saving || savingRef.current) return;
    if (!cur) {
      // 読み込み前は保存できない。クイック編集の「保存して閉じる」が待ち続けないよう知らせる。
      // 読み込み前の描画では t がないことがあるので、t を読む処理（送る本体・応答の変換・結果の反映）に進む前に、ここで抜ける
      notifyParent('save-failed');
      return;
    }
    cur = checkBeforeSave(cur);
    if (!cur) return;
    if (!cur.title.trim() && !(await confirmEmptyTitle())) return;
    setSaving(true);
    savingRef.current = true;
    const gen = editGenRef.current;
    try {
      // 編集ロックを持っていなければ保存しない（閲覧だけ・ほかのユーザーに引き継がれた）。持っていても、その場で更新して確かめる
      if (cur.id && !(await lockAllowsWrite())) {
        notifyParent('save-failed');
        return;
      }
      const path = cur.id ? `${typePath(cur.type)}/${cur.id}` : typePath(cur.type);
      const saved = await api({ path: qs(path, { context: 'edit' }), method: 'POST', data: buildPayload(cur, { orig, t, taxonomies: boot.taxonomies, dateTouched }) });
      const next = resourceFromRest(saved, t);
      next.builder = cur.builder || '';
      rememberEditorMode(next.id, editorMode);
      // ツリーの更新（移動前・移動後の親）
      const refreshTree = () => app.refreshTree({ type: next.type, parents: [orig ? orig.parent : 0, next.parent] });
      // 応答を待つ間に別の画面へ移っていたら、その画面の未保存の状態や表示は変えない
      if (!aliveRef.current) {
        refreshTree();
        return;
      }
      let fieldsLeft = null;
      if (cur.id && fieldsApi.current && fieldsApi.current.isDirty()) {
        fieldsLeft = await saveCustomFields();
        if (!aliveRef.current) {
          refreshTree();
          return;
        }
      } else if (cur.id && fieldsApi.current) {
        reloadCustomFields();
      }
      result[saveOutcome({ editedAfterSend: editGenRef.current !== gen, fieldsLeft })]({ cur, next, saved, refreshTree }, fieldsLeft);
    } catch (e) {
      notifyParent('save-failed');
      if (aliveRef.current) app.toast(errorMessage(e), 'error');
    } finally {
      if (aliveRef.current) setSaving(false);
      savingRef.current = false;
    }
  };

  return { save, saving, afterSave, chooseAfterSave, editorApi, fieldsApi };
}
