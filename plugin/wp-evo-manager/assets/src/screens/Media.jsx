/**
 * メディアライブラリ（一覧・アップロード・詳細編集・削除）。コア REST /wp/v2/media を使う。
 */
import { api, apiList, qs, boot, errorMessage, rendered, formatDate, formatBytes } from '../lib/api';
import { useApp } from '../lib/app-context';
import { copyText } from '../lib/elements';
import { useList, useSearchPaging, useHashQuery, useDirtyForm } from '../lib/hooks';
import { Icon, Button, ScreenHeader, Field, TextInput, Select, Pagination, EmptyState, Spinner } from '../components/ui';

const { useState, useEffect, useRef } = window.wp.element;
const { __, _n, sprintf } = window.wp.i18n;

const TYPE_OPTIONS = [
  { value: '', label: __('All types', 'wp-evo-manager') },
  { value: 'image', label: __('Images', 'wp-evo-manager') },
  { value: 'video', label: __('Video', 'wp-evo-manager') },
  { value: 'audio', label: __('Audio', 'wp-evo-manager') },
  { value: 'application', label: __('Documents & other', 'wp-evo-manager') },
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
  // 別のファイルに切り替える前の確認は、一覧側（selectItem）で行う
  const editForm = useDirtyForm(() => toForm(item));
  const form = editForm.values;
  const setForm = editForm.setValues;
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

  const set = editForm.field;

  const save = async () => {
    setBusy(true);
    try {
      const r = await api({ path: `/wp/v2/media/${item.id}?context=edit`, method: 'POST', data: form });
      editForm.markSaved();
      app.toast(__('Media saved.', 'wp-evo-manager'), 'success');
      onSaved(r);
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await app.confirm({
      title: __('Delete media', 'wp-evo-manager'),
      /* translators: %s: media title */
      message: sprintf(__('“%s” will be permanently deleted. If it is used in content, it will no longer be displayed. This action cannot be undone.', 'wp-evo-manager'), rendered(item.title) || item.slug),
      okLabel: __('Delete permanently', 'wp-evo-manager'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api({ path: qs(`/wp/v2/media/${item.id}`, { force: true }), method: 'DELETE' });
      editForm.markSaved();
      app.toast(__('Deleted.', 'wp-evo-manager'), 'success');
      onDeleted(item.id);
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (await copyText(item.source_url)) app.toast(__('URL copied.', 'wp-evo-manager'), 'success');
    else app.toast(__('Could not copy. Select the URL and copy it manually.', 'wp-evo-manager'), 'error');
  };

  const md = item.media_details || {};
  const filename = (md.file || item.source_url || '').split('/').pop();
  const thumb = thumbOf(item);

  return (
    <aside className="wpem-panel wpem-media-detail" aria-label={__('Media details', 'wp-evo-manager')}>
      <div className="wpem-media-detail__head">
        <strong>{__('Media details', 'wp-evo-manager')}</strong>
        <Button variant="ghost" icon="no-alt" onClick={onClose} aria-label={__('Close', 'wp-evo-manager')} />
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
        <dt>{__('File name', 'wp-evo-manager')}</dt>
        <dd>{filename}</dd>
        <dt>{__('Type', 'wp-evo-manager')}</dt>
        <dd>{item.mime_type}</dd>
        {md.filesize ? (
          <>
            <dt>{__('File size', 'wp-evo-manager')}</dt>
            <dd>{formatBytes(md.filesize)}</dd>
          </>
        ) : null}
        {md.width ? (
          <>
            <dt>{__('Dimensions', 'wp-evo-manager')}</dt>
            <dd>
              {md.width} × {md.height} px
            </dd>
          </>
        ) : null}
        <dt>{__('Uploaded on', 'wp-evo-manager')}</dt>
        <dd>{formatDate(item.date)}</dd>
      </dl>
      <Field label="URL">
        <div className="wpem-media-url">
          <input type="text" className="wpem-input" readOnly value={item.source_url} onFocus={(e) => e.target.select()} />
          <Button icon="admin-page" onClick={copy} title={__('Copy URL', 'wp-evo-manager')} aria-label={__('Copy URL', 'wp-evo-manager')} />
        </div>
      </Field>
      {!canEdit && <div className="wpem-notice">{__('Media uploaded by other users is view-only.', 'wp-evo-manager')}</div>}
      <fieldset className="wpem-form" disabled={!canEdit || !ready || busy}>
        <Field label={__('Title', 'wp-evo-manager')}>
          <TextInput value={form.title} onChange={set('title')} />
        </Field>
        {item.media_type === 'image' && (
          <Field label={__('Alternative text', 'wp-evo-manager')} help={__('Text describing the image. It is used by screen readers and when the image cannot be displayed.', 'wp-evo-manager')}>
            <TextInput value={form.alt_text} onChange={set('alt_text')} />
          </Field>
        )}
        <Field label={__('Caption', 'wp-evo-manager')}>
          <textarea className="wpem-input" rows={2} value={form.caption} onChange={(e) => set('caption')(e.target.value)} />
        </Field>
        <Field label={__('Description', 'wp-evo-manager')}>
          <textarea className="wpem-input" rows={3} value={form.description} onChange={(e) => set('description')(e.target.value)} />
        </Field>
      </fieldset>
      <div className="wpem-media-detail__actions">
        {canEdit && (
          <Button variant="primary" icon="saved" busy={busy} disabled={!ready} onClick={save}>
            {__('Save', 'wp-evo-manager')}
          </Button>
        )}
        <a className="wpem-btn wpem-btn--default" href={item.link} target="_blank" rel="noreferrer">
          <Icon name="external" />
          <span>{__('Attachment page', 'wp-evo-manager')}</span>
        </a>
        {canEdit && (
          <Button variant="danger" icon="trash" busy={busy} onClick={remove}>
            {__('Delete', 'wp-evo-manager')}
          </Button>
        )}
      </div>
    </aside>
  );
}

export default function Media({ query = {} }) {
  const app = useApp();
  const canUpload = boot.user.caps.upload_files;
  // 検索は入力が止まってから。言葉が変わったら 1 ページ目から（lib/hooks.js）
  const { search, setSearch, term, page, setPage } = useSearchPaging(query.search || '', undefined, query.page);
  const [type, setType] = useState(query.type || '');
  // 検索・種類・ページを URL に残す（再読み込みや別の画面から戻ったときに同じ一覧を出す）
  useHashQuery('media', { search: term, type, page: page > 1 ? page : '' });
  // アップロードの完了時点のページ番号を見るため（処理の途中でページを移っても、その時点の値で判断する）
  const pageRef = useRef(page);
  pageRef.current = page;
  // 一覧の取得（前の条件の応答は捨て、取り直すときはエラーを消す。lib/hooks.js）
  // 編集用（context=edit）だと編集できないメディアは除かれるため、他人のメディアを編集できないユーザーは閲覧用で取得する
  const mediaList = useList(
    () => apiList(qs('/wp/v2/media', { context: boot.user.caps.edit_others_posts ? 'edit' : 'view', per_page: 40, page, search: term, media_type: type })),
    [page, term, type]
  );
  const data = mediaList.data;
  const setData = mediaList.setData;
  const [selected, setSelected] = useState(null);
  /** 詳細を切り替える・閉じる（画面内の切り替えなので、未保存の確認はここで行う） */
  const selectItem = async (item) => {
    if (item && selected && selected.id === item.id) return;
    if (app.isDirty()) {
      const ok = await app.confirm({ title: __('You have unsaved changes', 'wp-evo-manager'), message: __('Your changes to the media details have not been saved. Discard them?', 'wp-evo-manager'), okLabel: __('Discard', 'wp-evo-manager'), danger: true });
      if (!ok) return;
    }
    app.setDirty(false);
    setSelected(item);
  };
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);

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
    /* translators: %d: number of files */
    if (ok) app.toast(sprintf(_n('%d file uploaded.', '%d files uploaded.', ok, 'wp-evo-manager'), ok), 'success');
    // 1 ページ目に新しいファイルが並ぶ。完了時点で 1 ページ目なら取り直し、ほかのページなら 1 ページ目へ戻る
    if (pageRef.current === 1) mediaList.reload();
    else setPage(1);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (!canUpload) return;
    if (e.dataTransfer && e.dataTransfer.files) upload(e.dataTransfer.files);
  };

  /* translators: %d: number of items */
  const totalLabel = data ? sprintf(/* translators: %d: number of items */ _n('%d item', '%d items', data.total, 'wp-evo-manager'), data.total) : '';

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
      <ScreenHeader title={__('Media', 'wp-evo-manager')} icon="admin-media" sub={totalLabel}>
        {canUpload && (
          <Button variant="primary" icon="upload" busy={uploading > 0} onClick={() => fileRef.current && fileRef.current.click()}>
            {uploading > 0
              ? /* translators: %d: number of files remaining */
                sprintf(__('Uploading (%d remaining)', 'wp-evo-manager'), uploading)
              : __('Upload files', 'wp-evo-manager')}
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
        <Select value={type} onChange={(v) => { setType(v); setPage(1); }} options={TYPE_OPTIONS} aria-label={__('Filter by type', 'wp-evo-manager')} />
        <input type="search" className="wpem-input" placeholder={__('Search media', 'wp-evo-manager')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={__('Search media', 'wp-evo-manager')} />
      </div>

      {canUpload && (
        <div className="wpem-dropzone" onClick={() => fileRef.current && fileRef.current.click()}>
          <Icon name="upload" />
          <span>{__('Drop files here to upload (or click to select)', 'wp-evo-manager')}</span>
        </div>
      )}

      <div className={`wpem-media-layout ${selected ? 'has-detail' : ''}`}>
        <div className="wpem-media-main">
          {mediaList.error ? (
            <div className="wpem-notice wpem-notice--error">{mediaList.error}</div>
          ) : !data ? (
            <Spinner />
          ) : data.items.length === 0 ? (
            <EmptyState icon="admin-media">{__('No media found.', 'wp-evo-manager')}</EmptyState>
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
