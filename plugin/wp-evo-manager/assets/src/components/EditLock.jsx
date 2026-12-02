/**
 * 編集ロックの表示（lib/edit-lock.js の useEditLock の状態から）。
 *   - locked: 開いたとき、ほかのユーザーが編集中。「引き継いで編集する」「閲覧だけ」「戻る」を選ぶダイアログ（標準の編集画面の「この投稿は編集中です」にあたる）
 *   - lost: 編集中に引き継がれた。知らせのダイアログ（標準の「〇〇さんが引き継ぎました」にあたる）
 *   - viewing・lost（知らせを閉じたあと）: 編集画面の上の帯。保存できないことと、引き継ぐ・読み込み直す操作
 * onBack は「戻る」（一覧へ、クイック編集ではパネルを閉じる）、onTakenOver は引き継いだあと（最新の内容で画面を開き直す。未保存の確認はしない。
 * ダイアログを出している間に、前のユーザーが保存しているかもしれないため。開いたときのダイアログからでも、閲覧だけの帯からでも同じ）、
 * 引き継ぐ順序: (1) 未保存の入力があれば、破棄してよいかを確かめる（やめたら何もしない。閲覧だけのまま）
 *              (2) ロックを取る (3) 開き直す。開き直した画面が読み込みに成功するまで、保存などの書き込みはできない（lib/edit-lock.js の takeOver）。
 * onReload は引き継がれたあとの「読み込み直す」。
 *   - idle: 操作のない状態が続いたので、ロックを外した。知らせのダイアログと、閉じたあとの帯（閲覧だけ）。入力は画面に残す。
 *     「編集を再開する」は引き継ぎと同じ順序: (1) 未保存の入力があれば、破棄してよいかを確かめる (2) ロックを取る（引き継ぎはしない）
 *     (3) 取れたら最新の内容で開き直す（onTakenOver）。ほかのユーザーが編集中なら、開いたときと同じダイアログ（locked）にする
 */
import { Button, Modal, Icon } from './ui';
import { errorMessage } from '../lib/api';
import { useApp } from '../lib/app-context';
import { isQuick } from '../lib/quick';

const { useState, useRef } = window.wp.element;
const { __, sprintf } = window.wp.i18n;

function Avatar({ user }) {
  if (!user || !user.avatar) return null;
  return <img className="wpem-edit-lock__avatar" src={user.avatar} alt="" width="64" height="64" />;
}

