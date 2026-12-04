/**
 * 編集画面の AI アシスタントのパネル（includes/class-ai-assistant.php の POST /wpem/v1/ai/chat）。
 *
 * 定型の依頼（レビュー・校正・タイトル案・抜粋）と自由な相談。送るたびに、編集中の記事（未保存の入力も含む）を getContext() から取る。
 * 返事は文字として表示し（HTML として描画しない）、本文への挿入・タイトルや抜粋への反映・コピーができる。
 * 会話は保存しない（この画面を離れると消える）。
 * 本体の AI クライアントは返事を少しずつ受け取れない（ストリームがない）ので、待つ間は経過秒数と「中止」を出す（docs/PLAN.md 25 章）。
 */
import { api, boot, errorMessage } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useMountedRef } from '../lib/hooks';
import { copyText } from '../lib/elements';
import { textToHtml, parseTitles, recentMessages, AI_MAX_MESSAGES } from '../lib/ai-text';
import { Button, Notice } from './ui';

const { useEffect, useRef, useState, createInterpolateElement } = window.wp.element;
const { __, _n, sprintf } = window.wp.i18n;

/** 定型の依頼。label は会話の一覧に、利用者の依頼として残る */
const TASKS = [
  { id: 'review', label: __('Review', 'wp-evo-manager') },
  { id: 'proofread', label: __('Proofread', 'wp-evo-manager') },
  { id: 'titles', label: __('Suggest titles', 'wp-evo-manager') },
  { id: 'excerpt', label: __('Write an excerpt', 'wp-evo-manager') },
];

/**
 * @param {object}   props
 * @param {number}   props.postId       編集中の記事の ID（新規作成中は 0）
 * @param {Function} props.getContext   () => ({ title, content, excerpt })。送る直前に呼ぶ
 * @param {Function} [props.onInsert]   (html) => void。本文のカーソルの位置に入れる（本文の欄がないときは渡さない）
 * @param {Function} [props.onUseTitle] (title) => void
 * @param {Function} [props.onUseExcerpt] (excerpt) => void（抜粋のない投稿タイプでは渡さない）
 * @param {Function} props.onClose
 */
