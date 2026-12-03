/**
 * 描画中のエラーの受け止め。
 *
 * - ScreenBoundary: 右ペインの画面だけが壊れた場合。ツリーとメニューは使えるまま、エラーと戻し方を表示する。
 * - AppBoundary: シェル全体が壊れた場合。起動の見張り（render_fallback）の画面に切り替える。
 */
import { boot } from '../lib/api';
import { Notice } from './ui';

const { Component } = window.wp.element;
const { __ } = window.wp.i18n;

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
    // eslint-disable-next-line no-console -- 画面が出せなくなった原因を、開発者ツールで追えるように残す
    console.error('[WP Evo Manager]', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="wpem-screen">
        <Notice type="error" className="wpem-screen-error">
          <p>
            <strong>{__('This screen could not be displayed.', 'wp-evo-manager')}</strong>
          </p>
          <p className="wpem-muted">{describe(this.state.error)}</p>
          <p>
            <button type="button" className="wpem-btn wpem-btn--default" onClick={() => window.location.reload()}>
              {__('Reload', 'wp-evo-manager')}
            </button>{' '}
            <a className="wpem-btn wpem-btn--ghost" href={boot.recovery ? boot.recovery.onceUrl : boot.site.admin}>
              {__('Open in the standard admin just this once', 'wp-evo-manager')}
            </a>{' '}
            <a className="wpem-btn wpem-btn--ghost" href={boot.urls.classic}>
              {__('Switch to the standard admin', 'wp-evo-manager')}
            </a>
          </p>
        </Notice>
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
    // eslint-disable-next-line no-console -- 画面が出せなくなった原因を、開発者ツールで追えるように残す
    console.error('[WP Evo Manager]', error);
    if (typeof window.wpemShowFallback === 'function') window.wpemShowFallback(describe(error));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
