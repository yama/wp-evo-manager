/**
 * 上部メニュー（MODX の topMenu にならい、タブ＋ドロップダウン）。
 */
import { useApp, href, classicHref } from '../lib/app-context';
import { boot } from '../lib/api';
import { Icon } from './ui';
import { isNarrow } from '../lib/viewport';

const { useState, useEffect, useRef } = window.wp.element;

function buildMenus() {
  const caps = boot.user.caps;
  const types = boot.postTypes || [];
  const menus = [];

  menus.push({
    id: 'site',
    label: 'サイト',
    items: [
      { label: 'ホーム', icon: 'admin-home', href: href('') },
      { label: 'サイトを表示', icon: 'external', url: boot.site.home, external: true },
      { sep: true },
      ...types.filter((t) => t.caps.create).map((t) => ({ label: `新規作成: ${t.singular || t.label}`, icon: 'plus-alt2', href: href(`new/${t.name}`) })),
      { sep: true },
      { label: '予約投稿（サイトスケジュール）', icon: 'clock', href: href('', { focus: 'schedule' }) },
      { sep: true },
      { label: 'はじめに・困ったとき', icon: 'sos', href: href('welcome') },
    ],
  });

  menus.push({
    id: 'content',
    label: 'コンテンツ',
    items: [
      ...types.map((t) => ({ label: `${t.label} 一覧`, icon: t.icon, href: href(`list/${t.name}`) })),
      ...(caps.upload_files ? [{ sep: true }, { label: 'メディア', icon: 'admin-media', href: href('media') }] : []),
    ],
  });

  // 部品（MODX のエレメント管理にあたる。ショートコード・パターン・フォームを一覧・挿入）
  menus.push({
    id: 'elements',
    label: '部品',
    items: [
      { label: 'ショートコード', icon: 'shortcode', href: href('elements/shortcodes') },
      { label: 'パターン', icon: 'block-default', href: href('elements/patterns') },
      { label: 'フォーム', icon: 'feedback', href: href('elements/forms') },
    ],
  });

  // 分類の管理画面は、管理する権限がある分類だけ（投稿者などは付けられても管理はできない）
  const taxes = (boot.taxonomies || []).filter((t) => t.caps.manage);
  if (taxes.length) {
    menus.push({
      id: 'terms',
      label: '分類',
      items: taxes.map((t) => ({ label: t.label, icon: t.hierarchical ? 'category' : 'tag', href: href(`terms/${t.name}`) })),
    });
  }

  const userItems = [];
  if (caps.list_users) userItems.push({ label: 'ユーザー一覧', icon: 'admin-users', href: href('users') });
  if (caps.create_users) userItems.push({ label: '新規ユーザー', icon: 'plus-alt2', href: href('user/new') });
  userItems.push({ label: 'プロフィール', icon: 'id', href: href(`user/${boot.user.id}`) });
  menus.push({ id: 'users', label: 'ユーザー', items: userItems });

  const ext = [];
  if (caps.switch_themes) ext.push({ label: 'テーマ', icon: 'admin-appearance', href: href('themes') });
  if (caps.activate_plugins) ext.push({ label: 'プラグイン', icon: 'admin-plugins', href: href('plugins') });
  if (boot.urls.customize) ext.push({ label: 'カスタマイズ（標準画面）', icon: 'admin-customizer', url: boot.urls.customize, external: true });
  if (ext.length) menus.push({ id: 'ext', label: '外観・拡張', items: ext });

  if (caps.manage_options) {
    menus.push({
      id: 'settings',
      label: '設定',
      items: [
        { label: '一般', href: href('settings/general') },
        { label: '投稿', href: href('settings/writing') },
        { label: '表示', href: href('settings/reading') },
        { label: 'ディスカッション', href: href('settings/discussion') },
        { label: 'メディア', href: href('settings/media') },
        { label: 'パーマリンク', href: href('settings/permalink') },
        { sep: true },
        { label: 'Evo 管理画面の設定', icon: 'networking', href: href('settings/manager') },
      ],
    });
  }

  // WordPress 標準の管理メニュー（他プラグインが追加した画面を含む）。右ペインの iframe で開く。
  menus.push({
    id: 'wp',
    label: 'WordPress',
    wide: true,
    items: (boot.menu || []).map((m) => ({
      label: m.title,
      icon: m.icon,
      // 外部サイトへのリンク（プラグインの宣伝ページなど）は iframe ではなく新しいタブで開く
      ...(m.external ? { url: m.url, external: true } : { href: classicHref(m.url, m.title) }),
      children: m.children.map((c) => (c.external ? { label: c.title, url: c.url, external: true } : { label: c.title, href: classicHref(c.url, `${m.title} › ${c.title}`) })),
    })),
  });

  return menus;
}

