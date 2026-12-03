/**
 * WordPress 標準の管理画面を右ペインの iframe で表示する（Evo 管理画面に専用画面がない機能・他プラグインの設定画面）。
 * iframe 内では管理メニューと管理バーを隠す（class-mode.php の print_embed_support）。
 */
import { boot } from '../lib/api';
import { href, useApp } from '../lib/app-context';
import { Button, Icon, EmptyState } from '../components/ui';

const { useEffect, useRef, useState } = window.wp.element;
const { __ } = window.wp.i18n;

/** 標準の編集画面（post.php?post=ID&action=edit）なら、その投稿 ID。 */
function editedPostId(url) {
  try {
    const u = new URL(url, window.location.href);
    if (!/\/post\.php$/.test(u.pathname) || u.searchParams.get('action') !== 'edit') return 0;
    return parseInt(u.searchParams.get('post'), 10) || 0;
  } catch (e) {
    return 0;
  }
}

function isAdminUrl(url) {
  try {
    const u = new URL(url, window.location.href);
    const admin = new URL(boot.site.admin, window.location.href);
    return u.origin === admin.origin && u.pathname.startsWith(admin.pathname);
  } catch (e) {
    return false;
  }
}

/** URL に wpem_classic=1（振り替えを止める指定）を付ける。ハッシュは保つ。 */
function withClassicParam(url) {
  try {
    const u = new URL(url, window.location.href);
    u.searchParams.set('wpem_classic', '1');
    return u.toString();
  } catch (e) {
    return url;
  }
}

