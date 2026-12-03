/**
 * コンテンツの編集画面（MODX のリソース編集画面 mutate_content にならう）。内部のルート名は resource。
 *
 * タブ: 一般（タイトル・スラッグ・抜粋・テンプレート・親・並び順・本文）/ 公開設定 / 分類 / カスタムフィールド / リビジョン
 * 上部の操作帯: 保存 ＋ 保存後の動作（続けて編集・新規作成・一覧へ）、複製、ゴミ箱、表示、標準画面
 * 保存は WordPress コアの REST API（/wp/v2/{rest_base}）で行うため、権限・フックは標準と同じ。
 * リンクだけのページ（MODX のウェブリンク。includes/class-weblink.php）: 一般タブの「リンク」で、このページを別の URL への
 * 転送にする。その間は本文の欄を隠す（本文は保存されたまま）。REST の項目 wpem_link で本体と一緒に保存する。
 * 編集ロック（lib/edit-lock.js・components/EditLock.jsx）: 既存のコンテンツを開くとロックを取り、ほかのユーザーが編集中なら
 * 引き継ぐ・閲覧だけ・戻るを選んでもらう。ロックを持っていない間（閲覧だけ・引き継がれた）は保存しない。
 */
import { api, boot, postType, typePath, qs, errorMessage, rendered, STATUS_LABELS, formatDate, safeDecode } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Button, Icon, ScreenHeader, Tabs, Field, TextInput, Select, Checkbox, Spinner, EmptyState, StatusBadge, Collapsible } from '../components/ui';
import ContentEditor from '../components/ContentEditor';
import TermsField from '../components/TermsField';
import RevisionsPanel from '../components/RevisionsPanel';
import CustomFields from '../components/CustomFields';
import EditLock from '../components/EditLock';
import { isQuick, notifyParent } from '../lib/quick';
import { storageGet, storageSet, editorModeFor, rememberEditorMode } from '../lib/storage';
import { useSaveShortcut } from '../lib/keys';
import { trashWithUndo, restore } from '../lib/content-actions';
import { useLoad, useMountedRef } from '../lib/hooks';
import { pickMedia, canPickMedia } from '../lib/media';
import { useEditLock } from '../lib/edit-lock';

const { useState, useEffect, useRef, createInterpolateElement } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

const AFTER_SAVE_KEY = 'wpem.afterSave';

/** REST の date（サイトのローカル時刻 "YYYY-MM-DDTHH:MM:SS"）を datetime-local 用へ */
const toLocalInput = (d) => (d ? d.slice(0, 16) : '');

/** サイトの時刻の「いま」（datetime-local と同じ "YYYY-MM-DDTHH:MM"）。ブラウザの時刻帯によらない */
const siteNow = () => new Date(Date.now() + (boot.site.gmtOffset || 0) * 3600000).toISOString().slice(0, 16);

/** 公開終了を待つ状態か（公開中・予約中） */
const isLive = (status) => status === 'publish' || status === 'future';

/** リンクだけのページの設定（REST の wpem_link）を、編集画面の値にする */
function linkValues(l) {
  const v = l || {};
  return {
    link_enabled: !!v.enabled,
    // リンク先の指定のしかた: URL / サイト内のページ
    link_mode: v.post_id ? 'post' : 'url',
    link_url: v.url || '',
    link_post: v.post_id || 0,
    link_post_title: v.post_title || '',
    link_status: v.status === 301 ? 301 : 302,
    // ページ自身の URL（ここへの要求を転送する）
    own_url: v.permalink || '',
  };
}

function emptyResource(type, parent, link) {
  return {
    ...linkValues({ enabled: !!link }),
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
    hide_in_menu: false,
    menu_title: '',
    terms: {},
    link: '',
    unpublish_at: '',
    unpublish_to: 'draft',
  };
}

/**
 * メニューの設定（[wpem_menu] に表示するか・メニューでの表示名）の読み書き。
 * 投稿メタ（_wpem_hide_in_menu・_wpem_menu_title）として、コアの REST API の meta で本体と一緒に保存する。
 * コアは custom-fields に対応する投稿タイプにだけ meta を出すので、対応しない投稿タイプでは同じ値を wpem_menu の項目で送る
 * （includes/class-tree-menus.php）。
 */
function menuSettingsFromRest(r) {
  const meta = r.meta && !Array.isArray(r.meta) ? r.meta : {};
  const field = r.wpem_menu || {};
  return {
    hide_in_menu: !!(meta._wpem_hide_in_menu ?? field.hide),
    menu_title: meta._wpem_menu_title ?? field.title ?? '',
  };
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
    ...menuSettingsFromRest(r),
    author: r.author,
    terms,
    link: r.link,
    ...linkValues(r.wpem_link),
    // 公開終了日時（サイトの時刻）と公開終了後の状態（includes/class-unpublish.php の REST 項目 wpem_unpublish）
    unpublish_at: r.wpem_unpublish ? toLocalInput(r.wpem_unpublish.at) : '',
    unpublish_to: (r.wpem_unpublish && r.wpem_unpublish.to) || 'draft',
  };
}

