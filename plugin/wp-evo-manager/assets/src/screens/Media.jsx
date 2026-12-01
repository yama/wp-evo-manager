/**
 * メディアライブラリ（一覧・アップロード・詳細編集・削除）。コア REST /wp/v2/media を使う。
 */
import { api, apiList, qs, boot, errorMessage, rendered, formatDate, formatBytes } from '../lib/api';
import { useApp } from '../lib/app-context';
import { copyText } from '../lib/elements';
import { Icon, Button, ScreenHeader, Field, TextInput, Select, Pagination, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect, useRef } = window.wp.element;

const TYPE_OPTIONS = [
  { value: '', label: 'すべての種類' },
  { value: 'image', label: '画像' },
  { value: 'video', label: '動画' },
  { value: 'audio', label: '音声' },
  { value: 'application', label: '文書・その他' },
];

function thumbOf(item) {
  const sizes = (item.media_details && item.media_details.sizes) || {};
  const s = sizes.medium || sizes.thumbnail || sizes.full;
  if (item.media_type === 'image') return (s && s.source_url) || item.source_url;
  return null;
}

function fileIcon(item) {
  if (item.media_type === 'video') return 'media-video';
  if (item.media_type === 'audio') return 'media-audio';
  if ((item.mime_type || '').includes('pdf')) return 'pdf';
  if ((item.mime_type || '').includes('zip')) return 'media-archive';
  return 'media-document';
}