export default function Classic({ url, title }) {
  const app = useApp();
  const ref = useRef(null);
  const [current, setCurrent] = useState(url);
  const [docTitle, setDocTitle] = useState(title || '');
  const [loading, setLoading] = useState(true);
  // iframe 内の文書ごとの「入力があったか」。読み込み完了（load）を待たずに見張り始めるため、文書ごとに覚えておく
  const docState = useRef(new WeakMap());

  /**
   * iframe 内の標準画面で入力したら、未保存として扱う（ツリーなどで画面を移るときに確認が出るように）。
   * iframe を外しても中のページの「離れる前の確認」は動かないため、こちらで代わりに見る。
   * 同じオリジンのページだけが対象（管理画面なので通常は同じ）。
   */
  const watchInputs = (doc) => {
    let st = docState.current.get(doc);
    if (st) return st;
    st = { dirty: false, mark: null };
    st.mark = () => {
      st.dirty = true;
      app.setDirty(true);
    };
    docState.current.set(doc, st);
    // 見張りを付ける前の入力（埋め込まれたページの head のスクリプトが記録する。class-mode.php の print_embed_support）
    if (doc.defaultView && doc.defaultView.wpemEmbedDirty) st.mark();
    // 保存する内容を送るフォーム（method="post"。投稿の編集・設定など）の中の入力だけを数える。
    // 一覧の検索・絞り込み（method="get"）や行のチェックボックスでは、確認を出さない
    const markIfPostForm = (e) => {
      const form = e.target && e.target.closest && e.target.closest('form');
      if (form && (form.getAttribute('method') || '').toLowerCase() === 'post') st.mark();
    };
    doc.addEventListener('input', markIfPostForm, true);
    doc.addEventListener('change', markIfPostForm, true);
    return st;
  };

  // 埋め込まれたページは、入力するとすぐこの関数を呼ぶ（head のスクリプト。見張りを付ける前の入力も取りこぼさない）
  useEffect(() => {
    window.wpemEmbedInput = (doc) => {
      try {
        if (ref.current && doc === ref.current.contentDocument) watchInputs(doc).mark();
      } catch (e) {
        /* noop */
      }
    };
    return () => {
      delete window.wpemEmbedInput;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 画面を開いたときに 1 度だけ登録する。watchInputs は描画のたびに作り直す関数で、中では ref を見る
  }, []);

  // 読み込み中（画像やスクリプトを待っている間）でも入力できるため、新しい文書ができたらすぐ見張り始める
  // （head のスクリプトが動かないページの予備）
  useEffect(() => {
    const timer = setInterval(() => {
      try {
        const doc = ref.current && ref.current.contentDocument;
        if (doc && doc.documentElement) watchInputs(doc);
      } catch (e) {
        /* 別オリジンなどで中を読めない */
      }
    }, 100);
    return () => clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 画面を開いたときに 1 度だけタイマーを始める。watchInputs は描画のたびに作り直す関数で、中では ref を見る
  }, []);

  // 標準の編集画面（WooCommerce の商品など）を開いているときは、ツリーでその投稿まで開いて選択する。
  // iframe 内で保存して新しい ID に移った場合も追従する。
  const postId = editedPostId(current);
  useEffect(() => {
    app.setCurrent(postId ? { id: postId, type: null } : null);
    if (postId) app.revealInTree(postId);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いている投稿（postId）が変わったときだけ動かす。app は状態が変わるたびに新しくなり、足すとそのたびにツリーを開き直す
  }, [postId]);

  // ツリー・一覧の操作（lib/content-actions.js の contentChanged）が、この画面で開いている投稿を変えたとき（screens/ResourceEdit.jsx と同じ考え方）:
  //   - もう開けない（完全に削除した）: 一覧へ移る
  //   - ゴミ箱へ移した・ゴミ箱から戻した（確認の文で、未保存の変更が破棄されることを伝えている）、または未保存の変更がない: 開き直す
  //   - 未保存の変更がある: 入力を残す（標準の画面の項目だけを、サーバーの値に合わせることはできないため）
  const postIdRef = useRef(postId);
  postIdRef.current = postId;
  useEffect(
    () =>
      app.treeBus.on((ev) => {
        const id = postIdRef.current;
        if (ev.kind !== 'content-changed' || !id || !ev.ids.includes(id)) return;
        if (ev.gone) {
          app.navigate(href(ev.type ? `list/${ev.type}` : 'home'), { force: true });
          return;
        }
        if (ev.reload || !app.isDirty()) app.navigate(href(`resource/${id}`), { force: true });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 購読は 1 度だけ。最初の描画の app を使い続け、開いている投稿は postIdRef で見る
    []
  );

  if (!url || !isAdminUrl(url)) return <EmptyState icon="warning">{__('Only admin URLs can be opened.', 'wp-evo-manager')}</EmptyState>;

  const onLoad = () => {
    setLoading(false);
    try {
      const w = ref.current.contentWindow;
      // 読み込み直した（保存して移動した・再読み込みした）ので、前のページの未保存の状態は消す。
      // ただし、このページで読み込み中に入力し始めていたら、その入力は未保存として残す
      const st = watchInputs(w.document);
      app.setDirty(st.dirty);
      setCurrent(w.location.href);
      const h = w.document.querySelector('.wrap h1, h1');
      setDocTitle(h ? h.textContent.trim() : w.document.title.split('‹')[0].trim());
      watchEditors(w, st);
    } catch (e) {
      // 別オリジンなどで中を読めない
      app.setDirty(false);
    }
  };

  /** エディタの入力を見る（エディタのスクリプトが動いたあと、読み込み完了時に付ける） */
  const watchEditors = (w, st) => {
    const mark = st.mark;
    // クラシックエディタ（TinyMCE）の本文は別の iframe の中なので、エディタのイベントで見る
    if (w.tinymce) {
      const attach = (ed) => ed && ed.on && ed.on('change input undo redo', mark);
      (w.tinymce.editors || []).forEach(attach);
      w.tinymce.on('AddEditor', (e) => attach(e.editor));
    }
    // ブロックエディターは、編集中の投稿が未保存かどうかをデータストアで見る
    if (w.wp && w.wp.data && w.wp.data.select('core/editor')) {
      w.wp.data.subscribe(() => {
        try {
          app.setDirty(!!w.wp.data.select('core/editor').isEditedPostDirty());
        } catch (e) {
          /* noop */
        }
      });
    }
  };

  return (
    <div className="wpem-classic">
      <div className="wpem-classic__bar">
        <Icon name="wordpress" />
        <strong>{docTitle || __('Standard WordPress admin page', 'wp-evo-manager')}</strong>
        <span className="wpem-muted wpem-classic__url">{current.replace(boot.site.admin, 'wp-admin/')}</span>
        {loading && <span className="wpem-muted">{__('Loading…', 'wp-evo-manager')}</span>}
        <span className="wpem-spacer" />
        <Button
          variant="ghost"
          icon="update"
          onClick={() => {
            setLoading(true);
            ref.current.contentWindow.location.reload();
          }}
        >
          {__('Reload', 'wp-evo-manager')}
        </Button>
        <a className="wpem-btn wpem-btn--ghost" href={withClassicParam(current)} target="_blank" rel="noreferrer">
          <Icon name="external" />
          <span>{__('Open in a new tab', 'wp-evo-manager')}</span>
        </a>
      </div>
      {/* wpem_classic=1: Evo 管理画面への振り替えを止める（iframe からの読み込みかをブラウザが知らせない環境でも、標準画面を表示する） */}
      <iframe ref={ref} className="wpem-classic__frame" src={withClassicParam(url)} title={docTitle || __('Standard WordPress admin page', 'wp-evo-manager')} onLoad={onLoad} />
    </div>
  );
}
