import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { isUnlocked, type Issue } from '../contract/schema';
import { resumePoint } from '../data/progress';
import { Figure } from './Figure';
import { formatDate, issueLabel, NotFound, TestButtons } from './parts';
import { db, isComplete, profile, switchProfile, type Library } from './store';
import { MainPath } from './TrailPage';

const unlockFormat = new Intl.DateTimeFormat('uk', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/Prague',
});

const progressText = (library: Library, issue: Issue) =>
  `${issue.sections.filter((section) => isComplete(library, section.id)).length} з ${issue.sections.length} розділів`;

export function IssuesPage({ library }: { library: Library }) {
  const now = new Date();
  const resume = resumePoint(library.issues, [...library.progress.values()]);
  const locked = library.issues.filter((issue) => !isUnlocked(issue, now));
  const [latest, ...older] = library.issues.filter((issue) => isUnlocked(issue, now));
  return (
    <>
      <h1 className="brand">Ерудит</h1>
      {resume && (
        <Link className="resume" to={`/lesson/${resume.section.id}/${resume.stepId}`}>
          <strong>Продовжити</strong>
          <span>
            {`${issueLabel(resume.issue)} · ${resume.section.title} · крок ${resume.stepNumber} з ${resume.section.steps.length}`}
          </span>
        </Link>
      )}
      {locked.map((issue) => (
        <p className="notice" key={issue.id}>
          🔒 Випуск {issue.number} відкриється {unlockFormat.format(new Date(issue.unlocksAt!))}
        </p>
      ))}
      {latest ? (
        <IssueView library={library} issue={latest} />
      ) : (
        <p>Тут ще немає випусків. Додайте перший, щоб почати.</p>
      )}
      <Link className="button secondary" to="/import">
        Додати випуск
      </Link>
      <Link className="button secondary" to="/settings">
        Налаштування та дані
      </Link>
      {profile === 'real' && (
        <button className="link" onClick={() => void switchProfile('demo')}>
          Переглянути демо-випуски
        </button>
      )}
      {older.length > 0 && <h2>Архів</h2>}
      {older.map((issue) => (
        <Link className="card" key={issue.id} to={`/issue/${issue.id}`}>
          <span className="eyebrow">
            {issueLabel(issue)} · {formatDate(issue.publishedOn)}
          </span>
          <strong>{issue.title}</strong>
          <span className="muted">{progressText(library, issue)}</span>
        </Link>
      ))}
    </>
  );
}

export function IssuePage({ library }: { library: Library }) {
  const { issueId } = useParams();
  const navigate = useNavigate();
  const issue = library.issues.find((item) => item.id === issueId);
  if (!issue || !isUnlocked(issue, new Date())) return <NotFound />;
  const edit = async (current: Issue) => {
    const id = `edit-${current.id}`;
    // An unfinished edit is reopened rather than replaced.
    // Read again from the database, without the extra revision questions.
    const stored = (await db.issues.get(current.id))!;
    if (!(await db.drafts.get(id))) {
      const content = { issue: { ...stored, revision: stored.revision + 1 }, unparsed: '' };
      await db.drafts.add({ id, content, updatedAt: Date.now() });
    }
    navigate(`/draft/${id}`);
  };
  return (
    <>
      <Link className="back" to="/">
        ← Усі випуски
      </Link>
      <IssueView library={library} issue={issue} />
      <button className="link" onClick={() => void edit(issue)}>
        Редагувати випуск або додати фото
      </button>
      <GeneratedIssueActions issue={issue} />
    </>
  );
}

function GeneratedIssueActions({ issue }: { issue: Issue }) {
  const navigate = useNavigate();
  const [sure, setSure] = useState(false);
  const repo = useLiveQuery(async () => (await db.settings.get('contentRepo'))?.value, []);
  if (issue.origin !== 'generated' && issue.origin !== 'trial') return null;
  const remove = async () => {
    await db.transaction('rw', [db.issues, db.progress, db.attempts, db.settings], async () => {
      const sections = new Set(issue.sections.map((section) => section.id));
      await db.issues.delete(issue.id);
      await db.progress.bulkDelete([...sections]);
      await db.attempts
        .filter((attempt) => attempt.questions.some((item) => sections.has(item.sectionId)))
        .delete();
      await db.settings.put({ key: `removed:${issue.id}`, value: true });
    });
    navigate('/');
  };
  const report = new URLSearchParams({
    title: `Помилка: ${issueLabel(issue)}`,
    body: 'Розділ і крок:\n\nЩо не так:\n\nПравильне джерело (якщо є):\n',
  });
  return (
    <div className="stack">
      {typeof repo === 'string' && (
        <a
          className="button secondary"
          href={`https://github.com/${repo}/issues/new?${report}`}
          target="_blank"
          rel="noreferrer"
        >
          Повідомити про помилку
        </a>
      )}
      {issue.origin === 'trial' && (
        <>
          <button className="button secondary" onClick={() => (sure ? void remove() : setSure(true))}>
            {sure ? 'Точно видалити?' : 'Видалити пробний випуск'}
          </button>
          {sure && <p>Поступ і результати тестів цього випуску також буде видалено.</p>}
        </>
      )}
    </div>
  );
}

function IssueView({ library, issue }: { library: Library; issue: Issue }) {
  const cover = issue.sections
    .flatMap((section) => section.media)
    .find((item) => item.id === issue.coverMediaId);
  return (
    <section aria-labelledby={`title-${issue.id}`}>
      {cover && <Figure media={cover} />}
      <p className="eyebrow">
        {issueLabel(issue)} · {formatDate(issue.publishedOn)}
      </p>
      <h2 id={`title-${issue.id}`}>{issue.title}</h2>
      <p>{progressText(library, issue)}</p>
      <MainPath library={library} issue={issue} />
      <TestButtons library={library} issue={issue} />
    </section>
  );
}
