import { issueSchema, TOPIC_LABELS, TOPICS, type Issue, type Topic } from '../contract/schema';
import type { FieldError, ParseResult } from '../data/importIssue';
import { nextId, withFinalIds, type DraftContent } from './parseMagazine';

/** Validates an edited issue exactly as an imported file would be validated. */
export function checkDraft(content: DraftContent, existing?: Issue): ParseResult {
  const issue = bumpQuestionRevisions(withFinalIds(content.issue), existing);
  const result = issueSchema.safeParse(issue);
  if (result.success) return { ok: true, issue: result.data };
  // One message per field: an empty choice would otherwise also fail as a bad ID.
  const errors = new Map<string, FieldError>();
  for (const item of result.error.issues) {
    const path = item.path.join('.');
    if (errors.has(path)) continue;
    const empty = item.path.reduce<unknown>(
      (value, key) => (value as Record<PropertyKey, unknown> | undefined)?.[key],
      issue,
    ) === '';
    const choose = empty && /\.(stepId|correctChoiceId)$/.test(path);
    errors.set(path, { path, message: choose ? 'Оберіть зі списку' : item.message });
  }
  return { ok: false, errors: [...errors.values()] };
}

/** A changed question gets a new revision, so old results stay tied to the old text. */
function bumpQuestionRevisions(issue: Issue, existing?: Issue): Issue {
  const before = new Map(
    existing?.sections.flatMap((section) => section.questions.map((q) => [q.id, q] as const)),
  );
  return {
    ...issue,
    sections: issue.sections.map((section) => ({
      ...section,
      questions: section.questions.map((question) => {
        const old = before.get(question.id);
        if (!old) return question;
        const same =
          JSON.stringify({ ...old, revision: 0 }) === JSON.stringify({ ...question, revision: 0 });
        return { ...question, revision: same ? old.revision : old.revision + 1 };
      }),
    })),
  };
}

const FIELD_NAMES: Record<string, string> = {
  number: 'номер', publishedOn: 'дата', title: 'назва', steps: 'крок', media: 'зображення',
  sources: 'джерело', questions: 'запитання', choices: 'варіант', heading: 'заголовок',
  markdown: 'текст', url: 'посилання', caption: 'підпис', alt: 'опис', creditUrl: 'посилання на автора',
  prompt: 'текст запитання', stepId: 'крок уроку', correctChoiceId: 'правильна відповідь',
  explanation: 'пояснення', nonVisualPrompt: 'запитання без зображення', minutes: 'хвилини',
  mediaId: 'зображення', text: 'текст',
};

/** Turns «sections.1.questions.0.stepId» into words that match the editor. */
export function describePath(path: string, issue: Issue): string {
  const parts = path.split('.');
  const words: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part === 'sections') {
      const section = issue.sections[Number(parts[i + 1])];
      if (section) words.push(TOPIC_LABELS[section.topic]);
      i += 1;
    } else if (/^\d+$/.test(part)) words[words.length - 1] += ` ${Number(part) + 1}`;
    else words.push(FIELD_NAMES[part] ?? part);
  }
  return words.join(' → ');
}

/** Missing visuals do not block publication, but the learner should know. */
export function draftWarnings(issue: Issue): string[] {
  return issue.sections.flatMap((section) => {
    const label = TOPIC_LABELS[section.topic];
    const warnings: string[] = [];
    if (!section.media.some((media) => media.kind !== 'unresolved')) warnings.push(`${label}: немає зображень`);
    const unresolved = section.media.filter((media) => media.kind === 'unresolved').length;
    if (unresolved > 0) warnings.push(`${label}: не додано фото: ${unresolved}`);
    const unsourced = section.steps.filter((step) => step.markdown.includes('[потрібне джерело]')).length;
    if (unsourced > 0) warnings.push(`${label}: кроків із позначкою «потрібне джерело»: ${unsourced}`);
    return warnings;
  });
}

/** Splits a step at the cursor. The new part keeps the same sources. */
export function splitStep(issue: Issue, sectionIndex: number, stepIndex: number, offset: number) {
  const section = issue.sections[sectionIndex]!;
  const step = section.steps[stepIndex]!;
  const rest = step.markdown.slice(offset).trim();
  if (!rest || !step.markdown.slice(0, offset).trim()) return;
  step.markdown = step.markdown.slice(0, offset).trim();
  section.steps.splice(stepIndex + 1, 0, {
    id: nextId(`${section.id}-s`, section.steps),
    heading: `${step.heading} (продовження)`,
    markdown: rest,
    mediaIds: [],
    sourceIds: [...step.sourceIds],
  });
}

export function moveStep(issue: Issue, sectionIndex: number, stepIndex: number, by: -1 | 1) {
  const { steps } = issue.sections[sectionIndex]!;
  const target = steps[stepIndex + by];
  if (!target) return;
  steps[stepIndex + by] = steps[stepIndex]!;
  steps[stepIndex] = target;
}

/** Moves a step with its own images, sources and questions to another section. */
export function moveStepToSection(issue: Issue, from: number, stepIndex: number, topic: Topic) {
  const source = issue.sections[from]!;
  const target = issue.sections.find((section) => section.topic === topic)!;
  if (source === target) return;
  const [step] = source.steps.splice(stepIndex, 1);
  if (!step) return;
  const stepId = nextId(`${target.id}-s`, target.steps);

  const copySources = (ids: string[]) =>
    ids.flatMap((id) => {
      const original = source.sources.find((item) => item.id === id);
      if (!original) return [];
      let copy = target.sources.find((item) => item.url === original.url);
      if (!copy) {
        copy = { ...original, id: nextId('src', target.sources) };
        target.sources.push(copy);
      }
      return [copy.id];
    });
  const movedMedia = new Map<string, string>();
  const copyMedia = (id: string) => {
    const done = movedMedia.get(id);
    if (done) return done;
    const original = source.media.find((item) => item.id === id);
    if (!original) return undefined;
    const copy = { ...original, id: nextId(`${target.id}-m`, target.media) };
    target.media.push(copy);
    movedMedia.set(id, copy.id);
    return copy.id;
  };

  target.steps.push({
    ...step,
    id: stepId,
    mediaIds: step.mediaIds.flatMap((id) => copyMedia(id) ?? []),
    sourceIds: copySources(step.sourceIds),
  });
  for (const question of source.questions.filter((item) => item.stepId === step.id)) {
    const { mediaId, ...rest } = question;
    const copied = mediaId ? copyMedia(mediaId) : undefined;
    target.questions.push({
      ...rest,
      id: nextId(`${target.id}-q`, target.questions),
      stepId,
      sourceIds: copySources(question.sourceIds),
      ...(copied ? { mediaId: copied } : {}),
    });
  }
  source.questions = source.questions.filter((item) => item.stepId !== step.id);
  const used = new Set([
    ...source.steps.flatMap((item) => item.mediaIds),
    ...source.questions.flatMap((item) => item.mediaId ?? []),
  ]);
  source.media = source.media.filter((item) => !movedMedia.has(item.id) || used.has(item.id));
}

export const otherTopics = (topic: Topic) => TOPICS.filter((item) => item !== topic);
export type { FieldError };
