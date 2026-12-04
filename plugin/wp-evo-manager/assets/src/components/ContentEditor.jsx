/**
 * 本文エディタ: リッチテキスト（WordPress 同梱 TinyMCE）と HTML 直接編集（同梱 CodeMirror）を切り替える。
 *
 * MODX のリソース編集画面の「エディタの選択（which_editor）」にあたる。
 * HTML モードでは本文をそのまま保存する（WordPress の「テキスト」タブのような自動整形はしない）。
 */
import { boot } from '../lib/api';
import { Button, Notice } from './ui';
import ElementPicker from './ElementPicker';
import { requestSave } from '../lib/keys';
import { pickMedia, canPickMedia } from '../lib/media';

const { useEffect, useRef, useState } = window.wp.element;
const { __, _x } = window.wp.i18n;

const TINYMCE = {
  wpautop: false,
  height: 420,
  toolbar1: 'formatselect,bold,italic,underline,bullist,numlist,blockquote,alignleft,aligncenter,alignright,link,unlink,wp_more,fullscreen',
  toolbar2: 'strikethrough,hr,forecolor,pastetext,removeformat,charmap,outdent,indent,undo,redo,wp_help',
  // WordPress は 2 段目のツールバーを既定で畳む（開くボタン wp_adv は 1 段目に置いていない）ので、いつも表示する
  wordpress_adv_hidden: false,
  // HTML をできるだけそのまま保持する
  verify_html: false,
  valid_children: '+a[div|p|span|h1|h2|h3|h4|h5|h6|img|ul|ol|li]',
};

/**
 * 本文に当てるスタイルシートと、スタイルの選択肢（設定 → Evo 管理画面。サーバーの class-editor-styles.php が組み立てる）。
 * MODX の editor_css_path・editor_css_selectors にあたる。
 *   - content_css: WordPress の既定 + テーマのエディタ用スタイル + 追加のスタイルシート（wp.editor の既定はテーマのスタイルを含まない）
 *   - style_formats: 「ラベル=クラス」は選択した文字を <span class> で囲む。「ラベル=タグ.クラス」はカーソルのあるそのタグにクラスを付ける。
 *     選択肢があるときだけ、ツールバーの「段落」の隣に「スタイル」（styleselect。英語では Formats）を出す
 *     （2 段目のツールバーは、WordPress の既定で畳まれていて見えないので 1 段目に置く）
 *   - body_class: 標準のエディタと同じく、投稿タイプ・状態・言語のクラスを本文の body に付ける
 */
export function editorStyleSettings(bodyClass) {
  const conf = boot.editor || {};
  const out = {};
  if (conf.contentCss) out.content_css = conf.contentCss;
  const classes = [bodyClass, conf.bodyClass].filter(Boolean).join(' ');
  if (classes) out.body_class = classes;
  const formats = (conf.styleFormats || []).map((f) => (f.tag ? { title: f.title, selector: f.tag, classes: f.classes } : { title: f.title, inline: 'span', classes: f.classes }));
  if (formats.length) {
    out.style_formats = formats;
    out.style_formats_merge = false;
    out.toolbar1 = TINYMCE.toolbar1.replace('formatselect,', 'formatselect,styleselect,');
  }
  return out;
}

