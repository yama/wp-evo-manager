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
 *   idle     … 操作のない状態が続いたので、ロックの更新をやめて外した。保存はできない（再開は開き直す）
 * user はロックしているユーザー（{ id, name, avatar }）。viewing・lost で null なら、そのユーザーはもう編集していない。
 * acknowledged は、lost・idle の知らせ（ダイアログ）を閉じて閲覧を続けているか。
 *
 * 画面が隠れている間も更新を続ける（標準も編集画面では heartbeat を止めない）。ただし標準の heartbeat が 60 分操作のない状態で
 * 止まってロックが切れるのに合わせ、操作（キー・マウス・タッチ・入力。本文エディタの iframe の中も）のない状態が idle 秒
 * （サーバーが返す。既定 3600 秒、フィルター wpem_edit_lock_idle）続いたら、更新をやめてロックを外す（idle。docs/PLAN.md 19 章）。
 * ブラウザーが隠れたタブのタイマーを間引いて更新が遅れても、画面に戻ったとき（visibilitychange・focus）にすぐ更新し、
 * その間に引き継がれていればそこで分かる（期限が切れただけなら取り直す）。
 * 画面を離れるとき（別の画面へ移る・タブを閉じる・クイック編集のパネルを閉じる）はロックを外す（ベストエフォート）。
 */
import { api, qs } from './api';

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

