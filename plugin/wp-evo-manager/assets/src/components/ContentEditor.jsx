/**
 * 本文エディタ: リッチテキスト（WordPress 同梱 TinyMCE）と HTML 直接編集（同梱 CodeMirror）を切り替える。
 *
 * MODX のリソース編集画面の「エディタの選択（which_editor）」にあたる。
 * HTML モードでは本文をそのまま保存する（WordPress の「テキスト」タブのような自動整形はしない）。
 */
import { boot } from '../lib/api';
import { Button } from './ui';
import ElementPicker from './ElementPicker';

const { useEffect, useRef, useState } = window.wp.element;

const TINYMCE = {
  wpautop: false,
  height: 420,
  toolbar1: 'formatselect,bold,italic,underline,bullist,numlist,blockquote,alignleft,aligncenter,alignright,link,unlink,wp_more,fullscreen',
  toolbar2: 'strikethrough,hr,forecolor,pastetext,removeformat,charmap,outdent,indent,undo,redo,wp_help',
  // HTML をできるだけそのまま保持する
  verify_html: false,
  valid_children: '+a[div|p|span|h1|h2|h3|h4|h5|h6|img|ul|ol|li]',
};

function RichEditor({ id, initial, onChange, apiRef, insertRef }) {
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
    wp.editor.initialize(id, {
      tinymce: {
        ...TINYMCE,
        init_instance_callback(editor) {
          if (!alive) editor.remove();
        },
        setup(editor) {
          editor.on('change input undo redo keyup', () => {
            if (alive) onChangeRef.current(editor.getContent());
          });
        },
      },
      quicktags: false,
      mediaButtons: !!boot.user.caps.upload_files,
    });
    return () => {
      alive = false;
      if (apiRef) apiRef.current = null;
      if (insertRef) insertRef.current = null;
      try {
        wp.editor.remove(id);
      } catch (e) {
        /* noop */
      }
    };
  }, [id]);

  return <textarea id={id} className="wpem-content-textarea" defaultValue={initial} onChange={(e) => onChange(e.target.value)} />;
}

function HtmlEditor({ id, initial, onChange, apiRef, insertRef }) {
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
      ed.codemirror.setSize(null, 460);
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
  }, [id]);

  const insertMedia = () => {
    const frame = window.wp.media({ title: 'メディアを挿入', multiple: false, button: { text: '挿入' } });
    frame.on('select', () => {
      const a = frame.state().get('selection').first().toJSON();
      const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const html =
        a.type === 'image'
          ? `<img src="${esc(a.sizes && a.sizes.large ? a.sizes.large.url : a.url)}" alt="${esc(a.alt)}" width="${a.sizes && a.sizes.large ? a.sizes.large.width : a.width}" height="${a.sizes && a.sizes.large ? a.sizes.large.height : a.height}" class="wp-image-${a.id}" />`
          : `<a href="${esc(a.url)}">${esc(a.title || a.filename)}</a>`;
      if (cmRef.current) {
        cmRef.current.replaceSelection(html);
        cmRef.current.focus();
      } else if (ref.current) {
        const ta = ref.current;
        const s = ta.selectionStart;
        ta.value = ta.value.slice(0, s) + html + ta.value.slice(ta.selectionEnd);
        onChangeRef.current(ta.value);
      }
    });
    frame.open();
  };

  return (
    <div className="wpem-html-editor">
      {boot.user.caps.upload_files && window.wp.media && (
        <div className="wpem-html-editor__bar">
          <Button icon="admin-media" onClick={insertMedia}>
            メディアを挿入
          </Button>
        </div>
      )}
      <textarea id={id} ref={ref} className="wpem-content-textarea wpem-code" defaultValue={initial} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
    </div>
  );
}

/**
 * apiRef.current() で、保存時にエディタの最新の内容を取得できる
 * （CodeMirror・TinyMCE は入力の反映が非同期のため、直前の入力が state に届いていないことがある）。
 */
export default function ContentEditor({ id, value, onChange, mode, onModeChange, apiRef }) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const insertRef = useRef(null);
  const [picking, setPicking] = useState(false);
  const isBlock = /<!--\s*wp:/.test(value || '');

  return (
    <div className="wpem-content-editor">
      <div className="wpem-editor-switch" role="radiogroup" aria-label="エディタ">
        <span className="wpem-muted">エディタ:</span>
        <label className={mode === 'rich' ? 'is-active' : ''}>
          <input type="radio" name={`${id}-mode`} checked={mode === 'rich'} onChange={() => onModeChange('rich')} />
          リッチテキスト
        </label>
        <label className={mode === 'html' ? 'is-active' : ''}>
          <input type="radio" name={`${id}-mode`} checked={mode === 'html'} onChange={() => onModeChange('html')} />
          HTML 直接編集
        </label>
        <span className="wpem-spacer" />
        <Button icon="screenoptions" onClick={() => setPicking(true)}>
          エレメントを挿入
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
        <div className="wpem-notice wpem-notice--warning">ブロックエディタで作成された本文です。リッチテキストで編集するとブロックの区切り（&lt;!-- wp: --&gt;）が失われることがあります。HTML 直接編集をおすすめします。</div>
      )}
      {mode === 'rich' ? (
        <RichEditor key={`${id}-rich`} id={`${id}-rich`} initial={valueRef.current} onChange={onChange} apiRef={apiRef} insertRef={insertRef} />
      ) : (
        <HtmlEditor key={`${id}-html`} id={`${id}-html`} initial={valueRef.current} onChange={onChange} apiRef={apiRef} insertRef={insertRef} />
      )}
    </div>
  );
}
