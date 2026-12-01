/**
 * ユーザーの新規作成・編集・削除。コア REST /wp/v2/users を使う。
 */
import { api, qs, boot, errorMessage } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Icon, Button, ScreenHeader, Field, TextInput, Select, Modal, Spinner } from '../components/ui';

const { useState, useEffect } = window.wp.element;

const EMPTY = {
  username: '',
  email: '',
  first_name: '',
  last_name: '',
  nickname: '',
  name: '',
  url: '',
  description: '',
  roles: [],
};

function generatePassword(len = 20) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*()-_=+';
  const buf = new Uint32Array(len);
  window.crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

function DeleteUserModal({ user, onClose, onDeleted }) {
  const app = useApp();
  const [users, setUsers] = useState(null);
  const [reassign, setReassign] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(qs('/wp/v2/users', { context: 'edit', per_page: 100, exclude: user.id, orderby: 'name' }))
      .then((list) => {
        setUsers(list);
        const me = list.find((u) => u.id === boot.user.id);
        setReassign(String(me ? me.id : list[0] ? list[0].id : ''));
      })
      .catch((e) => {
        app.toast(errorMessage(e), 'error');
        setUsers([]);
      });
  }, []);

  const doDelete = async () => {
    setBusy(true);
    try {
      await api({ path: qs(`/wp/v2/users/${user.id}`, { force: true, reassign }), method: 'DELETE' });
      app.toast(`ユーザー「${user.username}」を削除しました。`, 'success');
      onDeleted();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="ユーザーを削除"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button variant="danger" icon="trash" busy={busy} disabled={!reassign} onClick={doDelete}>
            削除する
          </Button>
        </>
      }
    >
      <p>
        ユーザー「<strong>{user.username}</strong>」を削除します。この操作は取り消せません。
      </p>
      <p>このユーザーが作成したコンテンツは、次のユーザーに引き継ぎます。</p>
      {!users ? (
        <Spinner />
      ) : users.length === 0 ? (
        <div className="wpem-notice wpem-notice--error">引き継ぎ先のユーザーがいないため削除できません。</div>
      ) : (
        <Field label="引き継ぎ先">
          <Select value={reassign} onChange={setReassign} options={users.map((u) => ({ value: String(u.id), label: `${u.name}（${u.username}）` }))} />
        </Field>
      )}
    </Modal>
  );
}

