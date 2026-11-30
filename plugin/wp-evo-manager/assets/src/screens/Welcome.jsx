/**
 * はじめに・困ったとき。
 *
 * 初回は自動で表示し、操作の要点（MODX 由来のツリー操作）と、WordPress 標準の管理画面へ戻す方法を伝える。
 * 他のプラグインの有効化状態には触れない（当プラグインは管理画面の表示だけを置き換えるため）。
 */
import { api, boot, errorMessage } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Button, Icon, ScreenHeader } from '../components/ui';
import RecoveryInfo from '../components/RecoveryInfo';

const { useState } = window.wp.element;

const TIPS = [
  { icon: 'networking', title: 'ツリーが中心', text: '左のツリーに固定ページの親子関係がそのまま並びます。投稿は「ブログ」、カスタム投稿タイプもツリーから開けます。' },
  { icon: 'move', title: 'ドラッグ＆ドロップ', text: 'ページを別のページの上端・下端へ落とすと並び替え、中央へ落とすとその子になります。' },
  { icon: 'menu-alt', title: '右クリック', text: 'ツリーの項目を右クリックすると、子ページの作成・複製・公開切替・ゴミ箱などができます。' },
  { icon: 'location', title: '親はツリーで選ぶ', text: '編集画面の「ツリーから選択」を押してから、ツリーで親にしたいページをクリックします。' },
  { icon: 'editor-code', title: 'エディタの切替', text: '本文はリッチテキストと HTML 直接編集を切り替えられます。HTML はそのまま保存されます。' },
  { icon: 'wordpress', title: 'WordPress の画面も使える', text: '上部メニュー「WordPress」から、コメントや他のプラグインの設定画面を右側に開けます。' },
];

export default function Welcome() {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const first = boot.welcome && boot.welcome.needed;

  const start = async () => {
    setBusy(true);
    try {
      await api({ path: '/wpem/v1/welcome/complete', method: 'POST' });
      boot.welcome.needed = false;
      app.navigate(href(''));
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wpem-screen wpem-welcome">
      <ScreenHeader title="はじめに・困ったとき" icon="sos">
        {first ? (
          <Button variant="primary" icon="yes" onClick={start} busy={busy}>
            はじめる
          </Button>
        ) : (
          <Button icon="admin-home" onClick={() => app.navigate(href(''))}>
            ホームへ
          </Button>
        )}
      </ScreenHeader>

      <section className="wpem-panel">
        <h2 className="wpem-panel__title">
          <Icon name="info-outline" /> Evo 管理画面について
        </h2>
        <p>
          MODX Evolution のツリーを中心とした操作感で、WordPress のコンテンツや設定を管理するための画面です。データは WordPress のものをそのまま使い、保存も WordPress の仕組み（権限・REST API・各プラグインの保存処理）で行います。
          <strong>公開サイトの表示や、他のプラグインの有効・無効には一切手を加えません。</strong>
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
          <Icon name="sos" /> 困ったときの戻し方（控えておいてください）
        </h2>
        <p>他のプラグインとの相性などで表示や操作に問題が起きたときは、次の方法で WordPress 標準の管理画面に戻せます。この画面は上部メニュー「サイト」→「はじめに・困ったとき」からいつでも開けます。</p>
        <RecoveryInfo />
      </section>

      {first && (
        <div className="wpem-inline">
          <Button variant="primary" icon="yes" onClick={start} busy={busy}>
            はじめる
          </Button>
        </div>
      )}
    </div>
  );
}
