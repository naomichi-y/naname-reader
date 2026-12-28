import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { dateTime } from './format.js';
import { AccountPhoto, Field, FileButton, useAccountForm } from './ui.jsx';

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
  const { busy, run, result } = useAccountForm();

  const choose = (file) => run(async () => onIcon((await api.uploadIcon(await squareIcon(file))).icon), t('account.icon.saved'));

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.icon.title')}</h2>
      </div>
      <div className="icon-form">
        <AccountPhoto me={me} large />
        <FileButton className="primary" disabled={busy} accept="image/png,image/jpeg,image/webp" inputLabel={t('account.icon.file')} onFile={choose}>
          {t('account.icon.choose')}
        </FileButton>
        {me.icon && (
          <button type="button" className="link danger" disabled={busy} onClick={() => run(async () => onIcon((await api.removeIcon()).icon), t('account.icon.removed'))}>
            {t('account.icon.remove')}
          </button>
        )}
      </div>
      {result}
      <p className="hint settings-note">{t('account.icon.hint')}</p>
    </>
  );
}

export function AccountSettings({ me, onIcon }) {
  const [passwordChanges, setPasswordChanges] = useState(0);
  return (
    <>
      <IconForm me={me} onIcon={onIcon} />
      <LoginForm login={me.login} />
      <PasswordForm onChanged={() => setPasswordChanges((n) => n + 1)} />
      <PasskeySettings passwordChanges={passwordChanges} />
    </>
  );
}

function PasskeySettings({ passwordChanges }) {
  const [data, setData] = useState(null);
  const [name, setName] = useState('');
  const [current, setCurrent] = useState('');
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const { busy, run, result } = useAccountForm();
  const version = useRef(0);
  const supported = typeof window.PublicKeyCredential?.parseCreationOptionsFromJSON === 'function';

  // An answer that arrives after a newer request would bring back an old list
  const load = async () => {
    const requested = ++version.current;
    const [list, error] = await api.passkeys().then((data) => [data, null], (err) => [null, err.message]);
    if (requested !== version.current) return;
    if (list?.passkeys) setData(list);
    // A proxy can answer 200 with a page of its own
    setLoadError(error ?? (list?.passkeys ? null : t('common.error', { status: 200 })));
  };
  // Read again also after a failure: the key can have been deleted elsewhere
  const change = async (request) => {
    const requested = version.current;
    try {
      const list = await request;
      if (list.passkeys && requested === version.current) setData(list);
    } catch (err) {
      load();
      throw err;
    }
    await load();
  };
  // A password change asks to check the list
  useEffect(() => {
    load();
  }, [passwordChanges]);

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
      await change(api.addPasskey(name, credential.toJSON()));
      setName('');
      setCurrent('');
    }, t('account.passkeys.registered'));
  };

  const remove = (e, passkey) => {
    e.preventDefault();
    run(async () => {
      await change(api.deletePasskey(passkey.id, deleting.current));
      setDeleting(null);
    }, t('account.passkeys.deleted'));
  };

  const rename = (e, passkey) => {
    e.preventDefault();
    if (editing.name.trim() === passkey.name) return setEditing(null);
    run(async () => {
      await change(api.renamePasskey(passkey.id, editing.name));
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
              ) : deleting?.id === passkey.id ? (
                <form className="passkey-delete" onSubmit={(e) => remove(e, passkey)}>
                  <p>{t('account.passkeys.delete_confirm', { name: passkey.name })}</p>
                  <div className="passkey-rename">
                    <input
                      type="password"
                      autoFocus
                      value={deleting.current}
                      onChange={(e) => setDeleting({ id: passkey.id, current: e.target.value })}
                      onKeyDown={(e) => e.key === 'Escape' && setDeleting(null)}
                      placeholder={t('account.current_password')}
                      aria-label={t('account.passkeys.delete_password')}
                      autoComplete="current-password"
                      required
                    />
                    <button type="submit" disabled={busy}>
                      {t('common.delete')}
                    </button>
                    <button type="button" onClick={() => setDeleting(null)}>
                      {t('common.cancel')}
                    </button>
                  </div>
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
                  <button type="button" onClick={() => {
                    setDeleting(null);
                    setEditing({ id: passkey.id, name: passkey.name });
                  }} disabled={busy} aria-label={t('account.passkeys.rename_aria', { name: passkey.name })}>
                    {t('account.passkeys.rename')}
                  </button>
                  <button type="button" onClick={() => {
                    setEditing(null);
                    setDeleting({ id: passkey.id, current: '' });
                  }} disabled={busy} aria-label={t('account.passkeys.delete_aria', { name: passkey.name })}>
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
          <Field label={t('account.passkeys.name')} type="text" value={name} onChange={setName} maxLength={50} placeholder={t('account.passkeys.name_placeholder')} />
          <Field label={t('account.current_password')} type="password" aria-label={t('account.passkeys.current_password')} value={current} onChange={setCurrent} autoComplete="current-password" />
          <button type="submit" className="primary" disabled={busy}>
            {t('account.passkeys.add')}
          </button>
        </form>
      )}
      {loadError && <p className="dialog-error settings-note">{loadError}</p>}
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
        <Field label={t('account.id.new')} type="text" value={next} onChange={setNext} maxLength={64} autoComplete="username" />
        <Field label={t('account.current_password')} type="password" aria-label={t('account.id.current_password')} value={current} onChange={setCurrent} autoComplete="current-password" />
        <button type="submit" className="primary" disabled={busy || next.trim() === login}>
          {t('account.change')}
        </button>
      </form>
      {result}
      <p className="hint settings-note">{t('account.id.hint')}</p>
    </>
  );
}

function PasswordForm({ onChanged }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const { busy, run, result, fail } = useAccountForm();

  const submit = (e) => {
    e.preventDefault();
    if (next !== confirm) return fail(t('account.password.mismatch'));
    run(async () => {
      const answer = await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      onChanged();
      return answer;
    }, ({ passkeys }) => (passkeys ? t('account.password.changed_passkeys', { n: passkeys }) : t('account.password.changed')));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.password.title')}</h2>
      </div>
      <form className="account-form" onSubmit={submit}>
        <Field label={t('account.current_password')} type="password" value={current} onChange={setCurrent} autoComplete="current-password" />
        <Field label={t('account.password.new')} type="password" value={next} onChange={setNext} autoComplete="new-password" minLength={10} />
        <Field label={t('account.password.confirm')} type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        <button type="submit" className="primary" disabled={busy}>
          {t('account.change')}
        </button>
      </form>
      {result}
      <p className="hint settings-note">{t('account.password.hint')}</p>
    </>
  );
}
