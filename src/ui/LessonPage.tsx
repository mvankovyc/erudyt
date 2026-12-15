import { useEffect } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { isUnlocked, TOPIC_LABELS } from '../contract/schema';
import { completeSection, completeStep, isSectionOpen, isStepOpen, openStep } from '../data/progress';
import { Figure } from './Figure';
import { NotFound, SafeMarkdown, StartButton } from './parts';
import { db, isComplete, readToday, type Library } from './store';

function findSection(library: Library, sectionId?: string) {
  for (const issue of library.issues) {
    const section = issue.sections.find((item) => item.id === sectionId);
    if (section && isUnlocked(issue, new Date())) return { issue, section };
  }
  return undefined;
}

export function LessonPage({ library }: { library: Library }) {
  const { sectionId, stepId } = useParams();
  const navigate = useNavigate();
  const found = findSection(library, sectionId);
  const index = found?.section.steps.findIndex((item) => item.id === stepId) ?? -1;
  const open =
    found !== undefined &&
    isSectionOpen(library.progress, found.issue, found.section.id) &&
    isStepOpen(library.progress.get(found.section.id), found.section, index);

  // Only a change of step moves the saved place, not every library refresh.
  useEffect(() => {
    if (found && open) void openStep(db, found.issue.id, found.section, stepId!);
  }, [sectionId, stepId, open]);

  if (!found || index < 0) return <NotFound />;
  if (!open) return <Navigate to={`/section/${found.section.id}`} replace />;
  const { issue, section } = found;
  const step = section.steps[index]!;
  const next = section.steps[index + 1];
  const previous = section.steps[index - 1];

  const finish = async () => {
    if (next) {
      await completeStep(db, issue.id, section, step.id);
      // Back to the trail, where the next stop has just opened.
      navigate(`/section/${section.id}`);
    } else {
      await completeSection(db, issue.id, section);
      navigate(`/done/${section.id}`);
    }
  };

  return (
    <article className={`topic-${section.topic}`}>
      <Link className="back" to={`/section/${section.id}`}>
        ← До стежки
      </Link>
      <p className="eyebrow">
        {TOPIC_LABELS[section.topic]} · {section.title}
      </p>
      <progress max={section.steps.length} value={index + 1} aria-label="Поступ у розділі" />
      <p className="muted">
        Крок {index + 1} з {section.steps.length}
      </p>
      <h1>{step.heading}</h1>
      {section.media
        .filter((item) => step.mediaIds.includes(item.id))
        .map((item) => (
          <Figure key={item.id} media={item} />
        ))}
      <div className="prose">
        <SafeMarkdown>{step.markdown}</SafeMarkdown>
      </div>
      {step.sourceIds.length > 0 && (
        <p className="citations">
          Джерела кроку:
          {step.sourceIds.map((id) => {
            const position = section.sources.findIndex((source) => source.id === id);
            const source = section.sources[position]!;
            return (
              <a
                key={id}
                href={source.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Джерело ${position + 1}: ${source.title}`}
              >
                [{position + 1}]
              </a>
            );
          })}
        </p>
      )}
      <details>
        <summary>Джерела та додаткові матеріали</summary>
        <ol>
          {section.sources.map((source) => (
            <li key={source.id}>
              <a href={source.url} target="_blank" rel="noreferrer">
                {source.title}
              </a>
              {source.publisher && ` · ${source.publisher}`}
            </li>
          ))}
        </ol>
      </details>
      <div className="actions">
        {previous && (
          <Link className="button secondary" to={`/lesson/${section.id}/${previous.id}`}>
            Назад
          </Link>
        )}
        <button className="button" onClick={() => void finish()}>
          {next ? '✓ Прочитано' : 'Завершити розділ'}
        </button>
      </div>
    </article>
  );
}

export function SectionDonePage({ library }: { library: Library }) {
  const { sectionId } = useParams();
  const found = findSection(library, sectionId);
  if (!found || !isComplete(library, found.section.id)) return <NotFound />;
  const common = { library, issueId: found.issue.id };
  const { sections } = found.issue;
  const next = sections[sections.indexOf(found.section) + 1];
  return (
    <div className={`topic-${found.section.topic}`}>
      <p className="eyebrow">✓ Розділ завершено</p>
      <h1>{found.section.title}</h1>
      <p>Закріпіть прочитане коротким тестом. Решту можна пройти наприкінці дня.</p>
      <StartButton {...common} mode="section" sectionId={found.section.id} />
      <StartButton {...common} mode="day" disabled={readToday(library).size === 0} secondary />
      {next && !isComplete(library, next.id) ? (
        <Link className="button secondary" to={`/section/${next.id}`}>
          Наступний розділ: {next.title}
        </Link>
      ) : (
        <Link className="button secondary" to={`/issue/${found.issue.id}`}>
          До стежки випуску
        </Link>
      )}
    </div>
  );
}
