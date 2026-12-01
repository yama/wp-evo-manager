/**
 * 編集画面の「リビジョン」タブ（MODX のリビジョン画面にあたる）。
 *
 * 一覧と「このリビジョンに戻す」は /wpem/v1/revisions、比較は WordPress 標準の比較画面（revision.php）を
 * モーダルの iframe で開く。比較画面の差分表示・スライダーは WordPress の出来がよいため作り直さない。
 */
import { api, qs, errorMessage, formatDate, typePath } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Button, Icon, Modal, Spinner, EmptyState } from './ui';

const { useState, useEffect } = window.wp.element;

export default function RevisionsPanel({ resource, onRestored, onCount }) {
  const app = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [compare, setCompare] = useState(null);
  const [busy, setBusy] = useState(0);

  const load = async () => {
    try {
      const r = await api(qs('/wpem/v1/revisions', { post: resource.id }));
      setData(r);
      setError(null);
      if (onCount) onCount(r.revisions.filter((x) => !x.autosave).length);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    load();
  }, [resource.id, resource.modified]);

  const restore = async (rev) => {
    const ok = await app.confirm({
      title: 'このリビジョンに戻す',
      message: (
        <>
          <p>
            {formatDate(rev.date)}（{rev.author}）の内容に戻します。タイトル・本文・抜粋が置き換わります。
          </p>
          <p>現在の内容もリビジョンとして残るので、あとから元に戻せます。</p>
          {app.isDirty() && <p className="wpem-text-warning">保存していない変更は破棄されます。</p>}
        </>
      ),
      okLabel: '戻す',
    });
    if (!ok) return;
    setBusy(rev.id);
    try {
      await api({ path: '/wpem/v1/revisions/restore', method: 'POST', data: { id: rev.id } });
      app.toast('リビジョンの内容に戻しました。', 'success');
      onRestored();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(0);
    }
  };

  // 比較画面（WordPress 標準）で「このリビジョンを復元」された場合に備え、閉じたら最新の状態を確認する
  const closeCompare = async () => {
    setCompare(null);
    try {
      const p = await api(qs(`${typePath(resource.type)}/${resource.id}`, { context: 'edit', _fields: 'modified' }));
      if (p.modified !== resource.modified) {
        app.toast('比較画面でリビジョンが復元されたため、内容を読み込み直しました。', 'info');
        onRestored();
      }
    } catch (e) {
      /* noop */
    }
  };

  if (error) return <div className="wpem-notice wpem-notice--error">{error}</div>;
  if (!data) return <Spinner />;
  if (!data.supported) return <EmptyState icon="backup">この投稿タイプはリビジョンを保存しない設定です。</EmptyState>;

  const revisions = data.revisions;
  const saved = revisions.filter((r) => !r.autosave);

  return (
    <div className="wpem-panel wpem-panel--flush wpem-revisions">
      <div className="wpem-revisions__head">
        <span>
          <Icon name="backup" /> 保存のたびに WordPress がリビジョンを残します。
          {data.keep === 0 && <strong className="wpem-text-warning"> このサイトではリビジョンを保存しない設定です（WP_POST_REVISIONS）。</strong>}
          {data.keep > 0 && <span className="wpem-muted">（このサイトでは最新 {data.keep} 件まで保存）</span>}
        </span>
        {saved.length > 1 && (
          <Button icon="image-flip-horizontal" onClick={() => setCompare(saved[0])}>
            変更を比較
          </Button>
        )}
      </div>
      {revisions.length === 0 ? (
        <EmptyState icon="backup">まだリビジョンはありません。保存すると作成されます。</EmptyState>
      ) : (
        <table className="wpem-table">
          <thead>
            <tr>
              <th>日時</th>
              <th className="wpem-hide-sm">作成者</th>
              <th>種類</th>
              <th className="wpem-col-num wpem-hide-sm">文字数</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {revisions.map((rev) => (
              <tr key={rev.id} className={rev.current ? 'is-current' : ''}>
                <td className="wpem-nowrap">
                  {formatDate(rev.date)}
                  {rev.title && <div className="wpem-muted wpem-revisions__title">{rev.title}</div>}
                </td>
                <td className="wpem-hide-sm">{rev.author}</td>
                <td>
                  {rev.current ? <span className="wpem-badge wpem-badge--publish">現在の内容</span> : rev.autosave ? <span className="wpem-badge wpem-badge--pending">自動保存</span> : <span className="wpem-badge">リビジョン</span>}
                </td>
                <td className="wpem-col-num wpem-hide-sm">
                  {rev.length.toLocaleString()}
                  {!rev.current && rev.length !== data.current_length && (
                    <div className={`wpem-revisions__delta ${rev.length > data.current_length ? 'is-plus' : 'is-minus'}`}>
                      現在比 {rev.length > data.current_length ? '+' : ''}
                      {(rev.length - data.current_length).toLocaleString()}
                    </div>
                  )}
                </td>
                <td className="wpem-col-actions wpem-revisions__actions">
                  <Button variant="ghost" icon="image-flip-horizontal" onClick={() => setCompare(rev)}>
                    比較
                  </Button>
                  {!rev.current && (
                    <Button icon="undo" onClick={() => restore(rev)} busy={busy === rev.id} disabled={!!busy} title="このリビジョンに戻す">
                      <span className="wpem-hide-sm">このリビジョンに</span>戻す
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {compare && (
        <Modal title={`リビジョンの比較 — ${resource.title || '(無題)'}`} onClose={closeCompare} width="min(1200px, 96vw)">
          <iframe className="wpem-revisions__frame" src={compare.compare_url} title="リビジョンの比較（WordPress 標準）" />
        </Modal>
      )}
    </div>
  );
}
