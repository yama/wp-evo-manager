/**
 * 上部メニュー（MODX の topMenu にならい、タブ＋ドロップダウン）。
 *
 * キーボード（WAI-ARIA の disclosure navigation にならう。見出しはボタン、中身はリンクの一覧のまま）:
 *   見出しで Enter・Space・↓: 開いて最初の項目へ（↑ は最後の項目へ）/ 項目で ↑↓・Home・End: 項目を移る /
 *   ←→: 隣のメニューへ（スマホ幅の縦並びでは使わない）/ Esc: 閉じて見出しへ戻る / Tab で外へ出たら閉じる
 */
import { useApp, href, classicHref } from '../lib/app-context';
import { boot } from '../lib/api';
import { Icon } from './ui';
import { isNarrow } from '../lib/viewport';
import { useEscapeLayer, runShortcut, completesShortcut, useShortcut } from '../lib/keys';
import { splitAcfMenu } from '../lib/acf-menu';
import { filterMenuItems } from '../lib/menu-filter';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

function buildMenus() {
  const caps = boot.user.caps;
  const types = boot.postTypes || [];
  const menus = [];
  // ACF の管理メニューは、目的ごとの場所へ振り分ける（lib/acf-menu.js）。フィールドグループは「部品 → カスタムフィールド」、
  // 残りは「設定 → カスタムフィールド（ACF）」。設定メニューを出さないユーザーでは、元の場所（WordPress メニュー）のままにする
  const acf = caps.manage_options ? splitAcfMenu(boot.menu) : { menu: boot.menu || [], items: [] };

  menus.push({
    id: 'site',
    label: __('Site', 'wp-evo-manager'),
    items: [
      { label: __('Home', 'wp-evo-manager'), icon: 'admin-home', href: href('') },
      { label: __('View site', 'wp-evo-manager'), icon: 'external', url: boot.site.home, external: true },
      { sep: true },
      ...types
        .filter((t) => t.caps.create)
        .map((t) => ({
          /* translators: %s: post type name (singular) */
          label: sprintf(__('New: %s', 'wp-evo-manager'), t.singular || t.label),
          icon: 'plus-alt2',
          href: href(`new/${t.name}`),
        })),
      { sep: true },
      { label: __('Scheduled posts (site schedule)', 'wp-evo-manager'), icon: 'clock', href: href('', { focus: 'schedule' }) },
      // 操作の記録（Evo 管理画面を使えるユーザーは全員 edit_posts を持つ。見られる範囲はサーバーが決める）
      { label: __('Activity', 'wp-evo-manager'), icon: 'backup', href: href('log') },
      { sep: true },
      { label: __('Getting started & help', 'wp-evo-manager'), icon: 'sos', href: href('welcome') },
      { label: __('Keyboard shortcuts', 'wp-evo-manager'), icon: 'editor-help', action: () => runShortcut('help') },
    ],
  });

  menus.push({
    id: 'content',
    label: __('Content', 'wp-evo-manager'),
    items: [
      ...types.map((t) => ({
        /* translators: %s: post type label */
        label: sprintf(__('%s list', 'wp-evo-manager'), t.label),
        icon: t.icon,
        href: href(`list/${t.name}`),
      })),
      ...(caps.upload_files ? [{ sep: true }, { label: __('Media', 'wp-evo-manager'), icon: 'admin-media', href: href('media') }] : []),
    ],
  });

  // 部品（MODX のエレメント管理にあたる。ショートコード・パターン・フォームを一覧・挿入）
  menus.push({
    id: 'elements',
    label: __('Elements', 'wp-evo-manager'),
    items: [
      { label: __('Shortcodes', 'wp-evo-manager'), icon: 'shortcode', href: href('elements/shortcodes') },
      { label: __('Patterns', 'wp-evo-manager'), icon: 'block-default', href: href('elements/patterns') },
      { label: __('Forms', 'wp-evo-manager'), icon: 'feedback', href: href('elements/forms') },
      {
        label: __('Custom fields', 'wp-evo-manager'),
        icon: 'forms',
        href: href('elements/fields'),
        desc: __('Extra input fields added to the edit screen (field groups).', 'wp-evo-manager'),
      },
    ],
  });

  // 分類の管理画面は、管理する権限がある分類だけ（投稿者などは付けられても管理はできない）
  const taxes = (boot.taxonomies || []).filter((t) => t.caps.manage);
  if (taxes.length) {
    menus.push({
      id: 'terms',
      label: __('Taxonomies', 'wp-evo-manager'),
      items: taxes.map((t) => ({ label: t.label, icon: t.hierarchical ? 'category' : 'tag', href: href(`terms/${t.name}`) })),
    });
  }

  const userItems = [];
  if (caps.list_users) userItems.push({ label: __('All users', 'wp-evo-manager'), icon: 'admin-users', href: href('users') });
  if (caps.create_users) userItems.push({ label: __('New user', 'wp-evo-manager'), icon: 'plus-alt2', href: href('user/new') });
  userItems.push({ label: __('Profile', 'wp-evo-manager'), icon: 'id', href: href(`user/${boot.user.id}`) });
  menus.push({ id: 'users', label: __('Users', 'wp-evo-manager'), items: userItems });

  const ext = [];
  if (caps.switch_themes) ext.push({ label: __('Themes', 'wp-evo-manager'), icon: 'admin-appearance', href: href('themes') });
  if (caps.activate_plugins) ext.push({ label: __('Plugins', 'wp-evo-manager'), icon: 'admin-plugins', href: href('plugins') });
  if (boot.urls.customize) ext.push({ label: __('Customize (standard admin)', 'wp-evo-manager'), icon: 'admin-customizer', url: boot.urls.customize, external: true });
  if (ext.length) menus.push({ id: 'ext', label: __('Appearance & extensions', 'wp-evo-manager'), items: ext });

  if (caps.manage_options) {
    menus.push({
      id: 'settings',
      label: __('Settings', 'wp-evo-manager'),
      items: [
        { label: _x('General', 'settings section', 'wp-evo-manager'), href: href('settings/general') },
        { label: _x('Writing', 'settings section', 'wp-evo-manager'), href: href('settings/writing') },
        { label: _x('Reading', 'settings section', 'wp-evo-manager'), href: href('settings/reading') },
        { label: _x('Discussion', 'settings section', 'wp-evo-manager'), href: href('settings/discussion') },
        { label: _x('Media', 'settings section', 'wp-evo-manager'), href: href('settings/media') },
        { label: _x('Permalinks', 'settings section', 'wp-evo-manager'), href: href('settings/permalink') },
        { sep: true },
        { label: __('Evo Manager settings', 'wp-evo-manager'), icon: 'networking', href: href('settings/manager') },
        ...(acf.items.length
          ? [
              { sep: true },
              { heading: __('Custom fields (ACF)', 'wp-evo-manager') },
              ...acf.items.map((it) => ({ label: it.label, desc: it.desc, icon: it.icon, href: classicHref(it.url, `ACF › ${it.title}`), id: `acf-${it.kind}` })),
            ]
          : []),
      ],
    });
  }

  // WordPress 標準の管理メニュー（他プラグインが追加した画面を含む）。右ペインの iframe で開く。
  menus.push({
    id: 'wp',
    label: 'WordPress',
    wide: true,
    // 項目が多いので、名前（日本語の画面では元の英語でも）で絞り込めるようにする
    filterable: true,
    items: acf.menu.map((m) => ({
      label: m.title,
      en: m.en,
      icon: m.icon,
      // 外部サイトへのリンク（プラグインの宣伝ページなど）は iframe ではなく新しいタブで開く
      ...(m.external ? { url: m.url, external: true } : { href: classicHref(m.url, m.title) }),
      children: m.children.map((c) => ({ label: c.title, en: c.en, ...(c.external ? { url: c.url, external: true } : { href: classicHref(c.url, `${m.title} › ${c.title}`) }) })),
    })),
  });

  return menus;
}

