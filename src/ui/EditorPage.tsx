import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { TOPIC_LABELS, type Issue, type Media, type Topic } from '../contract/schema';
import { applyImport, planImport } from '../data/importIssue';
import { cacheMedia, savePhoto } from '../data/media';
import {
  checkDraft,
  describePath,
  draftWarnings,
  moveStep,
  moveStepToSection,
  otherTopics,
  splitStep,
} from '../import/draft';
import { nextId, type DraftContent } from '../import/parseMagazine';
import { NotFound } from './parts';
import { db, type Library } from './store';

type Change = (mutate: (issue: Issue) => void) => void;

export function EditorPage({ library }: { library: Library }) {
  const { draftId } = useParams();
  const draft = useLiveQuery(async () => (await db.drafts.get(draftId!)) ?? null, [draftId]);
  if (draft === undefined) return <p role="status">Завантаження…</p>;
  if (draft === null) return <NotFound />;
  return (
    <Editor
      key={draft.id}
      id={draft.id}
      initial={draft.content as DraftContent}
      library={library}
    />
  );
}

function Editor(props: { id: string; initial: DraftContent; library: Library }) {
  const { id, initial, library } = props;
  const navigate = useNavigate();
  const [content, setContent] = useState(initial);
  const [checked, setChecked] = useState(false);
  const [failure, setFailure] = useState('');
  const latest = useRef(initial);
  const { issue } = content;

  // Every change is saved at once, so closing the app never loses work.
  const update = (mutate: (draft: DraftContent) => void) => {
    const next = structuredClone(latest.current);
    mutate(next);
    latest.current = next;
    setContent(next);
    db.drafts.put({ id, content: next, updatedAt: Date.now() }).catch(() => {
      setFailure('Не вдалося зберегти чернетку. Можливо, бракує місця на пристрої.');
    });
  };
  const change: Change = (mutate) => update((draft) => mutate(draft.issue));

  const existing = library.issues.find(
    (item) => item.id === issue.id || item.id === `issue-${issue.number}`,
  );
  const result = checkDraft(content, existing);
  const plan = result.ok ? planImport(result.issue, library.issues) : undefined;
  const warnings = draftWarnings(issue);

  const publish = async () => {
    setChecked(true);
    setFailure('');
    if (!result.ok || !plan) return;
    try {
      await applyImport(db, result.issue);
      await db.drafts.delete(id);
      void cacheMedia(db, [result.issue]);
      navigate(`/issue/${result.issue.id}`);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'Не вдалося зберегти випуск');
    }
  };
  const focusField = (path: string) => {
    let target = document.getElementById(path);
    for (let parent = path; !target && parent.includes('.'); ) {
      parent = parent.slice(0, parent.lastIndexOf('.'));
      target = document.getElementById(parent);
    }
    for (let node = target?.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    if (target instanceof HTMLDetailsElement) target.open = true;
    (target instanceof HTMLDetailsElement ? target.querySelector('summary') : target)?.focus();
    target?.scrollIntoView({ block: 'center' });
  };

  return (
    <>
      <Link className="back" to="/import">
        ← Додати випуск
      </Link>
      <h1>Чернетка випуску</h1>
      <p className="muted">Зміни зберігаються автоматично.</p>
      <Field id="number" label="Номер випуску">
        <input
          id="number"
          type="number"
          inputMode="numeric"
          min={1}
          value={issue.number || ''}
          onChange={(event) => change((draft) => void (draft.number = Number(event.target.value)))}
        />
      </Field>
      <Field id="publishedOn" label="Дата публікації">
        <input
          id="publishedOn"
          type="date"
          value={issue.publishedOn}
          onChange={(event) => change((draft) => void (draft.publishedOn = event.target.value))}
        />
      </Field>
      <TextField
        id="title"
        label="Тема випуску"
        value={issue.title}
        onChange={(value) => change((draft) => void (draft.title = value))}
      />
      <Field id="coverMediaId" label="Обкладинка">
        <select
          id="coverMediaId"
          value={issue.coverMediaId ?? ''}
          onChange={(event) =>
            change((draft) => {
              if (event.target.value) draft.coverMediaId = event.target.value;
              else delete draft.coverMediaId;
            })
          }
        >
          <option value="">Без обкладинки</option>
          {issue.sections
            .flatMap((section) => section.media)
            .filter((media) => media.kind === 'image')
            .map((media) => (
              <option key={media.id} value={media.id}>
                {media.caption}
              </option>
            ))}
        </select>
      </Field>

      {issue.sections.map((section, index) => (
        <SectionEditor key={section.id} issue={issue} index={index} change={change} />
      ))}

      <h2>Нерозпізнаний текст</h2>
      <p className="muted">
        Перенесіть звідси потрібне до розділів. Після публікації цей текст буде видалено разом із
        чернеткою.
      </p>
      <TextField
        id="unparsed"
        label="Нерозпізнаний текст"
        rows={6}
        value={content.unparsed}
        onChange={(value) => update((draft) => void (draft.unparsed = value))}
      />

      {warnings.length > 0 && (
        <div className="notice">
          <strong>Варто перевірити</strong>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
      {checked && !result.ok && (
        <div role="alert" className="error">
          <h2>Потрібно виправити: {result.errors.length}</h2>
          <ul>
            {result.errors.map((error, index) => (
              <li key={index}>
                <button className="link" onClick={() => focusField(error.path)}>
                  {describePath(error.path, issue)}
                </button>
                : {error.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {plan?.kind === 'update' && (
        <p className="notice">
          Випуск {issue.number} буде оновлено. Змінених кроків: {plan.changedStepIds.length}. Поступ і
          результати збережуться.
        </p>
      )}
      {plan?.kind === 'conflict' && (
        <p role="alert" className="error">
          {plan.reason}
        </p>
      )}
      {failure && (
        <p role="alert" className="error">
          {failure}
        </p>
      )}
      <button className="button" disabled={plan?.kind === 'conflict'} onClick={() => void publish()}>
        Опублікувати випуск
      </button>
    </>
  );
}

function SectionEditor({ issue, index, change }: { issue: Issue; index: number; change: Change }) {
  const section = issue.sections[index]!;
  const base = `sections.${index}`;
  const label = TOPIC_LABELS[section.topic];
  return (
    <details id={base} className="editor">
      <summary>
        {`${label}: ${section.title || 'без назви'} · кроків ${section.steps.length}, запитань ${section.questions.length}`}
      </summary>
      <TextField
        id={`${base}.title`}
        label="Назва теми"
        value={section.title}
        onChange={(value) => change((draft) => void (draft.sections[index]!.title = value))}
      />
      <TextField
        id={`${base}.originalTitle`}
        label="Оригінальна назва"
        value={section.originalTitle ?? ''}
        onChange={(value) => change((draft) => void (draft.sections[index]!.originalTitle = value))}
      />

      <h2 id={`${base}.steps`} tabIndex={-1}>
        Кроки
      </h2>
      {section.steps.map((step, i) => (
        <StepEditor key={step.id} issue={issue} index={index} stepIndex={i} change={change} />
      ))}
      <button
        className="button secondary"
        onClick={() =>
          change((draft) => {
            const target = draft.sections[index]!;
            target.steps.push({
              id: nextId(`${target.id}-s`, target.steps),
              heading: '',
              markdown: '',
              mediaIds: [],
              sourceIds: [],
            });
          })
        }
      >
        Додати крок
      </button>

      <h2 id={`${base}.sources`} tabIndex={-1}>
        Джерела
      </h2>
      {section.sources.map((source, i) => (
        <div className="block" key={source.id}>
          <TextField
            id={`${base}.sources.${i}.title`}
            label={`Джерело ${i + 1}: назва`}
            value={source.title}
            onChange={(value) =>
              change((draft) => void (draft.sections[index]!.sources[i]!.title = value))
            }
          />
          <TextField
            id={`${base}.sources.${i}.url`}
            label={`Джерело ${i + 1}: посилання https://`}
            value={source.url}
            onChange={(value) =>
              change((draft) => void (draft.sections[index]!.sources[i]!.url = value.trim()))
            }
          />
          <button
            className="link"
            onClick={() =>
              change((draft) => {
                const target = draft.sections[index]!;
                target.sources.splice(i, 1);
                for (const item of [...target.steps, ...target.questions]) {
                  item.sourceIds = item.sourceIds.filter((id) => id !== source.id);
                }
              })
            }
          >
            Видалити джерело {i + 1}
          </button>
        </div>
      ))}
      <button
        className="button secondary"
        onClick={() =>
          change((draft) => {
            const { sources } = draft.sections[index]!;
            sources.push({ id: nextId('src', sources), title: '', url: '' });
          })
        }
      >
        Додати джерело
      </button>

      <h2 id={`${base}.questions`} tabIndex={-1}>
        Запитання
      </h2>
      {section.questions.map((question, i) => (
        <QuestionEditor key={question.id} issue={issue} index={index} q={i} change={change} />
      ))}
      <button
        className="button secondary"
        onClick={() =>
          change((draft) => {
            const target = draft.sections[index]!;
            target.questions.push({
              id: nextId(`${target.id}-q`, target.questions),
              revision: 1,
              stepId: '',
              prompt: '',
              choices: ['c1', 'c2', 'c3'].map((id) => ({ id, text: '' })),
              correctChoiceId: '',
              explanation: '',
              sourceIds: [],
            });
          })
        }
      >
        Додати запитання
      </button>
    </details>
  );
}

function StepEditor(props: { issue: Issue; index: number; stepIndex: number; change: Change }) {
  const { issue, index, stepIndex: i, change } = props;
  const section = issue.sections[index]!;
  const step = section.steps[i]!;
  const base = `sections.${index}.steps.${i}`;
  return (
    <details id={base} className="block">
      <summary>{`${i + 1}. ${step.heading || 'Без заголовка'}`}</summary>
      <TextField
        id={`${base}.heading`}
        label="Заголовок"
        value={step.heading}
        onChange={(value) =>
          change((draft) => void (draft.sections[index]!.steps[i]!.heading = value))
        }
      />
      <TextField
        id={`${base}.markdown`}
        label="Текст"
        rows={10}
        value={step.markdown}
        onChange={(value) =>
          change((draft) => void (draft.sections[index]!.steps[i]!.markdown = value))
        }
      />
      <button
        className="button secondary"
        onClick={() => {
          const area = document.getElementById(`${base}.markdown`) as HTMLTextAreaElement;
          change((draft) => splitStep(draft, index, i, area.selectionStart));
        }}
      >
        Розділити в місці курсора
      </button>
      <div className="actions">
        <button
          className="button secondary"
          disabled={i === 0}
          onClick={() => change((draft) => moveStep(draft, index, i, -1))}
        >
          ↑ Вище
        </button>
        <button
          className="button secondary"
          disabled={i === section.steps.length - 1}
          onClick={() => change((draft) => moveStep(draft, index, i, 1))}
        >
          ↓ Нижче
        </button>
      </div>
      <Field id={`${base}.move`} label="Перенести до розділу">
        <select
          id={`${base}.move`}
          value=""
          onChange={(event) =>
            change((draft) => moveStepToSection(draft, index, i, event.target.value as Topic))
          }
        >
          <option value="">Оберіть розділ</option>
          {otherTopics(section.topic).map((topic) => (
            <option key={topic} value={topic}>
              {TOPIC_LABELS[topic]}
            </option>
          ))}
        </select>
      </Field>
      {section.sources.length > 0 && (
        <fieldset>
          <legend className="small">Джерела кроку</legend>
          {section.sources.map((source) => (
            <label className="choice" key={source.id}>
              <input
                type="checkbox"
                checked={step.sourceIds.includes(source.id)}
                onChange={(event) =>
                  change((draft) => {
                    const target = draft.sections[index]!.steps[i]!;
                    target.sourceIds = target.sourceIds.filter((id) => id !== source.id);
                    if (event.target.checked) target.sourceIds.push(source.id);
                  })
                }
              />
              <span>{source.title || source.url || 'Без назви'}</span>
            </label>
          ))}
        </fieldset>
      )}
      {section.media.map((media, m) =>
        step.mediaIds.includes(media.id) ? (
          <MediaEditor key={media.id} media={media} index={index} m={m} change={change} />
        ) : null,
      )}
      <button
        className="button secondary"
        onClick={() =>
          change((draft) => {
            const target = draft.sections[index]!;
            const id = nextId(`${target.id}-m`, target.media);
            target.media.push({ id, kind: 'unresolved', caption: '', alt: '', cacheable: false });
            target.steps[i]!.mediaIds.push(id);
          })
        }
      >
        Додати зображення
      </button>
      <button
        className="link"
        onClick={() =>
          change((draft) => {
            const target = draft.sections[index]!;
            target.steps.splice(i, 1);
            for (const question of target.questions) {
              if (question.stepId === step.id) question.stepId = '';
            }
          })
        }
      >
        Видалити крок {i + 1}
      </button>
    </details>
  );
}

function MediaEditor(props: { media: Media; index: number; m: number; change: Change }) {
  const { media, index, m, change } = props;
  const [error, setError] = useState('');
  const base = `sections.${index}.media.${m}`;
  const edit = (mutate: (media: Media) => void) =>
    change((draft) => mutate(draft.sections[index]!.media[m]!));
  const setOptional = (key: 'creator' | 'creditUrl' | 'license', value: string) =>
    edit((item) => {
      if (value.trim()) item[key] = value;
      else delete item[key];
    });
  const attach = async (file?: File) => {
    if (!file) return;
    setError('');
    try {
      const localKey = await savePhoto(db, file);
      edit((item) => {
        item.kind = 'image';
        item.localKey = localKey;
        delete item.url;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося додати фото');
    }
  };
  return (
    <div className="block" id={base} tabIndex={-1}>
      {media.searchHint && <p className="muted">Підказка для пошуку: {media.searchHint}</p>}
      <p className="muted">
        {media.localKey ? '✓ Фото з телефона додано' : media.url ? '✓ Є посилання' : '○ Фото ще немає'}
      </p>
      <Field id={`${base}.file`} label="Фото з телефона">
        <input
          id={`${base}.file`}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => void attach(event.target.files?.[0])}
        />
      </Field>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <TextField
        id={`${base}.url`}
        label="Або посилання https://"
        value={media.url ?? ''}
        onChange={(value) =>
          edit((item) => {
            const url = value.trim();
            if (url) {
              item.url = url;
              delete item.localKey;
              if (item.kind === 'unresolved') item.kind = 'image';
            } else {
              delete item.url;
              item.kind = item.localKey ? 'image' : 'unresolved';
            }
          })
        }
      />
      {media.url && (
        <label className="choice">
          <input
            type="checkbox"
            checked={media.kind === 'link'}
            onChange={(event) =>
              edit((item) => void (item.kind = event.target.checked ? 'link' : 'image'))
            }
          />
          <span>Показувати лише посилання на оригінал</span>
        </label>
      )}
      <TextField
        id={`${base}.caption`}
        label="Підпис"
        value={media.caption}
        onChange={(value) => edit((item) => void (item.caption = value))}
      />
      <TextField
        id={`${base}.alt`}
        label="Опис для незрячих"
        value={media.alt}
        onChange={(value) => edit((item) => void (item.alt = value))}
      />
      <TextField
        id={`${base}.creator`}
        label="Автор"
        value={media.creator ?? ''}
        onChange={(value) => setOptional('creator', value)}
      />
      <TextField
        id={`${base}.creditUrl`}
        label="Посилання на джерело фото"
        value={media.creditUrl ?? ''}
        onChange={(value) => setOptional('creditUrl', value.trim())}
      />
      <TextField
        id={`${base}.license`}
        label="Умови використання"
        value={media.license ?? ''}
        onChange={(value) => setOptional('license', value)}
      />
      <button
        className="link"
        onClick={() =>
          change((draft) => {
            const target = draft.sections[index]!;
            target.media.splice(m, 1);
            if (draft.coverMediaId === media.id) delete draft.coverMediaId;
            for (const step of target.steps) {
              step.mediaIds = step.mediaIds.filter((id) => id !== media.id);
            }
            for (const question of target.questions) {
              if (question.mediaId === media.id) delete question.mediaId;
            }
          })
        }
      >
        Видалити зображення
      </button>
    </div>
  );
}

function QuestionEditor(props: { issue: Issue; index: number; q: number; change: Change }) {
  const { issue, index, q, change } = props;
  const section = issue.sections[index]!;
  const question = section.questions[q]!;
  const base = `sections.${index}.questions.${q}`;
  const edit = (mutate: (item: typeof question) => void) =>
    change((draft) => mutate(draft.sections[index]!.questions[q]!));
  const ready = question.stepId && question.correctChoiceId && question.explanation;
  return (
    <details id={base} className="block">
      <summary>{`${ready ? '✓' : '!'} ${q + 1}. ${question.prompt || 'Без тексту'}`}</summary>
      <TextField
        id={`${base}.prompt`}
        label="Текст запитання"
        rows={2}
        value={question.prompt}
        onChange={(value) => edit((item) => void (item.prompt = value))}
      />
      <Field id={`${base}.stepId`} label="Крок уроку">
        <select
          id={`${base}.stepId`}
          value={question.stepId}
          onChange={(event) => edit((item) => void (item.stepId = event.target.value))}
        >
          <option value="">Оберіть крок</option>
          {section.steps.map((step) => (
            <option key={step.id} value={step.id}>
              {step.heading}
            </option>
          ))}
        </select>
      </Field>
      <fieldset id={`${base}.correctChoiceId`} tabIndex={-1}>
        <legend className="small">Варіанти. Позначте правильний</legend>
        {question.choices.map((choice, c) => (
          <div className="choice" key={choice.id}>
            <input
              type="radio"
              name={base}
              aria-label={`Варіант ${c + 1} правильний`}
              checked={question.correctChoiceId === choice.id}
              onChange={() => edit((item) => void (item.correctChoiceId = choice.id))}
            />
            <input
              id={`${base}.choices.${c}.text`}
              aria-label={`Варіант ${c + 1}`}
              value={choice.text}
              onChange={(event) =>
                edit((item) => void (item.choices[c]!.text = event.target.value))
              }
            />
          </div>
        ))}
      </fieldset>
      <TextField
        id={`${base}.explanation`}
        label="Пояснення"
        rows={2}
        value={question.explanation}
        onChange={(value) => edit((item) => void (item.explanation = value))}
      />
      {question.mediaId && (
        <TextField
          id={`${base}.nonVisualPrompt`}
          label="Запитання без зображення"
          rows={2}
          value={question.nonVisualPrompt ?? ''}
          onChange={(value) => edit((item) => void (item.nonVisualPrompt = value))}
        />
      )}
      <button
        className="link"
        onClick={() => change((draft) => void draft.sections[index]!.questions.splice(q, 1))}
      >
        Видалити запитання {q + 1}
      </button>
    </details>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

function TextField(props: {
  id: string;
  label: string;
  value: string;
  rows?: number;
  onChange: (value: string) => void;
}) {
  const { id, label, value, rows, onChange } = props;
  return (
    <Field id={id} label={label}>
      {rows ? (
        <textarea id={id} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
    </Field>
  );
}
