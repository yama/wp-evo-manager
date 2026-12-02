/**
 * 編集ロック（同時編集の保護）。WordPress 標準の _edit_lock を /wpem/v1/lock（includes/class-edit-lock.php）で読み書きする。
 * 標準の編集画面・ブロックエディタも同じロックを見るので、どちらで開いても互いに効く。
 *
 * useEditLock(id, enabled) の status:
 *   off      … 対象外（新規作成・ゴミ箱の中・ロックの API が使えない）。保存は止めない
 *   checking … 開いた直後で、ロックを取りに行っている
 *   held     … 自分がロックを持っている。interval 秒ごと（既定 60 秒）に更新する
 *   locked   … 開いたとき、ほかのユーザーがロックしていた（引き継ぐ・戻る・閲覧だけを選んでもらう）
 *   viewing  … 「閲覧だけ」を選んだ。保存はできない
 *   lost     … 編集中に、ほかのユーザーに引き継がれた（更新の応答で分かる）。保存はできない
 * user はロックしているユーザー（{ id, name, avatar }）。viewing・lost で null なら、そのユーザーはもう編集していない。
 * acknowledged は、lost の知らせ（ダイアログ）を閉じて閲覧を続けているか。
 *
 * 画面が隠れている間も更新を続ける（標準も編集画面では heartbeat を止めない。標準は操作のない状態が 60 分続くと止めるが、
 * こちらは開いている間は持ち続ける。docs/PLAN.md 19 章）。
 * ブラウザーが隠れたタブのタイマーを間引いて更新が遅れても、画面に戻ったとき（visibilitychange・focus）にすぐ更新し、
 * その間に引き継がれていればそこで分かる（期限が切れただけなら取り直す）。
 * 画面を離れるとき（別の画面へ移る・タブを閉じる・クイック編集のパネルを閉じる）はロックを外す（ベストエフォート）。
 */
import { api } from './api';

const { useState, useEffect, useRef } = window.wp.element;

const path = (id) => `/wpem/v1/lock/${id}`;

// 画面を作り直すとき（保存後・外からの操作のあとの読み込み直し）は、外してすぐ取り直すことになる。
// 外す要求と取り直す要求が前後して、編集中にロックが外れたままにならないよう、外すのを少し待ち、同じ ID を開き直したら取りやめる
const RELEASE_DELAY = 800;
const pendingRelease = new Map();

/** ロックを外す。ページを閉じる途中でも届くよう keepalive で送る */
function release(id) {
  api({ path: path(id), method: 'DELETE', keepalive: true }).catch(() => {});
}

function scheduleRelease(id) {
  window.clearTimeout(pendingRelease.get(id));
  pendingRelease.set(
    id,
    window.setTimeout(() => {
      pendingRelease.delete(id);
      release(id);
    }, RELEASE_DELAY)
  );
}

function cancelRelease(id) {
  if (!pendingRelease.has(id)) return;
  window.clearTimeout(pendingRelease.get(id));
  pendingRelease.delete(id);
}