export default function AiAssistant({ postId, getContext, onInsert, onUseTitle, onUseExcerpt, onClose }) {
  const app = useApp();
  const aliveRef = useMountedRef();
  // { role: 'user'|'assistant', text, task, failed }。failed の組は、次からの履歴として送らない
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  // 待っている問い合わせの中止（画面が待つのをやめるだけ。送った問い合わせはサーバーで最後まで処理される）
  const abortRef = useRef(null);
  useEffect(() => () => abortRef.current && abortRef.current.abort(), []);

  useEffect(() => {
    if (endRef.current) endRef.current.scrollIntoView({ block: 'end' });
  }, [messages, busy]);

  const send = async (task, text) => {
    if (busy) return;
    const history = messages.filter((m) => !m.failed);
    const own = { role: 'user', text, task };
    // 自由な相談は自分の発言を最後に付けて送る。定型の依頼は、サーバーが依頼の文を足す（その 1 件分を空けておく）
    const sent = task === 'chat' ? recentMessages([...history, own]) : recentMessages(history, AI_MAX_MESSAGES - 1);
    setMessages((list) => [...list, own]);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const r = await api({ path: '/wpem/v1/ai/chat', method: 'POST', data: { post: postId, task, messages: sent, context: getContext() }, signal: controller.signal });
      if (!aliveRef.current) return;
      setMessages((list) => [...list, { role: 'assistant', text: r.text, task }]);
    } catch (e) {
      if (!aliveRef.current) return;
      const canceled = controller.signal.aborted;
      const text = canceled ? __('Canceled.', 'wp-evo-manager') : errorMessage(e);
      setMessages((list) => [...list.slice(0, -1), { ...own, failed: true }, { role: 'assistant', text, task, failed: true, canceled }]);
    } finally {
      abortRef.current = null;
      if (aliveRef.current) setBusy(false);
    }
  };

  const submit = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    send('chat', text);
  };

  const copy = async (text) => app.toast((await copyText(text)) ? __('Copied.', 'wp-evo-manager') : __('Could not copy.', 'wp-evo-manager'), 'info');

  const ai = boot.ai || {};

  return (
    <aside className="wpem-ai-panel" aria-label={__('AI assistant', 'wp-evo-manager')}>
      <div className="wpem-ai-panel__head">
        <h2 className="wpem-ai-panel__title">{__('AI assistant', 'wp-evo-manager')}</h2>
        {messages.length > 0 && (
          <Button variant="ghost" icon="update" onClick={() => setMessages([])} disabled={busy}>
            {__('New conversation', 'wp-evo-manager')}
          </Button>
        )}
        <Button variant="ghost" icon="no-alt" onClick={onClose} aria-label={__('Close', 'wp-evo-manager')} />
      </div>
      {!ai.hasProvider && (
        <Notice type="warning">
          {ai.connectorsUrl
            ? createInterpolateElement(__('No AI provider is set up. Install a provider plugin and enter its API key in <a>Settings → Connectors</a>.', 'wp-evo-manager'), {
                a: <a href={ai.connectorsUrl} target="_blank" rel="noreferrer" />,
              })
            : __('No AI provider is set up. Ask an administrator to set one up in Settings → Connectors.', 'wp-evo-manager')}
        </Notice>
      )}
      <p className="wpem-ai-panel__note wpem-muted">{__('The article being edited (including unsaved changes) is sent to the AI provider. Check AI output before using it.', 'wp-evo-manager')}</p>
      <div className="wpem-ai-panel__tasks">
        {TASKS.map((t) => (
          <Button key={t.id} onClick={() => send(t.id, t.label)} disabled={busy}>
            {t.label}
          </Button>
        ))}
      </div>

      <div className="wpem-ai-panel__log" aria-live="polite">
        {messages.length === 0 && <p className="wpem-muted">{__('Choose a request above, or ask anything about the article below.', 'wp-evo-manager')}</p>}
        {messages.map((m, i) => (
          <div key={i} className={`wpem-ai-msg wpem-ai-msg--${m.role}${m.failed && m.role === 'assistant' ? (m.canceled ? ' is-canceled' : ' is-error') : ''}`}>
            {/* タイトル案は、案ごとの一覧（AiReplyActions）だけを出す */}
            {!(m.role === 'assistant' && !m.failed && m.task === 'titles' && onUseTitle) && <div className="wpem-ai-msg__text">{m.text}</div>}
            {m.role === 'assistant' && !m.failed && (
              <AiReplyActions message={m} onInsert={onInsert} onUseTitle={onUseTitle} onUseExcerpt={onUseExcerpt} onCopy={copy} />
            )}
          </div>
        ))}
        {busy && <AiWaiting onCancel={() => abortRef.current && abortRef.current.abort()} />}
        <div ref={endRef} />
      </div>

      <div className="wpem-ai-panel__input">
        <textarea
          className="wpem-input"
          rows={3}
          value={input}
          aria-label={__('Message to the AI assistant', 'wp-evo-manager')}
          placeholder={__('Ask about the article (Enter to send, Shift+Enter for a new line)', 'wp-evo-manager')}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // 日本語の変換を確定する Enter では送らない
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button variant="primary" icon="arrow-right-alt" onClick={submit} disabled={busy || !input.trim()}>
          {__('Send', 'wp-evo-manager')}
        </Button>
      </div>
    </aside>
  );
}

/** 返事を待つ間の表示。経過秒数を 1 秒ごとに数え、「中止」で待つのをやめる */
function AiWaiting({ onCancel }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="wpem-ai-msg wpem-ai-msg--assistant wpem-ai-msg--busy" role="status">
      <span className="wpem-spinner__dot" />
      <span>
        {seconds > 0
          ? sprintf(/* translators: %d: seconds elapsed */ _n('Thinking… (%d second)', 'Thinking… (%d seconds)', seconds, 'wp-evo-manager'), seconds)
          : __('Thinking…', 'wp-evo-manager')}
      </span>
      <Button variant="ghost" icon="no-alt" onClick={onCancel}>
        {__('Stop', 'wp-evo-manager')}
      </Button>
    </div>
  );
}

/** AI の返事ごとの操作。タイトル案は案ごとに「タイトルに使う」、抜粋は「抜粋に使う」、ほかは「本文に挿入」 */
function AiReplyActions({ message, onInsert, onUseTitle, onUseExcerpt, onCopy }) {
  if (message.task === 'titles' && onUseTitle) {
    return (
      <ul className="wpem-ai-titles">
        {parseTitles(message.text).map((title, i) => (
          <li key={i}>
            <span>{title}</span>
            <Button variant="ghost" onClick={() => onUseTitle(title)}>
              {__('Use as title', 'wp-evo-manager')}
            </Button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="wpem-ai-msg__actions">
      {message.task === 'excerpt' && onUseExcerpt ? (
        <Button onClick={() => onUseExcerpt(message.text.trim())}>{__('Use as excerpt', 'wp-evo-manager')}</Button>
      ) : (
        onInsert && <Button onClick={() => onInsert(textToHtml(message.text))}>{__('Insert into content', 'wp-evo-manager')}</Button>
      )}
      <Button variant="ghost" icon="clipboard" onClick={() => onCopy(message.text)}>
        {__('Copy', 'wp-evo-manager')}
      </Button>
    </div>
  );
}