function MenuItem({ item, onDone }) {
  // 区切りは見た目だけ。ul の子に role="separator" を置くと一覧の構造が崩れる（li の役割が消える）ので、読み上げから外す
  if (item.sep) return <li className="wpem-menu__sep" aria-hidden="true" />;
  if (item.heading) return <li className="wpem-menu__heading">{item.heading}</li>;
  const content = (
    <>
      {item.icon && <Icon name={item.icon} />}
      {item.desc ? (
        <span className="wpem-menu__text">
          <span>{item.label}</span>
          <small className="wpem-menu__desc">{item.desc}</small>
        </span>
      ) : (
        <span>{item.label}</span>
      )}
      {item.external && <Icon name="external" className="wpem-menu__ext" />}
    </>
  );
  return (
    <li className={item.children && item.children.length ? 'has-children' : ''} data-menu-item={item.id}>
      {item.url ? (
        <a href={item.url} target={item.external ? '_blank' : undefined} rel="noreferrer" onClick={onDone}>
          {content}
        </a>
      ) : item.action ? (
        // 画面を移らない項目（キーボード操作の一覧など）
        <a
          href="#"
          role="button"
          onClick={(e) => {
            e.preventDefault();
            onDone();
            item.action();
          }}
        >
          {content}
        </a>
      ) : (
        <a href={item.href} onClick={onDone}>
          {content}
        </a>
      )}
      {item.children && (item.children.length > 1 || (item.matchedChildren && item.children.length > 0)) && (
        <ul className="wpem-menu__children">
          {item.children.map((c, i) => (
            <li key={i}>
              <a href={c.href || c.url} target={c.external ? '_blank' : undefined} rel="noreferrer" onClick={onDone}>
                {c.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** 開いたメニューの中身。絞り込みできるメニュー（WordPress）は、先頭に入力欄を出す */
function MenuDrop({ menu, query, onQuery, onFilterKeyDown, onDone }) {
  const shown = menu.filterable ? filterMenuItems(menu.items, query) : menu.items;
  return (
    <ul className={`wpem-menu__drop ${menu.wide ? 'is-wide' : ''}`}>
      {menu.filterable && (
        <li className="wpem-menu__filter">
          <Icon name="search" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => onFilterKeyDown(e, shown)}
            placeholder={__('Filter menu', 'wp-evo-manager')}
            aria-label={__('Filter the WordPress menu', 'wp-evo-manager')}
          />
        </li>
      )}
      {shown.map((it, i) => (
        <MenuItem key={i} item={it} onDone={onDone} />
      ))}
      {shown.length === 0 && <li className="wpem-menu__empty">{__('No matching menu items.', 'wp-evo-manager')}</li>}
    </ul>
  );
}

export default function TopMenu({ onToggleTree, treeShown, siteOffline }) {
  const app = useApp();
  const [open, setOpen] = useState(null);
  // 「WordPress」メニューの絞り込みの入力（メニューを開き直したら空に戻す）
  const [menuQuery, setMenuQuery] = useState('');
  // 狭い画面（スマホ）では、メニューを「メニュー」ボタンで開く縦並びのパネルにする
  const [mobileOpen, setMobileOpen] = useState(false);
  const ref = useRef(null);
  /** 開いているメニューの中にフォーカスがあれば、その見出しのボタンへ戻す（閉じるとフォーカスが行き場をなくすため） */
  const focusOpener = () => {
    const a = document.activeElement;
    const top = a && a.closest && a.closest('.wpem-menu__top');
    const btn = top && ref.current && ref.current.contains(top) ? top.querySelector('button') : null;
    if (btn && a !== btn) btn.focus();
  };
  /**
   * メニューを閉じる前に、フォーカスを閉じたあとも見えている場所へ戻す。
   * スマホ幅でメニューごと閉じるときは「メニュー」ボタンへ（見出しはメニューと一緒に隠れるため。
   * 隠れた見出しにフォーカスを置くと、そこから開いたダイアログを閉じたときの戻し先がなくなる）、それ以外は開いていた見出しへ
   */
  const returnFocus = () => {
    const a = document.activeElement;
    const inMenu = a && ref.current && ref.current.contains(a);
    const toggle = ref.current && ref.current.querySelector('.wpem-topbar__menu-toggle');
    if (mobileOpen && inMenu && toggle) toggle.focus();
    else focusOpener();
  };
  const closeAll = () => {
    returnFocus();
    setOpen(null);
    setMobileOpen(false);
  };
  const menus = useRef(buildMenus()).current;

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        setOpen(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => {
      document.removeEventListener('mousedown', close);
    };
  }, []);
  // メニューを開いている間だけ、Esc で閉じる（lib/keys.js）
  useEscapeLayer(closeAll, !!open || mobileOpen);

  // ---- キーボード操作 ----
  const focusOnOpen = useRef(null); // 開いたあとにフォーカスを移す項目（'first' / 'last'）
  const dropLinks = (top) => [...top.querySelectorAll('.wpem-menu__drop a')];
  useEffect(() => {
    const where = focusOnOpen.current;
    focusOnOpen.current = null;
    if (!where || !open || !ref.current) return;
    const top = ref.current.querySelector('.wpem-menu__top.is-open');
    // 絞り込みの欄があるメニューは、開いたらすぐ入力できるようにする（↓ で項目へ移れる）
    const filter = top && top.querySelector('.wpem-menu__filter input');
    if (filter && where !== 'last') {
      filter.focus();
      return;
    }
    const links = top ? dropLinks(top) : [];
    const el = where === 'last' ? links[links.length - 1] : links[0];
    if (el) el.focus();
  }, [open]);
  // g n: 最初の見出し（スマホ幅では、見出しを隠しているので「メニュー」ボタン）へ移る
  useShortcut('menu', () => {
    const el = ref.current && ref.current.querySelector(isNarrow() ? '.wpem-topbar__menu-toggle' : '.wpem-menu__top > button');
    if (!el) return false;
    el.focus();
    return true;
  });
  // g w: 「WordPress」メニューを開いて、絞り込みの欄へ移る（スマホ幅では、メニューのパネルごと開く）
  const hasWpMenu = menus.some((m) => m.id === 'wp');
  useShortcut(
    'wpMenu',
    () => {
      if (isNarrow()) setMobileOpen(true);
      // すでに開いていれば、開き直さずに欄へ（開いたときのフォーカスの移動は、開く・閉じるが変わったときだけ動くため）
      const filter = open === 'wp' && ref.current && ref.current.querySelector('.wpem-menu__top.is-open .wpem-menu__filter input');
      if (filter) {
        filter.focus();
        return;
      }
      focusOnOpen.current = 'first';
      setOpen('wp');
    },
    hasWpMenu
  );

  useEffect(() => {
    setMenuQuery('');
  }, [open]);

  /** 絞り込みの欄のキー: ↓ で最初の項目へ、↑ で最後の項目へ、Enter で最初に当たった項目を開く */
  const onFilterKeyDown = (e, shown) => {
    // 日本語の変換中の ↑↓・Enter は、変換の候補を選ぶ・確定するためのキーなので、ここでは扱わない
    //（Safari は確定の Enter で isComposing が false になり、keyCode が 229 になる）
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const top = e.currentTarget.closest('.wpem-menu__top');
    const links = top ? dropLinks(top) : [];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && links.length) {
      e.preventDefault();
      links[e.key === 'ArrowDown' ? 0 : links.length - 1].focus();
    } else if (e.key === 'Enter' && shown.length) {
      e.preventDefault();
      // 子だけに当たった項目は、親ではなく最初に当たった子（親のリンクのすぐ後ろ）を開く
      const target = shown[0].matchedChildren ? links[1] : links[0];
      if (target) target.click();
    }
  };
  const onKeyDown = (e) => {
    // メニューを開いたまま画面全体のショートカット（? など）を押したら、先にメニューを閉じてフォーカスを見出しへ戻す。
    // 開いたままだと、キーボード操作の一覧がメニューの項目を戻し先として覚え、その項目はメニューと一緒に消えるため、
    // 一覧を閉じたときにフォーカスの行き場がなくなる（ショートカットは、このあと document で受ける。lib/keys.js）
    if ((open || mobileOpen) && completesShortcut(e)) {
      closeAll();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !ref.current) return;
    const top = e.target.closest && e.target.closest('.wpem-menu__top');
    if (!top || !ref.current.contains(top)) return;
    const id = top.dataset.menu;
    const btn = top.querySelector('button');
    const onButton = e.target === btn;
    const links = dropLinks(top);
    const at = links.indexOf(e.target);
    if (!onButton && at < 0) return;
    // 隣のメニューへ（開いていれば隣を開く）
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mobileOpen) {
      // 見えている見出しだけ（スマホ幅で「メニュー」を閉じているときは、主メニューの見出しは隠れている）
      const tops = [...ref.current.querySelectorAll('.wpem-menu__top')].filter((t) => t === top || t.getClientRects().length > 0);
      const next = tops[(tops.indexOf(top) + (e.key === 'ArrowRight' ? 1 : -1) + tops.length) % tops.length];
      if (!next || next === top) return;
      e.preventDefault();
      if (open) {
        focusOnOpen.current = onButton ? null : 'first';
        setOpen(next.dataset.menu);
      }
      if (onButton || !open) next.querySelector('button').focus();
      return;
    }
    if (onButton) {
      const opens = e.key === 'ArrowDown' || e.key === 'ArrowUp' || ((e.key === 'Enter' || e.key === ' ') && open !== id);
      if (!opens) return; // 開いているときの Enter・Space は、ボタンの動作のまま閉じる
      e.preventDefault();
      const where = e.key === 'ArrowUp' ? 'last' : 'first';
      if (open === id) {
        const el = where === 'last' ? links[links.length - 1] : links[0];
        if (el) el.focus();
      } else {
        focusOnOpen.current = where;
        setOpen(id);
      }
      return;
    }
    // 絞り込みの欄があれば、↑↓ の行き来に欄も入れる（先頭の項目から ↑、最後の項目から ↓ で欄へ戻る）
    const filter = top.querySelector('.wpem-menu__filter input');
    if (filter && ((e.key === 'ArrowUp' && at === 0) || (e.key === 'ArrowDown' && at === links.length - 1))) {
      e.preventDefault();
      filter.focus();
      return;
    }
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % links.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + links.length) % links.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = links.length - 1;
    else if (e.key === ' ') {
      // リンクは Space で開かない（ページがスクロールする）ので、ボタンと同じように選べるようにする
      e.preventDefault();
      e.target.click();
      return;
    }
    if (next < 0) return;
    e.preventDefault();
    links[next].focus();
  };
  // Tab などでフォーカスがメニューの外へ出たら閉じる（開いたまま後ろに残さない）
  const onBlur = (e) => {
    const to = e.relatedTarget;
    if (!open || !to || mobileOpen) return;
    const top = e.target.closest && e.target.closest('.wpem-menu__top');
    if (top && !top.contains(to)) setOpen((cur) => (cur === top.dataset.menu ? null : cur));
  };

  // ヘッダーの何もない部分を横にスワイプしてツリーを開閉する（右へ: 開く、左へ: 閉じる）。
  // ボタン・リンク・メニューの上から始めた操作は対象外。画面の端ではないので OS の「戻る」操作とも重ならない。
  // スマホ幅ではツリーが本文に重なる引き出しなので、指の動きに合わせて動かし、離した位置で開くか戻すかを決める。
  const swipe = useRef(null);
  const settleTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  const onTouchStart = (e) => {
    swipe.current = null;
    if (e.touches.length !== 1 || e.target.closest('button, a, input, select, .wpem-menu__drop, .wpem-menu.is-mobile-open')) return;
    swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, shown: treeShown, dragging: false };
  };
  // 引き出しの位置（0 = 開ききった状態、-幅 = 閉じた状態）
  const drawerX = (s, dx) => Math.max(-s.w, Math.min(0, (s.shown ? 0 : -s.w) + dx));
  const onTouchMove = (e) => {
    const s = swipe.current;
    if (!s || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    if (!s.dragging) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.5) {
        swipe.current = null; // 縦方向の動きは対象外
        return;
      }
      s.dragging = true;
      s.pane = document.querySelector('.wpem-tree-pane');
      s.narrow = !!s.pane && isNarrow();
      if (s.narrow) {
        // 前回のスワイプの後始末が残っていれば先に取り消す（連続でスワイプしたとき）
        window.clearTimeout(settleTimer.current);
        s.w = s.pane.offsetWidth;
        s.pane.style.transition = 'none';
        s.pane.style.visibility = 'visible';
      }
    }
    if (s.narrow) s.pane.style.transform = `translateX(${drawerX(s, dx)}px)`;
  };
  const onTouchEnd = (e) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (s.narrow) {
      // 1/3 以上引き出したら開く（開いた状態からは 1/3 以上押し戻したら閉じる）
      const x = drawerX(s, dx);
      const open = s.shown ? x > -s.w / 3 : x > (-s.w * 2) / 3;
      settle(s, open);
      if (open !== s.shown) onToggleTree();
      return;
    }
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if ((dx > 0) !== s.shown) onToggleTree();
  };
  /** 引き出しを行き先までアニメーションさせてから、一時的な指定を外す（外すのが早いと元の位置に一瞬戻って見える） */
  const settle = (s, open) => {
    const pane = s.pane;
    pane.style.transition = 'transform 0.2s ease';
    pane.style.transform = `translateX(${open ? 0 : -s.w}px)`;
    settleTimer.current = window.setTimeout(() => {
      pane.style.transition = '';
      pane.style.transform = '';
      pane.style.visibility = '';
    }, 220);
  };
  // 指の操作が中断されたとき（通知や着信など）は、引き出しを元の状態に戻す
  const onTouchCancel = () => {
    const s = swipe.current;
    swipe.current = null;
    if (s && s.dragging && s.narrow) settle(s, s.shown);
  };

  const switchClassic = async () => {
    const ok = await app.confirm({
      title: _x('Switch to the standard admin', 'dialog title', 'wp-evo-manager'),
      message: __('This switches to the standard WordPress admin. You can come back at any time from “Switch to Evo Manager” in the admin bar.', 'wp-evo-manager'),
      okLabel: __('Switch', 'wp-evo-manager'),
    });
    if (ok) window.location.href = boot.urls.classic;
  };

  return (
    <header className="wpem-topbar" ref={ref} onKeyDown={onKeyDown} onBlur={onBlur} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchCancel}>
      <button type="button" className="wpem-topbar__tree-toggle" onClick={onToggleTree} aria-label={treeShown ? __('Hide tree', 'wp-evo-manager') : __('Show tree', 'wp-evo-manager')} aria-expanded={treeShown} title={__('Toggle tree', 'wp-evo-manager')}>
        <Icon name="networking" />
      </button>
      <a className="wpem-brand" href="#/" title={__('Home', 'wp-evo-manager')}>
        <Icon name="admin-home" />
        <span className="wpem-brand__name">{boot.site.name || 'WordPress'}</span>
      </a>
      <button
        type="button"
        className="wpem-topbar__menu-toggle"
        aria-expanded={mobileOpen}
        aria-controls="wpem-main-menu"
        onClick={() => {
          setMobileOpen(!mobileOpen);
          setOpen(null);
        }}
      >
        <Icon name={mobileOpen ? 'no-alt' : 'menu-alt'} />
        <span>{__('Menu', 'wp-evo-manager')}</span>
      </button>
      <nav className={`wpem-menu ${mobileOpen ? 'is-mobile-open' : ''}`} id="wpem-main-menu" aria-label={__('Main menu', 'wp-evo-manager')}>
        <ul className="wpem-menu__bar">
          {menus.map((m) => (
            <li key={m.id} data-menu={m.id} className={`wpem-menu__top ${open === m.id ? 'is-open' : ''}`} onMouseEnter={() => open && setOpen(m.id)}>
              <button
                type="button"
                aria-expanded={open === m.id}
                onClick={() => {
                  if (open !== m.id) focusOnOpen.current = 'first';
                  setOpen(open === m.id ? null : m.id);
                }}
              >
                {m.label}
                <Icon name="arrow-down-alt2" className="wpem-menu__caret" />
              </button>
              {open === m.id && (
                <MenuDrop menu={m} query={m.filterable ? menuQuery : ''} onQuery={setMenuQuery} onFilterKeyDown={onFilterKeyDown} onDone={closeAll} />
              )}
            </li>
          ))}
        </ul>
      </nav>
      <div className="wpem-topbar__right">
        {/* サイトを停止中（設定 → Evo 管理画面 →「サイトの状態」）。設定を変えられる人にはその設定へのリンクにする */}
        {siteOffline &&
          (boot.user.caps.manage_options ? (
            <a className="wpem-offline-badge" href={href('settings/manager')} title={__('Visitors see the maintenance page (HTTP 503). Click to change the site status.', 'wp-evo-manager')}>
              <Icon name="warning" />
              <span>{__('Site offline', 'wp-evo-manager')}</span>
            </a>
          ) : (
            <span className="wpem-offline-badge" title={__('Visitors see the maintenance page (HTTP 503).', 'wp-evo-manager')}>
              <Icon name="warning" />
              <span>{__('Site offline', 'wp-evo-manager')}</span>
            </span>
          ))}
        <a className="wpem-topbar__link" href={boot.site.home} target="_blank" rel="noreferrer" title={__('View site', 'wp-evo-manager')}>
          <Icon name="visibility" />
          <span>{__('View site', 'wp-evo-manager')}</span>
        </a>
        <div data-menu="user" className={`wpem-menu__top wpem-usermenu ${open === 'user' ? 'is-open' : ''}`}>
          {/* スマホ幅では名前を隠してアバターだけを出すので、読み上げ名は aria-label で付ける */}
          <button type="button" aria-expanded={open === 'user'} aria-label={boot.user.name} onClick={() => setOpen(open === 'user' ? null : 'user')}>
            {boot.user.avatar && <img src={boot.user.avatar} alt="" className="wpem-avatar" />}
            <span>{boot.user.name}</span>
            <Icon name="arrow-down-alt2" className="wpem-menu__caret" />
          </button>
          {open === 'user' && (
            <ul className="wpem-menu__drop is-right">
              <MenuItem item={{ label: __('Profile', 'wp-evo-manager'), icon: 'id', href: href(`user/${boot.user.id}`) }} onDone={closeAll} />
              {/* マルチサイト: 参加サイトとネットワーク管理（管理バーの「参加サイト」の代わり。サイトの管理画面へ移る） */}
              {((boot.sites && boot.sites.items.length > 1) || boot.urls.network) && (
                <>
                  <li className="wpem-menu__sep" aria-hidden="true" />
                  <li className="wpem-menu__heading">{__('My Sites', 'wp-evo-manager')}</li>
                  {boot.urls.network && <MenuItem item={{ label: __('Network Admin', 'wp-evo-manager'), icon: 'networking', url: boot.urls.network }} onDone={closeAll} />}
                  {(boot.sites ? boot.sites.items : []).map((site) => (
                    <MenuItem key={site.id} item={{ label: site.current ? sprintf(/* translators: %s: site name */ __('%s (current)', 'wp-evo-manager'), site.name) : site.name, icon: 'admin-multisite', url: site.admin }} onDone={closeAll} />
                  ))}
                  {boot.sites && boot.sites.more && <MenuItem item={{ label: __('All my sites', 'wp-evo-manager'), icon: 'list-view', url: `${boot.site.admin}my-sites.php` }} onDone={closeAll} />}
                  <li className="wpem-menu__sep" aria-hidden="true" />
                </>
              )}
              <li>
                <a
                  href={boot.urls.classic}
                  onClick={(e) => {
                    e.preventDefault();
                    closeAll();
                    switchClassic();
                  }}
                >
                  <Icon name="wordpress" />
                  <span>{__('Switch to the standard admin', 'wp-evo-manager')}</span>
                </a>
              </li>
              <li className="wpem-menu__sep" aria-hidden="true" />
              <MenuItem item={{ label: __('Log out', 'wp-evo-manager'), icon: 'migrate', url: boot.urls.logout }} onDone={closeAll} />
            </ul>
          )}
        </div>
      </div>
    </header>
  );
}