function RichEditor({ id, initial, onChange, apiRef, insertRef, bodyClass }) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const wp = window.wp;
    if (!wp.editor || !wp.editor.initialize) return undefined;
    // TinyMCE の初期化は非同期のため、HTML モードへ切り替えた後に初期化が終わることがある。
    // その場合に古いエディタの内容で本文を上書きしないよう、破棄後のイベントは無視する。
    let alive = true;
    if (insertRef) {
      insertRef.current = (text) => {
        const ed = window.tinymce && window.tinymce.get(id);
        if (ed && !ed.removed) {
          ed.focus();
          ed.insertContent(text);
          onChangeRef.current(ed.getContent());
        }
      };
    }
    if (apiRef) {
      apiRef.current = () => {
        const ed = window.tinymce && window.tinymce.get(id);
        return ed && !ed.removed ? ed.getContent() : undefined;
      };
    }
    // wp.editor.initialize() は TinyMCE の設定を自前で組み立てるため、setup に渡した処理が使われないことがある。
    // そこで TinyMCE 全体の AddEditor イベントで、このエディタのインスタンスに直接つなぐ。
    const attach = (editor) => {
      if (!editor || editor.id !== id || editor.wpemAttached) return;
      editor.wpemAttached = true;
      // 本文の入力中も Ctrl+S（Cmd+S）で保存できるように（TinyMCE は別の iframe でキーを受け取るため）
      // （WordPress 同梱の TinyMCE では addShortcut が効かない場合があるため、keydown を直接見る）
      editor.on('keydown', (e) => {
        if (!alive || !(e.ctrlKey || e.metaKey) || e.altKey || !(e.key === 's' || e.key === 'S' || e.keyCode === 83)) return;
        e.preventDefault();
        onChangeRef.current(editor.getContent());
        requestSave(); // 画面の保存の処理（lib/keys.js）
      });
      editor.on('change input undo redo keyup', () => {
        if (alive) onChangeRef.current(editor.getContent());
      });
      editor.on('init', () => {
        if (!alive) editor.remove();
      });
    };
    const onAdd = (e) => attach(e.editor);
    if (window.tinymce) window.tinymce.on('AddEditor', onAdd);
    wp.editor.initialize(id, {
      tinymce: { ...TINYMCE, ...editorStyleSettings(bodyClass) },
      quicktags: false,
      mediaButtons: false, // 「メディアを挿入」は共通のツールバーに置く
    });
    if (window.tinymce) attach(window.tinymce.get(id));
    return () => {
      alive = false;
      if (window.tinymce) window.tinymce.off('AddEditor', onAdd);
      if (apiRef) apiRef.current = null;
      if (insertRef) insertRef.current = null;
      try {
        wp.editor.remove(id);
      } catch (e) {
        /* noop */
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- エディタは id ごとに 1 度だけ作る。apiRef・insertRef は親の ref、bodyClass は作るときの値を使う（足すと TinyMCE を作り直す）
  }, [id]);

  return <textarea id={id} className="wpem-content-textarea" defaultValue={initial} onChange={(e) => onChange(e.target.value)} />;
}

/** HTML 直接編集（CodeMirror）。部品画面のショートコードの編集でも使う。 */
export function HtmlEditor({ id, label, initial, onChange, apiRef, insertRef, height = 460 }) {
  const ref = useRef(null);
  const cmRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const wp = window.wp;
    if (boot.codeEditor && wp.codeEditor && ref.current) {
      const ed = wp.codeEditor.initialize(ref.current, {
        ...boot.codeEditor,
        // inputStyle: 'textarea' — contenteditable 方式（WordPress 7 の既定）は入力の反映が非同期で、
        // 入力直後の保存（Ctrl+S など）で最後の入力が失われることがあるため、同期的に取り込める方式にする。
        codemirror: { ...boot.codeEditor.codemirror, lineWrapping: true, lineNumbers: true, inputStyle: 'textarea' },
      });
      cmRef.current = ed.codemirror;
      // 入力を受けるのは CodeMirror の隠しテキストエリアなので、そちらにも読み上げ名を付ける
      ed.codemirror.getInputField().setAttribute('aria-label', label);
      if (insertRef) {
        insertRef.current = (text) => {
          ed.codemirror.replaceSelection(text);
          ed.codemirror.focus();
        };
      }
      if (apiRef) {
        apiRef.current = () => {
          // CodeMirror 5 は隠しテキストエリアの入力をポーリングで取り込むため、保留中の入力を先に反映させる
          try {
            ed.codemirror.display.input.poll();
          } catch (e) {
            /* noop */
          }
          return ed.codemirror.getValue();
        };
      }
      ed.codemirror.on('change', (cm) => onChangeRef.current(cm.getValue()));
      ed.codemirror.setSize(null, height);
      return () => {
        if (apiRef) apiRef.current = null;
        if (insertRef) insertRef.current = null;
        ed.codemirror.toTextArea();
        cmRef.current = null;
      };
    }
    if (apiRef) apiRef.current = () => (ref.current ? ref.current.value : undefined);
    if (insertRef) {
      insertRef.current = (text) => {
        const ta = ref.current;
        if (!ta) return;
        const at = ta.selectionStart;
        ta.value = ta.value.slice(0, at) + text + ta.value.slice(ta.selectionEnd);
        onChangeRef.current(ta.value);
      };
    }
    return () => {
      if (apiRef) apiRef.current = null;
      if (insertRef) insertRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- エディタは id ごとに 1 度だけ作る。apiRef・insertRef は親の ref、height・label は作るときの値を使う（足すと CodeMirror を作り直す）
  }, [id]);

  return (
    <div className="wpem-html-editor">
      <textarea id={id} ref={ref} aria-label={label} className="wpem-content-textarea wpem-code" defaultValue={initial} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
    </div>
  );
}