function MenuItem({ item, onDone }) {
  if (item.sep) return <li className="wpem-menu__sep" role="separator" />;
  const content = (
    <>
      {item.icon && <Icon name={item.icon} />}
      <span>{item.label}</span>
      {item.external && <Icon name="external" className="wpem-menu__ext" />}
    </>
  );
  return (
    <li className={item.children && item.children.length ? 'has-children' : ''}>
      {item.url ? (
        <a href={item.url} target={item.external ? '_blank' : undefined} rel="noreferrer" onClick={onDone}>
          {content}
        </a>
      ) : (
        <a href={item.href} onClick={onDone}>
          {content}
        </a>
      )}
      {item.children && item.children.length > 1 && (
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

export default function TopMenu({ onToggleTree, treeShown }) {
  const app = useApp();
  const [open, setOpen] = useState(null);
  // 狭い画面（スマホ）では、メニューを「メニュー」ボタンで開く縦並びのパネルにする
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeAll = () => {
    setOpen(null);
    setMobileOpen(false);
  };
  const ref = useRef(null);
  const menus = useRef(buildMenus()).current;

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        setOpen(null);
        setMobileOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(null);
      setMobileOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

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
      title: '標準の管理画面に切り替え',
      message: 'WordPress 標準の管理画面に切り替えます。管理バーの「Evo 管理画面に切り替える」からいつでも戻せます。',
      okLabel: '切り替える',
    });
    if (ok) window.location.href = boot.urls.classic;
  };

  return (
    <header className="wpem-topbar" ref={ref} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchCancel}>
      <button type="button" className="wpem-topbar__tree-toggle" onClick={onToggleTree} aria-label={treeShown ? 'ツリーを隠す' : 'ツリーを表示'} aria-expanded={treeShown} title="ツリーの表示切替">
        <Icon name="networking" />
      </button>
      <a className="wpem-brand" href="#/" title="ホーム">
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
        <span>メニュー</span>
      </button>
      <nav className={`wpem-menu ${mobileOpen ? 'is-mobile-open' : ''}`} id="wpem-main-menu" aria-label="メインメニュー">
        <ul className="wpem-menu__bar">
          {menus.map((m) => (
            <li key={m.id} className={`wpem-menu__top ${open === m.id ? 'is-open' : ''}`} onMouseEnter={() => open && setOpen(m.id)}>
              <button type="button" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
                {m.label}
                <Icon name="arrow-down-alt2" className="wpem-menu__caret" />
              </button>
              {open === m.id && (
                <ul className={`wpem-menu__drop ${m.wide ? 'is-wide' : ''}`}>
                  {m.items.map((it, i) => (
                    <MenuItem key={i} item={it} onDone={closeAll} />
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <div className="wpem-topbar__right">
        <a className="wpem-topbar__link" href={boot.site.home} target="_blank" rel="noreferrer" title="サイトを表示">
          <Icon name="visibility" />
          <span>サイトを表示</span>
        </a>
        <div className={`wpem-menu__top wpem-usermenu ${open === 'user' ? 'is-open' : ''}`}>
          <button type="button" aria-expanded={open === 'user'} onClick={() => setOpen(open === 'user' ? null : 'user')}>
            {boot.user.avatar && <img src={boot.user.avatar} alt="" className="wpem-avatar" />}
            <span>{boot.user.name}</span>
            <Icon name="arrow-down-alt2" className="wpem-menu__caret" />
          </button>
          {open === 'user' && (
            <ul className="wpem-menu__drop is-right">
              <MenuItem item={{ label: 'プロフィール', icon: 'id', href: href(`user/${boot.user.id}`) }} onDone={() => setOpen(null)} />
              <li>
                <a
                  href={boot.urls.classic}
                  onClick={(e) => {
                    e.preventDefault();
                    setOpen(null);
                    switchClassic();
                  }}
                >
                  <Icon name="wordpress" />
                  <span>標準の管理画面に切り替える</span>
                </a>
              </li>
              <li className="wpem-menu__sep" role="separator" />
              <MenuItem item={{ label: 'ログアウト', icon: 'migrate', url: boot.urls.logout }} onDone={() => setOpen(null)} />
            </ul>
          )}
        </div>
      </div>
    </header>
  );
}
