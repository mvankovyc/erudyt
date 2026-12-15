import { Link } from 'react-router';
import { historyFrom, scoreOf } from '../quiz/attempt';
import { MODE_LABELS, StartButton } from './parts';
import { hasCompleted, readToday, type Library } from './store';

export function RevisionPage({ library }: { library: Library }) {
  const open = library.attempts.filter((attempt) => attempt.finishedAt === undefined);
  const finished = library.attempts.filter((attempt) => attempt.finishedAt !== undefined);
  const missed = historyFrom(library.attempts).missed;
  const mistakes = library.issues
    .flatMap((issue) => issue.sections)
    .flatMap((section) =>
      section.questions
        .filter((question) => missed.has(question.id))
        .map((question) => ({ section, question })),
    );
  const ready = hasCompleted(library);
  return (
    <>
      <h1>Повторення</h1>
      {open.map((attempt) => (
        <Link className="resume" key={attempt.id} to={`/quiz/${attempt.id}`}>
          <strong>Продовжити тест</strong>
          <span>
            {`${MODE_LABELS[attempt.mode]} · запитання ${attempt.currentIndex + 1} з ${attempt.questions.length}`}
          </span>
        </Link>
      ))}
      {!ready && <p>Завершіть перший розділ, щоб відкрити повторення.</p>}
      <div className="stack">
        <StartButton library={library} mode="day" disabled={readToday(library).size === 0} />
        <StartButton library={library} mode="cumulative" disabled={!ready} secondary />
        <StartButton library={library} mode="full-review" disabled={!ready} secondary />
      </div>
      {mistakes.length > 0 && (
        <>
          <h2>Помилки: {mistakes.length}</h2>
          <StartButton library={library} mode="mistakes" />
          <ul>
            {mistakes.map(({ section, question }) => (
              <li key={question.id}>
                {question.prompt}{' '}
                <Link to={`/lesson/${section.id}/${question.stepId}`}>До уроку</Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <h2>Останні результати</h2>
      {finished.length === 0 && <p>Результатів ще немає.</p>}
      {finished.slice(0, 20).map((attempt) => {
        const score = scoreOf(attempt);
        return (
          <Link className="card" key={attempt.id} to={`/quiz/${attempt.id}`}>
            <span className="eyebrow">{MODE_LABELS[attempt.mode]}</span>
            <strong>{`${score.correct} з ${score.total} · ${score.percent}%`}</strong>
          </Link>
        );
      })}
    </>
  );
}
