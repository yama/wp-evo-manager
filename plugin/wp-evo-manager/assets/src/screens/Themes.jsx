/**
 * テーマ一覧と有効化。一覧はコア REST /wp/v2/themes、有効化は /wpem/v1/themes/activate を使う。
 */
import { api, boot, errorMessage, rendered } from '../lib/api';
import { useApp, classicHref } from '../lib/app-context';
import { Icon, Button, ScreenHeader, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;
const { __, _n, sprintf } = window.wp.i18n;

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
      title: __('Activate theme', 'wp-evo-manager'),
      /* translators: %s: theme name */
      message: sprintf(__('“%s” will be activated. The look of the public site changes immediately.', 'wp-evo-manager'), name),
      okLabel: __('Activate', 'wp-evo-manager'),
    });
    if (!ok) return;
    setBusy(t.stylesheet);
    try {
      await api({ path: '/wpem/v1/themes/activate', method: 'POST', data: { stylesheet: t.stylesheet } });
      /* translators: %s: theme name */
      app.toast(sprintf(__('Theme “%s” was activated.', 'wp-evo-manager'), name), 'success');
      // 本文エディタのスタイルは、新しいテーマのものを、再読み込みなしで次に開くエディタから使う
      api({ path: '/wpem/v1/editor-styles' })
        .then((conf) => {
          boot.editor = conf;
        })
        .catch(() => {});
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
        <ScreenHeader title={__('Themes', 'wp-evo-manager')} icon="admin-appearance" />
        <div className="wpem-notice wpem-notice--warning">{__('You do not have permission to switch themes.', 'wp-evo-manager')}</div>
      </div>
    );
  }

  /* translators: %d: number of items */
  const sub = themes ? sprintf(/* translators: %d: number of items */ _n('%d item', '%d items', themes.length, 'wp-evo-manager'), themes.length) : '';

  return (
    <div className="wpem-screen">
      <ScreenHeader title={__('Themes', 'wp-evo-manager')} icon="admin-appearance" sub={sub}>
        <a className="wpem-btn wpem-btn--default" href={classicHref(`${boot.site.admin}themes.php`, __('Themes (standard admin)', 'wp-evo-manager'))}>
          <Icon name="wordpress" />
          <span>{__('Open in the standard admin', 'wp-evo-manager')}</span>
        </a>
      </ScreenHeader>

      {error && <div className="wpem-notice wpem-notice--error">{error}</div>}

      {!themes ? (
        <Spinner />
      ) : themes.length === 0 ? (
        <EmptyState icon="admin-appearance">{__('No themes found.', 'wp-evo-manager')}</EmptyState>
      ) : (
        <div className="wpem-grid wpem-theme-grid">
          {themes.map((t) => {
            const active = t.status === 'active';
            const name = rendered(t.name);
            return (
              <div key={t.stylesheet} className={`wpem-card wpem-theme ${active ? 'is-active' : ''}`}>
                <div className="wpem-theme__shot">
                  {t.screenshot ? <img src={t.screenshot} alt="" loading="lazy" /> : <Icon name="admin-appearance" />}
                  {active && <span className="wpem-badge wpem-badge--active wpem-theme__badge">{__('Active', 'wp-evo-manager')}</span>}
                </div>
                <div className="wpem-theme__body">
                  <h3 className="wpem-theme__name">
                    {name} <span className="wpem-muted">{t.version}</span>
                  </h3>
                  <div className="wpem-muted wpem-theme__author">{stripTags(t.author && (t.author.rendered || t.author.raw))}</div>
                  <p className="wpem-theme__desc">{stripTags(t.description && (t.description.rendered || t.description.raw))}</p>
                  {t.template && t.template !== t.stylesheet && (
                    <p className="wpem-muted">
                      {sprintf(
                        /* translators: %s: parent theme directory name */
                        __('Parent theme: %s', 'wp-evo-manager'),
                        t.template
                      )}
                    </p>
                  )}
                  {t.is_block_theme && <p className="wpem-muted">{__('Block theme (the Site Editor opens in the standard admin)', 'wp-evo-manager')}</p>}
                </div>
                <div className="wpem-theme__actions">
                  {active ? (
                    <>
                      {boot.urls.customize && (
                        <a className="wpem-btn wpem-btn--default" href={boot.urls.customize} target="_blank" rel="noreferrer">
                          <Icon name="admin-customizer" />
                          <span>{__('Customize', 'wp-evo-manager')}</span>
                        </a>
                      )}
                      {t.is_block_theme && (
                        <a className="wpem-btn wpem-btn--default" href={`${boot.site.admin}site-editor.php`} target="_blank" rel="noreferrer">
                          <Icon name="edit" />
                          <span>{__('Site Editor', 'wp-evo-manager')}</span>
                        </a>
                      )}
                    </>
                  ) : (
                    <Button variant="primary" icon="yes" busy={busy === t.stylesheet} onClick={() => activate(t)}>
                      {__('Activate', 'wp-evo-manager')}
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
