import type { Media, Question, Section, Source, Step, Topic } from '../contract/schema';
import photos from './photos.json';

type PhotoKey = keyof typeof photos;

/** Photo credits come from the saved Wikimedia record; only captions are written here. */
export function photo(key: PhotoKey, caption: string, alt: string): Omit<Media, 'id'> {
  const { url, creditUrl, creator, license } = photos[key];
  return {
    kind: 'image',
    url,
    creditUrl,
    license,
    ...(creator ? { creator } : {}),
    caption,
    alt,
    cacheable: true,
  };
}

interface StepInput {
  heading: string;
  text: string;
  sources: number[];
  photo?: Omit<Media, 'id'>;
}

interface QuestionInput {
  /** Number of the step that teaches the answer. */
  step: number;
  ask: string;
  /** The first choice is correct. Tests shuffle the order. */
  choices: string[];
  why: string;
  /** Present when the question shows the photo of its step. */
  withoutPhoto?: string;
}

export function section(
  issueId: string,
  topic: Topic,
  input: {
    title: string;
    originalTitle?: string;
    sources: Omit<Source, 'id'>[];
    steps: StepInput[];
    questions: QuestionInput[];
  },
): Section {
  const id = `${issueId}-${topic}`;
  const media: Media[] = input.steps.flatMap((step, index) =>
    step.photo ? [{ ...step.photo, id: `${id}-m${index + 1}` }] : [],
  );
  const steps: Step[] = input.steps.map((step, index) => ({
    id: `${id}-s${index + 1}`,
    heading: step.heading,
    markdown: step.text,
    mediaIds: step.photo ? [`${id}-m${index + 1}`] : [],
    sourceIds: step.sources.map((n) => `src${n}`),
  }));
  const questions: Question[] = input.questions.map((question, index) => ({
    id: `${id}-q${index + 1}`,
    revision: 1,
    stepId: `${id}-s${question.step}`,
    prompt: question.ask,
    choices: question.choices.map((text, n) => ({ id: `c${n + 1}`, text })),
    correctChoiceId: 'c1',
    explanation: question.why,
    sourceIds: input.steps[question.step - 1]!.sources.map((n) => `src${n}`),
    ...(question.withoutPhoto
      ? { mediaId: `${id}-m${question.step}`, nonVisualPrompt: question.withoutPhoto }
      : {}),
  }));
  return {
    id,
    topic,
    title: input.title,
    ...(input.originalTitle ? { originalTitle: input.originalTitle } : {}),
    minutes: 8,
    steps,
    media,
    sources: input.sources.map((source, index) => ({ ...source, id: `src${index + 1}` })),
    questions,
  };
}
