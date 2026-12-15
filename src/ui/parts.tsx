import { useState } from 'react';
import Markdown from 'react-markdown';
import { Link, useNavigate } from 'react-router';
import remarkGfm from 'remark-gfm';
import { isSafeHttpsUrl, type Issue, type Section } from '../contract/schema';
import { isSectionOpen } from '../data/progress';
import type { AttemptMode } from '../quiz/select';
import { hasCompleted, isComplete, readToday, startTest, type Library } from './store';

export const MODE_LABELS: Record<AttemptMode, string> = {
  section: 'Короткий тест розділу',
  day: 'Тест за сьогодні',
  weekly: 'Тест за випуском',
  'weekly-full': 'Повний тест за випуском',
  cumulative: 'Тест за всіма випусками',
  'full-review': 'Повне повторення',
  mistakes: 'Робота над помилками',
};

export const formatDate = (isoDate: string) =>
  new Intl.DateTimeFormat('uk', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(isoDate));

export const issueLabel = (issue: Pick<Issue, 'origin' | 'number'>) =>
  issue.origin === 'trial' ? 'Пробний випуск' : `Випуск ${issue.number}`;

export function NotFound() {
  return (
    <>
      <h1>Сторінку не знайдено</h1>
      <Link className="button" to="/">
        До випусків
      </Link>
    </>
  );
}

/** Raw HTML is never rendered, and images come only from validated media. */
export function SafeMarkdown({ children }: { children: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      disallowedElements={['img']}
      urlTransform={(url) => (isSafeHttpsUrl(url) ? url : '')}
      components={{
        a: ({ href, children: label }) =>
          href ? (
            <a href={href} target="_blank" rel="noreferrer">
              {label}
            </a>
          ) : (
            <span>{label}</span>
          ),
      }}
    >
      {children}
    </Markdown>
  );
}

function statusOf(library: Library, issue: Issue, sectionId: string): string {
  const progress = library.progress.get(sectionId);
  if (!isSectionOpen(library.progress, issue, sectionId)) return '🔒 Закрито';
  if (!progress) return '○ Не розпочато';
  if (progress.completedAt === undefined) return '◐ Розпочато';
  return progress.rereadStepIds.length > 0
    ? '↻ Текст оновлено, варто перечитати'
    : '✓ Завершено';
}

export function SectionCard(props: {
  library: Library;
  issue: Issue;
  section: Section;
  note: string;
}) {
  const { library, issue, section, note } = props;
  const saved = library.progress.get(section.id);
  const read = section.steps.filter((step) => saved?.completedStepIds.includes(step.id)).length;
  return (
    <Link className={`card topic-${section.topic}`} to={`/section/${section.id}`}>
      <span className="eyebrow">{note}</span>
      <strong>{section.title}</strong>
      {section.originalTitle && <span>{section.originalTitle}</span>}
      <span className="muted">
        {section.minutes} хв · {statusOf(library, issue, section.id)}
      </span>
      <span className="dots" role="img" aria-label={`Прочитано ${read} з ${section.steps.length} кроків`}>
        {section.steps.map((step, index) => (
          <i key={step.id} className={index < read ? 'done' : ''} />
        ))}
      </span>
    </Link>
  );
}

export function useStartTest(
  library: Library,
  mode: AttemptMode,
  issueId?: string,
  sectionId?: string,
) {
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    setError('');
    try {
      navigate(`/quiz/${await startTest(library, mode, issueId, sectionId)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося почати тест');
      setBusy(false);
    }
  };
  return { start, busy, error };
}

export function StartButton(props: {
  library: Library;
  mode: AttemptMode;
  issueId?: string | undefined;
  sectionId?: string | undefined;
  disabled?: boolean;
  secondary?: boolean;
}) {
  const { start, busy, error } = useStartTest(
    props.library,
    props.mode,
    props.issueId,
    props.sectionId,
  );
  return (
    <>
      <button
        className={props.secondary ? 'button secondary' : 'button'}
        disabled={props.disabled || busy}
        onClick={() => void start()}
      >
        {MODE_LABELS[props.mode]}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}

/** The order of tests: the day first, then everything, with the issue test as an extra. */
export function TestButtons({ library, issue }: { library: Library; issue: Issue }) {
  const done = issue.sections.filter((section) => isComplete(library, section.id)).length;
  const today = readToday(library).size;
  const common = { library, issueId: issue.id };
  return (
    <div className="stack">
      <StartButton {...common} mode="day" disabled={today === 0} />
      {today === 0 && (
        <p className="muted">Тест за сьогодні відкриється, щойно ви прочитаєте перший крок.</p>
      )}
      <StartButton {...common} mode="cumulative" disabled={!hasCompleted(library)} secondary />
      {done > 0 && (
        <StartButton {...common} mode={done === issue.sections.length ? 'weekly-full' : 'weekly'} secondary />
      )}
    </div>
  );
}
