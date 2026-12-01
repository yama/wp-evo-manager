/**
 * WordPress 標準の管理画面を右ペインの iframe で表示する（Evo 管理画面に専用画面がない機能・他プラグインの設定画面）。
 * iframe 内では管理メニューと管理バーを隠す（class-mode.php の print_embed_support）。
 */
import { boot } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Button, Icon, EmptyState } from '../components/ui';

const { useEffect, useRef, useState } = window.wp.element;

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

export default function Classic({ url, title }) {
  const app = useApp();
  const ref = useRef(null);
  const [current, setCurrent] = useState(url);
  const [docTitle, setDocTitle] = useState(title || '');
  const [loading, setLoading] = useState(true);

  // 標準の編集画面（WooCommerce の商品など）を開いているときは、ツリーでその投稿まで開いて選択する。
  // iframe 内で保存して新しい ID に移った場合も追従する。
  const postId = editedPostId(current);
  useEffect(() => {
    app.setCurrent(postId ? { id: postId, type: null } : null);
    if (postId) app.revealInTree(postId);
  }, [postId]);

  if (!url || !isAdminUrl(url)) return <EmptyState icon="warning">管理画面以外の URL は開けません。</EmptyState>;

  const onLoad = () => {
    setLoading(false);
    try {
      const w = ref.current.contentWindow;
      setCurrent(w.location.href);
      const h = w.document.querySelector('.wrap h1, h1');
      setDocTitle(h ? h.textContent.trim() : w.document.title.split('‹')[0].trim());
    } catch (e) {
      /* noop */
    }
  };

  return (
    <div className="wpem-classic">
      <div className="wpem-classic__bar">
        <Icon name="wordpress" />
        <strong>{docTitle || 'WordPress 標準画面'}</strong>
        <span className="wpem-muted wpem-classic__url">{current.replace(boot.site.admin, 'wp-admin/')}</span>
        {loading && <span className="wpem-muted">読み込み中…</span>}
        <span className="wpem-spacer" />
        <Button
          variant="ghost"
          icon="update"
          onClick={() => {
            setLoading(true);
            ref.current.contentWindow.location.reload();
          }}
        >
          再読み込み
        </Button>
        <a className="wpem-btn wpem-btn--ghost" href={current.includes('?') ? `${current}&wpem_classic=1` : `${current}?wpem_classic=1`} target="_blank" rel="noreferrer">
          <Icon name="external" />
          <span>新しいタブで開く</span>
        </a>
      </div>
      <iframe ref={ref} className="wpem-classic__frame" src={url} title={docTitle || 'WordPress 標準画面'} onLoad={onLoad} />
    </div>
  );
}
