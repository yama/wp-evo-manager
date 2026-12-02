/**
 * 編集画面の「リビジョン」タブ（MODX のリビジョン画面にあたる）。
 *
 * 一覧と「このリビジョンに戻す」は /wpem/v1/revisions、比較は WordPress 標準の比較画面（revision.php）を
 * モーダルの iframe で開く。比較画面の差分表示・スライダーは WordPress の出来がよいため作り直さない。
 */
import { api, qs, errorMessage, formatDate, typePath } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Button, Icon, Modal, Spinner, EmptyState } from './ui';

const { useState, useEffect, createInterpolateElement } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

/**
 * readOnly: 戻す操作を出さない（編集ロックを持っていない間。閲覧だけ・ほかのユーザーに引き継がれた）。
 * beforeWrite: 戻す直前の確認（編集ロックをまだ持っているか。false なら送らない。知らせるのは呼び出し側）
 */
export default function RevisionsPanel({ resource, onRestored, onCount, readOnly = false, beforeWrite }) {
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
      title: __('Revert to this revision', 'wp-evo-manager'),
      message: (
        <>
          <p>
            {sprintf(/* translators: 1: revision date, 2: author name */ __('The content will be reverted to the revision from %1$s (%2$s). The title, content, and excerpt will be replaced.', 'wp-evo-manager'), formatDate(rev.date), rev.author)}
          </p>
          <p>{__('The current content is also kept as a revision, so you can undo this later.', 'wp-evo-manager')}</p>
          {app.isDirty() && <p className="wpem-text-warning">{__('Unsaved changes will be discarded.', 'wp-evo-manager')}</p>}
        </>
      ),
      okLabel: __('Revert', 'wp-evo-manager'),
    });
    if (!ok) return;
    setBusy(rev.id);
    try {
      if (beforeWrite && !(await beforeWrite())) return;
      await api({ path: '/wpem/v1/revisions/restore', method: 'POST', data: { id: rev.id } });
      app.toast(__('Reverted to the revision.', 'wp-evo-manager'), 'success');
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
        app.toast(__('A revision was restored on the comparison screen, so the content was reloaded.', 'wp-evo-manager'), 'info');
        onRestored();
      }
    } catch (e) {
      /* noop */
    }
  };

  if (error) return <div className="wpem-notice wpem-notice--error">{error}</div>;
  if (!data) return <Spinner />;
  if (!data.supported) return <EmptyState icon="backup">{__('This post type is configured not to keep revisions.', 'wp-evo-manager')}</EmptyState>;

  const revisions = data.revisions;
  const saved = revisions.filter((r) => !r.autosave);
  /* translators: %s: content title */
  const compareTitle = sprintf(__('Compare revisions — %s', 'wp-evo-manager'), resource.title || __('(no title)', 'wp-evo-manager'));

  return (
    <div className="wpem-panel wpem-panel--flush wpem-revisions">
      <div className="wpem-revisions__head">
        <span>
          <Icon name="backup" />{' '}
          {data.keep > 0
            ? createInterpolateElement(
                sprintf(
                  /* translators: %d: number of revisions kept */
                  _n('WordPress keeps a revision every time you save. <span>(This site keeps only the latest %d.)</span>', 'WordPress keeps a revision every time you save. <span>(This site keeps only the latest %d.)</span>', data.keep, 'wp-evo-manager'),
                  data.keep
                ),
                { span: <span className="wpem-muted" /> }
              )
            : __('WordPress keeps a revision every time you save.', 'wp-evo-manager')}
          {data.keep === 0 && <strong className="wpem-text-warning"> {__('This site is configured not to keep revisions (WP_POST_REVISIONS).', 'wp-evo-manager')}</strong>}
        </span>
        {saved.length > 1 && (
          <Button icon="image-flip-horizontal" onClick={() => setCompare(saved[0])}>
            {__('Compare changes', 'wp-evo-manager')}
          </Button>
        )}
      </div>
      {revisions.length === 0 ? (
        <EmptyState icon="backup">{__('There are no revisions yet. One is created when you save.', 'wp-evo-manager')}</EmptyState>
      ) : (
        <table className="wpem-table">
          <thead>
            <tr>
              <th>{__('Date and time', 'wp-evo-manager')}</th>
              <th className="wpem-hide-sm">{_x('Author', 'revision', 'wp-evo-manager')}</th>
              <th>{__('Type', 'wp-evo-manager')}</th>
              <th className="wpem-col-num wpem-hide-sm">{__('Characters', 'wp-evo-manager')}</th>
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
                  {rev.current ? <span className="wpem-badge wpem-badge--publish">{__('Current content', 'wp-evo-manager')}</span> : rev.autosave ? <span className="wpem-badge wpem-badge--pending">{__('Autosave', 'wp-evo-manager')}</span> : <span className="wpem-badge">{__('Revision', 'wp-evo-manager')}</span>}
                </td>
                <td className="wpem-col-num wpem-hide-sm">
                  {rev.length.toLocaleString()}
                  {!rev.current && rev.length !== data.current_length && (
                    <div className={`wpem-revisions__delta ${rev.length > data.current_length ? 'is-plus' : 'is-minus'}`}>
                      {sprintf(/* translators: %s: signed difference in the number of characters (e.g. +120) */ __('%s vs. current', 'wp-evo-manager'), `${rev.length > data.current_length ? '+' : ''}${(rev.length - data.current_length).toLocaleString()}`)}
                    </div>
                  )}
                </td>
                <td className="wpem-col-actions wpem-revisions__actions">
                  <Button variant="ghost" icon="image-flip-horizontal" onClick={() => setCompare(rev)}>
                    {__('Compare', 'wp-evo-manager')}
                  </Button>
                  {!rev.current && !readOnly && (
                    <Button icon="undo" onClick={() => restore(rev)} busy={busy === rev.id} disabled={!!busy} title={__('Revert to this revision', 'wp-evo-manager')}>
                      {createInterpolateElement(__('Revert<span> to this revision</span>', 'wp-evo-manager'), { span: <span className="wpem-hide-sm" /> })}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {compare && (
        <Modal title={compareTitle} onClose={closeCompare} width="min(1200px, 96vw)">
          <iframe className="wpem-revisions__frame" src={compare.compare_url} title={__('Compare revisions (WordPress standard)', 'wp-evo-manager')} />
        </Modal>
      )}
    </div>
  );
}
