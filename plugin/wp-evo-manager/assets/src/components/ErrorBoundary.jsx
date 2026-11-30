/**
 * 描画中のエラーの受け止め。
 *
 * - ScreenBoundary: 右ペインの画面だけが壊れた場合。ツリーとメニューは使えるまま、エラーと戻し方を表示する。
 * - AppBoundary: シェル全体が壊れた場合。起動の見張り（render_fallback）の画面に切り替える。
 */
import { boot } from '../lib/api';

const { Component } = window.wp.element;

function describe(error) {
  return error && error.message ? error.message : String(error);
}

export class ScreenBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    // eslint-disable-next-line no-console
    console.error('[WP Evo Manager]', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="wpem-screen">
        <div className="wpem-notice wpem-notice--error wpem-screen-error">
          <p>
            <strong>この画面を表示できませんでした。</strong>
          </p>
          <p className="wpem-muted">{describe(this.state.error)}</p>
          <p>
            <button type="button" className="wpem-btn wpem-btn--default" onClick={() => window.location.reload()}>
              再読み込み
            </button>{' '}
            <a className="wpem-btn wpem-btn--ghost" href={boot.recovery ? boot.recovery.onceUrl : boot.site.admin}>
              今回だけ標準画面で開く
            </a>{' '}
            <a className="wpem-btn wpem-btn--ghost" href={boot.urls.classic}>
              標準の管理画面に切り替える
            </a>
          </p>
        </div>
      </div>
    );
  }
}

export class AppBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    // eslint-disable-next-line no-console
    console.error('[WP Evo Manager]', error);
    if (typeof window.wpemShowFallback === 'function') window.wpemShowFallback(describe(error));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
