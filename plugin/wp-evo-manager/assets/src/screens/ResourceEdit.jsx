/**
 * リソース編集画面（MODX の mutate_content にならう）。
 *
 * タブ: 一般（タイトル・スラッグ・抜粋・テンプレート・親・並び順・本文）/ 公開設定 / 分類
 * 上部の操作帯: 保存 ＋ 保存後の動作（続けて編集・新規作成・一覧へ）、複製、ゴミ箱、表示、標準画面
 * 保存は WordPress コアの REST API（/wp/v2/{rest_base}）で行うため、権限・フックは標準と同じ。
 */
import { api, boot, postType, typePath, qs, errorMessage, rendered, STATUS_LABELS, formatDate } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Button, Icon, ScreenHeader, Tabs, Field, TextInput, Select, Checkbox, Spinner, EmptyState, StatusBadge, Collapsible } from '../components/ui';
import ContentEditor from '../components/ContentEditor';
import TermsField from '../components/TermsField';
import RevisionsPanel from '../components/RevisionsPanel';
import { isQuick, notifyParent } from '../lib/quick';

const { useState, useEffect, useRef } = window.wp.element;

const AFTER_SAVE_KEY = 'wpem.afterSave';

function lsGet(k, d) {
  try {
    return window.localStorage.getItem(k) || d;
  } catch (e) {
    return d;
  }
}
function lsSet(k, v) {
  try {
    window.localStorage.setItem(k, v);
  } catch (e) {
    /* noop */
  }
}

/** REST の date（サイトのローカル時刻 "YYYY-MM-DDTHH:MM:SS"）を datetime-local 用へ */
const toLocalInput = (d) => (d ? d.slice(0, 16) : '');

function emptyResource(type, parent) {
  return {
    id: 0,
    type,
    title: '',
    content: '',
    excerpt: '',
    slug: '',
    status: 'draft',
    date: '',
    password: '',
    parent: parent || 0,
    menu_order: 0,
    template: '',
    comment_status: 'closed',
    ping_status: 'closed',
    sticky: false,
    featured_media: 0,
    terms: {},
    link: '',
  };
}

/** 日本語スラッグは %e4%bc... の形で保存されているため、表示・編集用に戻す */
function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

function fromRest(r, t) {
  const terms = {};
  t.taxonomies.forEach((tax) => {
    const tx = (boot.taxonomies || []).find((x) => x.name === tax);
    if (tx && Array.isArray(r[tx.restBase])) terms[tax] = r[tx.restBase];
  });
  return {
    id: r.id,
    type: r.type,
    title: rendered(r.title),
    content: r.content ? r.content.raw || '' : '',
    excerpt: r.excerpt ? r.excerpt.raw || '' : '',
    slug: safeDecode(r.slug || ''),
    generated_slug: safeDecode(r.generated_slug || ''),
    status: r.status,
    date: r.date || '',
    date_gmt: r.date_gmt,
    modified: r.modified,
    password: r.password || '',
    parent: r.parent || 0,
    menu_order: r.menu_order || 0,
    template: r.template || '',
    comment_status: r.comment_status || 'closed',
    ping_status: r.ping_status || 'closed',
    sticky: !!r.sticky,
    featured_media: r.featured_media || 0,
    author: r.author,
    terms,
    link: r.link,
  };
}