/** 操作とみなすイベント（標準の heartbeat はマウスの移動・キー・タッチを見る）。画面の切り替え（focus など）は含めない */
const ACTIVITY_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'input'];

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
  // 操作のない状態で外すまでの秒数（0 なら外さない）と、最後に操作した時刻
  const idleRef = useRef(3600);
  const activeAtRef = useRef(Date.now());

  /** 操作のない状態が idle 秒を過ぎたか */
  const isIdle = () => idleRef.current > 0 && Date.now() - activeAtRef.current >= idleRef.current * 1000;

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
    if (typeof r.idle === 'number') idleRef.current = r.idle;
    return r;
  };

  /** 操作のない状態が続いた: 更新をやめてロックを外し、閲覧だけにする（入力は画面に残す） */
  const goIdle = () => {
    if (stateRef.current.status !== 'held') return;
    update({ status: 'idle', user: null, acknowledged: false });
    release(id);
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
      if (s === 'held' && isIdle()) goIdle();
      else if (s === 'held') await refresh();
      else if (s === 'viewing' || s === 'lost') await watch();
      if (aliveRef.current) timer = window.setTimeout(tick, intervalRef.current * 1000);
    };
    firstRef.current.then(() => {
      if (aliveRef.current) timer = window.setTimeout(tick, intervalRef.current * 1000);
    });

    // 画面に戻ったら、すぐ更新する（隠れている間にタイマーが間引かれて更新が遅れた・止まっていた場合に、引き継がれたことをすぐ知らせる）
    // 長く離れていて操作のない時間が過ぎていたら、取り直さずに外す（隠れている間にタイマーが遅れて、まだ外していなかった場合）
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || stateRef.current.status !== 'held') return;
      if (isIdle()) {
        goIdle();
        return;
      }
      if (Date.now() - lastRef.current < 5000) return;
      refresh();
    };

    // 操作の見張り。本文エディタ（TinyMCE）は同じオリジンの iframe なので、その中の操作も拾う（見つけたときに足す）
    activeAtRef.current = Date.now();
    const onActivity = () => {
      activeAtRef.current = Date.now();
    };
    const watched = [];
    const watchDoc = (doc) => {
      if (!doc || watched.includes(doc)) return;
      watched.push(doc);
      ACTIVITY_EVENTS.forEach((ev) => doc.addEventListener(ev, onActivity, { capture: true, passive: true }));
    };
    const watchFrames = () => {
      document.querySelectorAll('iframe').forEach((f) => {
        try {
          watchDoc(f.contentDocument);
        } catch (e) {
          /* ほかのオリジンの iframe は見ない */
        }
      });
    };
    watchDoc(document);
    // 期限の時刻に確かめる。その間に操作があれば、次の期限まで待ち直す
    let idleTimer = 0;
    const checkIdle = () => {
      if (!aliveRef.current) return;
      watchFrames();
      const s = stateRef.current.status;
      if (s === 'held' && isIdle()) {
        goIdle();
        return;
      }
      if (s === 'idle') return;
      const wait = idleRef.current > 0 ? activeAtRef.current + idleRef.current * 1000 - Date.now() : 60000;
      idleTimer = window.setTimeout(checkIdle, Math.min(60000, Math.max(1000, wait)));
    };
    // iframe の中にフォーカスが移ったら（本文エディタをクリックした）、すぐ見張りに足す
    const onBlur = () => window.setTimeout(watchFrames, 0);
    firstRef.current.then(checkIdle);
    // ページを閉じる・ほかのページへ移るときはすぐ外す。戻る・進むでそのまま戻ってきたら（bfcache）取り直す
    const onPageHide = () => {
      if (stateRef.current.status === 'held') release(id);
    };
    const onPageShow = (e) => {
      if (e.persisted && stateRef.current.status === 'held') refresh();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      aliveRef.current = false;
      window.clearTimeout(timer);
      window.clearTimeout(idleTimer);
      watched.forEach((doc) => {
        try {
          ACTIVITY_EVENTS.forEach((ev) => doc.removeEventListener(ev, onActivity, { capture: true }));
        } catch (e) {
          /* 外れた iframe */
        }
      });
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      if (stateRef.current.status === 'held' || stateRef.current.status === 'checking') scheduleRelease(id);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ロックを取り直すのは id・active が変わったときだけ。goIdle・refresh・send・watch は描画のたびに作り直す関数で、最新の値は ref で見る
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
    /**
     * 操作がなくて外したあとの再開: ロックを取り直す。取れたら 'held'（この画面は書き込めないまま。最新の内容で開き直す）、
     * ほかのユーザーが編集中なら 'locked'（開いたときと同じダイアログで、引き継ぐ・閲覧だけ・戻るを選んでもらう）。
     * 引き継ぎ（take）はしない。通信の失敗は例外
     */
    async resume() {
      activeAtRef.current = Date.now();
      const r = await send(false);
      if (r.held) {
        update({ user: null });
        return 'held';
      }
      if (r.locked_by) {
        update({ status: 'locked', user: r.locked_by, canTakeOver: !!r.can_take_over });
        return 'locked';
      }
      return 'off';
    },
    /** 引き継がずに閲覧だけにする */
    viewOnly() {
      update({ status: 'viewing' });
    },
    /** 引き継がれた・操作がなくて外したことの知らせを閉じて、閲覧を続ける */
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

/** /locks が一度に受け付ける ID の数（includes/class-edit-lock.php の maxItems） */
const LOCKS_MAX = 500;

/**
 * ツリー・一覧の「編集中」の印: 表示中の ids のうち、ほかのユーザーが編集中のもの（id → { id, name, avatar }）。
 * 自分のロックは含まない（サーバーがほかのユーザーのものだけを返す）。
 * 標準の一覧は heartbeat で表示中の投稿のロックを確かめ直す。同じく、表示中の ID を /locks でまとめて確かめる:
 * 表示する ID が変わったとき（少し待ってまとめる）・interval 秒ごと（既定 60 秒。画面が隠れている間は休む）・画面に戻ったとき。
 * 確かめられなかったときは、前の印のまま（次の確認でやり直す）。docs/PLAN.md 19 章
 */
export function useLockMarks(ids) {
  const key = [...new Set(ids.filter(Boolean))].sort((a, b) => a - b).join(',');
  const [marks, setMarks] = useState({});
  const intervalRef = useRef(60);

  useEffect(() => {
    if (!key) {
      setMarks({});
      return undefined;
    }
    const list = key.split(',');
    let alive = true;
    let timer = 0;
    let last = 0;
    const check = async () => {
      if (document.visibilityState === 'hidden') return;
      last = Date.now();
      try {
        const chunks = [];
        for (let i = 0; i < list.length; i += LOCKS_MAX) chunks.push(list.slice(i, i + LOCKS_MAX));
        const rs = await Promise.all(chunks.map((c) => api(qs('/wpem/v1/locks', { ids: c.join(',') }))));
        if (!alive) return;
        const next = {};
        rs.forEach((r) => Object.assign(next, r.locks || {}));
        if (rs[0] && rs[0].interval) intervalRef.current = rs[0].interval;
        setMarks(next);
      } catch (e) {
        /* 次の確認でやり直す */
      }
    };
    const loop = () => {
      timer = window.setTimeout(async () => {
        await check();
        if (alive) loop();
      }, intervalRef.current * 1000);
    };
    // 枝を続けて開いたときなどに、要求をまとめる
    const first = window.setTimeout(check, 300);
    loop();
    const onReturn = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 5000) check();
    };
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      alive = false;
      window.clearTimeout(first);
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [key]);

  return marks;
}