/**
 * apiRef.current() で、保存時にエディタの最新の内容を取得できる
 * （CodeMirror・TinyMCE は入力の反映が非同期のため、直前の入力が state に届いていないことがある）。
 * insertRef を渡すと、insertRef.current(html) で、外（AI アシスタントなど）からカーソルの位置に挿入できる
 * （選択していれば置き換える。メディア・部品の挿入と同じ処理）。
 */
export default function ContentEditor({ id, value, onChange, mode, onModeChange, apiRef, insertRef: outerInsertRef, bodyClass }) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const ownInsertRef = useRef(null);
  const insertRef = outerInsertRef || ownInsertRef;
  const [picking, setPicking] = useState(false);

  // メディアライブラリ（WordPress 標準）から選んで、カーソル位置に挿入する。リッチテキスト・HTML の両方で使える
  const insertMedia = () =>
    pickMedia({
      title: __('Insert media', 'wp-evo-manager'),
      button: __('Insert', 'wp-evo-manager'),
      onSelect: (a) => {
        const esc = (x) => String(x || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const size = a.sizes && a.sizes.large ? a.sizes.large : a;
        const html =
          a.type === 'image'
            ? `<img src="${esc(size.url)}" alt="${esc(a.alt)}" width="${size.width}" height="${size.height}" class="wp-image-${a.id}" />`
            : `<a href="${esc(a.url)}">${esc(a.title || a.filename)}</a>`;
        if (insertRef.current) insertRef.current(html);
      },
    });
  const isBlock = /<!--\s*wp:/.test(value || '');

  return (
    <div className="wpem-content-editor">
      <div className="wpem-editor-switch" role="radiogroup" aria-label={__('Editor', 'wp-evo-manager')}>
        <span className="wpem-muted">{__('Editor:', 'wp-evo-manager')}</span>
        <label className={mode === 'rich' ? 'is-active' : ''}>
          <input type="radio" name={`${id}-mode`} checked={mode === 'rich'} onChange={() => onModeChange('rich')} />
          {__('Rich text', 'wp-evo-manager')}
        </label>
        <label className={mode === 'html' ? 'is-active' : ''}>
          <input type="radio" name={`${id}-mode`} checked={mode === 'html'} onChange={() => onModeChange('html')} />
          {__('Direct HTML editing', 'wp-evo-manager')}
        </label>
        <span className="wpem-spacer" />
        {boot.user.caps.upload_files && canPickMedia() && (
          <Button icon="admin-media" onClick={insertMedia}>
            {__('Insert media', 'wp-evo-manager')}
          </Button>
        )}
        <Button icon="screenoptions" onClick={() => setPicking(true)}>
          {__('Insert element', 'wp-evo-manager')}
        </Button>
      </div>
      {picking && (
        <ElementPicker
          onClose={() => setPicking(false)}
          onPick={(code) => {
            setPicking(false);
            if (insertRef.current) insertRef.current(code);
          }}
        />
      )}
      {isBlock && mode === 'rich' && (
        <Notice type="warning">{__('This content was created with the block editor. Editing it as rich text may lose the block delimiters (<!-- wp: -->). Direct HTML editing is recommended.', 'wp-evo-manager')}</Notice>
      )}
      {mode === 'rich' ? (
        <RichEditor key={`${id}-rich`} id={`${id}-rich`} initial={valueRef.current} onChange={onChange} apiRef={apiRef} insertRef={insertRef} bodyClass={bodyClass} />
      ) : (
        <HtmlEditor key={`${id}-html`} id={`${id}-html`} label={_x('Content', 'post body', 'wp-evo-manager')} initial={valueRef.current} onChange={onChange} apiRef={apiRef} insertRef={insertRef} />
      )}
    </div>
  );
}