export default function UserEdit({ id }) {
  const app = useApp();
  const caps = boot.user.caps;
  const isNew = !id;
  const isSelf = id === boot.user.id;
  const [user, setUser] = useState(isNew ? null : undefined);
  const [form, setForm] = useState(() => ({ ...EMPTY, roles: isNew ? ['subscriber'] : [] }));
  const [password, setPassword] = useState(isNew ? generatePassword() : '');
  const [showPass, setShowPass] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (isNew) {
      api({ path: '/wpem/v1/settings' })
        .then((s) => s && s.values && s.values.default_role && setForm((f) => ({ ...f, roles: [s.values.default_role] })))
        .catch(() => {});
      return;
    }
    api(qs(`/wp/v2/users/${id}`, { context: 'edit' }))
      .then((u) => {
        setUser(u);
        setForm({
          username: u.username,
          email: u.email || '',
          first_name: u.first_name || '',
          last_name: u.last_name || '',
          nickname: u.nickname || '',
          name: u.name || '',
          url: u.url || '',
          description: u.description || '',
          roles: u.roles || [],
        });
      })
      .catch((e) => {
        setUser(null);
        app.toast(errorMessage(e), 'error');
      });
  }, [id]);

  const set = (k) => (v) => {
    setForm((f) => ({ ...f, [k]: v }));
    app.setDirty(true);
  };

  const canEditRoles = caps.promote_users && !isSelf;

  const save = async () => {
    const errs = {};
    if (isNew && !form.username.trim()) errs.username = 'ユーザー名を入力してください。';
    if (!form.email.trim()) errs.email = 'メールアドレスを入力してください。';
    if (isNew && !password) errs.password = 'パスワードを入力してください。';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    const data = {
      email: form.email.trim(),
      first_name: form.first_name,
      last_name: form.last_name,
      nickname: form.nickname || form.username,
      url: form.url,
      description: form.description,
    };
    if (form.name) data.name = form.name;
    if (isNew) data.username = form.username.trim();
    if (password) data.password = password;
    if (canEditRoles || (isNew && caps.create_users)) data.roles = form.roles;

    setBusy(true);
    try {
      const r = await api({ path: isNew ? '/wp/v2/users?context=edit' : `/wp/v2/users/${id}?context=edit`, method: 'POST', data });
      app.setDirty(false);
      app.toast(isNew ? `ユーザー「${r.username}」を作成しました。` : 'ユーザー情報を保存しました。', 'success');
      if (isNew) {
        app.navigate(href(`user/${r.id}`), { force: true });
      } else {
        setUser(r);
        setPassword('');
        setShowPass(false);
      }
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (user === undefined) return <div className="wpem-screen"><Spinner /></div>;
  if (!isNew && user === null) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title="ユーザー" icon="admin-users" />
        <div className="wpem-notice wpem-notice--error">ユーザーを読み込めませんでした。</div>
      </div>
    );
  }
  if (isNew && !caps.create_users) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title="新規ユーザー" icon="admin-users" />
        <div className="wpem-notice wpem-notice--warning">ユーザーを作成する権限がありません。</div>
      </div>
    );
  }

  const roleOptions = Object.keys(boot.roles || {}).map((k) => ({ value: k, label: boot.roles[k] }));
  const title = isNew ? '新規ユーザー' : isSelf ? 'プロフィール' : `ユーザーの編集: ${user.username}`;

  return (
    <div className="wpem-screen">
      <ScreenHeader title={title} icon={isNew ? 'plus-alt2' : 'admin-users'} sub={!isNew ? `ID: ${id}` : ''}>
        <Button variant="primary" icon="saved" busy={busy} onClick={save}>
          {isNew ? '作成' : '保存'}
        </Button>
        {!isNew && (
          <a className="wpem-btn wpem-btn--default" href={classicHref(`${boot.site.admin}${isSelf ? 'profile.php' : `user-edit.php?user_id=${id}`}`, `${title}（標準画面）`)}>
            <Icon name="wordpress" />
            <span>標準のプロフィール画面</span>
          </a>
        )}
        {!isNew && !isSelf && caps.delete_users && (
          <Button variant="danger" icon="trash" onClick={() => setDeleting(true)}>
            削除
          </Button>
        )}
        {caps.list_users && (
          <Button icon="no-alt" onClick={() => app.navigate(href('users'))}>
            一覧へ戻る
          </Button>
        )}
      </ScreenHeader>

      <div className="wpem-panel">
        {/* 保存中は入力できなくする（送信後の入力が保存済み扱いになって消えないように） */}
        <fieldset className="wpem-form" disabled={busy}>
          <h2 className="wpem-section-title">アカウント</h2>
          <Field label="ユーザー名" help={isNew ? '後から変更できません。' : 'ユーザー名は変更できません。'}>
            <TextInput value={form.username} onChange={set('username')} disabled={!isNew} autoComplete="off" />
            {errors.username && <p className="wpem-field__error">{errors.username}</p>}
          </Field>
          <Field label="メールアドレス">
            <TextInput type="email" value={form.email} onChange={set('email')} autoComplete="off" />
            {errors.email && <p className="wpem-field__error">{errors.email}</p>}
          </Field>
          {(canEditRoles || isNew) && (
            <Field label="権限グループ">
              <Select value={form.roles[0] || ''} onChange={(v) => set('roles')(v ? [v] : [])} options={[{ value: '', label: '（このサイトでの権限なし）' }, ...roleOptions]} />
            </Field>
          )}
          {!canEditRoles && !isNew && (
            <Field label="権限グループ">
              <span>{(form.roles || []).map((r) => (boot.roles && boot.roles[r]) || r).join('、') || 'なし'}</span>
            </Field>
          )}
          <Field label={isNew ? 'パスワード' : '新しいパスワード'} help={isNew ? '' : '変更する場合のみ入力してください。'}>
            {showPass ? (
              <div className="wpem-password">
                <input
                  type="text"
                  className="wpem-input"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    app.setDirty(true);
                  }}
                  autoComplete="new-password"
                  spellCheck="false"
                />
                <Button icon="randomize" onClick={() => setPassword(generatePassword())} title="パスワードを生成">
                  生成
                </Button>
                {!isNew && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setPassword('');
                      setShowPass(false);
                    }}
                  >
                    取消
                  </Button>
                )}
              </div>
            ) : (
              <Button
                icon="admin-network"
                onClick={() => {
                  setPassword(generatePassword());
                  setShowPass(true);
                  app.setDirty(true);
                }}
              >
                新しいパスワードを設定
              </Button>
            )}
            {errors.password && <p className="wpem-field__error">{errors.password}</p>}
          </Field>

          <h2 className="wpem-section-title">名前</h2>
          <Field label="姓">
            <TextInput value={form.last_name} onChange={set('last_name')} />
          </Field>
          <Field label="名">
            <TextInput value={form.first_name} onChange={set('first_name')} />
          </Field>
          <Field label="ニックネーム" help="空欄の場合はユーザー名を使います。">
            <TextInput value={form.nickname} onChange={set('nickname')} />
          </Field>
          <Field label="表示名" help="サイト上に表示される名前です。">
            <TextInput value={form.name} onChange={set('name')} />
          </Field>

          <h2 className="wpem-section-title">プロフィール</h2>
          <Field label="サイト">
            <TextInput type="url" value={form.url} onChange={set('url')} placeholder="https://" />
          </Field>
          <Field label="プロフィール情報">
            <textarea className="wpem-input" rows={4} value={form.description} onChange={(e) => set('description')(e.target.value)} />
          </Field>
        </fieldset>
      </div>

      {deleting && user && (
        <DeleteUserModal
          user={user}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            app.navigate(href('users'), { force: true });
          }}
        />
      )}
    </div>
  );
}
