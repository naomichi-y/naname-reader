import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { dateTime } from './format.js';
import { AccountPhoto, useAccountForm } from './ui.jsx';

const ICON_SIZE_PX = 256;

async function squareIcon(file) {
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error(t('account.icon.unreadable'));
  }
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = ICON_SIZE_PX;
  canvas.height = ICON_SIZE_PX;
  canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, ICON_SIZE_PX, ICON_SIZE_PX);
  image.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error(t('account.icon.unreadable'));
  return blob;
}

function IconForm({ me, onIcon }) {
  const fileRef = useRef(null);
  const { busy, run, result } = useAccountForm();

  const choose = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) run(async () => onIcon((await api.uploadIcon(await squareIcon(file))).icon), t('account.icon.saved'));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.icon.title')}</h2>
      </div>
      <div className="icon-form">
        <AccountPhoto me={me} large />
        <button type="button" className="primary" disabled={busy} onClick={() => fileRef.current.click()}>
          {t('account.icon.choose')}
        </button>
        {me.icon && (
          <button type="button" className="link danger" disabled={busy} onClick={() => run(async () => onIcon((await api.removeIcon()).icon), t('account.icon.removed'))}>
            {t('account.icon.remove')}
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('account.icon.file')} hidden onChange={choose} />
      </div>
      {result}
      <p className="hint settings-note">{t('account.icon.hint')}</p>
    </>
  );
}

export function AccountSettings({ me, onIcon }) {
  const login = me.login;
  return (
    <>
      <IconForm me={me} onIcon={onIcon} />
      <LoginForm login={login} />
      <PasswordForm />
      <PasskeySettings />
    </>
  );
}

function PasskeySettings() {
  const [data, setData] = useState(null);
  const [name, setName] = useState('');
  const [current, setCurrent] = useState('');
  const [editing, setEditing] = useState(null);
  const { busy, run, result, fail } = useAccountForm();
  const supported = typeof window.PublicKeyCredential?.parseCreationOptionsFromJSON === 'function';

  useEffect(() => {
    api.passkeys().then(setData).catch((err) => fail(err.message));
  }, []);

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const options = await api.passkeyOptions(current);
      let credential;
      try {
        credential = await navigator.credentials.create({ publicKey: window.PublicKeyCredential.parseCreationOptionsFromJSON(options) });
      } catch (err) {
        // Registering the same device twice gives InvalidStateError; the user cancelling gives NotAllowedError
        throw new Error(err.name === 'InvalidStateError' ? t('account.passkeys.already_registered') : t('account.passkeys.cancelled'));
      }
      setData(await api.addPasskey(name, credential.toJSON()));
      setName('');
      setCurrent('');
    }, t('account.passkeys.registered'));
  };

  const remove = (passkey) => {
    if (!window.confirm(t('account.passkeys.delete_confirm', { name: passkey.name }))) return;
    run(async () => setData(await api.deletePasskey(passkey.id)), t('account.passkeys.deleted'));
  };

  const rename = (e, passkey) => {
    e.preventDefault();
    if (editing.name.trim() === passkey.name) return setEditing(null);
    run(async () => {
      setData(await api.renamePasskey(passkey.id, editing.name));
      setEditing(null);
    }, t('account.passkeys.renamed'));
  };

  const full = data && data.passkeys.length >= data.max;
  return (
    <>
      <div className="settings-head">
        <h2>{t('account.passkeys.title')}</h2>
      </div>
      {data && data.passkeys.length > 0 && (
        <ul className="passkey-list">
          {data.passkeys.map((passkey) => (
            <li key={passkey.id}>
              {editing?.id === passkey.id ? (
                <form className="passkey-rename" onSubmit={(e) => rename(e, passkey)}>
                  <input
                    type="text"
                    autoFocus
                    value={editing.name}
                    onChange={(e) => setEditing({ id: passkey.id, name: e.target.value })}
                    onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                    maxLength={50}
                    aria-label={t('account.passkeys.new_name_aria', { name: passkey.name })}
                    required
                  />
                  <button type="submit" disabled={busy}>
                    {t('common.save')}
                  </button>
                  <button type="button" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </button>
                </form>
              ) : (
                <>
                  <span className="settings-label">
                    <span>{passkey.name}</span>
                    <small>
                      {t('account.passkeys.added_at', { date: dateTime(passkey.created_at) })}
                      {' / '}
                      {passkey.last_used_at ? t('account.passkeys.last_used', { date: dateTime(passkey.last_used_at) }) : t('account.passkeys.never_used')}
                    </small>
                  </span>
                  <button type="button" onClick={() => setEditing({ id: passkey.id, name: passkey.name })} disabled={busy} aria-label={t('account.passkeys.rename_aria', { name: passkey.name })}>
                    {t('account.passkeys.rename')}
                  </button>
                  <button type="button" onClick={() => remove(passkey)} disabled={busy} aria-label={t('account.passkeys.delete_aria', { name: passkey.name })}>
                    {t('common.delete')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {supported && !full && (
        <form className="account-form" onSubmit={submit}>
          <label>
            <span>{t('account.passkeys.name')}</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder={t('account.passkeys.name_placeholder')} required />
          </label>
          <label>
            <span>{t('account.current_password')}</span>
            <input type="password" aria-label={t('account.passkeys.current_password')} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          </label>
          <button type="submit" className="primary" disabled={busy}>
            {t('account.passkeys.add')}
          </button>
        </form>
      )}
      {!supported && <p className="dialog-error settings-note">{t('account.passkeys.unsupported')}</p>}
      {result}
      <p className="hint settings-note">
        {t('account.passkeys.hint', { max: data?.max ?? 10 })}
      </p>
    </>
  );
}

function LoginForm({ login }) {
  const [next, setNext] = useState(login);
  const [current, setCurrent] = useState('');
  const { busy, run, result } = useAccountForm();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await api.changeLogin(current, next);
      window.location.reload();
    }, t('account.id.changed'));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.id.title')}</h2>
      </div>
      <form className="account-form" onSubmit={submit}>
        <label>
          <span>{t('account.id.new')}</span>
          <input type="text" value={next} onChange={(e) => setNext(e.target.value)} maxLength={64} autoComplete="username" required />
        </label>
        <label>
          <span>{t('account.current_password')}</span>
          <input type="password" aria-label={t('account.id.current_password')} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <button type="submit" className="primary" disabled={busy || next.trim() === login}>
          {t('account.change')}
        </button>
      </form>
      {result}
      <p className="hint settings-note">{t('account.id.hint')}</p>
    </>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const { busy, run, result, fail } = useAccountForm();

  const submit = (e) => {
    e.preventDefault();
    if (next !== confirm) return fail(t('account.password.mismatch'));
    run(async () => {
      await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
    }, t('account.password.changed'));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.password.title')}</h2>
      </div>
      <form className="account-form" onSubmit={submit}>
        <label>
          <span>{t('account.current_password')}</span>
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <label>
          <span>{t('account.password.new')}</span>
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required />
        </label>
        <label>
          <span>{t('account.password.confirm')}</span>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {t('account.change')}
        </button>
      </form>
      {result}
      <p className="hint settings-note">{t('account.password.hint')}</p>
    </>
  );
}
