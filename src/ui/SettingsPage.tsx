import { useState } from 'react';
import { Link } from 'react-router';
import { createBackup, readBackup, restoreBackup, type Backup } from '../data/backup';
import { download } from './download';
import { db, profile } from './store';
import { SyncSettings } from './SyncSettings';

export function SettingsPage() {
  const [pending, setPending] = useState<Backup>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const run = async (action: () => Promise<string>) => {
    setMessage('');
    setError('');
    try {
      setMessage(await action());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося виконати дію');
    }
  };
  const choose = async (file?: File) => {
    setPending(undefined);
    if (!file) return;
    await run(async () => {
      setPending(readBackup(await file.text()));
      return '';
    });
  };

  return (
    <>
      <Link className="back" to="/">
        ← Випуски
      </Link>
      <h1>Налаштування та дані</h1>
      {profile === 'real' && <SyncSettings />}
      <h2>Резервна копія</h2>
      <p>
        Випуски, фото й поступ зберігаються лише в цьому браузері. Очищення даних браузера або
        видалення застосунку може стерти їх назавжди, тому час від часу зберігайте копію.
      </p>
      <button
        className="button"
        onClick={() =>
          void run(async () => {
            const name = `${new Date().toISOString().slice(0, 10)}.erudyt-backup.json`;
            download(name, await createBackup(db));
            return 'Резервну копію створено.';
          })
        }
      >
        Завантажити резервну копію
      </button>
      <h2>Відновлення</h2>
      <label>
        Файл резервної копії
        <input
          type="file"
          accept=".json,application/json"
          onChange={(event) => void choose(event.target.files?.[0])}
        />
      </label>
      {pending && (
        <section className="preview">
          <h2>Замінити всі дані?</h2>
          <p>
            {`Копія від ${new Date(pending.createdAt).toLocaleString('uk', { timeZone: 'Europe/Prague' })}: випусків ${pending.issues.length}, тестів ${pending.attempts.length}, фото ${pending.photos.length}.`}
          </p>
          <p>Поточні випуски, чернетки й поступ буде видалено.</p>
          <button
            className="button"
            onClick={() =>
              void run(async () => {
                await restoreBackup(db, pending);
                setPending(undefined);
                return 'Дані відновлено.';
              })
            }
          >
            Замінити й відновити
          </button>
          <button className="button secondary" onClick={() => setPending(undefined)}>
            Скасувати
          </button>
        </section>
      )}
      <div role="status">{message}</div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
