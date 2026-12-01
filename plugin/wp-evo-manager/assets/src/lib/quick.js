/**
 * クイック編集（公開ページのパネル内で開いた Evo 管理画面）から、親のページへ状態を知らせる。
 * 受け取る側は assets/js/quick.js。送り先は公開サイトのオリジンに限る。
 */
import { boot } from './api';

export const isQuick = !!boot.quick && window.parent !== window;

export function notifyParent(type, data = {}) {
  if (!isQuick || !boot.homeOrigin) return;
  try {
    window.parent.postMessage({ source: 'wpem-quick', type, ...data }, boot.homeOrigin);
  } catch (e) {
    /* noop */
  }
}

/** 親のページからの指示（「保存して閉じる」の保存）を受け取る。 */
export function onParentMessage(handler) {
  if (!isQuick) return () => {};
  const listener = (e) => {
    if (e.source !== window.parent || e.origin !== boot.homeOrigin || !e.data || e.data.source !== 'wpem-quick') return;
    handler(e.data);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
