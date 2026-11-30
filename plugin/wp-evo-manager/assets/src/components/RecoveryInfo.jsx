/**
 * 困ったときに標準の管理画面へ戻す方法（「はじめに」画面と設定画面で共通）。
 */
import { boot } from '../lib/api';

export default function RecoveryInfo() {
  const r = boot.recovery || {};
  return (
    <ol className="wpem-recovery">
      <li>
        <strong>表示や操作がおかしいとき</strong>
        <br />
        <a href={boot.urls.classic}>
          <code>{r.classicUrl}</code>
        </a>{' '}
        を開くと、あなたの表示が標準の管理画面に戻ります（管理バーからいつでも Evo 管理画面に戻せます）。
      </li>
      <li>
        <strong>管理画面に入れない・真っ白になるとき</strong>
        <br />
        FTP やサーバーのファイルマネージャーで <code>{r.pluginDir}</code> のフォルダー名を変更するか、削除してください。WordPress が自動でプラグインを無効として扱い、標準の管理画面に戻ります。
        当プラグインはコンテンツや他のプラグインの設定に手を加えないため、削除しても失われるのは当プラグインの表示設定だけです。
      </li>
      <li>
        <strong>サイト全体で止めたいとき</strong>
        <br />
        <code>wp-config.php</code> に <code>define( 'WPEM_DISABLE', true );</code> を追加すると、全ユーザーで標準の管理画面になります。
      </li>
    </ol>
  );
}