function MediaDetail({ item, onSaved, onDeleted, onClose }) {
  const app = useApp();
  // 他人のメディアを編集できないユーザー（投稿者など）は、自分がアップロードしたものだけ編集できる
  const canEdit = boot.user.caps.edit_others_posts || item.author === boot.user.id;
  // 編集用の生の文（raw）があればそのまま使う（rendered() は文字参照を戻すため、&lt; などが < に変わってしまう）
  const field = (v) => (v && typeof v.raw === 'string' ? v.raw : rendered(v));
  const toForm = (m) => ({
    title: field(m.title),
    alt_text: m.alt_text || '',
    caption: field(m.caption),
    description: field(m.description),
  });
  // 編集用（context=edit）の取得なら、キャプション・説明に生の文（raw）がある
  const hasRaw = (m) => !!(m.caption && typeof m.caption.raw === 'string');
  const [form, setForm] = useState(() => toForm(item));
  // 編集できるのに生の文がない（一覧を閲覧用で取得したとき）は、取得し直すまで保存させない
  const [ready, setReady] = useState(() => !canEdit || hasRaw(item));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setForm(toForm(item));
    if (!canEdit || hasRaw(item)) {
      setReady(true);
      return undefined;
    }
    // 表示用に整形された文で保存すると元の文を上書きしてしまうため、このファイルだけ編集用で取得し直す
    let alive = true;
    setReady(false);
    api(`/wp/v2/media/${item.id}?context=edit`)
      .then((full) => {
        if (!alive) return;
        setForm(toForm(full));
        setReady(true);
      })
      .catch((e) => alive && app.toast(errorMessage(e), 'error'));
    return () => {
      alive = false;
    };
  }, [item.id]);

  const set = (k) => (v) => {
    setForm((f) => ({ ...f, [k]: v }));
    app.setDirty(true);
  };

  const save = async () => {
    setBusy(true);
    try {
      const r = await api({ path: `/wp/v2/media/${item.id}?context=edit`, method: 'POST', data: form });
      app.setDirty(false);
      app.toast('メディアを保存しました。', 'success');
      onSaved(r);
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await app.confirm({
      title: 'メディアを削除',
      message: `「${rendered(item.title) || item.slug}」を完全に削除します。記事内で使用している場合は表示されなくなります。この操作は取り消せません。`,
      okLabel: '完全に削除',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api({ path: qs(`/wp/v2/media/${item.id}`, { force: true }), method: 'DELETE' });
      app.setDirty(false);
      app.toast('削除しました。', 'success');
      onDeleted(item.id);
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (await copyText(item.source_url)) app.toast('URL をコピーしました。', 'success');
    else app.toast('コピーできませんでした。URL を選択してコピーしてください。', 'error');
  };

  const md = item.media_details || {};
  const filename = (md.file || item.source_url || '').split('/').pop();
  const thumb = thumbOf(item);

  return (
    <aside className="wpem-panel wpem-media-detail" aria-label="メディアの詳細">
      <div className="wpem-media-detail__head">
        <strong>メディアの詳細</strong>
        <Button variant="ghost" icon="no-alt" onClick={onClose} aria-label="閉じる" />
      </div>
      <div className="wpem-media-detail__preview">
        {item.media_type === 'image' ? (
          <img src={thumb} alt={item.alt_text || ''} />
        ) : item.media_type === 'video' ? (
          <video src={item.source_url} controls preload="metadata" />
        ) : item.media_type === 'audio' ? (
          <audio src={item.source_url} controls preload="metadata" />
        ) : (
          <Icon name={fileIcon(item)} className="wpem-media-detail__icon" />
        )}
      </div>
      <dl className="wpem-media-meta">
        <dt>ファイル名</dt>
        <dd>{filename}</dd>
        <dt>種類</dt>
        <dd>{item.mime_type}</dd>
        {md.filesize ? (
          <>
            <dt>サイズ</dt>
            <dd>{formatBytes(md.filesize)}</dd>
          </>
        ) : null}
        {md.width ? (
          <>
            <dt>大きさ</dt>
            <dd>
              {md.width} × {md.height} px
            </dd>
          </>
        ) : null}
        <dt>アップロード日</dt>
        <dd>{formatDate(item.date)}</dd>
      </dl>
      <Field label="URL">
        <div className="wpem-media-url">
          <input type="text" className="wpem-input" readOnly value={item.source_url} onFocus={(e) => e.target.select()} />
          <Button icon="admin-page" onClick={copy} title="URL をコピー" aria-label="URL をコピー" />
        </div>
      </Field>
      {!canEdit && <div className="wpem-notice">ほかのユーザーがアップロードしたメディアは、表示のみできます。</div>}
      <fieldset className="wpem-form" disabled={!canEdit || !ready || busy}>
        <Field label="タイトル">
          <TextInput value={form.title} onChange={set('title')} />
        </Field>
        {item.media_type === 'image' && (
          <Field label="代替テキスト" help="画像の内容を説明する文。音声読み上げや画像が表示できない場合に使われます。">
            <TextInput value={form.alt_text} onChange={set('alt_text')} />
          </Field>
        )}
        <Field label="キャプション">
          <textarea className="wpem-input" rows={2} value={form.caption} onChange={(e) => set('caption')(e.target.value)} />
        </Field>
        <Field label="説明">
          <textarea className="wpem-input" rows={3} value={form.description} onChange={(e) => set('description')(e.target.value)} />
        </Field>
      </fieldset>
      <div className="wpem-media-detail__actions">
        {canEdit && (
          <Button variant="primary" icon="saved" busy={busy} disabled={!ready} onClick={save}>
            保存
          </Button>
        )}
        <a className="wpem-btn wpem-btn--default" href={item.link} target="_blank" rel="noreferrer">
          <Icon name="external" />
          <span>添付ページ</span>
        </a>
        {canEdit && (
          <Button variant="danger" icon="trash" busy={busy} onClick={remove}>
            削除
          </Button>
        )}
      </div>
    </aside>
  );
}

export default function Media({ query = {} }) {
  const app = useApp();
  const canUpload = boot.user.caps.upload_files;
  const [search, setSearch] = useState(query.search || '');
  const [term, setTerm] = useState(query.search || '');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  /** 詳細を切り替える・閉じる（画面内の切り替えなので、未保存の確認はここで行う） */
  const selectItem = async (item) => {
    if (item && selected && selected.id === item.id) return;
    if (app.isDirty()) {
      const ok = await app.confirm({ title: '未保存の変更があります', message: 'メディアの詳細の変更は保存されていません。破棄しますか？', okLabel: '破棄する', danger: true });
      if (!ok) return;
    }
    app.setDirty(false);
    setSelected(item);
  };
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);

  const load = async () => {
    try {
      // 編集用（context=edit）だと編集できないメディアは除かれるため、他人のメディアを編集できないユーザーは閲覧用で取得する
      const r = await apiList(qs('/wp/v2/media', { context: boot.user.caps.edit_others_posts ? 'edit' : 'view', per_page: 40, page, search: term, media_type: type }));
      setData(r);
    } catch (e) {
      setData({ items: [], total: 0, pages: 1, error: errorMessage(e) });
    }
  };

  useEffect(() => {
    load();
  }, [page, term, type]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(1);
      setTerm(search.trim());
    }, 350);
    return () => window.clearTimeout(t);
  }, [search]);

  const upload = async (files) => {
    const list = [...files];
    if (!list.length) return;
    setUploading((n) => n + list.length);
    let ok = 0;
    for (const file of list) {
      const body = new window.FormData();
      body.append('file', file, file.name);
      try {
        await api({ path: '/wp/v2/media', method: 'POST', body });
        ok++;
      } catch (e) {
        app.toast(`${file.name}: ${errorMessage(e)}`, 'error');
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (ok) app.toast(`${ok} 件のファイルをアップロードしました。`, 'success');
    setPage(1);
    load();
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (!canUpload) return;
    if (e.dataTransfer && e.dataTransfer.files) upload(e.dataTransfer.files);
  };

  return (
    <div
      className={`wpem-screen wpem-media ${dragOver ? 'is-dragover' : ''}`}
      onDragOver={(e) => {
        if (!canUpload) return;
        if (e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <ScreenHeader title="メディア" icon="admin-media" sub={data ? `${data.total} 件` : ''}>
        {canUpload && (
          <Button variant="primary" icon="upload" busy={uploading > 0} onClick={() => fileRef.current && fileRef.current.click()}>
            {uploading > 0 ? `アップロード中（残り ${uploading}）` : 'ファイルをアップロード'}
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            upload(e.target.files);
            e.target.value = '';
          }}
        />
      </ScreenHeader>

      <div className="wpem-toolbar">
        <Select value={type} onChange={(v) => { setType(v); setPage(1); }} options={TYPE_OPTIONS} aria-label="種類で絞り込み" />
        <input type="search" className="wpem-input" placeholder="メディアを検索" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="メディアを検索" />
      </div>

      {canUpload && (
        <div className="wpem-dropzone" onClick={() => fileRef.current && fileRef.current.click()}>
          <Icon name="upload" />
          <span>ここにファイルをドロップしてアップロード（またはクリックして選択）</span>
        </div>
      )}

      <div className={`wpem-media-layout ${selected ? 'has-detail' : ''}`}>
        <div className="wpem-media-main">
          {!data ? (
            <Spinner />
          ) : data.error ? (
            <div className="wpem-notice wpem-notice--error">{data.error}</div>
          ) : data.items.length === 0 ? (
            <EmptyState icon="admin-media">メディアがありません。</EmptyState>
          ) : (
            <ul className="wpem-media-grid">
              {data.items.map((item) => {
                const thumb = thumbOf(item);
                const title = rendered(item.title) || item.slug;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`wpem-media-item ${selected && selected.id === item.id ? 'is-selected' : ''}`}
                      onClick={() => selectItem(item)}
                      title={title}
                    >
                      <span className="wpem-media-item__thumb">
                        {thumb ? <img src={thumb} alt={item.alt_text || ''} loading="lazy" /> : <Icon name={fileIcon(item)} />}
                      </span>
                      <span className="wpem-media-item__title">{title}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {data && <Pagination page={page} pages={data.pages} total={data.total} onChange={setPage} />}
        </div>
        {selected && (
          <MediaDetail
            item={selected}
            onClose={() => selectItem(null)}
            onSaved={(r) => {
              // 保存中に別のメディアへ切り替えていたら、そちらの表示は変えない
              setSelected((cur) => (cur && cur.id === r.id ? r : cur));
              setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === r.id ? r : x)) } : d));
            }}
            onDeleted={(id) => {
              setSelected(null);
              setData((d) => (d ? { ...d, items: d.items.filter((x) => x.id !== id), total: d.total - 1 } : d));
            }}
          />
        )}
      </div>
    </div>
  );
}
