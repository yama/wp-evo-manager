/**
 * クイック編集（公開ページ側）。MODX の QuickManager にあたる。
 *
 * 管理バーの「この○○を編集」「ここに子ページを作成」で、右から引き出すパネルに
 * Evo 管理画面の編集画面（wpem_quick=1: ツリーと上部メニューなし）を開く。
 * パネルの中からは postMessage で状態が届く（class-quick-edit.php / assets/src/lib/quick.js）:
 *   dirty（未保存の変更の有無）・saved（保存した）・trashed（ゴミ箱へ移した）・close（閉じる）
 * 保存してから閉じると、ページを再読み込みして変更を反映する。
 *
 * ビルド不要の素の JS（公開ページでは React などを読み込まない）。
 */
(function () {
  'use strict';
  var cfg = window.wpemQuick;
  if (!cfg) return;
  var i18n = window.wp.i18n;

  var root = null;
  var frame = null;
  var statusEl = null;
  var state = null;

  function quickUrl(href) {
    var i = href.indexOf('#');
    var base = i < 0 ? href : href.slice(0, i);
    var hash = i < 0 ? '' : href.slice(i);
    return base + (base.indexOf('?') < 0 ? '?' : '&') + 'wpem_quick=1' + hash;
  }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      e.setAttribute(k, attrs[k]);
    });
    if (text) e.textContent = text;
    return e;
  }

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text || '';
  }

  function open(href) {
    if (root) return;
    state = { dirty: false, saved: null, trashed: false, closeAfterSave: false };

    root = el('div', { class: 'wpem-quick', role: 'dialog', 'aria-modal': 'true', 'aria-label': i18n.__('Quick edit', 'wp-evo-manager') });
    var backdrop = el('div', { class: 'wpem-quick__backdrop' });
    var panel = el('div', { class: 'wpem-quick__panel' });
    var bar = el('div', { class: 'wpem-quick__bar' });
    var title = el('strong', { class: 'wpem-quick__title' }, i18n.__('Quick edit', 'wp-evo-manager'));
    statusEl = el('span', { class: 'wpem-quick__status', role: 'status' });
    var full = el('a', { class: 'wpem-quick__btn', href: href, title: i18n.__('Open in Evo Manager (with the tree)', 'wp-evo-manager') }, i18n.__('Open in the admin screen', 'wp-evo-manager'));
    var saveClose = el('button', { type: 'button', class: 'wpem-quick__btn wpem-quick__btn--primary' }, i18n.__('Save and close', 'wp-evo-manager'));
    var close = el('button', { type: 'button', class: 'wpem-quick__btn wpem-quick__close', 'aria-label': i18n.__('Close', 'wp-evo-manager'), title: i18n.__('Close (Esc)', 'wp-evo-manager') }, '×');
    frame = el('iframe', { class: 'wpem-quick__frame', src: quickUrl(href), title: i18n.__('Quick edit', 'wp-evo-manager') });

    bar.appendChild(title);
    bar.appendChild(statusEl);
    bar.appendChild(full);
    bar.appendChild(saveClose);
    bar.appendChild(close);
    panel.appendChild(bar);
    panel.appendChild(frame);
    root.appendChild(backdrop);
    root.appendChild(panel);
    document.body.appendChild(root);
    document.documentElement.classList.add('wpem-quick-open');
    // 次のフレームで開く（スライドのアニメーションのため）
    window.requestAnimationFrame(function () {
      root.classList.add('is-open');
    });

    backdrop.addEventListener('click', requestClose);
    close.addEventListener('click', requestClose);
    saveClose.addEventListener('click', function () {
      state.closeAfterSave = true;
      setStatus(i18n.__('Saving…', 'wp-evo-manager'));
      post({ type: 'save' });
    });
    close.focus();
  }

  function post(message) {
    if (!frame || !frame.contentWindow) return;
    message.source = 'wpem-quick';
    frame.contentWindow.postMessage(message, cfg.adminOrigin);
  }

  function requestClose() {
    if (!root) return;
    // eslint-disable-next-line no-alert -- 公開ページでは React を読み込まないので、ブラウザの標準の確認を使う
    if (state.dirty && !window.confirm(i18n.__('You have unsaved changes. Discard them and close?', 'wp-evo-manager'))) return;
    finish();
  }

  function finish() {
    var s = state;
    root.remove();
    root = frame = statusEl = null;
    document.documentElement.classList.remove('wpem-quick-open');
    if (s.trashed) {
      window.location.href = cfg.home;
    } else if (s.saved) {
      // 新しく作った公開済みのページはそのページへ、それ以外はこのページを再読み込みして反映
      if (s.saved.id !== cfg.id && s.saved.status === 'publish' && s.saved.link) {
        window.location.href = s.saved.link;
      } else {
        window.location.reload();
      }
    }
  }

  window.addEventListener('message', function (e) {
    if (!root || e.origin !== cfg.adminOrigin || !frame || e.source !== frame.contentWindow) return;
    var d = e.data;
    if (!d || d.source !== 'wpem-quick') return;
    if (d.type === 'dirty') {
      state.dirty = !!d.dirty;
      setStatus(state.dirty ? i18n.__('● You have unsaved changes', 'wp-evo-manager') : state.saved ? i18n.__('Saved (the page will be updated when you close this panel)', 'wp-evo-manager') : '');
    } else if (d.type === 'saved') {
      state.saved = { id: d.id, status: d.status, link: d.link };
      // 保存の送信後にさらに入力していた場合（dirty: true）は、未保存のまま。「保存して閉じる」でも閉じない
      state.dirty = !!d.dirty;
      if (state.dirty) {
        state.closeAfterSave = false;
        setStatus(i18n.__('● Saved. Changes made after saving have not been saved yet', 'wp-evo-manager'));
        return;
      }
      if (state.closeAfterSave) {
        finish();
        return;
      }
      setStatus(i18n.__('Saved (the page will be updated when you close this panel)', 'wp-evo-manager'));
    } else if (d.type === 'save-failed') {
      state.closeAfterSave = false;
      setStatus('');
    } else if (d.type === 'trashed') {
      state.trashed = true;
      state.dirty = false;
      finish();
    } else if (d.type === 'close') {
      requestClose();
    }
  });

  // 管理バーの「○○を編集」（鉛筆）・「＋ 新規」の子ページ・「Evo 管理画面」の中の項目をパネルで開く
  // （Ctrl/Cmd+クリックは通常どおり新しいタブ）
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.wpem-quick-link > a');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    open(a.href);
  });

  document.addEventListener('keydown', function (e) {
    if (root && e.key === 'Escape') requestClose();
  });
})();