export function useEditLock(id, enabled) {
  const active = !!(id && enabled);
  const [state, setState] = useState({ status: active ? 'checking' : 'off', user: null, canTakeOver: true });
  // 状態はいつも stateRef を先に変えてから描画する（応答を待つ間の判断が、描画を待たずに新しい状態を読めるように）
  const stateRef = useRef(state);
  // 開いた直後のロックの取得（保存の前の確認は、これを待つ）
  const firstRef = useRef(Promise.resolve());
  const aliveRef = useRef(false);
  const intervalRef = useRef(60);
  const lastRef = useRef(0);

  const update = (next) => {
    if (!aliveRef.current) return;
    stateRef.current = { ...stateRef.current, ...next };
    setState(stateRef.current);
  };

  /** ロックを取る・更新する。応答（held・locked_by・can_take_over・interval）を返す。通信の失敗は例外 */
  const send = async (take = false) => {
    const r = await api({ path: path(id), method: 'POST', data: { take } });
    lastRef.current = Date.now();
    if (r.interval) intervalRef.current = r.interval;
    return r;
  };

  /** 持っているロックを更新する。引き継がれていたら lost にする。持ち続けているなら true */
  const refresh = async () => {
    let r;
    try {
      r = await send(false);
    } catch (e) {
      // 通信の失敗では止めない（次の更新でやり直す。保存は REST がそのまま判断する）
      return true;
    }
    if (!aliveRef.current || stateRef.current.status !== 'held') return stateRef.current.status === 'held';
    if (r.held) return true;
    if (r.locked_by) update({ status: 'lost', user: r.locked_by, canTakeOver: !!r.can_take_over, acknowledged: false });
    return false;
  };

  /** 閲覧だけ・引き継がれたあと: ロックしているユーザーがまだ編集しているかを見る（ロックはしない） */
  const watch = async () => {
    try {
      const r = await api(path(id));
      const s = stateRef.current.status;
      if (s === 'viewing' || s === 'lost') update({ user: r.locked_by || null, canTakeOver: !!r.can_take_over });
    } catch (e) {
      /* 次の確認でやり直す */
    }
  };

  useEffect(() => {
    if (!active) {
      stateRef.current = { status: 'off', user: null, canTakeOver: true };
      setState(stateRef.current);
      return undefined;
    }
    aliveRef.current = true;
    cancelRelease(id);
    stateRef.current = { status: 'checking', user: null, canTakeOver: true };
    setState(stateRef.current);
    let timer = 0;

    firstRef.current = send(false).then(
      (r) => {
        if (r.held) update({ status: 'held', user: null });
        else if (r.locked_by) update({ status: 'locked', user: r.locked_by, canTakeOver: !!r.can_take_over });
        else update({ status: 'off' });
      },
      () => update({ status: 'off' })
    );

    const tick = async () => {
      const s = stateRef.current.status;
      if (s === 'held') await refresh();
      else if (s === 'viewing' || s === 'lost') await watch();
      if (aliveRef.current) timer = window.setTimeout(tick, intervalRef.current * 1000);
    };
    firstRef.current.then(() => {
      if (aliveRef.current) timer = window.setTimeout(tick, intervalRef.current * 1000);
    });

    // 画面に戻ったら、すぐ更新する（隠れている間にタイマーが間引かれて更新が遅れた・止まっていた場合に、引き継がれたことをすぐ知らせる）
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || stateRef.current.status !== 'held') return;
      if (Date.now() - lastRef.current < 5000) return;
      refresh();
    };
    // ページを閉じる・ほかのページへ移るときはすぐ外す。戻る・進むでそのまま戻ってきたら（bfcache）取り直す
    const onPageHide = () => {
      if (stateRef.current.status === 'held') release(id);
    };
    const onPageShow = (e) => {
      if (e.persisted && stateRef.current.status === 'held') refresh();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      aliveRef.current = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      if (stateRef.current.status === 'held' || stateRef.current.status === 'checking') scheduleRelease(id);
    };
  }, [id, active]);

  return {
    ...state,
    /** いまの状態（保存の応答を待つ間などに、描画の時点より新しい状態を読む） */
    get: () => stateRef.current,
    /**
     * ほかのユーザーのロックを引き継ぐ。引き継げたら true（引き継ぎが許されていなければ false）。通信の失敗は例外。
     * 引き継いでも、この画面の状態は書き込めないまま（locked・viewing・lost）にする。画面は最新の内容で開き直し、
     * 開き直した画面が読み込みに成功してから held になる（古い内容のまま保存できる間をつくらない）。
     * この画面は held にならないので、離れるときにロックを外さない（開き直した画面がそのまま持つ）
     */
    async takeOver() {
      const r = await send(true);
      if (r.held) {
        update({ user: null });
        return true;
      }
      update({ user: r.locked_by || null, canTakeOver: !!r.can_take_over });
      return false;
    },
    /** 引き継がずに閲覧だけにする */
    viewOnly() {
      update({ status: 'viewing' });
    },
    /** 引き継がれたことの知らせを閉じて、閲覧を続ける */
    keepViewing() {
      update({ acknowledged: true });
    },
    /**
     * 保存の前の確認: 保存してよければ true。ロックを持っていなければ（閲覧だけ・引き継がれた）false。
     * 持っているときは、その場で更新して引き継がれていないことを確かめる（定期的な更新の前に引き継がれていても、黙って上書きしない）
     */
    async ensure() {
      await firstRef.current;
      const s = stateRef.current.status;
      if (s === 'off') return true;
      if (s !== 'held') return false;
      return refresh();
    },
  };
}
