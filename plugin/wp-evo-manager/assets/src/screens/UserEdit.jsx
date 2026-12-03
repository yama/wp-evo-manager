/**
 * ユーザーの新規作成・編集・削除。コア REST /wp/v2/users を使う。
 */
import { api, qs, boot, errorMessage } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { useDirtyForm, useLoad } from '../lib/hooks';
import { Icon, Button, ScreenHeader, Field, TextInput, Select, Modal, Spinner, Notice } from '../components/ui';

const { useState, createInterpolateElement } = window.wp.element;
const { __, _x, sprintf } = window.wp.i18n;

/* translators: used between list items, there is a space after the comma */
const LIST_SEP = __(', ', 'wp-evo-manager');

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

  useLoad((alive) => {
    api(qs('/wp/v2/users', { context: 'edit', per_page: 100, exclude: user.id, orderby: 'name' }))
      .then((list) => {
        if (!alive()) return;
        // 取得するのは名前順の先頭 100 人まで。ユーザーが多いと自分が入らないことがあるので、自分は必ず候補に入れて既定にする
        if (boot.user.id !== user.id && !list.some((u) => u.id === boot.user.id)) {
          list = [{ id: boot.user.id, name: boot.user.name, username: boot.user.login }, ...list];
        }
        setUsers(list);
        const me = list.find((u) => u.id === boot.user.id);
        setReassign(String(me ? me.id : list[0] ? list[0].id : ''));
      })
      .catch((e) => {
        if (!alive()) return;
        app.toast(errorMessage(e), 'error');
        setUsers([]);
      });
  }, []);

  const doDelete = async () => {
    setBusy(true);
    try {
      await api({ path: qs(`/wp/v2/users/${user.id}`, { force: true, reassign }), method: 'DELETE' });
      /* translators: %s: username */
      app.toast(sprintf(__('User “%s” was deleted.', 'wp-evo-manager'), user.username), 'success');
      onDeleted();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
      setBusy(false);
    }
  };

  const reassignOptions = (users || []).map((u) => ({
    value: String(u.id),
    /* translators: 1: name, 2: detail shown in parentheses (status, username…) */
    label: sprintf(__('%1$s (%2$s)', 'wp-evo-manager'), u.name, u.username),
  }));

  return (
    <Modal
      title={__('Delete user', 'wp-evo-manager')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{__('Cancel', 'wp-evo-manager')}</Button>
          <Button variant="danger" icon="trash" busy={busy} disabled={!reassign} onClick={doDelete}>
            {_x('Delete', 'confirm button', 'wp-evo-manager')}
          </Button>
        </>
      }
    >
      <p>
        {createInterpolateElement(__('User “<name />” will be deleted. This action cannot be undone.', 'wp-evo-manager'), { name: <strong>{user.username}</strong> })}
      </p>
      <p>{__('Content created by this user will be reassigned to the following user.', 'wp-evo-manager')}</p>
      {!users ? (
        <Spinner />
      ) : users.length === 0 ? (
        <Notice type="error">{__('This user cannot be deleted because there is no other user to reassign content to.', 'wp-evo-manager')}</Notice>
      ) : (
        <Field label={__('Reassign to', 'wp-evo-manager')}>
          <Select value={reassign} onChange={setReassign} options={reassignOptions} />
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
  // 読み込んだ値・既定の権限グループは setForm（未保存にしない）、入力は set（未保存にする）
  const editForm = useDirtyForm(() => ({ ...EMPTY, roles: isNew ? ['subscriber'] : [] }));
  const form = editForm.values;
  const setForm = editForm.setValues;
  const [password, setPassword] = useState(isNew ? generatePassword() : '');
  const [showPass, setShowPass] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [deleting, setDeleting] = useState(false);

  // 読み込みに失敗したら、画面には「読み込めない」とだけ出し、理由はトーストで知らせる
  useLoad((alive) => {
    if (isNew) {
      api('/wpem/v1/settings')
        .then((s) => alive() && s && s.values && s.values.default_role && setForm((f) => ({ ...f, roles: [s.values.default_role] })))
        .catch(() => {});
      return;
    }
    api(qs(`/wp/v2/users/${id}`, { context: 'edit' }))
      .then((u) => {
        if (!alive()) return;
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
        if (!alive()) return;
        setUser(null);
        app.toast(errorMessage(e), 'error');
      });
  }, [id]);

  const set = editForm.field;

  const canEditRoles = caps.promote_users && !isSelf;

  const save = async () => {
    const errs = {};
    if (isNew && !form.username.trim()) errs.username = __('Please enter a username.', 'wp-evo-manager');
    if (!form.email.trim()) errs.email = __('Please enter an email address.', 'wp-evo-manager');
    if (isNew && !password) errs.password = __('Please enter a password.', 'wp-evo-manager');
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
      editForm.markSaved();
      /* translators: %s: username */
      app.toast(isNew ? sprintf(__('User “%s” was created.', 'wp-evo-manager'), r.username) : __('User details saved.', 'wp-evo-manager'), 'success');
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
        <ScreenHeader title={__('User', 'wp-evo-manager')} icon="admin-users" />
        <Notice type="error">{__('Could not load the user.', 'wp-evo-manager')}</Notice>
      </div>
    );
  }
  if (isNew && !caps.create_users) {
    return (
      <div className="wpem-screen">
        <ScreenHeader title={__('New user', 'wp-evo-manager')} icon="admin-users" />
        <Notice type="warning">{__('You do not have permission to create users.', 'wp-evo-manager')}</Notice>
      </div>
    );
  }

  const roleOptions = Object.keys(boot.roles || {}).map((k) => ({ value: k, label: boot.roles[k] }));
  const title = isNew
    ? __('New user', 'wp-evo-manager')
    : isSelf
      ? __('Profile', 'wp-evo-manager')
      : sprintf(
          /* translators: %s: username */
          __('Edit user: %s', 'wp-evo-manager'),
          user.username
        );
  /* translators: %s: screen title */
  const classicLabel = sprintf(__('%s (standard admin)', 'wp-evo-manager'), title);

  return (
    <div className="wpem-screen">
      <ScreenHeader title={title} icon={isNew ? 'plus-alt2' : 'admin-users'} sub={!isNew ? `ID: ${id}` : ''}>
        <Button variant="primary" icon="saved" busy={busy} onClick={save}>
          {isNew ? __('Create', 'wp-evo-manager') : __('Save', 'wp-evo-manager')}
        </Button>
        {!isNew && (
          <a className="wpem-btn wpem-btn--default" href={classicHref(`${boot.site.admin}${isSelf ? 'profile.php' : `user-edit.php?user_id=${id}`}`, classicLabel)}>
            <Icon name="wordpress" />
            <span>{__('Standard profile screen', 'wp-evo-manager')}</span>
          </a>
        )}
        {/* マルチサイトでは、コアの REST でユーザーを削除できない（サイトから外すのは標準画面の「ユーザー」で行う） */}
        {!isNew && !isSelf && caps.delete_users && !boot.site.multisite && (
          <Button variant="danger" icon="trash" onClick={() => setDeleting(true)}>
            {__('Delete', 'wp-evo-manager')}
          </Button>
        )}
        {caps.list_users && (
          <Button icon="no-alt" onClick={() => app.navigate(href('users'))}>
            {__('Back to list', 'wp-evo-manager')}
          </Button>
        )}
      </ScreenHeader>

      <div className="wpem-panel">
        {/* 保存中は入力できなくする（送信後の入力が保存済み扱いになって消えないように） */}
        <fieldset className="wpem-form" disabled={busy}>
          <h2 className="wpem-section-title">{__('Account', 'wp-evo-manager')}</h2>
          <Field label={__('Username', 'wp-evo-manager')} help={isNew ? __('Cannot be changed later.', 'wp-evo-manager') : __('Usernames cannot be changed.', 'wp-evo-manager')}>
            <TextInput value={form.username} onChange={set('username')} disabled={!isNew} autoComplete="off" />
            {errors.username && <p className="wpem-field__error">{errors.username}</p>}
          </Field>
          <Field label={__('Email address', 'wp-evo-manager')}>
            <TextInput type="email" value={form.email} onChange={set('email')} autoComplete="off" />
            {errors.email && <p className="wpem-field__error">{errors.email}</p>}
          </Field>
          {(canEditRoles || isNew) && (
            <Field label={__('Role', 'wp-evo-manager')}>
              <Select value={form.roles[0] || ''} onChange={(v) => set('roles')(v ? [v] : [])} options={[{ value: '', label: __('— No role for this site —', 'wp-evo-manager') }, ...roleOptions]} />
            </Field>
          )}
          {!canEditRoles && !isNew && (
            <Field label={__('Role', 'wp-evo-manager')}>
              <span>{(form.roles || []).map((r) => (boot.roles && boot.roles[r]) || r).join(LIST_SEP) || __('None', 'wp-evo-manager')}</span>
            </Field>
          )}
          <Field label={isNew ? __('Password', 'wp-evo-manager') : __('New password', 'wp-evo-manager')} help={isNew ? '' : __('Enter only if you want to change it.', 'wp-evo-manager')}>
            {showPass ? (
              <div className="wpem-password">
                <input
                  type="text"
                  className="wpem-input wpem-code"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    editForm.markDirty();
                  }}
                  autoComplete="new-password"
                  spellCheck="false"
                />
                <Button icon="randomize" onClick={() => setPassword(generatePassword())} title={__('Generate password', 'wp-evo-manager')}>
                  {__('Generate', 'wp-evo-manager')}
                </Button>
                {!isNew && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setPassword('');
                      setShowPass(false);
                    }}
                  >
                    {_x('Cancel', 'password change', 'wp-evo-manager')}
                  </Button>
                )}
              </div>
            ) : (
              <Button
                icon="admin-network"
                onClick={() => {
                  setPassword(generatePassword());
                  setShowPass(true);
                  editForm.markDirty();
                }}
              >
                {__('Set new password', 'wp-evo-manager')}
              </Button>
            )}
            {errors.password && <p className="wpem-field__error">{errors.password}</p>}
          </Field>

          <h2 className="wpem-section-title">{__('Name', 'wp-evo-manager')}</h2>
          <Field label={__('Last name', 'wp-evo-manager')}>
            <TextInput value={form.last_name} onChange={set('last_name')} />
          </Field>
          <Field label={__('First name', 'wp-evo-manager')}>
            <TextInput value={form.first_name} onChange={set('first_name')} />
          </Field>
          <Field label={__('Nickname', 'wp-evo-manager')} help={__('If left blank, the username is used.', 'wp-evo-manager')}>
            <TextInput value={form.nickname} onChange={set('nickname')} />
          </Field>
          <Field label={__('Display name', 'wp-evo-manager')} help={__('The name shown on the site.', 'wp-evo-manager')}>
            <TextInput value={form.name} onChange={set('name')} />
          </Field>

          <h2 className="wpem-section-title">{__('Profile', 'wp-evo-manager')}</h2>
          <Field label={__('Website', 'wp-evo-manager')}>
            <TextInput type="url" value={form.url} onChange={set('url')} placeholder="https://" />
          </Field>
          <Field label={__('Biographical info', 'wp-evo-manager')}>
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
