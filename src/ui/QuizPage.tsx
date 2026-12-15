import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { advance, answerCurrent, scoreOf, type Attempt } from '../quiz/attempt';
import { batchOf } from '../quiz/select';
import { Figure, MediaImage } from './Figure';
import { MODE_LABELS, NotFound, StartButton } from './parts';
import { hasCompleted, readToday, updateAttempt, type Library } from './store';

const coverageText = ({ coverage }: Attempt) =>
  `Охоплено ${coverage.covered} із ${coverage.completed} розділів`;

export function QuizPage({ library }: { library: Library }) {
  const { attemptId } = useParams();
  const attempt = library.attempts.find((item) => item.id === attemptId);
  if (!attempt) return <NotFound />;
  return attempt.finishedAt === undefined ? (
    <QuestionView
      key={`${attempt.id}-${attempt.currentIndex}`}
      library={library}
      attempt={attempt}
    />
  ) : (
    <ResultView library={library} attempt={attempt} />
  );
}

function QuestionView({ library, attempt }: { library: Library; attempt: Attempt }) {
  const [picked, setPicked] = useState<string>();
  const index = attempt.currentIndex;
  const total = attempt.questions.length;
  const current = attempt.questions[index]!;
  const { question } = current;
  const answer = attempt.answers[question.id];
  const choiceId = answer?.choiceId ?? picked;
  const section = library.issues
    .flatMap((issue) => issue.sections)
    .find((item) => item.id === current.sectionId);
  const media = section?.media.find((item) => item.id === question.mediaId);
  const batch = batchOf(index, total);

  // Ignored if the stored attempt has already moved on, for example after a double tap.
  const change = (apply: (saved: Attempt) => Attempt) =>
    void updateAttempt(attempt.id, (saved) =>
      saved.currentIndex === index ? apply(saved) : saved,
    );

  const markFor = (id: string) => {
    if (!answer) return '';
    if (id === question.correctChoiceId) return ' ✓ Правильна відповідь';
    return id === answer.choiceId ? ' ✗ Ваша відповідь' : '';
  };

  return (
    <>
      <p className="eyebrow">{MODE_LABELS[attempt.mode]}</p>
      <progress max={total} value={index + 1} aria-label="Поступ у тесті" />
      <p className="muted">
        Запитання {index + 1} з {total} · <span>{coverageText(attempt)}</span>
        {attempt.mode === 'full-review' &&
          batch.count > 1 &&
          ` · частина ${batch.number} з ${batch.count}`}
      </p>
      {media?.kind === 'image' && !answer && (
        // The caption and credit could reveal the answer, so they appear afterwards.
        <MediaImage media={media} alt="Зображення до запитання. Нижче є варіант без зображення." />
      )}
      {media && answer && <Figure media={media} />}
      <fieldset disabled={answer !== undefined}>
        <legend>
          <h1>{question.prompt}</h1>
        </legend>
        {media && question.nonVisualPrompt && <p>Без зображення: {question.nonVisualPrompt}</p>}
        {current.choiceOrder.map((id) => (
          <label className="choice" key={id}>
            <input
              type="radio"
              name={question.id}
              checked={choiceId === id}
              onChange={() => setPicked(id)}
            />
            <span>
              {question.choices.find((choice) => choice.id === id)!.text}
              {markFor(id) && <strong>{markFor(id)}</strong>}
            </span>
          </label>
        ))}
      </fieldset>
      <div role="status">
        {answer && (
          <div className="feedback">
            <strong>{answer.correct ? '✓ Правильно' : '✗ Неправильно'}</strong>
            <p>{question.explanation}</p>
          </div>
        )}
      </div>
      {answer ? (
        <>
          <p>
            <Link to={`/lesson/${current.sectionId}/${question.stepId}`}>Відкрити урок</Link>
            {section?.sources
              .filter((source) => question.sourceIds.includes(source.id))
              .map((source) => (
                <span key={source.id}>
                  {' · '}
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.title}
                  </a>
                </span>
              ))}
          </p>
          <button
            className="button"
            onClick={() => change((saved) => advance(saved, Date.now()))}
          >
            {index + 1 === total ? 'Показати результат' : 'Далі'}
          </button>
        </>
      ) : (
        <button
          className="button"
          disabled={!choiceId}
          onClick={() => change((saved) => answerCurrent(saved, choiceId!, Date.now()))}
        >
          Перевірити
        </button>
      )}
    </>
  );
}

function ResultView({ library, attempt }: { library: Library; attempt: Attempt }) {
  const score = scoreOf(attempt);
  const { coverage } = attempt;
  // Section → day → everything.
  const next =
    attempt.mode === 'section'
      ? 'day'
      : ['day', 'weekly', 'weekly-full'].includes(attempt.mode)
        ? 'cumulative'
        : undefined;
  const ready = next === 'day' ? readToday(library).size > 0 : hasCompleted(library);
  const completed = [...library.progress.values()].filter((item) => item.completedAt !== undefined);
  return (
    <>
      <p className="eyebrow">{MODE_LABELS[attempt.mode]}</p>
      <h1>{`${score.correct} з ${score.total} · ${score.percent}%`}</h1>
      <p>{coverageText(attempt)}</p>
      {coverage.withoutQuestions.length > 0 && (
        <p className="notice">
          Завершених розділів без запитань: {coverage.withoutQuestions.length}. Щоб додати
          запитання, імпортуйте оновлений випуск.
        </p>
      )}
      {next && completed.length === 1 && (
        <p>Поки завершено лише один розділ, тому тести охоплюють той самий матеріал.</p>
      )}
      {next && ready && (
        <StartButton library={library} mode={next} issueId={attempt.issueId} />
      )}
      <h2>Відповіді</h2>
      <ol>
        {attempt.questions.map(({ question, sectionId }) => (
          <li key={question.id}>
            {attempt.answers[question.id]?.correct ? '✓ Правильно' : '✗ Помилка'}: {question.prompt}{' '}
            <Link to={`/lesson/${sectionId}/${question.stepId}`}>До уроку</Link>
          </li>
        ))}
      </ol>
      <Link className="button secondary" to="/revision">
        До повторення
      </Link>
    </>
  );
}
