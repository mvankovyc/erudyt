import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { TOPIC_LABELS } from '../contract/schema';
import {
  applyImport,
  parseIssueJson,
  planImport,
  type ImportPlan,
  type ParseResult,
} from '../data/importIssue';
import { cacheMedia } from '../data/media';
import { emptyDraft, parseMagazine, type DraftContent } from '../import/parseMagazine';
import { conversionPrompt } from '../import/prompt';
import { download } from './download';
import { formatDate } from './parts';
import { db, type Library } from './store';

/** The pasted text itself is kept, so closing the app does not lose it. */
const PASTED = 'pasted-text';

const stripFence = (text: string) =>
  text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1');
const looksLikeJson = (text: string) => stripFence(text).startsWith('{');

export function ImportPage({ library }: { library: Library }) {
  const navigate = useNavigate();
  const [raw, setRaw] = useState('');
  const [checked, setChecked] = useState<ParseResult>();
  const [failure, setFailure] = useState('');
  const [copied, setCopied] = useState('');
  const drafts = useLiveQuery(() => db.drafts.orderBy('updatedAt').reverse().toArray(), []);

  useEffect(() => {
    void db.drafts.get(PASTED).then((saved) => {
      const text = (saved?.content as { text?: string } | undefined)?.text;
      if (text) setRaw((current) => current || text);
    });
  }, []);

  const load = (text: string) => {
    setRaw(text);
    setChecked(undefined);
    setFailure('');
    void (text
      ? db.drafts.put({ id: PASTED, content: { text }, updatedAt: Date.now() })
      : db.drafts.delete(PASTED));
  };
  const openDraft = async (content: DraftContent) => {
    const id = `draft-${crypto.randomUUID()}`;
    await db.drafts.add({ id, content, updatedAt: Date.now() });
    await db.drafts.delete(PASTED);
    navigate(`/draft/${id}`);
  };
  const check = async () => {
    if (looksLikeJson(raw)) setChecked(parseIssueJson(stripFence(raw)));
    else await openDraft(parseMagazine(raw, `draft-${Date.now()}`));
  };
  const save = async (plan: ImportPlan) => {
    try {
      await applyImport(db, plan.issue);
      await db.drafts.delete(PASTED);
      void cacheMedia(db, [plan.issue]);
      navigate(`/issue/${plan.issue.id}`);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'Не вдалося зберегти випуск');
    }
  };
  const downloadExample = async () => {
    const { demoIssues } = await import('../demo/issues');
    download('erudyt-example.json', JSON.stringify(demoIssues[0], null, 2));
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(conversionPrompt());
      setCopied('Запит скопійовано. Вставте його в розмову з випуском.');
    } catch {
      setCopied('Не вдалося скопіювати. Дозвольте доступ до буфера обміну.');
    }
  };

  return (
    <>
      <Link className="back" to="/">
        ← Випуски
      </Link>
      <h1>Додати випуск</h1>
      <section className="preview">
        <h2>Найпростіший шлях</h2>
        <ol>
          <li>Скопіюйте запит.</li>
          <li>Вставте його в розмову ChatGPT, де є випуск.</li>
          <li>Скопіюйте відповідь і вставте її нижче.</li>
        </ol>
        <button className="button" onClick={() => void copyPrompt()}>
          Скопіювати запит
        </button>
        <div role="status">{copied}</div>
        <button
          className="link"
          onClick={() => void downloadExample()}
        >
          Завантажити приклад JSON
        </button>
      </section>
      <label>
        Файл JSON або текст
        <input
          type="file"
          accept=".json,.md,.txt,application/json,text/*"
          onChange={(event) => void event.target.files?.[0]?.text().then(load)}
        />
      </label>
      <label>
        Або вставте JSON чи текст випуску
        <textarea rows={8} value={raw} onChange={(event) => load(event.target.value)} />
      </label>
      <button className="button" disabled={!raw.trim()} onClick={() => void check()}>
        Перевірити випуск
      </button>
      <button
        className="button secondary"
        onClick={() => void openDraft(emptyDraft(`draft-${Date.now()}`))}
      >
        Створити вручну
      </button>
      {checked && !checked.ok && (
        <div role="alert" className="error">
          <h2>Потрібно виправити: {checked.errors.length}</h2>
          <ul>
            {checked.errors.map((error, index) => (
              <li key={index}>
                {error.path && <code>{error.path}</code>} {error.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {checked?.ok && (
        <Preview
          plan={planImport(checked.issue, library.issues)}
          onSave={save}
          onEdit={(issue) => openDraft({ issue, unparsed: '' })}
        />
      )}
      {failure && (
        <p role="alert" className="error">
          {failure}
        </p>
      )}
      <Drafts
        drafts={(drafts ?? [])
          .filter((draft) => draft.id !== PASTED)
          .map((draft) => ({ id: draft.id, issue: (draft.content as DraftContent).issue }))}
      />
    </>
  );
}

function Drafts({ drafts }: { drafts: { id: string; issue: DraftContent['issue'] }[] }) {
  const [deleting, setDeleting] = useState('');
  if (drafts.length === 0) return null;
  return (
    <>
      <h2>Чернетки</h2>
      {drafts.map(({ id, issue }) => (
        <div key={id}>
          <Link className="card" to={`/draft/${id}`}>
            <span className="eyebrow">Випуск {issue.number || '?'}</span>
            <strong>{issue.title || 'Без назви'}</strong>
          </Link>
          <button
            className="link"
            onClick={() => (deleting === id ? void db.drafts.delete(id) : setDeleting(id))}
          >
            {deleting === id ? 'Точно видалити чернетку?' : 'Видалити чернетку'}
          </button>
        </div>
      ))}
    </>
  );
}

function Preview(props: {
  plan: ImportPlan;
  onSave: (plan: ImportPlan) => Promise<void>;
  onEdit: (issue: ImportPlan['issue']) => Promise<void>;
}) {
  const { plan, onSave, onEdit } = props;
  const { issue } = plan;
  return (
    <section className="preview">
      <h2>
        Випуск {issue.number}: {issue.title}
      </h2>
      <p>{formatDate(issue.publishedOn)}</p>
      <ul>
        {issue.sections.map((section) => (
          <li key={section.id}>
            {TOPIC_LABELS[section.topic]}: {section.title} · кроків {section.steps.length}, запитань{' '}
            {section.questions.length}
          </li>
        ))}
      </ul>
      {plan.kind === 'identical' && <p role="status">Цей випуск уже збережено. Змін немає.</p>}
      {plan.kind === 'conflict' && (
        <p role="alert" className="error">
          {plan.reason}
        </p>
      )}
      {plan.kind === 'update' && (
        <p>
          Це оновлення. Змінених кроків: {plan.changedStepIds.length}. Прогрес і результати
          збережуться.
        </p>
      )}
      {(plan.kind === 'new' || plan.kind === 'update') && (
        <button className="button" onClick={() => void onSave(plan)}>
          {plan.kind === 'new' ? 'Зберегти випуск' : 'Оновити випуск'}
        </button>
      )}
      <button className="button secondary" onClick={() => void onEdit(issue)}>
        Редагувати перед збереженням
      </button>
    </section>
  );
}
