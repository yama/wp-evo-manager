/**
 * テーマ一覧と有効化。一覧はコア REST /wp/v2/themes、有効化は /wpem/v1/themes/activate を使う。
 */
import { api, boot, errorMessage, rendered } from '../lib/api';
import { useApp, classicHref } from '../lib/app-context';
import { Icon, Button, ScreenHeader, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;

/** タグを除去してテキストにする（DOMParser はスクリプトや画像の読み込みを実行しない） */
function stripTags(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  return doc.body.textContent || '';
}

export default function Themes() {
  const app = useApp();
  const [themes, setThemes] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = async () => {
    try {
      const list = await api({ path: '/wp/v2/themes' });
      // 有効なテーマを先頭に
      list.sort((a, b) => (a.status === 'active' ? -1 : b.status === 'active' ? 1 : rendered(a.name).localeCompare(rendered(b.name))));
      setThemes(list);
      setError('');
    } catch (e) {
      setThemes([]);
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const activate = async (t) => {
    const name = rendered(t.name);
    const ok = await app.confirm({
      title: 'テーマを有効化',
      message: `「${name}」を有効化します。公開サイトの見た目がすぐに切り替わります。`,
      okLabel: '有効化',
    });
    if (!ok) return;
    setBusy(t.stylesheet);
    try {
      await api({ path: '/wpem/v1/themes/activate', method: 'POST', data: { stylesheet: t.stylesheet } });
      app.toast(`テーマ「${name}」を有効化しました。`, 'success');
      await load();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy('');
    }
  };

  if (!boot.user.caps.switch_themes) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title="テーマ" icon="admin-appearance" />
        <div className="wpem-notice wpem-notice--warning">テーマを変更する権限がありません。</div>
      </div>
    );
  }

  return (
    <div className="wpem-screen">
      <ScreenHeader title="テーマ" icon="admin-appearance" sub={themes ? `${themes.length} 件` : ''}>
        <a className="wpem-btn wpem-btn--default" href={classicHref(`${boot.site.admin}themes.php`, 'テーマ（標準画面）')}>
          <Icon name="wordpress" />
          <span>標準画面で開く</span>
        </a>
      </ScreenHeader>

      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}

      {!themes ? (
        <Spinner />
      ) : themes.length === 0 ? (
        <EmptyState icon="admin-appearance">テーマが見つかりません。</EmptyState>
      ) : (
        <div className="wpem-grid wpem-theme-grid">
          {themes.map((t) => {
            const active = t.status === 'active';
            const name = rendered(t.name);
            return (
              <div key={t.stylesheet} className={`wpem-card wpem-theme ${active ? 'is-active' : ''}`}>
                <div className="wpem-theme__shot">
                  {t.screenshot ? <img src={t.screenshot} alt="" loading="lazy" /> : <Icon name="admin-appearance" />}
                  {active && <span className="wpem-badge wpem-badge--active wpem-theme__badge">有効</span>}
                </div>
                <div className="wpem-theme__body">
                  <h3 className="wpem-theme__name">
                    {name} <span className="wpem-muted">{t.version}</span>
                  </h3>
                  <div className="wpem-muted wpem-theme__author">{stripTags(t.author && (t.author.rendered || t.author.raw))}</div>
                  <p className="wpem-theme__desc">{stripTags(t.description && (t.description.rendered || t.description.raw))}</p>
                  {t.template && t.template !== t.stylesheet && <p className="wpem-muted">親テーマ: {t.template}</p>}
                  {t.is_block_theme && <p className="wpem-muted">ブロックテーマ（サイトエディターは標準画面で編集します）</p>}
                </div>
                <div className="wpem-theme__actions">
                  {active ? (
                    <>
                      {boot.urls.customize && (
                        <a className="wpem-btn wpem-btn--default" href={boot.urls.customize} target="_blank" rel="noreferrer">
                          <Icon name="admin-customizer" />
                          <span>カスタマイズ</span>
                        </a>
                      )}
                      {t.is_block_theme && (
                        <a className="wpem-btn wpem-btn--default" href={`${boot.site.admin}site-editor.php`} target="_blank" rel="noreferrer">
                          <Icon name="edit" />
                          <span>サイトエディター</span>
                        </a>
                      )}
                    </>
                  ) : (
                    <Button variant="primary" icon="yes" busy={busy === t.stylesheet} onClick={() => activate(t)}>
                      有効化
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
