import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { isUnlocked, TOPIC_LABELS, type Issue, type Section, type Topic } from '../contract/schema';
import { isSectionOpen, isStepOpen } from '../data/progress';
import { scoreOf } from '../quiz/attempt';
import { issueLabel, NotFound, useStartTest } from './parts';
import { isComplete, type Library } from './store';

const TOPIC_ICONS: Record<Topic, string> = {
  country: '🌍',
  fashion: '👗',
  art: '🎨',
  science: '🔬',
};

/** Distance of each stop from the middle, in percent of the trail width. */
const BENDS = [0, 14, 20, 14, 0, -14, -20, -14];
const bend = (index: number) => BENDS[index % BENDS.length]!;
const shift = (index: number) => ({ '--bend': `${bend(index)}%` }) as React.CSSProperties;

/** A curve from the centre of one stop to the next. The last one returns to the main path. */
function Connector({ index, last = false }: { index: number; last?: boolean }) {
  const from = 50 + bend(index);
  const to = last ? 50 : 50 + bend(index + 1);
  return (
    <svg className="connector" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={`M${from} 0C${from} 50 ${to} 50 ${to} 100`} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The main path with one section in view. Lessons and topic cards lead here. */
export function TrailPage({ library }: { library: Library }) {
  const { sectionId } = useParams();
  const issue = library.issues.find((item) =>
    item.sections.some((section) => section.id === sectionId),
  );
  useEffect(() => {
    // Waits for the general scroll to the top that follows every change of page.
    const frame = requestAnimationFrame(() => {
      const section = document.getElementById(`path-${sectionId}`);
      const target = section?.querySelector('[aria-current="step"]') ?? section;
      target?.scrollIntoView({ block: target === section ? 'start' : 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [sectionId]);
  if (!issue || !isUnlocked(issue, new Date())) return <NotFound />;
  return (
    <>
      <Link className="back" to={`/issue/${issue.id}`}>
        ← {issueLabel(issue)}
      </Link>
      <h1>Стежка випуску</h1>
      <h2>{issue.title}</h2>
      <MainPath library={library} issue={issue} focusId={sectionId} />
    </>
  );
}

/** One path through the issue. Each section is a subpath that the previous one opens. */
export function MainPath(props: { library: Library; issue: Issue; focusId?: string | undefined }) {
  const { library, issue, focusId } = props;
  const unfinished = issue.sections.filter(
    (section) =>
      isSectionOpen(library.progress, issue, section.id) && !isComplete(library, section.id),
  );
  const current = unfinished.find((section) => section.id === focusId) ?? unfinished[0];
  const finished = issue.sections.every((section) => isComplete(library, section.id));
  return (
    <>
      {!finished && (
        <p className="muted">
          Позначте крок прочитаним, щоб відкрити наступний. Завершений розділ відкриває наступний.
        </p>
      )}
      <ol className="main-path">
        {issue.sections.map((section, index) => {
          const complete = isComplete(library, section.id);
          const open = isSectionOpen(library.progress, issue, section.id);
          const state = complete ? '✓ завершено' : open ? 'відкрито' : '🔒 закрито';
          const banner = (
            <>
              <span className="banner-icon" aria-hidden="true">
                {TOPIC_ICONS[section.topic]}
              </span>
              <span className="banner-text">
                <span>
                  {index + 1}. {TOPIC_LABELS[section.topic]} · {state}
                </span>
                <h3>{section.title}</h3>
                {!open && <span>Спершу завершіть «{issue.sections[index - 1]!.title}»</span>}
              </span>
            </>
          );
          return (
            <li
              key={section.id}
              id={`path-${section.id}`}
              className={`topic-${section.topic}${complete ? ' passed' : ''}`}
            >
              {open ? (
                <details open={section.id === current?.id || section.id === focusId}>
                  <summary className="banner">{banner}</summary>
                  <Subpath
                    library={library}
                    section={section}
                    issueId={issue.id}
                    isCurrent={section.id === current?.id}
                  />
                </details>
              ) : (
                <div className="banner closed">{banner}</div>
              )}
            </li>
          );
        })}
        <li className="path-end">
          <span className={finished ? 'stop finish reached' : 'stop finish'} aria-hidden="true">
            {finished ? '🏆' : '🔒'}
          </span>
          <span className="stop-label">
            {finished ? 'Випуск пройдено' : 'Кінець стежки'}
            {!finished && <small>Завершіть усі чотири розділи</small>}
          </span>
        </li>
      </ol>
    </>
  );
}

function Subpath(props: {
  library: Library;
  section: Section;
  issueId: string;
  isCurrent: boolean;
}) {
  const { library, section, issueId, isCurrent } = props;
  const progress = library.progress.get(section.id);
  const current = isCurrent
    ? section.steps.findIndex(
        (step, index) =>
          isStepOpen(progress, section, index) && !progress?.completedStepIds.includes(step.id),
      )
    : -1;
  return (
    <ol className="trail" aria-label={`Кроки розділу «${section.title}»`}>
      {section.steps.map((step, index) => {
        const done = progress?.completedStepIds.includes(step.id) ?? false;
        const open = isStepOpen(progress, section, index);
        const reread = progress?.rereadStepIds.includes(step.id) ?? false;
        const state = reread ? 'оновлено' : done ? 'прочитано' : open ? 'відкрито' : 'закрито';
        const stop = (
          <>
            <span className="stop" aria-hidden="true">
              {reread ? '↻' : done ? '✓' : open ? index + 1 : '🔒'}
            </span>
            <span className="stop-label">
              {step.heading}
              <small>{state}</small>
            </span>
          </>
        );
        return (
          <li
            key={step.id}
            className={done ? 'done' : open ? 'open' : 'locked'}
            style={shift(index)}
            {...(index === current ? { 'aria-current': 'step' as const } : {})}
          >
            <Connector index={index} />
            {open ? <Link to={`/lesson/${section.id}/${step.id}`}>{stop}</Link> : <div>{stop}</div>}
          </li>
        );
      })}
      <TestStop library={library} section={section} issueId={issueId} />
    </ol>
  );
}

/** The short test closes a subpath. Its score never blocks the next section. */
function TestStop(props: { library: Library; section: Section; issueId: string }) {
  const { library, section, issueId } = props;
  const { start, busy, error } = useStartTest(library, 'section', issueId, section.id);
  const complete = isComplete(library, section.id);
  const result = library.attempts.find(
    (attempt) =>
      attempt.mode === 'section' &&
      attempt.finishedAt !== undefined &&
      attempt.questions[0]?.sectionId === section.id,
  );
  const score = result && scoreOf(result);
  const stop = (
    <>
      <span className="stop finish" aria-hidden="true">
        {complete ? '★' : '🔒'}
      </span>
      <span className="stop-label">
        Короткий тест розділу
        <small>
          {score
            ? `${score.correct} з ${score.total} · ${score.percent}%`
            : complete
              ? 'відкрито'
              : 'закрито'}
        </small>
      </span>
    </>
  );
  return (
    <li
      className={result ? 'done' : complete ? 'open' : 'locked'}
      style={shift(section.steps.length)}
    >
      <Connector index={section.steps.length} last />
      {complete ? (
        <button disabled={busy} onClick={() => void start()}>
          {stop}
        </button>
      ) : (
        <div>{stop}</div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </li>
  );
}