export default function ResourceEdit({ id, type: newType, parent: newParent, tab: initialTab }) {
  const app = useApp();
  const isNew = !id;
  const [res, setRes] = useState(null);
  const [orig, setOrig] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(initialTab || 'general');
  const [saving, setSaving] = useState(false);
  const [afterSave, setAfterSave] = useState(() => lsGet(AFTER_SAVE_KEY, 'stay'));
  const [parentTitle, setParentTitle] = useState('');
  const [dateTouched, setDateTouched] = useState(false);
  const [editorMode, setEditorMode] = useState('rich');
  const [revisionCount, setRevisionCount] = useState(0);
  const [dirty, setDirtyState] = useState(false);
  // 入力の世代（編集のたびに進める）。保存の応答が返ったとき、送信後に入力があったかを判定する
  const editGenRef = useRef(0);
  // この編集画面がまだ表示されているか（保存の応答が、離れたあとの画面の状態を変えないように）
  const aliveRef = useRef(true);
  useEffect(
    () => () => {
      aliveRef.current = false;
    },
    []
  );
  const markDirty = (v) => {
    if (v) editGenRef.current += 1;
    setDirtyState(v);
    app.setDirty(v);
  };
  const resRef = useRef(res);
  resRef.current = res;
  const editorApi = useRef(null);
  // 保存の二重実行を防ぐ（Ctrl+S が本文エディタと画面の両方で拾われる場合など）
  const savingRef = useRef(false);

  const type = res ? res.type : newType;
  const t = postType(type);

  // 読み込み
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let r;
        if (isNew) {
          if (!postType(newType)) throw new Error('この投稿タイプは編集できません。');
          // 独自の編集画面を持つ投稿タイプ（WooCommerce の商品など）は標準画面で作成する
          if (postType(newType).classicEditor) {
            app.navigate(classicHref(`${boot.site.admin}post-new.php?post_type=${newType}`, `${postType(newType).singular || postType(newType).label}の新規作成`), { force: true, replace: true });
            return;
          }
          r = emptyResource(newType, newParent);
        } else {
          const info = await api(`/wpem/v1/tree/path/${id}`);
          // 応答を待つ間に別の画面へ移っていたら、ツリーの選択や画面を変えない
          if (cancelled) return;
          if (info.classic) {
            // 独自の編集画面を持つ投稿タイプは標準画面（右ペインの iframe）で編集する
            app.setCurrent({ id, type: info.type });
            app.revealInTree(id, info.type);
            app.navigate(classicHref(`${boot.site.admin}post.php?post=${id}&action=edit`, postType(info.type) ? postType(info.type).singular : ''), { force: true, replace: true });
            return;
          }
          const raw = await api(qs(`${typePath(info.type)}/${id}`, { context: 'edit' }));
          if (cancelled) return;
          r = fromRest(raw, postType(info.type));
          r.builder = info.builder || '';
          app.setCurrent({ id: r.id, type: r.type });
          app.revealInTree(r.id, r.type);
        }
        if (cancelled) return;
        setRes(r);
        setOrig(r);
        const saved = lsGet(`wpem.editor.${r.id || 'new'}`, '') || lsGet('wpem.editor.default', 'rich');
        setEditorMode(/<!--\s*wp:/.test(r.content) ? 'html' : saved);
      } catch (e) {
        if (cancelled) return;
        const notFound = e && (e.code === 'wpem_not_found' || e.code === 'rest_post_invalid_id' || (e.data && e.data.status === 404));
        setError(notFound ? 'このコンテンツは見つかりません。削除された可能性があります。' : errorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, newType]);

  // 親リソースの表示名
  useEffect(() => {
    if (!res || !t || !t.hierarchical) return;
    if (!res.parent) {
      setParentTitle('（ルート）');
      return;
    }
    api(qs(`${typePath(res.type)}/${res.parent}`, { context: 'edit', _fields: 'id,title' }))
      .then((p) => setParentTitle(`${rendered(p.title) || '(無題)'} (${p.id})`))
      .catch(() => setParentTitle(`ID ${res.parent}`));
  }, [res && res.parent, type]);

  // ブラウザのタブのタイトルにも未保存を表示
  useEffect(() => {
    const base = document.title.replace(/^● /, '');
    document.title = dirty ? `● ${base}` : base;
    return () => {
      document.title = document.title.replace(/^● /, '');
    };
  }, [dirty]);

  // Ctrl+S / Cmd+S で保存
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        save();
      }
    };
    const onSaveEvent = () => save();
    document.addEventListener('keydown', onKey);
    window.addEventListener('wpem:save', onSaveEvent);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('wpem:save', onSaveEvent);
    };
  });

  if (error) {
    return (
      <EmptyState icon="warning">
        <p>{error}</p>
        <p>
          <a href={href(`list/${newType || 'page'}`)}>一覧へ戻る</a> ／ <a href={href('')}>ホームへ</a>
        </p>
      </EmptyState>
    );
  }
  if (!res || !t) return <Spinner />;

  const set = (patch) => {
    // 値が変わったときだけ未保存にする（エディタはキー操作のたびに同じ内容で呼ぶことがある）
    const cur = resRef.current || {};
    if (Object.keys(patch).every((k) => cur[k] === patch[k])) return;
    setRes((r) => ({ ...r, ...patch }));
    markDirty(true);
  };
  const supports = (f) => t.supports.includes(f);
  const trashed = res.status === 'trash';

  const buildPayload = (res) => {
    const d = {
      title: res.title,
      status: res.status === 'future' ? 'publish' : res.status,
      slug: res.slug,
      password: res.status === 'private' ? '' : res.password,
    };
    // ページビルダーのページは本文を送らない（ビルダーの管理に任せる）
    if (supports('editor') && !res.builder) d.content = res.content;
    if (supports('excerpt')) d.excerpt = res.excerpt;
    if (t.hierarchical) d.parent = res.parent;
    if (t.hierarchical || supports('page-attributes')) d.menu_order = parseInt(res.menu_order, 10) || 0;
    if (t.templates.length) d.template = res.template;
    if (supports('comments')) d.comment_status = res.comment_status;
    if (supports('trackbacks')) d.ping_status = res.ping_status;
    if (supports('thumbnail')) d.featured_media = res.featured_media || 0;
    if (type === 'post') d.sticky = !!res.sticky;
    if (dateTouched) d.date = res.date ? `${res.date.slice(0, 16)}:00` : null;
    Object.entries(res.terms).forEach(([tax, ids]) => {
      const tx = (boot.taxonomies || []).find((x) => x.name === tax);
      if (tx) d[tx.restBase] = ids;
    });
    return d;
  };

  async function save(overrides = {}) {
    let cur = resRef.current;
    if (cur && overrides.status) cur = { ...cur, status: overrides.status };
    // 保存中の二重実行は無視する（進行中の保存の結果がクイック編集にも届く）
    if (saving || savingRef.current) return;
    if (!cur) {
      // 読み込み前は保存できない。クイック編集の「保存して閉じる」が待ち続けないよう知らせる
      notifyParent('save-failed');
      return;
    }
    // エディタの最新の内容を反映
    const latest = editorApi.current ? editorApi.current() : undefined;
    if (typeof latest === 'string' && latest !== cur.content) cur = { ...cur, content: latest };
    if (!cur.title.trim()) {
      const ok = await app.confirm({
        title: 'タイトルが空です',
        message: 'タイトルなしで保存しますか？ ツリーや一覧では「(無題)」と表示されます。',
        okLabel: 'このまま保存',
      });
      if (!ok) {
        notifyParent('save-failed');
        const el = document.getElementById('wpem-title');
        if (el) el.focus();
        return;
      }
    }
    setSaving(true);
    savingRef.current = true;
    const gen = editGenRef.current;
    try {
      const path = cur.id ? `${typePath(cur.type)}/${cur.id}` : typePath(cur.type);
      const saved = await api({ path: qs(path, { context: 'edit' }), method: 'POST', data: buildPayload(cur) });
      const next = fromRest(saved, t);
      next.builder = cur.builder || '';
      lsSet(`wpem.editor.${next.id}`, editorMode);
      // 応答を待つ間に別の画面へ移っていたら、その画面の未保存の状態や表示は変えない
      if (!aliveRef.current) {
        app.refreshTree({ type: next.type, parents: [orig ? orig.parent : 0, next.parent] });
        return;
      }
      // 送信後にさらに入力していたら、その入力は残す（応答の内容で上書きしない。未保存のまま、自動の移動もしない）
      if (editGenRef.current !== gen) {
        setRes((prev) => ({ ...prev, id: next.id, status: next.status, link: next.link }));
        setOrig(next);
        if (!cur.id) window.history.replaceState(null, '', href(`resource/${next.id}`));
        app.toast('保存しました。保存したあとの変更は、まだ保存されていません。', 'info');
        app.refreshTree({ type: next.type, parents: [orig ? orig.parent : 0, next.parent] });
        notifyParent('saved', { id: next.id, status: next.status, link: saved.link, dirty: true });
        return;
      }
      markDirty(false);
      setDateTouched(false);
      app.toast(next.status === 'future' ? `予約しました（${formatDate(next.date)} に公開）。` : '保存しました。', 'success');
      // ツリーの更新（移動前・移動後の親）
      app.refreshTree({ type: next.type, parents: [orig ? orig.parent : 0, next.parent] });
      // クイック編集: 公開ページへ保存を知らせる（閉じると再読み込みして反映）
      notifyParent('saved', { id: next.id, status: next.status, link: saved.link });
      // クイック編集では「保存後の動作」は使わず、その場で続けて編集する
      const after = isQuick ? 'stay' : afterSave;
      if (after === 'new') {
        app.navigate(href(`new/${next.type}`, t.hierarchical && next.parent ? { parent: next.parent } : undefined), { force: true });
      } else if (after === 'close') {
        app.navigate(href(`list/${next.type}`), { force: true });
      } else if (!cur.id) {
        app.navigate(href(`resource/${next.id}`), { force: true });
      } else {
        setRes(next);
        setOrig(next);
        app.revealInTree(next.id, next.type);
      }
    } catch (e) {
      notifyParent('save-failed');
      if (aliveRef.current) app.toast(errorMessage(e), 'error');
    } finally {
      if (aliveRef.current) setSaving(false);
      savingRef.current = false;
    }
  }

  const duplicate = async () => {
    if (app.isDirty() && !(await app.confirm('保存されていない変更は複製に含まれません。続けますか？'))) return;
    try {
      const r = await api({ path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: res.id } });
      app.toast('複製しました（下書き）。', 'success');
      app.refreshTree({ type: res.type, parents: [res.parent] });
      app.navigate(href(`resource/${r.id}`), { force: true });
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const trash = async () => {
    if (!(await app.confirm({ title: 'ゴミ箱へ移動', message: `「${res.title || '(無題)'}」をゴミ箱へ移動しますか？`, okLabel: 'ゴミ箱へ移動', danger: true }))) return;
    try {
      await api({ path: `${typePath(res.type)}/${res.id}`, method: 'DELETE' });
      if (isQuick) {
        // クイック編集: 表示中のページが無くなるので、公開ページ側でサイトのトップへ移る
        notifyParent('trashed', { id: res.id });
        return;
      }
      const trashed = { id: res.id, type: res.type, parent: res.parent };
      app.toast(`「${res.title || '(無題)'}」をゴミ箱へ移動しました。`, 'success', {
        action: {
          label: '元に戻す',
          onClick: async () => {
            try {
              await api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: trashed.id } });
              app.refreshTree({ type: trashed.type, parents: [trashed.parent] });
              app.navigate(href(`resource/${trashed.id}`), { force: true });
            } catch (e2) {
              app.toast(errorMessage(e2), 'error');
            }
          },
        },
      });
      app.refreshTree({ type: res.type, parents: [res.parent] });
      app.navigate(href(`list/${res.type}`), { force: true });
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const untrash = async () => {
    try {
      await api({ path: '/wpem/v1/tree/untrash', method: 'POST', data: { id: res.id } });
      const raw = await api(qs(`${typePath(res.type)}/${res.id}`, { context: 'edit' }));
      const next = fromRest(raw, t);
      next.builder = res.builder || '';
      setRes(next);
      setOrig(next);
      app.toast('復元しました。', 'success');
      app.refreshTree({ type: res.type, parents: [res.parent] });
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const pickParent = () => {
    app.startPick({
      type: res.type,
      label: '親にするページをツリーでクリックしてください（最上位にする場合は見出しをクリック）',
      onPick: (node) => {
        if (node.id && node.id === res.id) {
          app.toast('自分自身は親にできません。', 'error');
          return;
        }
        set({ parent: node.id });
      },
    });
  };

  const pickFeatured = () => {
    const frame = window.wp.media({ title: 'アイキャッチ画像を選択', library: { type: 'image' }, multiple: false, button: { text: '設定' } });
    frame.on('select', () => set({ featured_media: frame.state().get('selection').first().id }));
    frame.open();
  };

  // 下書き・レビュー待ち（新規を含む）なら「公開」が主な操作。公開日時が未来なら「予約公開」
  const unpublished = ['draft', 'pending', 'auto-draft'].includes(res.status);
  const scheduled = !!(res.date && (res.date_gmt || dateTouched) && new Date(res.date) > new Date());
  const previewUrl = res.link ? (res.status === 'publish' ? res.link : `${res.link}${res.link.includes('?') ? '&' : '?'}preview=true`) : '';
  const statusOptions = [
    { value: 'draft', label: '下書き' },
    { value: 'pending', label: 'レビュー待ち' },
    ...(t.caps.publish || res.status === 'publish' || res.status === 'future'
      ? [
          { value: res.status === 'future' ? 'future' : 'publish', label: res.status === 'future' ? '公開（予約）' : '公開' },
          { value: 'private', label: '非公開（ログインユーザーのみ）' },
        ]
      : []),
    ...(trashed ? [{ value: 'trash', label: 'ゴミ箱' }] : []),
  ];

  const templateName = res.template ? (t.templates.find((x) => x.file === res.template) || { name: res.template }).name : 'デフォルトテンプレート';
  const attributesSummary = [
    `スラッグ: ${res.slug || res.generated_slug || '（自動）'}`,
    supports('excerpt') ? (res.excerpt ? '抜粋あり' : '抜粋なし') : '',
    t.templates.length > 0 ? templateName : '',
    t.hierarchical ? `親: ${parentTitle}` : '',
    t.hierarchical || supports('page-attributes') ? `並び順 ${res.menu_order}` : '',
  ]
    .filter(Boolean)
    .join(' ・ ');

  const tabs = [
    { id: 'general', label: '一般' },
    { id: 'settings', label: '公開設定' },
    ...(t.taxonomies.length ? [{ id: 'terms', label: '分類' }] : []),
    ...(!isNew && supports('revisions') ? [{ id: 'revisions', label: 'リビジョン', badge: revisionCount || undefined }] : []),
  ];

  return (
    <div className="wpem-screen wpem-edit">
      <ScreenHeader title={isNew ? `${t.singular || t.label}の新規作成` : res.title || '(無題)'} icon={t.icon} sub={isNew ? t.label : `${t.label} / ID: ${res.id}`}>
        {dirty && (
          <span className="wpem-dirty" role="status">
            <span className="wpem-dirty__dot" aria-hidden="true" />
            未保存の変更があります
          </span>
        )}
        <div className="wpem-save-group">
          {unpublished && t.caps.publish && (
            <Button icon="edit" onClick={() => save()} busy={saving} disabled={trashed} title="下書きとして保存（Ctrl+S）">
              {res.status === 'pending' ? 'レビュー待ちのまま保存' : '下書き保存'}
            </Button>
          )}
          <Button
            variant="primary"
            icon={unpublished && t.caps.publish ? (scheduled ? 'clock' : 'visibility') : 'saved'}
            onClick={() => (unpublished && t.caps.publish ? save({ status: 'publish' }) : save())}
            busy={saving}
            disabled={trashed}
            title={unpublished && t.caps.publish ? '公開する' : '保存（Ctrl+S）'}
          >
            {unpublished && t.caps.publish ? (scheduled ? '予約公開' : '公開') : isNew ? '保存' : '更新'}
          </Button>
          {!isQuick && (
            <>
              <span className="wpem-and">＋</span>
              <select
                className="wpem-input wpem-after-save"
                value={afterSave}
                aria-label="保存後の動作"
                onChange={(e) => {
                  setAfterSave(e.target.value);
                  lsSet(AFTER_SAVE_KEY, e.target.value);
                }}
              >
                <option value="stay">続けて編集</option>
                <option value="new">新規作成</option>
                <option value="close">一覧へ戻る</option>
              </select>
            </>
          )}
        </div>
        {!isNew && !trashed && t.caps.create && (
          <Button icon="admin-page" onClick={duplicate}>
            複製
          </Button>
        )}
        {!isNew && !trashed && (
          <Button icon="trash" variant="danger-ghost" onClick={trash}>
            削除
          </Button>
        )}
        {trashed && (
          <Button icon="undo" onClick={untrash}>
            復元
          </Button>
        )}
        {previewUrl && !(isQuick && res.status === 'publish') && (
          <a className="wpem-btn wpem-btn--default" href={previewUrl} target="_blank" rel="noreferrer">
            <Icon name="visibility" />
            <span>{res.status === 'publish' ? '表示' : 'プレビュー'}</span>
          </a>
        )}
        <Button icon="no-alt" variant="ghost" onClick={() => (isQuick ? notifyParent('close') : app.navigate(href(`list/${type}`)))}>
          {isQuick ? '閉じる' : 'キャンセル'}
        </Button>
      </ScreenHeader>

      {!isNew && (
        <div className="wpem-edit-meta">
          <StatusBadge status={res.status} />
          {res.password && <span className="wpem-badge wpem-badge--private">パスワード保護</span>}
          {boot.site.frontPage === res.id && <span className="wpem-badge wpem-badge--info">フロントページ</span>}
          {boot.site.postsPage === res.id && <span className="wpem-badge wpem-badge--info">投稿ページ</span>}
          <span className="wpem-muted">最終更新: {formatDate(res.modified)}</span>
          {res.link && (
            <a href={res.link} target="_blank" rel="noreferrer" className="wpem-edit-permalink">
              {safeDecode(res.link)}
            </a>
          )}
          <a className="wpem-muted wpem-edit-classic" href={`${boot.site.admin}post.php?post=${res.id}&action=edit&wpem_classic=1`} target="_blank" rel="noreferrer">
            標準の編集画面で開く <Icon name="external" />
          </a>
        </div>
      )}
      {trashed && <div className="wpem-notice wpem-notice--warning">このコンテンツはゴミ箱にあります。編集するには復元してください。</div>}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      <div className={`wpem-tab-panel ${tab === 'general' ? '' : 'is-hidden'}`}>
        <div className="wpem-form wpem-panel">
          <Field label="タイトル" htmlFor="wpem-title">
            <TextInput id="wpem-title" className="wpem-input wpem-input--title" value={res.title} onChange={(v) => set({ title: v })} placeholder="タイトルを入力" />
          </Field>
          {/* 頻繁には変えない項目は畳む。畳んでいる間も現在の値を 1 行で見せる */}
          <Collapsible id="attributes" title={t.hierarchical ? 'ページ属性' : '詳細'} summary={attributesSummary}>
            <Field label="スラッグ" help="URL に使われる名前です。空欄ならタイトルから自動で作られます（MODX のエイリアスにあたります）。" htmlFor="wpem-slug">
              <TextInput id="wpem-slug" value={res.slug} onChange={(v) => set({ slug: v })} placeholder={res.generated_slug || ''} />
            </Field>
            {supports('excerpt') && (
              <Field label="抜粋" help="一覧や検索結果、meta description などに使われる要約。" htmlFor="wpem-excerpt">
                <textarea id="wpem-excerpt" className="wpem-input" rows={3} value={res.excerpt} onChange={(e) => set({ excerpt: e.target.value })} />
              </Field>
            )}
            {t.templates.length > 0 && (
              <Field label="テンプレート" htmlFor="wpem-template">
                <Select id="wpem-template" value={res.template} onChange={(v) => set({ template: v })} options={[{ value: '', label: 'デフォルトテンプレート' }, ...t.templates.map((x) => ({ value: x.file, label: x.name }))]} />
              </Field>
            )}
            {t.hierarchical && (
              <Field label="親ページ" help="「ツリーから選択」を押してから、左のツリーで親にするページをクリックします。">
                <div className="wpem-parent-field">
                  <span className="wpem-parent-field__value">
                    <Icon name="category" /> {parentTitle}
                  </span>
                  {!isQuick && (
                    <Button icon="location" onClick={pickParent} variant={app.pick ? 'primary' : 'default'}>
                      ツリーから選択
                    </Button>
                  )}
                  {res.parent > 0 && (
                    <Button variant="ghost" onClick={() => set({ parent: 0 })}>
                      ルートにする
                    </Button>
                  )}
                </div>
              </Field>
            )}
            {(t.hierarchical || supports('page-attributes')) && (
              <Field label="並び順" help="ツリーとメニューでの表示順です。ツリーのドラッグ＆ドロップでも変更できます（MODX のメニューインデックスにあたります）。" htmlFor="wpem-order">
                <input id="wpem-order" type="number" className="wpem-input wpem-input--short" value={res.menu_order} onChange={(e) => set({ menu_order: e.target.value })} />
              </Field>
            )}
          </Collapsible>
        </div>
        {supports('editor') && res.builder && (
          <div className="wpem-panel wpem-content-panel">
            <h2 className="wpem-panel__title">本文</h2>
            <div className="wpem-notice wpem-notice--warning wpem-builder-notice">
              <p>
                <strong>このページは {res.builder === 'elementor' ? 'Elementor' : 'ページビルダー'} で作成されています。</strong>
                公開ページはビルダーのデータで表示されるため、ここで本文を編集しても反映されません。本文はビルダーで編集してください。タイトル・スラッグ・親・並び順・公開設定はこの画面で変更できます。
              </p>
              <p className="wpem-inline">
                {res.builder === 'elementor' && (
                  <a className="wpem-btn wpem-btn--primary" href={`${boot.site.admin}post.php?post=${res.id}&action=elementor`} target="_blank" rel="noreferrer">
                    <Icon name="external" />
                    <span>Elementor で編集</span>
                  </a>
                )}
                <a className="wpem-btn wpem-btn--default" href={classicHref(`${boot.site.admin}post.php?post=${res.id}&action=edit`, res.title)}>
                  <Icon name="wordpress" />
                  <span>標準の編集画面で開く</span>
                </a>
              </p>
            </div>
          </div>
        )}
        {supports('editor') && !res.builder && (
          <div className="wpem-panel wpem-content-panel">
            <h2 className="wpem-panel__title">本文</h2>
            <ContentEditor
              id={`wpem-content-${res.id || 'new'}`}
              value={res.content}
              onChange={(v) => {
                if (v !== resRef.current.content) set({ content: v });
              }}
              mode={editorMode}
              apiRef={editorApi}
              onModeChange={(m) => {
                setEditorMode(m);
                lsSet('wpem.editor.default', m);
                if (res.id) lsSet(`wpem.editor.${res.id}`, m);
              }}
            />
          </div>
        )}
      </div>

      <div className={`wpem-tab-panel ${tab === 'settings' ? '' : 'is-hidden'}`}>
        <div className="wpem-form wpem-panel">
          <Field label="公開状態" htmlFor="wpem-status">
            <Select id="wpem-status" value={res.status} onChange={(v) => set({ status: v })} options={statusOptions} disabled={trashed} />
          </Field>
          <Field label="公開日時" help="未来の日時を指定して「公開」で保存すると予約投稿になります。空欄なら保存時の日時です。" htmlFor="wpem-date">
            <div className="wpem-inline">
              <input
                id="wpem-date"
                type="datetime-local"
                className="wpem-input wpem-input--date"
                value={toLocalInput(res.date_gmt || dateTouched ? res.date : '')}
                onChange={(e) => {
                  setDateTouched(true);
                  set({ date: e.target.value });
                }}
              />
              {(res.date_gmt || dateTouched) && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDateTouched(true);
                    set({ date: '' });
                  }}
                >
                  クリア
                </Button>
              )}
            </div>
          </Field>
          {res.status !== 'private' && (
            <Field label="パスワード保護" help="設定するとパスワードを知っている人だけが閲覧できます。" htmlFor="wpem-password">
              <TextInput id="wpem-password" value={res.password} onChange={(v) => set({ password: v })} autoComplete="off" />
            </Field>
          )}
          {type === 'post' && (
            <Field label="先頭に固定">
              <Checkbox checked={res.sticky} onChange={(v) => set({ sticky: v })} label="ブログの先頭に固定表示する" />
            </Field>
          )}
          {(supports('comments') || supports('trackbacks')) && (
            <Field label="ディスカッション">
              {supports('comments') && <Checkbox checked={res.comment_status === 'open'} onChange={(v) => set({ comment_status: v ? 'open' : 'closed' })} label="コメントを許可" />}
              {supports('trackbacks') && <Checkbox checked={res.ping_status === 'open'} onChange={(v) => set({ ping_status: v ? 'open' : 'closed' })} label="トラックバック・ピンバックを許可" />}
            </Field>
          )}
          {supports('thumbnail') && (
            <Field label="アイキャッチ画像">
              <FeaturedImage id={res.featured_media} onPick={pickFeatured} onRemove={() => set({ featured_media: 0 })} />
            </Field>
          )}
          {!isNew && (
            <Field label="情報">
              <div className="wpem-muted">
                ID: {res.id} / 状態: {STATUS_LABELS[res.status] || res.status} / 公開日: {res.date_gmt ? formatDate(res.date) : '未設定'} / 更新: {formatDate(res.modified)}
              </div>
            </Field>
          )}
        </div>
      </div>

      {t.taxonomies.length > 0 && (
        <div className={`wpem-tab-panel ${tab === 'terms' ? '' : 'is-hidden'}`}>
          <div className="wpem-form wpem-panel">
            {t.taxonomies.map((tax) => (
              <TermsField key={tax} taxonomy={tax} value={res.terms[tax] || []} onChange={(ids) => set({ terms: { ...res.terms, [tax]: ids } })} />
            ))}
          </div>
        </div>
      )}

      {!isNew && supports('revisions') && (
        <div className={`wpem-tab-panel ${tab === 'revisions' ? '' : 'is-hidden'}`}>
          <RevisionsPanel
            resource={res}
            onCount={setRevisionCount}
            onRestored={() => {
              // 戻した内容で編集画面を読み込み直す（同じ URL でも画面を作り直す）
              app.refreshTree({ type: res.type, parents: [res.parent] });
              app.navigate(href(`resource/${res.id}`, { tab: 'revisions' }), { force: true });
            }}
          />
        </div>
      )}
    </div>
  );
}

function FeaturedImage({ id, onPick, onRemove }) {
  const [media, setMedia] = useState(null);
  useEffect(() => {
    if (!id) {
      setMedia(null);
      return;
    }
    api(`/wp/v2/media/${id}`)
      .then(setMedia)
      .catch(() => setMedia(null));
  }, [id]);
  const thumb = media && media.media_details && media.media_details.sizes && (media.media_details.sizes.medium || media.media_details.sizes.thumbnail);
  return (
    <div className="wpem-featured">
      {media && <img src={thumb ? thumb.source_url : media.source_url} alt={media.alt_text || ''} />}
      <div className="wpem-inline">
        <Button icon="format-image" onClick={onPick} disabled={!window.wp.media}>
          {id ? '変更' : '画像を選択'}
        </Button>
        {id > 0 && (
          <Button variant="ghost" onClick={onRemove}>
            削除
          </Button>
        )}
      </div>
    </div>
  );
}
