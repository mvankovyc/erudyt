import type { ContentIndex } from '../src/contract/content';
import { TOPIC_LABELS, type Issue, type Question } from '../src/contract/schema';

const LETTERS = ['А', 'Б', 'В', 'Г', 'Ґ', 'Д'];
const label = (text: string) => text.replace(/[[\]\n]/g, ' ');

/** The key is stored first, so the printed order is turned by the question ID. */
function printed({ id, choices }: Question) {
  const turn = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % choices.length;
  return [...choices.slice(turn), ...choices.slice(0, turn)];
}

const ask = (question: Question, n: number) =>
  `${n}. ${question.prompt}\n${printed(question)
    .map((choice, i) => `   - ${LETTERS[i]}. ${choice.text}`)
    .join('\n')}`;

function answer(question: Question, n: number) {
  const choices = printed(question);
  const position = choices.findIndex((choice) => choice.id === question.correctChoiceId);
  return `${n}. **${LETTERS[position]}. ${choices[position]!.text}** ${question.explanation}`;
}

/** One question from each of the latest earlier issues, from a different section each time. */
export const pickReview = (earlier: readonly Issue[]): Question[] =>
  earlier
    .slice(-4)
    .flatMap((issue, index) => issue.sections[index % issue.sections.length]?.questions[0] ?? []);

/** The whole issue as one readable page. All answers are at the end. */
export function magazine(issue: Issue, review: readonly Question[]): string {
  const all = [...issue.sections.flatMap((section) => section.questions), ...review];
  const list = (questions: readonly Question[], show: (question: Question, n: number) => string) =>
    questions.map((question) => show(question, all.indexOf(question) + 1)).join('\n');
  const sections = issue.sections.map((section) => {
    const steps = section.steps.map((step) => {
      const pictures = section.media
        .filter((media) => step.mediaIds.includes(media.id) && media.url)
        .map((media) => {
          if (media.kind === 'link') return `*${media.caption}* ([оригінал](<${media.url}>))`;
          const credit = [media.creator, media.license].filter(Boolean).join(', ');
          const source = media.creditUrl ? ` ([джерело](${media.creditUrl}))` : '';
          return `![${label(media.alt)}](${media.url})\n\n*${media.caption} ${credit}*${source}`;
        });
      return [`### ${step.heading}`, ...pictures, step.markdown].join('\n\n');
    });
    return [
      `## ${TOPIC_LABELS[section.topic]}: ${section.title}`,
      `Приблизно ${section.minutes} хв`,
      ...steps,
      '### Перевірте себе',
      list(section.questions, ask),
      '### Джерела розділу',
      section.sources.map((source) => `- [${label(source.title)}](<${source.url}>)`).join('\n'),
    ].join('\n\n');
  });
  return `${[
    `# ${issue.title}`,
    `Випуск ${issue.number}, ${issue.publishedOn}`,
    ...sections,
    ...(review.length > 0 ? ['## Повторення', list(review, ask)] : []),
    '## Відповіді та пояснення',
    list(all, answer),
  ].join('\n\n')}\n`;
}

/** The list of everything that has been published, newest first. */
export const catalogue = (index: ContentIndex): string => `# Усі випуски

Цей файл створюється автоматично. Опубліковані випуски генератор ніколи не видаляє.

${[...index.issues]
  .reverse()
  .map(
    (item) =>
      `- [${item.trial ? 'Пробний випуск' : 'Випуск'} ${item.number}: ${item.topics.join(' · ')}](${item.id}.md)`,
  )
  .join('\n')}
`;
