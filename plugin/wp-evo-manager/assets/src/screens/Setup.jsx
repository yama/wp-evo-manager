/**
 * 導入・復元（セットアップ）。
 *
 * - 導入前のプラグイン有効化状態（有効化時に自動で記録）の確認・取り直し
 * - 利用者の明示的な同意に基づく、他のプラグインの一括無効化（任意）
 * - 個別の再有効化
 * - 導入前の状態への復元、利用の終了（復元＋このプラグインの無効化）
 */
import { api, boot, errorMessage, formatDate } from '../lib/api';
import { useApp, href } from '../lib/app-context';
import { Button, Icon, ScreenHeader, Spinner, Checkbox, StatusBadge, EmptyState } from '../components/ui';

const { useState, useEffect } = window.wp.element;

const LOG_LABELS = {
  snapshot_taken: '導入前の状態を記録',
  snapshot_retaken: '導入前の状態を取り直し',
  deactivate: '無効化',
  activate: '有効化',
  restore: '導入前の状態へ復元',
  finish_usage: '利用終了',
};

const tsToDate = (ts) => formatDate(new Date(ts * 1000).toISOString());

export default function Setup() {
  const app = useApp();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [checked, setChecked] = useState([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState('');
  const [restoreTheme, setRestoreTheme] = useState(false);
  const [deactivateAdded, setDeactivateAdded] = useState(true);

  const load = () =>
    api('/wpem/v1/setup')
      .then((s) => {
        setState(s);
        setChecked(s.plugins.filter((p) => p.active && !p.network_active).map((p) => p.plugin));
      })
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
  }, []);

  if (!boot.user.caps.activate_plugins) return <EmptyState icon="lock">この画面を使うにはプラグインを管理する権限が必要です。</EmptyState>;
  if (error) return <div className="wpem-screen"><div className="wpem-notice wpem-notice--error">{error}</div></div>;
  if (!state) return <Spinner />;

  const active = state.plugins.filter((p) => p.active);
  const nameOf = (file) => (state.plugins.find((p) => p.plugin === file) || { name: file }).name;

  const run = async (key, fn, okMsg) => {
    setBusy(key);
    try {
      const r = await fn();
      if (okMsg) app.toast(okMsg, 'success');
      await load();
      return r;
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      return undefined;
    } finally {
      setBusy('');
    }
  };

  const summarize = (results) => {
    const failed = Object.entries(results || {}).filter(([, v]) => v !== 'ok' && v !== 'skipped');
    if (failed.length) app.toast(failed.map(([k, v]) => `${nameOf(k)}: ${v}`).join(' / '), 'error');
  };

  const deactivate = () =>
    run(
      'deactivate',
      async () => {
        const r = await api({ path: '/wpem/v1/setup/deactivate', method: 'POST', data: { plugins: checked, consent } });
        summarize(r.results);
        setConsent(false);
      },
      '選択したプラグインを無効化しました。'
    );

  const activate = (plugin) =>
    run(
      plugin,
      async () => {
        const r = await api({ path: '/wpem/v1/setup/activate', method: 'POST', data: { plugins: [plugin] } });
        summarize(r.results);
      },
      `${nameOf(plugin)} を有効化しました。`
    );

  const restore = async () => {
    if (!(await app.confirm({ title: '導入前の状態に戻す', message: 'プラグインの有効化状態を、このプラグインを導入する前の状態に戻します。', okLabel: '復元する' }))) return;
    run(
      'restore',
      async () => {
        const r = await api({ path: '/wpem/v1/setup/restore', method: 'POST', data: { deactivate_added: deactivateAdded, restore_theme: restoreTheme } });
        summarize(r.activated);
      },
      '導入前の状態に戻しました。'
    );
  };

  const retake = async () => {
    if (!(await app.confirm({ title: '記録を取り直す', message: '現在のプラグイン有効化状態を「導入前の状態」として記録し直します。以前の記録は失われます。', okLabel: '取り直す', danger: true }))) return;
    run('snapshot', () => api({ path: '/wpem/v1/setup/snapshot', method: 'POST' }), '現在の状態を記録しました。');
  };

  const complete = () =>
    run(
      'complete',
      async () => {
        await api({ path: '/wpem/v1/setup/complete', method: 'POST' });
        boot.setup.needed = false;
        app.navigate(href(''));
      },
      'セットアップを完了しました。'
    );

  const finish = async () => {
    const ok = await app.confirm({
      title: 'Evo 管理画面の利用を終了',
      message: (
        <>
          <p>次の処理を行い、WordPress 標準の管理画面（プラグイン画面）へ移動します。</p>
          <ul className="wpem-list">
            <li>プラグインの有効化状態を導入前に戻す（導入後に有効化したプラグインは無効化）</li>
            {restoreTheme && <li>テーマを導入前に戻す</li>}
            <li>全ユーザーの表示切替の設定を削除</li>
            <li>WP Evo Manager を無効化（削除はプラグイン画面から行えます）</li>
          </ul>
          <p>作成・編集したコンテンツはそのまま残ります。</p>
        </>
      ),
      okLabel: '利用を終了する',
      danger: true,
      requireCheck: '内容を確認しました',
    });
    if (!ok) return;
    setBusy('finish');
    try {
      const r = await api({ path: '/wpem/v1/setup/finish', method: 'POST', data: { restore_plugins: true, restore_theme: restoreTheme } });
      app.setDirty(false);
      window.location.href = r.redirect;
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      setBusy('');
    }
  };

  const plan = state.plan;
  const planEmpty = plan && !plan.activate.length && !plan.deactivate.length && !plan.theme;

  return (
    <div className="wpem-screen wpem-setup">
      <ScreenHeader title="導入・復元（セットアップ）" icon="backup">
        {!state.setup_done && (
          <Button variant="primary" icon="yes" onClick={complete} busy={busy === 'complete'}>
            セットアップを完了
          </Button>
        )}
      </ScreenHeader>

      <section className="wpem-panel">
        <h2 className="wpem-panel__title">
          <Icon name="info-outline" /> はじめに
        </h2>
        <p>WP Evo Manager は WordPress の管理画面だけを置き換えるプラグインです。公開サイトの表示や WordPress のデータ構造は変更しません。</p>
        <p>既存サイトに導入した場合、他のプラグインが追加する管理画面の一部は、上部メニュー「WordPress」から標準画面として開けます。表示が崩れる場合などは、下記の手順で他のプラグインを一時的に無効化して試すこともできます（任意）。</p>
        {state.snapshot ? (
          <p>
            <Icon name="yes-alt" /> 導入前の状態を記録済みです（{tsToDate(state.snapshot.time)}、有効なプラグイン {state.snapshot.active_plugins.length} 件、テーマ「{state.snapshot.theme_name || state.snapshot.stylesheet}」）。
            <button type="button" className="wpem-link-btn" onClick={retake} disabled={busy === 'snapshot'}>
              現在の状態で記録し直す
            </button>
          </p>
        ) : (
          <div className="wpem-notice wpem-notice--warning">
            導入前の状態が記録されていません。
            <Button onClick={retake} busy={busy === 'snapshot'}>
              現在の状態を記録
            </Button>
          </div>
        )}
        {state.multisite && <div className="wpem-notice wpem-notice--warning">マルチサイトでは、ネットワークで有効化されたプラグインは操作の対象外です。</div>}
      </section>

      <section className="wpem-panel">
        <h2 className="wpem-panel__title">
          <Icon name="admin-plugins" /> 他のプラグインを一時的に無効化（任意）
        </h2>
        {active.length === 0 ? (
          <p className="wpem-muted">有効化されている他のプラグインはありません。</p>
        ) : (
          <>
            <div className="wpem-notice wpem-notice--warning">
              <strong>公開サイトへの影響について:</strong> プラグインを無効化すると、そのプラグインが提供している機能（お問い合わせフォーム、SEO 設定、キャッシュ、会員機能、ショートコードなど）が<strong>公開サイトでも停止します</strong>。
              本番サイトでは、アクセスの少ない時間帯に行うか、ステージング環境で試すことをおすすめします。無効化したプラグインは、下の一覧から個別に、または「導入前の状態に戻す」でまとめて再有効化できます。プラグインの設定データは無効化しても削除されません。
            </div>
            <div className="wpem-checklist">
              {active.map((p) => (
                <label key={p.plugin} className="wpem-check">
                  <input
                    type="checkbox"
                    disabled={p.network_active}
                    checked={checked.includes(p.plugin)}
                    onChange={(e) => setChecked(e.target.checked ? [...checked, p.plugin] : checked.filter((x) => x !== p.plugin))}
                  />
                  <span>
                    <strong>{p.name}</strong> <span className="wpem-muted">{p.version}</span>
                    {p.network_active && <span className="wpem-muted">（ネットワーク有効化）</span>}
                  </span>
                </label>
              ))}
            </div>
            <Checkbox checked={consent} onChange={setConsent} label="公開サイトの機能が停止する可能性があることを理解し、選択したプラグインを無効化することに同意します" />
            <div className="wpem-inline">
              <Button variant="danger" icon="controls-pause" disabled={!consent || !checked.length} busy={busy === 'deactivate'} onClick={deactivate}>
                選択した {checked.length} 件を無効化
              </Button>
            </div>
          </>
        )}
      </section>

      <section className="wpem-panel wpem-panel--flush">
        <h2 className="wpem-panel__title wpem-panel__title--padded">
          <Icon name="list-view" /> プラグインの状態（個別に再有効化）
        </h2>
        <table className="wpem-table">
          <thead>
            <tr>
              <th>プラグイン</th>
              <th>現在</th>
              <th>導入前</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {state.plugins.map((p) => (
              <tr key={p.plugin}>
                <td>
                  <strong>{p.name}</strong> <span className="wpem-muted">{p.version}</span>
                  {p.deactivated_by_us && <span className="wpem-badge wpem-badge--pending">セットアップで無効化</span>}
                </td>
                <td>
                  <StatusBadge status={p.active ? 'active' : 'inactive'} />
                </td>
                <td>{p.active_before ? <StatusBadge status="active" /> : <span className="wpem-muted">無効</span>}</td>
                <td className="wpem-col-actions">
                  {!p.active && (
                    <Button icon="controls-play" onClick={() => activate(p.plugin)} busy={busy === p.plugin}>
                      有効化
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {state.missing.length > 0 && (
          <p className="wpem-muted wpem-pad">導入前に有効だったが現在見つからないプラグイン: {state.missing.join('、')}</p>
        )}
      </section>

      {state.snapshot && (
        <section className="wpem-panel">
          <h2 className="wpem-panel__title">
            <Icon name="undo" /> 導入前の状態に戻す
          </h2>
          {planEmpty ? (
            <p>
              <Icon name="yes-alt" /> プラグインの有効化状態とテーマは導入前と同じです。
            </p>
          ) : (
            <ul className="wpem-list">
              {plan.activate.length > 0 && <li>有効化する: {plan.activate.map(nameOf).join('、')}</li>}
              {plan.deactivate.length > 0 && <li>導入後に有効化された: {plan.deactivate.map(nameOf).join('、')}</li>}
              {plan.theme && <li>テーマ: 現在「{state.current_theme}」→ 導入前「{plan.theme}」</li>}
            </ul>
          )}
          {plan && plan.deactivate.length > 0 && <Checkbox checked={deactivateAdded} onChange={setDeactivateAdded} label="導入後に有効化されたプラグインを無効化する" />}
          {plan && plan.theme && <Checkbox checked={restoreTheme} onChange={setRestoreTheme} label="テーマも導入前に戻す" />}
          <div className="wpem-inline">
            <Button icon="undo" onClick={restore} disabled={planEmpty} busy={busy === 'restore'}>
              導入前の状態に戻す
            </Button>
          </div>
        </section>
      )}

      <section className="wpem-panel wpem-panel--danger">
        <h2 className="wpem-panel__title">
          <Icon name="exit" /> Evo 管理画面の利用を終了
        </h2>
        <p>導入前のプラグイン有効化状態に戻し、全ユーザーの表示を標準の管理画面に戻したうえで、このプラグインを無効化します。導入後に作成・編集したコンテンツは元に戻りません（そのまま残ります）。</p>
        <Button variant="danger" icon="exit" onClick={finish} busy={busy === 'finish'}>
          利用を終了する
        </Button>
      </section>

      {state.log.length > 0 && (
        <section className="wpem-panel">
          <h2 className="wpem-panel__title">
            <Icon name="backup" /> 操作履歴
          </h2>
          <ul className="wpem-log">
            {state.log.slice(0, 20).map((l, i) => (
              <li key={i}>
                <span className="wpem-muted">{tsToDate(l.time)}</span> {LOG_LABELS[l.action] || l.action}
                {l.plugins && l.plugins.length > 0 && <span className="wpem-muted">: {l.plugins.map(nameOf).join('、')}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
