/**
 * はじめに・困ったとき。
 *
 * 初回は自動で表示し、操作の要点（MODX 由来のツリー操作）と、WordPress 標準の管理画面へ戻す方法を伝える。
 * 他のプラグインの有効化状態には触れない（当プラグインは管理画面の表示だけを置き換えるため）。
 */
import { api, boot, errorMessage, updateBoot } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Button, Icon, ScreenHeader } from '../components/ui';
import RecoveryInfo from '../components/RecoveryInfo';

const { useState, createInterpolateElement } = window.wp.element;
const { __ } = window.wp.i18n;

const TIPS = [
  { icon: 'networking', title: __('The tree is the center', 'wp-evo-manager'), text: __('The tree on the left shows the parent–child hierarchy of pages as it is. Posts are under “Blog”, and custom post types can also be opened from the tree.', 'wp-evo-manager') },
  { icon: 'move', title: __('Drag and drop', 'wp-evo-manager'), text: __('Drop a page on the top or bottom edge of another page to reorder it, or on the middle to make it a child of that page.', 'wp-evo-manager') },
  { icon: 'menu-alt', title: __('Right-click', 'wp-evo-manager'), text: __('Right-click a tree item to create a child page, duplicate it, toggle its published state, move it to the trash, and more.', 'wp-evo-manager') },
  { icon: 'location', title: __('Pick the parent in the tree', 'wp-evo-manager'), text: __('On the edit screen, press “Select from tree”, then click the page in the tree that you want as the parent.', 'wp-evo-manager') },
  { icon: 'editor-code', title: __('Switching editors', 'wp-evo-manager'), text: __('The content can be switched between rich text and direct HTML editing. HTML is saved as is.', 'wp-evo-manager') },
  { icon: 'wordpress', title: __('WordPress screens are available too', 'wp-evo-manager'), text: __('From the “WordPress” top menu, you can open comments and other plugins’ settings screens on the right.', 'wp-evo-manager') },
];

export default function Welcome() {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const first = boot.welcome && boot.welcome.needed;

  const start = async () => {
    setBusy(true);
    try {
      await api({ path: '/wpem/v1/welcome/complete', method: 'POST' });
      updateBoot('welcome', { needed: false });
      app.navigate(href(''));
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wpem-screen wpem-welcome">
      <ScreenHeader title={__('Getting started & help', 'wp-evo-manager')} icon="sos">
        {first ? (
          <Button variant="primary" icon="yes" onClick={start} busy={busy}>
            {__('Get started', 'wp-evo-manager')}
          </Button>
        ) : (
          <Button icon="admin-home" onClick={() => app.navigate(href(''))}>
            {__('Go to Home', 'wp-evo-manager')}
          </Button>
        )}
      </ScreenHeader>

      <section className="wpem-panel">
        <h2 className="wpem-panel__title">
          <Icon name="info-outline" /> {__('About Evo Manager', 'wp-evo-manager')}
        </h2>
        <p>
          {createInterpolateElement(
            __('This screen lets you manage WordPress content and settings with the tree-centered feel of MODX Evolution. It uses the WordPress data as is, and saves through WordPress itself (capabilities, the REST API and each plugin’s save handling). <strong>It never changes how the public site is displayed or whether other plugins are active.</strong>', 'wp-evo-manager'),
            { strong: <strong /> }
          )}
        </p>
        <div className="wpem-tips">
          {TIPS.map((t) => (
            <div key={t.title} className="wpem-tip">
              <Icon name={t.icon} />
              <div>
                <strong>{t.title}</strong>
                <p>{t.text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="wpem-panel wpem-panel--notice">
        <h2 className="wpem-panel__title">
          <Icon name="sos" /> {__('How to switch back if something goes wrong (keep a note of this)', 'wp-evo-manager')}
        </h2>
        <p>{__('If a conflict with another plugin or the like causes display or operation problems, you can return to the standard WordPress admin in the following ways. You can open this screen at any time from the top menu “Site” → “Getting started & help”.', 'wp-evo-manager')}</p>
        <RecoveryInfo />
      </section>

      {first && (
        <div className="wpem-inline">
          <Button variant="primary" icon="yes" onClick={start} busy={busy}>
            {__('Get started', 'wp-evo-manager')}
          </Button>
        </div>
      )}
    </div>
  );
}