export default function EditLock({ lock, onBack, onTakenOver, onReload }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  // 再開のときに、実際に確認を出して未保存の入力の破棄を承諾したか。「再開 → ほかのユーザーが編集中のダイアログ → 引き継ぐ」の
  // 一続きの操作の中だけで使う（もう一度は聞かない）。引き継ぎで 1 回使ったら捨てる。ダイアログで「閲覧だけ」「戻る」を選んだとき・
  // 再開の要求が失敗したときも捨てる（そのあとに入力したものを、確認なしに読み込み直しで消さないように）。
  // 確認を出していない（未保存の入力がなかった）ときは持たない（次の引き継ぎで、改めて未保存の有無を確かめる）
  const discardOkRef = useRef(false);
  const backLabel = isQuick ? __('Close', 'wp-evo-manager') : __('Back to list', 'wp-evo-manager');
  const name = lock.user ? lock.user.name : '';

  /** 未保存の入力があれば、破棄してよいかを確かめる。確認を出して承諾されたら 'confirmed'、確認が要らなければ 'clean'、やめたら '' */
  const confirmDiscard = async (okLabel) => {
    if (!app.isDirty()) return 'clean';
    const ok = await app.confirm({
      title: __('Discard unsaved changes?', 'wp-evo-manager'),
      message: __('Your unsaved changes will be discarded, and the latest content will be loaded.', 'wp-evo-manager'),
      okLabel,
      danger: true,
    });
    return ok ? 'confirmed' : '';
  };

  const takeOver = async (after) => {
    // 直前の再開で承諾済みなら、それを 1 回だけ使う
    const approved = discardOkRef.current;
    discardOkRef.current = false;
    if (!approved && !(await confirmDiscard(__('Discard and take over', 'wp-evo-manager')))) return;
    setBusy(true);
    try {
      if (await lock.takeOver()) {
        app.toast(__('You took over editing.', 'wp-evo-manager'), 'success');
        if (after) after();
      } else {
        app.toast(__('You cannot take over editing of this content.', 'wp-evo-manager'), 'error');
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const resume = async () => {
    discardOkRef.current = false;
    const answer = await confirmDiscard(__('Discard and resume', 'wp-evo-manager'));
    if (!answer) return;
    setBusy(true);
    try {
      const r = await lock.resume();
      // ほかのユーザーが編集中なら、開いたときと同じダイアログ（locked）に変わる。そこで続けて引き継ぐときだけ承諾を使う
      if (r === 'locked') {
        discardOkRef.current = answer === 'confirmed';
      } else {
        app.toast(__('You resumed editing.', 'wp-evo-manager'), 'success');
        onTakenOver();
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  /** 開いたときのダイアログの「閲覧だけ」「戻る」: 再開で承諾した破棄は捨てる */
  const viewOnly = () => {
    discardOkRef.current = false;
    lock.viewOnly();
  };
  const back = () => {
    discardOkRef.current = false;
    onBack();
  };

  /* translators: %s: user display name */
  const editingText = sprintf(__('%s is currently editing this content.', 'wp-evo-manager'), name);
  /* translators: %s: user display name */
  const tookOverText = sprintf(__('%s has taken over and is currently editing.', 'wp-evo-manager'), name);

  if (lock.status === 'locked') {
    return (
      <Modal
        title={__('This content is being edited', 'wp-evo-manager')}
        footer={
          <>
            <Button onClick={back}>{backLabel}</Button>
            <Button onClick={viewOnly}>{__('View only', 'wp-evo-manager')}</Button>
            {lock.canTakeOver && (
              <Button variant="primary" busy={busy} onClick={() => takeOver(onTakenOver)}>
                {__('Take over', 'wp-evo-manager')}
              </Button>
            )}
          </>
        }
      >
        <div className="wpem-edit-lock">
          <Avatar user={lock.user} />
          <div>
            <p>
              <strong>{editingText}</strong>
            </p>
            <p>{lock.canTakeOver ? __('If you take over, the other user will no longer be able to save their changes. You can also just view it, or go back.', 'wp-evo-manager') : __('You can view it, or go back.', 'wp-evo-manager')}</p>
          </div>
        </div>
      </Modal>
    );
  }

  if (lock.status === 'lost' && !lock.acknowledged) {
    return (
      <Modal
        title={__('Someone else has taken over', 'wp-evo-manager')}
        footer={
          <>
            <Button onClick={onBack}>{backLabel}</Button>
            <Button variant="primary" onClick={lock.keepViewing}>
              {__('Keep viewing', 'wp-evo-manager')}
            </Button>
          </>
        }
      >
        <div className="wpem-edit-lock">
          <Avatar user={lock.user} />
          <div>
            <p>
              <strong>{tookOverText}</strong>
            </p>
            <p>{__('You can no longer save on this screen. Changes you have not saved remain on the screen, so copy anything you need before leaving.', 'wp-evo-manager')}</p>
          </div>
        </div>
      </Modal>
    );
  }

  const idleText = __('The editing lock was released because there was no activity for a while.', 'wp-evo-manager');
  if (lock.status === 'idle' && !lock.acknowledged) {
    return (
      <Modal
        title={__('Editing paused', 'wp-evo-manager')}
        footer={
          <>
            <Button onClick={lock.keepViewing}>{__('Keep viewing', 'wp-evo-manager')}</Button>
            <Button variant="primary" busy={busy} onClick={resume}>
              {__('Resume editing', 'wp-evo-manager')}
            </Button>
          </>
        }
      >
        <div className="wpem-edit-lock">
          <div>
            <p>
              <strong>{idleText}</strong>
            </p>
            <p>
              {app.isDirty()
                ? __('Other users can now edit it. Your unsaved changes remain on the screen, but they cannot be saved here. Resuming loads the latest content, so copy anything you need first.', 'wp-evo-manager')
                : __('Other users can now edit it. Resume editing to continue (the latest content is loaded).', 'wp-evo-manager')}
            </p>
          </div>
        </div>
      </Modal>
    );
  }
  if (lock.status === 'idle') {
    return (
      <div className="wpem-notice wpem-notice--warning wpem-edit-lock-bar" role="status">
        <Icon name="lock" />
        <span className="wpem-edit-lock-bar__message">{__('The editing lock was released because there was no activity for a while. You are only viewing it, and saving is disabled.', 'wp-evo-manager')}</span>
        <Button busy={busy} onClick={resume}>
          {__('Resume editing', 'wp-evo-manager')}
        </Button>
      </div>
    );
  }

  if (lock.status === 'viewing' || lock.status === 'lost') {
    let message;
    if (!lock.user) {
      message = __('No one else is editing this content now. Take over to edit it (the latest content is loaded).', 'wp-evo-manager');
    } else if (lock.status === 'lost') {
      /* translators: %s: user display name */
      message = sprintf(__('%s has taken over editing. Saving is disabled on this screen.', 'wp-evo-manager'), name);
    } else {
      /* translators: %s: user display name */
      message = sprintf(__('%s is currently editing this content. You are only viewing it, and saving is disabled.', 'wp-evo-manager'), name);
    }
    return (
      <div className="wpem-notice wpem-notice--warning wpem-edit-lock-bar" role="status">
        <Icon name="lock" />
        <span className="wpem-edit-lock-bar__message">{message}</span>
        {lock.status === 'lost' && lock.user ? (
          <Button onClick={onReload}>{__('Reload', 'wp-evo-manager')}</Button>
        ) : (
          (lock.canTakeOver || !lock.user) && (
            <Button busy={busy} onClick={() => takeOver(onTakenOver)}>
              {__('Take over', 'wp-evo-manager')}
            </Button>
          )
        )}
      </div>
    );
  }
  return null;
}
