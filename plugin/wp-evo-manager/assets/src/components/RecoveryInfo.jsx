/**
 * 困ったときに標準の管理画面へ戻す方法（「はじめに」画面と設定画面で共通）。
 */
import { boot } from '../lib/api';

const { createInterpolateElement } = window.wp.element;
const { __ } = window.wp.i18n;

export default function RecoveryInfo() {
  const r = boot.recovery || {};
  return (
    <ol className="wpem-recovery">
      <li>
        <strong>{__('When the display or behavior looks wrong', 'wp-evo-manager')}</strong>
        <br />
        {createInterpolateElement(__('Open <url /> to return your view to the standard admin (you can switch back to Evo Manager at any time from the admin bar).', 'wp-evo-manager'), {
          url: (
            <a href={boot.urls.classic}>
              <code>{r.classicUrl}</code>
            </a>
          ),
        })}
      </li>
      <li>
        <strong>{__('When you cannot get into the admin or it shows a blank page', 'wp-evo-manager')}</strong>
        <br />
        {createInterpolateElement(__('Using FTP or your server’s file manager, rename or delete the <dir /> folder. WordPress will automatically treat the plugin as inactive and return to the standard admin.', 'wp-evo-manager'), { dir: <code>{r.pluginDir}</code> })}{' '}
        {__('This plugin does not modify content or other plugins’ settings, so deleting it only loses this plugin’s own display settings.', 'wp-evo-manager')}
      </li>
      <li>
        <strong>{__('When you want to turn it off for the whole site', 'wp-evo-manager')}</strong>
        <br />
        {createInterpolateElement(__('Add <define /> to <file /> to use the standard admin for all users.', 'wp-evo-manager'), {
          file: <code>wp-config.php</code>,
          define: <code>{"define( 'WPEM_DISABLE', true );"}</code>,
        })}
      </li>
    </ol>
  );
}