export default function ResourceEdit({ id, type: newType, parent: newParent, tab: initialTab, link: newLink }) {
  const app = useApp();
  const isNew = !id;
  const [res, setRes] = useState(null);
  const [orig, setOrig] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(initialTab || 'general');
  const [saving, setSaving] = useState(false);
  const [afterSave, setAfterSave] = useState(() => storageGet(AFTER_SAVE_KEY, 'stay'));
  const [parentTitle, setParentTitle] = useState('');
  const [dateTouched, setDateTouched] = useState(false);
  const [editorMode, setEditorMode] = useState('rich');
  const [revisionCount, setRevisionCount] = useState(0);
  const [dirty, setDirtyState] = useState(false);
  // 入力の世代（編集のたびに進める）。保存の応答が返ったとき、送信後に入力があったかを判定する
  const editGenRef = useRef(0);
  // この編集画面がまだ表示されているか（保存の応答が、離れたあとの画面の状態を変えないように）
  const aliveRef = useMountedRef();
  const markDirty = (v) => {
    if (v) editGenRef.current += 1;
    setDirtyState(v);
    app.setDirty(v);
  };
  // カスタムフィールド（components/CustomFields.jsx）。変更した項目は部品の側で持ち、保存はこの画面の保存に含める。
  // 項目の入力は editGenRef を進めない（保存の応答を待つ間の入力は、部品の側で残す）
  const fieldsApi = useRef(null);
  const [fieldsAvailable, setFieldsAvailable] = useState(false);
  const markFieldsDirty = () => {
    setDirtyState(true);
    app.setDirty(true);
  };
  const resRef = useRef(res);
  resRef.current = res;
  const editorApi = useRef(null);
  // 保存の二重実行を防ぐ（Ctrl+S が本文エディタと画面の両方で拾われる場合など）
  const savingRef = useRef(false);

  const type = res ? res.type : newType;
  const t = postType(type);

  // 編集ロック。新規作成（未保存）とゴミ箱の中は対象外
  const lock = useEditLock(res ? res.id : 0, !!res && res.status !== 'trash');
  const lockBlocks = ['locked', 'viewing', 'lost', 'idle'].includes(lock.status);

  // 読み込み（応答を待つ間に別の画面へ移っていたら、ツリーの選択や画面を変えない）
  useLoad(async (alive) => {
    try {
      let r;
      if (isNew) {
        if (!postType(newType)) throw new Error(__('This post type cannot be edited.', 'wp-evo-manager'));
        // 独自の編集画面を持つ投稿タイプ（WooCommerce の商品など）は標準画面で作成する
        if (postType(newType).classicEditor) {
          /* translators: %s: post type name */
          const classicTitle = sprintf(__('New %s', 'wp-evo-manager'), postType(newType).singular || postType(newType).label);
          app.navigate(classicHref(`${boot.site.admin}post-new.php?post_type=${newType}`, classicTitle), { force: true, replace: true });
          return;
        }
        r = emptyResource(newType, newParent, newLink && postType(newType).link);
      } else {
        const info = await api(`/wpem/v1/tree/path/${id}`);
        if (!alive()) return;
        if (info.classic) {
          // 独自の編集画面を持つ投稿タイプは標準画面（右ペインの iframe）で編集する
          app.setCurrent({ id, type: info.type });
          app.revealInTree(id, info.type);
          app.navigate(classicHref(`${boot.site.admin}post.php?post=${id}&action=edit`, postType(info.type) ? postType(info.type).singular : ''), { force: true, replace: true });
          return;
        }
        const raw = await api(qs(`${typePath(info.type)}/${id}`, { context: 'edit' }));
        if (!alive()) return;
        r = fromRest(raw, postType(info.type));
        r.builder = info.builder || '';
        app.setCurrent({ id: r.id, type: r.type });
        app.revealInTree(r.id, r.type);
      }
      if (!alive()) return;
      setRes(r);
      setOrig(r);
      const saved = editorModeFor(r.id);
      setEditorMode(/<!--\s*wp:/.test(r.content) ? 'html' : saved);
    } catch (e) {
      if (!alive()) return;
      const notFound = e && (e.code === 'wpem_not_found' || e.code === 'rest_post_invalid_id' || (e.data && e.data.status === 404));
      setError(notFound ? __('This content was not found. It may have been deleted.', 'wp-evo-manager') : errorMessage(e));
    }
  }, [id, newType]);

  // この画面の外からの操作（ツリーのドラッグ＆ドロップ・右クリックメニュー・一括操作と、その「元に戻す」）が、この画面のコンテンツを変えたとき
  // （lib/content-actions.js の contentChanged が知らせる。操作ごとの追従のしかたは、そこの CHANGES を参照）:
  //   - もう開けない（完全に削除した）: 一覧へ移る
  //   - ゴミ箱へ移した・ゴミ箱から戻した、または未保存の変更がない: 画面ごと読み込み直す
  //   - 未保存の変更がある: 入力中の内容は残したまま、その操作が変えた項目（ev.fields。状態、親と並び順、並び順だけ）だけをサーバーの値に合わせる。
  //     保存はこれらの項目も送る（buildPayload。親と並び順は、この画面で変えたとき）ので、合わせないと、保存したときに古い値で操作を打ち消してしまう。
  //     操作が変えていない項目は、未保存の変更かもしれないので触らない（状態を変えて未保存のまま移動しても、状態の変更は残る）
  useEffect(
    () =>
      app.treeBus.on(async (ev) => {
        const cur = resRef.current;
        if (ev.kind !== 'content-changed' || !cur || !cur.id || !ev.ids.includes(cur.id)) return;
        if (ev.gone) {
          app.navigate(href(`list/${cur.type}`), { force: true });
          return;
        }
        if (ev.reload || !app.isDirty()) {
          app.navigate(href(`resource/${cur.id}`), { force: true });
          return;
        }
        const fields = (ev.fields || []).filter((f) => ['status', 'parent', 'menu_order'].includes(f));
        if (!fields.length) return;
        try {
          const r = await api(qs(`${typePath(cur.type)}/${cur.id}`, { context: 'edit', _fields: 'id,status,parent,menu_order,link' }));
          if (!aliveRef.current || !resRef.current || resRef.current.id !== r.id) return;
          const server = { status: r.status, parent: r.parent || 0, menu_order: r.menu_order || 0 };
          // link は入力する項目ではない（状態や親で変わる表示用の URL）ので、いつも合わせる
          const patch = { link: r.link };
          fields.forEach((f) => (patch[f] = server[f]));
          setRes((prev) => (prev ? { ...prev, ...patch } : prev));
          setOrig((prev) => (prev ? { ...prev, ...patch } : prev));
        } catch (e) {
          /* 取り込めなくても、入力中の内容はそのまま残す */
        }
      }),
    []
  );

  // 親ページの表示名
  useEffect(() => {
    if (!res || !t || !t.hierarchical) return;
    if (!res.parent) {
      setParentTitle(__('(Root)', 'wp-evo-manager'));
      return;
    }
    api(qs(`${typePath(res.type)}/${res.parent}`, { context: 'edit', _fields: 'id,title' }))
      .then((p) => setParentTitle(`${rendered(p.title) || __('(no title)', 'wp-evo-manager')} (${p.id})`))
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

  // Ctrl+S / Cmd+S・本文エディタの中の Ctrl+S・クイック編集の「保存して閉じる」で保存（lib/keys.js）
  useSaveShortcut(() => save());

  if (error) {
    return (
      <EmptyState icon="warning">
        <p>{error}</p>
        <p>
          <a href={href(`list/${newType || 'page'}`)}>{__('Back to list', 'wp-evo-manager')}</a> {_x('/', 'separator between links', 'wp-evo-manager')} <a href={href('')}>{__('Go to Home', 'wp-evo-manager')}</a>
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
    // 親と並び順は、この画面で変えたときだけ送る（ほかのユーザーがツリーで並べ替えた結果を、開いたときの値で打ち消さないように）
    const changed = (k) => !res.id || !orig || String(res[k]) !== String(orig[k]);
    if (t.hierarchical && changed('parent')) d.parent = res.parent;
    if (t.hierarchical || supports('page-attributes')) {
      // 新規作成と親の変更で「順序」を変えていなければ、サーバーが新しい親の子の末尾の値にする（Rest_Tree::order_last。
      // 間隔のある値の設定がオフなら、サーバーは何もしない＝従来どおり新規は 0、親の変更は値のまま）
      const orderTouched = res.id ? changed('menu_order') : String(res.menu_order).trim() !== '0';
      if (orderTouched) d.menu_order = parseInt(res.menu_order, 10) || 0;
      else if (!res.id || (t.hierarchical && changed('parent'))) d.wpem_order = 'last';
    }
    if (t.templates.length) d.template = res.template;
    if (supports('comments')) d.comment_status = res.comment_status;
    if (supports('trackbacks')) d.ping_status = res.ping_status;
    if (supports('thumbnail')) d.featured_media = res.featured_media || 0;
    if (type === 'post') d.sticky = !!res.sticky;
    // メニューの設定は、設定があるか、変えたときだけ送る（既定のままのページに空のメタを作らない）
    if (res.hide_in_menu || res.menu_title || (orig && (orig.hide_in_menu || orig.menu_title))) {
      if (supports('custom-fields')) d.meta = { _wpem_hide_in_menu: !!res.hide_in_menu, _wpem_menu_title: res.menu_title || '' };
      else d.wpem_menu = { hide: !!res.hide_in_menu, title: res.menu_title || '' };
    }
    if (dateTouched) d.date = res.date ? `${res.date.slice(0, 16)}:00` : null;
    // リンクだけのページ。リンク先は、選んでいる指定のしかた（URL / サイト内のページ）のものだけを送る
    if (t.link) d.wpem_link = { enabled: !!res.link_enabled, url: res.link_url, post_id: res.link_mode === 'post' ? res.link_post : 0, status: res.link_status };
    Object.entries(res.terms).forEach(([tax, ids]) => {
      const tx = (boot.taxonomies || []).find((x) => x.name === tax);
      if (tx) d[tx.restBase] = ids;
    });
    // 公開終了日時は、変えたときだけ送る（空なら予定を消す）
    if (!orig || res.unpublish_at !== orig.unpublish_at || (res.unpublish_at && res.unpublish_to !== orig.unpublish_to)) {
      d.wpem_unpublish = { at: res.unpublish_at ? `${res.unpublish_at}:00` : '', to: res.unpublish_to };
    }
    return d;
  };

  // 公開終了日時の検証: いまより後（日時を変えたときだけ）で、公開日時より後であること。サーバーでも同じ検証をする
  const unpublishError = (res) => {
    if (!res.unpublish_at) return '';
    if ((!orig || res.unpublish_at !== orig.unpublish_at) && res.unpublish_at <= siteNow()) return __('The unpublish date must be in the future.', 'wp-evo-manager');
    if ((res.date_gmt || dateTouched) && res.date && res.unpublish_at <= toLocalInput(res.date)) return __('The unpublish date must be later than the publish date.', 'wp-evo-manager');
    return '';
  };

  // 保存の前の確かめ（読み込み前とタイトルの確認を除く）。保存してよければ送る内容（エディタの最新の本文を反映したもの）を、やめるなら null を返す。
  // やめるときは、クイック編集の「保存して閉じる」が待ち続けないよう save-failed を知らせる。
  // 二重実行の防止（savingRef）が効く前に間が空かないよう、ここでは待たない（タイトルが空のときだけ confirmEmptyTitle で確認を待つ）
  const checkBeforeSave = (cur) => {
    // エディタの最新の内容を反映
    const latest = editorApi.current ? editorApi.current() : undefined;
    if (typeof latest === 'string' && latest !== cur.content) cur = { ...cur, content: latest };
    const unpublishProblem = unpublishError(cur);
    if (unpublishProblem) {
      notifyParent('save-failed');
      setTab('settings');
      app.toast(unpublishProblem, 'error');
      return null;
    }
    return cur;
  };

  // タイトルが空のまま保存してよいか確かめる。やめたら save-failed を知らせ、タイトルの欄に移って false を返す
  const confirmEmptyTitle = async () => {
    const ok = await app.confirm({
      title: __('The title is empty', 'wp-evo-manager'),
      message: __('Save without a title? It will be shown as “(no title)” in the tree and lists.', 'wp-evo-manager'),
      okLabel: __('Save anyway', 'wp-evo-manager'),
    });
    if (!ok) {
      notifyParent('save-failed');
      const el = document.getElementById('wpem-title');
      if (el) el.focus();
    }
    return ok;
  };

  // カスタムフィールドの変更を保存する（本体の保存が成功したあと）。
  // 保存できなかった・保存後も未保存の入力が残ったときは、その通知（{ message, type, showTab, dirty: 未保存の入力が残っている }）を返す
  const saveCustomFields = async () => {
    try {
      const fr = await fieldsApi.current.save();
      if (!fr.ok) return { message: __('Saved, but some custom fields could not be saved. Check the messages on the “Custom fields” tab.', 'wp-evo-manager'), type: 'error', showTab: true, dirty: fr.dirty };
      if (fr.dirty) return { message: __('Saved. Changes made after saving have not been saved yet.', 'wp-evo-manager'), type: 'info', dirty: true };
      return null;
    } catch (e) {
      /* translators: %s: error message */
      return { message: sprintf(__('The content was saved, but the custom fields could not be saved: %s', 'wp-evo-manager'), errorMessage(e)), type: 'error', dirty: true };
    }
  };

  // 項目に変更がなくても、本体の変更（ページテンプレート・親・分類など）で当てはまる ACF のフィールドグループが変わるため読み直す
  // （変更があったときは、保存の応答が保存後の定義を返す）
  // 読み直せなかったら、本体の保存の成功とは別に知らせる（画面の項目は保存前の条件のままで、編集しても受け付けられないことがある）。
  // 再試行は「カスタムフィールド」タブのボタンから
  const reloadCustomFields = () => {
    fieldsApi.current.reload().catch(() => {
      if (aliveRef.current) app.toast(__('Saved, but the custom fields could not be reloaded. You can retry on the “Custom fields” tab.', 'wp-evo-manager'), 'error');
    });
  };

  // 保存の結果を画面に反映する（3 とおり）。cur は送った内容、saved は REST の応答、next はそれを画面の形にしたもの、
  // refreshTree はツリーの更新（移動前・移動後の親）
  const result = {
    // 送信後にさらに入力していた: その入力は残す（応答の内容で上書きしない。未保存のまま、自動の移動もしない）
    keepLaterInput: ({ cur, next, saved, refreshTree }, fieldsLeft) => {
      // 並び順はサーバーが決めることがある（新規作成・親の変更で末尾へ。Rest_Tree::order_last）。送信後に「順序」を変えていなければ
      // 保存後の値を取り込む（入力に送った値が残ると、次の保存で「順序を変えた」とみなして送り返してしまう）
      setRes((prev) => ({
        ...prev,
        id: next.id,
        status: next.status,
        link: next.link,
        ...(String(prev.menu_order) === String(cur.menu_order) ? { menu_order: next.menu_order } : {}),
      }));
      setOrig(next);
      if (!cur.id) app.replaceHash(href(`resource/${next.id}`));
      if (fieldsLeft && fieldsLeft.type === 'error') app.toast(fieldsLeft.message, 'error');
      app.toast(__('Saved. Changes made after saving have not been saved yet.', 'wp-evo-manager'), 'info');
      refreshTree();
      notifyParent('saved', { id: next.id, status: next.status, link: saved.link, dirty: true });
    },
    // 本体は保存できたが、カスタムフィールドに未保存の入力が残った: 本体は保存後の内容にし、未保存のまま（自動の移動もしない）。
    // 保存できなかった入力がもう残っていないとき（当てはまらなくなった項目の入力。タブの通知に移している）は、未保存にはしない
    fieldsLeft: ({ next, saved, refreshTree }, fieldsLeft) => {
      setRes(next);
      setOrig(next);
      setDateTouched(false);
      if (!fieldsLeft.dirty) markDirty(false);
      if (fieldsLeft.showTab) setTab('fields');
      app.toast(fieldsLeft.message, fieldsLeft.type);
      refreshTree();
      // クイック編集には未保存として知らせる（「保存して閉じる」で、タブの通知を見ないままパネルが閉じないように）
      notifyParent('saved', { id: next.id, status: next.status, link: saved.link, dirty: true });
    },
    // すべて保存できた: 未保存を消し、「保存後の動作」に従う
    done: ({ cur, next, saved, refreshTree }) => {
      markDirty(false);
      setDateTouched(false);
      /* translators: %s: publish date */
      app.toast(next.status === 'future' ? sprintf(__('Scheduled (will be published on %s).', 'wp-evo-manager'), formatDate(next.date)) : __('Saved.', 'wp-evo-manager'), 'success');
      refreshTree();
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
    },
  };

  // この画面からの書き込み（保存・リビジョンの復元）の直前の確認: 編集ロックをまだ持っているか。持っていなければ知らせて false。
  // 定期的な更新（最大 60 秒）の前に引き継がれていても、黙って上書きしないよう、その場で更新して確かめる（lib/edit-lock.js の ensure）
  async function lockAllowsWrite() {
    if (await lock.ensure()) return true;
    if (aliveRef.current) {
      const { user: holder, status } = lock.get();
      let message = __('Not saved: take over editing first.', 'wp-evo-manager');
      /* translators: %s: user display name */
      if (holder) message = sprintf(__('Not saved: %s is currently editing this content.', 'wp-evo-manager'), holder.name);
      else if (status === 'idle') message = __('Not saved: resume editing first.', 'wp-evo-manager');
      app.toast(
        message,
        'error'
      );
    }
    return false;
  }

  async function save(overrides = {}) {
    let cur = resRef.current;
    if (cur && overrides.status) cur = { ...cur, status: overrides.status };
    // 保存中の二重実行は無視する（進行中の保存の結果がクイック編集にも届く）
    if (saving || savingRef.current) return;
    if (!cur) {
      // 読み込み前は保存できない。クイック編集の「保存して閉じる」が待ち続けないよう知らせる。
      // 読み込み中の描画では、上の早期 return より後の関数（checkBeforeSave など）がまだ作られていないため、
      // ここ（巻き上げられる save の先頭）で、それらに触れる前に抜ける
      notifyParent('save-failed');
      return;
    }
    cur = checkBeforeSave(cur);
    if (!cur) return;
    if (!cur.title.trim() && !(await confirmEmptyTitle())) return;
    setSaving(true);
    savingRef.current = true;
    const gen = editGenRef.current;
    try {
      // 編集ロックを持っていなければ保存しない（閲覧だけ・ほかのユーザーに引き継がれた）。持っていても、その場で更新して確かめる
      if (cur.id && !(await lockAllowsWrite())) {
        notifyParent('save-failed');
        return;
      }
      const path = cur.id ? `${typePath(cur.type)}/${cur.id}` : typePath(cur.type);
      const saved = await api({ path: qs(path, { context: 'edit' }), method: 'POST', data: buildPayload(cur) });
      const next = fromRest(saved, t);
      next.builder = cur.builder || '';
      rememberEditorMode(next.id, editorMode);
      // ツリーの更新（移動前・移動後の親）
      const refreshTree = () => app.refreshTree({ type: next.type, parents: [orig ? orig.parent : 0, next.parent] });
      // 応答を待つ間に別の画面へ移っていたら、その画面の未保存の状態や表示は変えない
      if (!aliveRef.current) {
        refreshTree();
        return;
      }
      let fieldsLeft = null;
      if (cur.id && fieldsApi.current && fieldsApi.current.isDirty()) {
        fieldsLeft = await saveCustomFields();
        if (!aliveRef.current) {
          refreshTree();
          return;
        }
      } else if (cur.id && fieldsApi.current) {
        reloadCustomFields();
      }
      const outcome = { cur, next, saved, refreshTree };
      if (editGenRef.current !== gen) result.keepLaterInput(outcome, fieldsLeft);
      else if (fieldsLeft) result.fieldsLeft(outcome, fieldsLeft);
      else result.done(outcome);
    } catch (e) {
      notifyParent('save-failed');
      if (aliveRef.current) app.toast(errorMessage(e), 'error');
    } finally {
      if (aliveRef.current) setSaving(false);
      savingRef.current = false;
    }
  }

  const duplicate = async () => {
    if (app.isDirty() && !(await app.confirm(__('Unsaved changes will not be included in the copy. Continue?', 'wp-evo-manager')))) return;
    try {
      const r = await api({ path: '/wpem/v1/tree/duplicate', method: 'POST', data: { id: res.id } });
      app.toast(__('Duplicated (as a draft).', 'wp-evo-manager'), 'success');
      /* translators: %s: reason */
      if (r.order_error) app.toast(sprintf(__('The copy could not be placed right after the original: %s', 'wp-evo-manager'), r.order_error), 'error');
      app.refreshTree({ type: res.type, parents: [res.parent] });
      app.navigate(href(`resource/${r.id}`), { force: true });
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    }
  };

  const trash = () =>
    trashWithUndo(app, { id: res.id, type: res.type, parent: res.parent, title: res.title }, {
      // この画面の操作なので、後始末は下の on〜 で行う（外からの操作と同じ通知は受け取らない）
      notify: false,
      // クイック編集: 表示中のページが無くなるので、公開ページ側でサイトのトップへ移る（通知は見えないので「元に戻す」は付けない）
      undo: !isQuick,
      onTrashed: () => {
        if (isQuick) notifyParent('trashed', { id: res.id });
        else app.navigate(href(`list/${res.type}`), { force: true });
      },
      onRestored: () => app.navigate(href(`resource/${res.id}`), { force: true }),
    });

  const untrash = () =>
    restore(app, { id: res.id, type: res.type, parent: res.parent, title: res.title }, {
      notify: false,
      onRestored: async () => {
        // 戻した状態（元の状態）で読み込み直す
        try {
          const raw = await api(qs(`${typePath(res.type)}/${res.id}`, { context: 'edit' }));
          const next = fromRest(raw, t);
          next.builder = res.builder || '';
          setRes(next);
          setOrig(next);
        } catch (e) {
          app.toast(errorMessage(e), 'error');
        }
      },
    });

  // リンク先のページをツリーから選ぶ
  const pickLinkTarget = () => {
    app.startPick({
      type: res.type,
      purpose: 'link',
      label: __('Click the page to link to in the tree', 'wp-evo-manager'),
      onPick: (node) => {
        if (!node.id) {
          app.toast(__('Choose a page to link to.', 'wp-evo-manager'), 'error');
          return false;
        }
        if (node.id === res.id) {
          app.toast(__('A link cannot point to itself.', 'wp-evo-manager'), 'error');
          return false;
        }
        set({ link_post: node.id, link_post_title: node.title || __('(no title)', 'wp-evo-manager') });
        return undefined;
      },
    });
  };

  const pickParent = () => {
    app.startPick({
      type: res.type,
      purpose: 'parent',
      label: __('Click the page to use as the parent in the tree (click the heading to make it top level)', 'wp-evo-manager'),
      onPick: (node) => {
        if (node.id && node.id === res.id) {
          app.toast(__('A page cannot be its own parent.', 'wp-evo-manager'), 'error');
          return;
        }
        set({ parent: node.id });
      },
    });
  };

  const pickFeatured = () =>
    pickMedia({
      title: __('Select featured image', 'wp-evo-manager'),
      button: _x('Set', 'verb', 'wp-evo-manager'),
      image: true,
      onSelect: (a) => set({ featured_media: a.id }),
    });

  // 下書き・レビュー待ち（新規を含む）なら「公開」が主な操作。公開日時が未来なら「予約公開」
  const unpublished = ['draft', 'pending', 'auto-draft'].includes(res.status);
  const scheduled = !!(res.date && (res.date_gmt || dateTouched) && new Date(res.date) > new Date());
  const previewUrl = res.link ? (res.status === 'publish' ? res.link : `${res.link}${res.link.includes('?') ? '&' : '?'}preview=true`) : '';
  const statusOptions = [
    { value: 'draft', label: __('Draft', 'wp-evo-manager') },
    { value: 'pending', label: __('Pending review', 'wp-evo-manager') },
    ...(t.caps.publish || res.status === 'publish' || res.status === 'future'
      ? [
          { value: res.status === 'future' ? 'future' : 'publish', label: res.status === 'future' ? __('Published (scheduled)', 'wp-evo-manager') : __('Published', 'wp-evo-manager') },
          { value: 'private', label: __('Private (logged-in users only)', 'wp-evo-manager') },
        ]
      : []),
    ...(trashed ? [{ value: 'trash', label: __('Trash', 'wp-evo-manager') }] : []),
  ];

  // 公開終了後の状態。非公開・ゴミ箱は、その操作ができるユーザーにだけ出す（いまの値は残す）
  const unpublishOptions = [
    { value: 'draft', label: __('Return to draft', 'wp-evo-manager') },
    ...(t.caps.publish || res.unpublish_to === 'private' ? [{ value: 'private', label: __('Make private', 'wp-evo-manager') }] : []),
    ...(t.caps.delete || res.unpublish_to === 'trash' ? [{ value: 'trash', label: __('Move to trash', 'wp-evo-manager') }] : []),
  ];
  const unpublishProblem = unpublishError(res);

  const templateName = res.template ? (t.templates.find((x) => x.file === res.template) || { name: res.template }).name : __('Default template', 'wp-evo-manager');
  const attributesSummary = [
    /* translators: %s: slug */
    sprintf(__('Slug: %s', 'wp-evo-manager'), res.slug || res.generated_slug || __('(auto)', 'wp-evo-manager')),
    supports('excerpt') ? (res.excerpt ? __('Has excerpt', 'wp-evo-manager') : __('No excerpt', 'wp-evo-manager')) : '',
    t.templates.length > 0 ? templateName : '',
    /* translators: %s: parent page title */
    t.hierarchical ? sprintf(__('Parent: %s', 'wp-evo-manager'), parentTitle) : '',
    /* translators: %s: order number */
    t.hierarchical || supports('page-attributes') ? sprintf(__('Order %s', 'wp-evo-manager'), res.menu_order) : '',
  ]
    .filter(Boolean)
    .join(` ${_x('·', 'separator between summary items', 'wp-evo-manager')} `);

  const tabs = [
    { id: 'general', label: __('General', 'wp-evo-manager') },
    { id: 'settings', label: __('Publishing', 'wp-evo-manager') },
    ...(t.taxonomies.length ? [{ id: 'terms', label: __('Taxonomies', 'wp-evo-manager') }] : []),
    // 新規作成では起動データ（投稿タイプに項目がありそうか）で、既存の項目では読み込んだ結果も合わせて出す
    ...(t.customFields || fieldsAvailable ? [{ id: 'fields', label: __('Custom fields', 'wp-evo-manager') }] : []),
    ...(!isNew && supports('revisions') ? [{ id: 'revisions', label: __('Revisions', 'wp-evo-manager'), badge: revisionCount || undefined }] : []),
  ];

  // 引き継いだあと・操作がなくて外したロックを取り直したあと: 最新の内容で開き直す
  // （未保存の入力を破棄する確認は、ロックを取る前に components/EditLock.jsx で済ませている）
  const reopenAfterTakeOver = () => app.navigate(href(`resource/${res.id}`), { force: true });
  // 引き継がれたあとの「読み込み直す」: 未保存の変更があれば確認する
  const reopen = () => app.navigate(href(`resource/${res.id}`));

  // リンクだけのページにしている間は、本文の欄を隠す（入力した本文は残る）
  const linkOn = !!(t.link && res.link_enabled);
  /* translators: %s: post type name */
  const newTitle = newLink && t.link ? __('New link', 'wp-evo-manager') : sprintf(__('New %s', 'wp-evo-manager'), t.singular || t.label);

  return (
    <div className="wpem-screen wpem-edit">
      <ScreenHeader title={isNew ? newTitle : res.title || __('(no title)', 'wp-evo-manager')} icon={t.icon} sub={isNew ? t.label : `${t.label} / ID: ${res.id}`}>
        {dirty && (
          <span className="wpem-dirty" role="status">
            <span className="wpem-dirty__dot" aria-hidden="true" />
            {__('You have unsaved changes', 'wp-evo-manager')}
          </span>
        )}
        <div className="wpem-save-group">
          {unpublished && t.caps.publish && (
            <Button icon="edit" onClick={() => save()} busy={saving} disabled={trashed || lockBlocks} title={__('Save as draft (Ctrl+S)', 'wp-evo-manager')}>
              {res.status === 'pending' ? __('Save as pending review', 'wp-evo-manager') : __('Save draft', 'wp-evo-manager')}
            </Button>
          )}
          <Button
            variant="primary"
            icon={unpublished && t.caps.publish ? (scheduled ? 'clock' : 'visibility') : 'saved'}
            onClick={() => (unpublished && t.caps.publish ? save({ status: 'publish' }) : save())}
            busy={saving}
            disabled={trashed || lockBlocks}
            title={unpublished && t.caps.publish ? __('Publish', 'wp-evo-manager') : __('Save (Ctrl+S)', 'wp-evo-manager')}
          >
            {unpublished && t.caps.publish ? (scheduled ? __('Schedule', 'wp-evo-manager') : _x('Publish', 'button', 'wp-evo-manager')) : isNew ? __('Save', 'wp-evo-manager') : __('Update', 'wp-evo-manager')}
          </Button>
          {!isQuick && (
            <>
              <span className="wpem-and">＋</span>
              <select
                className="wpem-input wpem-after-save"
                value={afterSave}
                aria-label={__('After saving', 'wp-evo-manager')}
                onChange={(e) => {
                  setAfterSave(e.target.value);
                  storageSet(AFTER_SAVE_KEY, e.target.value);
                }}
              >
                <option value="stay">{__('Continue editing', 'wp-evo-manager')}</option>
                <option value="new">{__('Create new', 'wp-evo-manager')}</option>
                <option value="close">{__('Back to list', 'wp-evo-manager')}</option>
              </select>
            </>
          )}
        </div>
        {!isNew && !trashed && t.caps.create && (
          <Button icon="admin-page" onClick={duplicate}>
            {__('Duplicate', 'wp-evo-manager')}
          </Button>
        )}
        {!isNew && !trashed && (
          <Button icon="trash" variant="danger-ghost" onClick={trash} disabled={lockBlocks}>
            {__('Delete', 'wp-evo-manager')}
          </Button>
        )}
        {trashed && (
          <Button icon="undo" onClick={untrash}>
            {__('Restore', 'wp-evo-manager')}
          </Button>
        )}
        {previewUrl && !(isQuick && res.status === 'publish') && (
          <a className="wpem-btn wpem-btn--default" href={previewUrl} target="_blank" rel="noreferrer">
            <Icon name="visibility" />
            <span>{res.status === 'publish' ? __('View', 'wp-evo-manager') : __('Preview', 'wp-evo-manager')}</span>
          </a>
        )}
        <Button icon="no-alt" variant="ghost" onClick={() => (isQuick ? notifyParent('close') : app.navigate(href(`list/${type}`)))}>
          {isQuick ? __('Close', 'wp-evo-manager') : __('Cancel', 'wp-evo-manager')}
        </Button>
      </ScreenHeader>

      {!isNew && (
        <div className="wpem-edit-meta">
          <StatusBadge status={res.status} />
          {res.password && <span className="wpem-badge wpem-badge--private">{__('Password protected', 'wp-evo-manager')}</span>}
          {t.link && orig && orig.link_enabled && <span className="wpem-badge wpem-badge--info wpem-badge--link">{_x('Link', 'badge: this page redirects to another URL', 'wp-evo-manager')}</span>}
          {boot.site.frontPage === res.id && <span className="wpem-badge wpem-badge--info">{__('Front page', 'wp-evo-manager')}</span>}
          {boot.site.postsPage === res.id && <span className="wpem-badge wpem-badge--info">{__('Posts page', 'wp-evo-manager')}</span>}
          {orig && orig.unpublish_at && isLive(res.status) && (
            <span className="wpem-badge wpem-badge--unpublish wpem-unpublish-summary">
              <Icon name="hourglass" /> {sprintf(/* translators: %s: date and time */ __('Unpublishes on %s', 'wp-evo-manager'), formatDate(orig.unpublish_at))}
            </span>
          )}
          <span className="wpem-muted">
            {sprintf(/* translators: %s: last modified date */ __('Last modified: %s', 'wp-evo-manager'), formatDate(res.modified))}
          </span>
          {/* 操作の記録（だれがいつ公開・更新したか）。クイック編集のパネルでは出さない */}
          {!isQuick && (
            <a href={href('log', { object: res.id })} className="wpem-edit-history">
              <Icon name="backup" /> {__('History', 'wp-evo-manager')}
            </a>
          )}
          {res.link && (
            <a href={res.link} target="_blank" rel="noreferrer" className="wpem-edit-permalink">
              {safeDecode(res.link)}
            </a>
          )}
          <a className="wpem-muted wpem-edit-classic" href={`${boot.site.admin}post.php?post=${res.id}&action=edit&wpem_classic=1`} target="_blank" rel="noreferrer">
            {__('Open in the standard editor', 'wp-evo-manager')} <Icon name="external" />
          </a>
        </div>
      )}
      <EditLock
        lock={lock}
        onBack={() => (isQuick ? notifyParent('close') : app.navigate(href(`list/${type}`)))}
        onTakenOver={reopenAfterTakeOver}
        onReload={reopen}
      />
      {trashed && <div className="wpem-notice wpem-notice--warning">{__('This content is in the trash. Restore it to edit.', 'wp-evo-manager')}</div>}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      <div className={`wpem-tab-panel ${tab === 'general' ? '' : 'is-hidden'}`}>
        <div className="wpem-form wpem-panel">
          <Field label={__('Title', 'wp-evo-manager')} htmlFor="wpem-title">
            <TextInput id="wpem-title" className="wpem-input wpem-input--title" value={res.title} onChange={(v) => set({ title: v })} placeholder={__('Enter title', 'wp-evo-manager')} />
          </Field>
          {t.link && (
            <Field label={_x('Link', 'field label: make this page a link', 'wp-evo-manager')} help={linkOn && res.own_url ? sprintf(/* translators: %s: URL of this page */ __('Visitors who open %s are sent to the link target, and menus point to the target directly.', 'wp-evo-manager'), safeDecode(res.own_url)) : undefined}>
              <Checkbox id="wpem-link-enabled" checked={res.link_enabled} onChange={(v) => set({ link_enabled: v })} label={__('This page is a link (visitors are redirected to another URL)', 'wp-evo-manager')} />
              {linkOn && (
                <div className="wpem-link-field">
                  <div className="wpem-radios wpem-link-field__mode">
                    <label className="wpem-check">
                      <input type="radio" name="wpem-link-mode" checked={res.link_mode !== 'post'} onChange={() => set({ link_mode: 'url' })} />
                      <span>{__('URL', 'wp-evo-manager')}</span>
                    </label>
                    <label className="wpem-check">
                      <input type="radio" name="wpem-link-mode" checked={res.link_mode === 'post'} onChange={() => set({ link_mode: 'post' })} />
                      <span>{__('A page on this site', 'wp-evo-manager')}</span>
                    </label>
                  </div>
                  {res.link_mode !== 'post' ? (
                    <>
                      <TextInput id="wpem-link-url" value={res.link_url} onChange={(v) => set({ link_url: v })} placeholder="https://example.com/" aria-label={__('Link URL', 'wp-evo-manager')} />
                      <p className="wpem-field__help">{__('Enter a URL starting with http:// or https://, or a path on this site starting with / (for example /contact/).', 'wp-evo-manager')}</p>
                    </>
                  ) : (
                    <div className="wpem-parent-field">
                      <span className="wpem-parent-field__value wpem-link-field__target">
                        <Icon name="admin-links" /> {res.link_post ? `${res.link_post_title || __('(no title)', 'wp-evo-manager')} (${res.link_post})` : __('(not selected)', 'wp-evo-manager')}
                      </span>
                      {!isQuick && (
                        <Button icon="location" onClick={pickLinkTarget} variant={app.pick && app.pick.purpose === 'link' ? 'primary' : 'default'}>
                          {__('Select from tree', 'wp-evo-manager')}
                        </Button>
                      )}
                    </div>
                  )}
                  <div className="wpem-link-field__status">
                    <label htmlFor="wpem-link-status">{__('Redirect type', 'wp-evo-manager')}</label>
                    <Select
                      id="wpem-link-status"
                      value={String(res.link_status)}
                      onChange={(v) => set({ link_status: v === '301' ? 301 : 302 })}
                      options={[
                        { value: '302', label: __('302 (temporary)', 'wp-evo-manager') },
                        { value: '301', label: __('301 (permanent)', 'wp-evo-manager') },
                      ]}
                    />
                  </div>
                </div>
              )}
            </Field>
          )}
          {/* 頻繁には変えない項目は畳む。畳んでいる間も現在の値を 1 行で見せる */}
          <Collapsible id="attributes" title={t.hierarchical ? __('Page attributes', 'wp-evo-manager') : __('Details', 'wp-evo-manager')} summary={attributesSummary}>
            <Field label={__('Slug', 'wp-evo-manager')} help={__('The name used in the URL. If left blank, it is generated from the title (the MODX equivalent of the alias).', 'wp-evo-manager')} htmlFor="wpem-slug">
              <TextInput id="wpem-slug" value={res.slug} onChange={(v) => set({ slug: v })} placeholder={res.generated_slug || ''} />
            </Field>
            {supports('excerpt') && (
              <Field label={__('Excerpt', 'wp-evo-manager')} help={__('A summary used in lists, search results, the meta description, and so on.', 'wp-evo-manager')} htmlFor="wpem-excerpt">
                <textarea id="wpem-excerpt" className="wpem-input" rows={3} value={res.excerpt} onChange={(e) => set({ excerpt: e.target.value })} />
              </Field>
            )}
            {t.templates.length > 0 && (
              <Field label={__('Template', 'wp-evo-manager')} htmlFor="wpem-template">
                <Select id="wpem-template" value={res.template} onChange={(v) => set({ template: v })} options={[{ value: '', label: __('Default template', 'wp-evo-manager') }, ...t.templates.map((x) => ({ value: x.file, label: x.name }))]} />
              </Field>
            )}
            {t.hierarchical && (
              <Field label={__('Parent page', 'wp-evo-manager')} help={__('Press “Select from tree”, then click the page to use as the parent in the tree on the left.', 'wp-evo-manager')}>
                <div className="wpem-parent-field">
                  <span className="wpem-parent-field__value">
                    <Icon name="category" /> {parentTitle}
                  </span>
                  {!isQuick && (
                    <Button icon="location" onClick={pickParent} variant={app.pick && app.pick.purpose === 'parent' ? 'primary' : 'default'}>
                      {__('Select from tree', 'wp-evo-manager')}
                    </Button>
                  )}
                  {res.parent > 0 && (
                    <Button variant="ghost" onClick={() => set({ parent: 0 })}>
                      {__('Move to root', 'wp-evo-manager')}
                    </Button>
                  )}
                </div>
              </Field>
            )}
            {(t.hierarchical || supports('page-attributes')) && (
              <Field label={__('Order', 'wp-evo-manager')} help={
                  boot.site.sparseOrder
                    ? __('The display order in the tree and menus (smaller numbers come first). It can also be changed by drag and drop in the tree (the MODX equivalent of the menu index). If you leave it unchanged, a new page, or a page moved to another parent, is placed last.', 'wp-evo-manager')
                    : __('The display order in the tree and menus. It can also be changed by drag and drop in the tree (the MODX equivalent of the menu index).', 'wp-evo-manager')
                } htmlFor="wpem-order">
                <input id="wpem-order" type="number" className="wpem-input wpem-input--short" value={res.menu_order} onChange={(e) => set({ menu_order: e.target.value })} />
              </Field>
            )}
          </Collapsible>
        </div>
        {supports('editor') && linkOn && (
          <div className="wpem-panel wpem-link-note">
            <h2 className="wpem-panel__title">{_x('Content', 'post body', 'wp-evo-manager')}</h2>
            <div className="wpem-notice">{__('This page is a link, so its content is not shown on the site. The content is kept as it is and comes back when you turn the link off.', 'wp-evo-manager')}</div>
          </div>
        )}
        {supports('editor') && res.builder && (
          <div className="wpem-panel wpem-content-panel" hidden={linkOn}>
            <h2 className="wpem-panel__title">{_x('Content', 'post body', 'wp-evo-manager')}</h2>
            <div className="wpem-notice wpem-notice--warning wpem-builder-notice">
              <p>
                {createInterpolateElement(
                  sprintf(
                    /* translators: %s: page builder name (e.g. Elementor) */
                    __('<strong>This page was created with %s.</strong> The public page is rendered from the builder data, so editing the content here has no effect. Edit the content in the builder. The title, slug, parent, order, and publishing settings can be changed on this screen.', 'wp-evo-manager'),
                    res.builder === 'elementor' ? 'Elementor' : __('a page builder', 'wp-evo-manager')
                  ),
                  { strong: <strong /> }
                )}
              </p>
              <p className="wpem-inline">
                {res.builder === 'elementor' && (
                  <a className="wpem-btn wpem-btn--primary" href={`${boot.site.admin}post.php?post=${res.id}&action=elementor`} target="_blank" rel="noreferrer">
                    <Icon name="external" />
                    <span>{__('Edit with Elementor', 'wp-evo-manager')}</span>
                  </a>
                )}
                <a className="wpem-btn wpem-btn--default" href={classicHref(`${boot.site.admin}post.php?post=${res.id}&action=edit`, res.title)}>
                  <Icon name="wordpress" />
                  <span>{__('Open in the standard editor', 'wp-evo-manager')}</span>
                </a>
              </p>
            </div>
          </div>
        )}
        {supports('editor') && !res.builder && (
          <div className="wpem-panel wpem-content-panel" hidden={linkOn}>
            <h2 className="wpem-panel__title">{_x('Content', 'post body', 'wp-evo-manager')}</h2>
            <ContentEditor
              id={`wpem-content-${res.id || 'new'}`}
              value={res.content}
              onChange={(v) => {
                if (v !== resRef.current.content) set({ content: v });
              }}
              mode={editorMode}
              apiRef={editorApi}
              bodyClass={`post-type-${res.type || t.name} post-status-${res.status || 'auto-draft'}`}
              onModeChange={(m) => {
                setEditorMode(m);
                rememberEditorMode(res.id, m, { asDefault: true });
              }}
            />
          </div>
        )}
      </div>

      <div className={`wpem-tab-panel ${tab === 'settings' ? '' : 'is-hidden'}`}>
        <div className="wpem-form wpem-panel">
          <Field label={__('Publish status', 'wp-evo-manager')} htmlFor="wpem-status">
            <Select id="wpem-status" value={res.status} onChange={(v) => set({ status: v })} options={statusOptions} disabled={trashed} />
          </Field>
          <Field label={__('Publish date and time', 'wp-evo-manager')} help={__('If you set a future date and save as “Published”, the content will be scheduled. If left blank, the time of saving is used.', 'wp-evo-manager')} htmlFor="wpem-date">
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
                  {__('Clear', 'wp-evo-manager')}
                </Button>
              )}
            </div>
          </Field>
          <Field
            label={__('Unpublish on', 'wp-evo-manager')}
            help={__('At this date and time, the published content is automatically unpublished. Leave blank to keep it published (the MODX equivalent of the unpublish date).', 'wp-evo-manager')}
            htmlFor="wpem-unpublish-at"
          >
            <div className="wpem-inline">
              <input
                id="wpem-unpublish-at"
                type="datetime-local"
                className="wpem-input wpem-input--date"
                value={res.unpublish_at}
                disabled={trashed}
                aria-invalid={unpublishProblem ? 'true' : undefined}
                aria-describedby={unpublishProblem ? 'wpem-unpublish-error' : undefined}
                onChange={(e) => set({ unpublish_at: e.target.value })}
              />
              {res.unpublish_at && (
                <Button variant="ghost" onClick={() => set({ unpublish_at: '' })} disabled={trashed}>
                  {__('Clear', 'wp-evo-manager')}
                </Button>
              )}
            </div>
            {unpublishProblem && (
              <p id="wpem-unpublish-error" className="wpem-field__error" role="alert">
                {unpublishProblem}
              </p>
            )}
          </Field>
          {res.unpublish_at && (
            <Field label={__('After unpublishing', 'wp-evo-manager')} htmlFor="wpem-unpublish-to">
              <Select id="wpem-unpublish-to" value={res.unpublish_to} onChange={(v) => set({ unpublish_to: v })} options={unpublishOptions} disabled={trashed} />
            </Field>
          )}
          {res.status !== 'private' && (
            <Field label={__('Password protection', 'wp-evo-manager')} help={__('When set, only people who know the password can view it.', 'wp-evo-manager')} htmlFor="wpem-password">
              <TextInput id="wpem-password" value={res.password} onChange={(v) => set({ password: v })} autoComplete="off" />
            </Field>
          )}
          <Field label={__('Menus', 'wp-evo-manager')} help={__('Turn this off to leave this item and its children out of menus built from the tree with the [wpem_menu] shortcode (the MODX equivalent of “Show in menu”).', 'wp-evo-manager')}>
            <Checkbox id="wpem-show-in-menu" checked={!res.hide_in_menu} onChange={(v) => set({ hide_in_menu: !v })} label={__('Show in menus', 'wp-evo-manager')} />
          </Field>
          <Field label={__('Menu title', 'wp-evo-manager')} help={__('The name shown in menus. If left blank, the title is used.', 'wp-evo-manager')} htmlFor="wpem-menu-title">
            <TextInput id="wpem-menu-title" value={res.menu_title} onChange={(v) => set({ menu_title: v })} placeholder={res.title} />
          </Field>
          {type === 'post' && (
            <Field label={__('Sticky', 'wp-evo-manager')}>
              <Checkbox checked={res.sticky} onChange={(v) => set({ sticky: v })} label={__('Stick to the top of the blog', 'wp-evo-manager')} />
            </Field>
          )}
          {(supports('comments') || supports('trackbacks')) && (
            <Field label={__('Discussion', 'wp-evo-manager')}>
              {supports('comments') && <Checkbox checked={res.comment_status === 'open'} onChange={(v) => set({ comment_status: v ? 'open' : 'closed' })} label={__('Allow comments', 'wp-evo-manager')} />}
              {supports('trackbacks') && <Checkbox checked={res.ping_status === 'open'} onChange={(v) => set({ ping_status: v ? 'open' : 'closed' })} label={__('Allow trackbacks and pingbacks', 'wp-evo-manager')} />}
            </Field>
          )}
          {supports('thumbnail') && (
            <Field label={__('Featured image', 'wp-evo-manager')}>
              <FeaturedImage id={res.featured_media} onPick={pickFeatured} onRemove={() => set({ featured_media: 0 })} />
            </Field>
          )}
          {!isNew && (
            <Field label={__('Information', 'wp-evo-manager')}>
              <div className="wpem-muted">
                {sprintf(/* translators: 1: ID, 2: status, 3: publish date, 4: last modified date */ __('ID: %1$s / Status: %2$s / Published: %3$s / Modified: %4$s', 'wp-evo-manager'), res.id, STATUS_LABELS[res.status] || res.status, res.date_gmt ? formatDate(res.date) : __('Not set', 'wp-evo-manager'), formatDate(res.modified))}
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

      {/* 既存の項目では、タブを出すかどうかを決めるため常に読み込む */}
      {(!isNew || t.customFields) && (
        <div className={`wpem-tab-panel ${tab === 'fields' ? '' : 'is-hidden'}`}>
          {isNew ? (
            <EmptyState icon="editor-table">{__('Custom fields can be edited after you save this content for the first time.', 'wp-evo-manager')}</EmptyState>
          ) : (
            <CustomFields postId={res.id} title={res.title} disabled={trashed} apiRef={fieldsApi} onDirty={markFieldsDirty} onLoaded={setFieldsAvailable} />
          )}
        </div>
      )}

      {!isNew && supports('revisions') && (
        <div className={`wpem-tab-panel ${tab === 'revisions' ? '' : 'is-hidden'}`}>
          <RevisionsPanel
            resource={res}
            readOnly={lockBlocks}
            beforeWrite={lockAllowsWrite}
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
        <Button icon="format-image" onClick={onPick} disabled={!canPickMedia()}>
          {id ? __('Change', 'wp-evo-manager') : __('Select image', 'wp-evo-manager')}
        </Button>
        {id > 0 && (
          <Button variant="ghost" onClick={onRemove}>
            {__('Remove', 'wp-evo-manager')}
          </Button>
        )}
      </div>
    </div>
  );
}
