import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { readConnection, removeConnection, restoreRemoved, saveConnection, syncNow } from '../data/sync';
import { db } from './store';

export function SyncSettings() {
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [share, setShare] = useState(true);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const removed = useLiveQuery(() => db.settings.where('key').startsWith('removed:').count(), []);

  useEffect(() => {
    void readConnection(db).then((saved) => {
      if (!saved) return;
      setRepo(saved.repo);
      setShare(saved.shareMistakes);
      setConnected(true);
    });
  }, []);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      setMessage(await action());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося виконати дію');
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    const result = await syncNow(db);
    if (result && result.problems.length > 0) throw new Error(result.problems.join(' '));
    return result && result.added.length > 0
      ? `Завантажено: ${result.added.join(', ')}`
      : 'Нових випусків немає.';
  };
  const connect = () =>
    run(async () => {
      const saved = await readConnection(db);
      // An empty field keeps the saved key, which is never shown again.
      const key = token.trim() || (saved?.token ?? '');
      await saveConnection(db, { repo: repo.trim(), token: key, shareMistakes: share });
      setToken('');
      setConnected(true);
      return check();
    });

  return (
    <section>
      <h2>Щотижневі випуски</h2>
      <p>
        Нові випуски надходять із вашого приватного сховища GitHub і відкриваються щосуботи о 08:00.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <label>
          Сховище (власник/назва)
          <input
            value={repo}
            autoCapitalize="none"
            spellCheck={false}
            placeholder="власник/erudyt-content"
            onChange={(event) => setRepo(event.target.value)}
          />
        </label>
        <label>
          Ключ доступу GitHub
          <input
            type="password"
            autoComplete="off"
            value={token}
            placeholder={connected ? 'Збережено. Вставте новий, щоб замінити' : ''}
            onChange={(event) => setToken(event.target.value)}
          />
        </label>
        <p className="muted">
          Випуски, які ви додали або змінили самі, копіюються до цього сховища й повертаються, якщо
          застосунок втратить дані. Ваші власні фото залишаються тільки в резервній копії.
        </p>
        <p className="muted">
          Ключ зберігається лише на цьому пристрої й не потрапляє до резервної копії.
        </p>
        <label className="choice">
          <input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} />
          <span>
            Створювати нові запитання за моїми помилками. Для цього помилкові запитання й текст їхніх
            кроків надсилаються до сховища та OpenAI.
          </span>
        </label>
        <button className="button" disabled={busy || !repo.trim()}>
          {busy ? 'Зачекайте…' : connected ? 'Зберегти й перевірити випуски' : 'Під’єднати'}
        </button>
      </form>
      {connected && (
        <button
          className="link"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await removeConnection(db);
              setConnected(false);
              setRepo('');
              return 'Від’єднано. Завантажені випуски залишилися.';
            })
          }
        >
          Від’єднати та видалити ключ
        </button>
      )}
      {connected && Boolean(removed) && (
        <button
          className="link"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await restoreRemoved(db);
              return check();
            })
          }
        >
          Повернути видалені пробні випуски
        </button>
      )}
      <div role="status">{message}</div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
