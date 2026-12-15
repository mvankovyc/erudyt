import { CONTRACT_VERSION, TOPICS, type Issue, type Topic } from '../contract/schema';

/** Synthetic content for automated tests only. It is never shown as a real issue. */
export function testIssue(
  number: number,
  titles: Record<Topic, string>,
  questionsPerSection = 5,
): Issue {
  const key = `test-${number}`;
  return {
    contractVersion: CONTRACT_VERSION,
    id: key,
    number,
    publishedOn: '2026-12-05',
    title: `Тестовий випуск ${number}`,
    revision: 1,
    origin: 'imported',
    sections: TOPICS.map((topic) => {
      const id = `${key}-${topic}`;
      return {
        id,
        topic,
        title: titles[topic],
        minutes: 30,
        steps: [1, 2].map((n) => ({
          id: `${id}-s${n}`,
          heading: `Крок ${n}: ${titles[topic]}`,
          markdown: `Тестовий текст кроку ${n} про тему «${titles[topic]}».`,
          mediaIds: [],
          sourceIds: ['src1'],
        })),
        media: [],
        sources: [{ id: 'src1', title: 'Тестове джерело', url: 'https://example.org/' }],
        questions: Array.from({ length: questionsPerSection }, (_, index) => ({
          id: `${id}-q${index + 1}`,
          revision: 1,
          stepId: `${id}-s${(index % 2) + 1}`,
          prompt: `${titles[topic]}: тестове запитання ${index + 1}`,
          choices: [
            { id: 'a', text: 'Правильний варіант' },
            { id: 'b', text: 'Хибний варіант' },
            { id: 'c', text: 'Інший хибний варіант' },
          ],
          correctChoiceId: 'a',
          explanation: 'Тестове пояснення.',
          sourceIds: ['src1'],
        })),
      };
    }),
  };
}

export const issueOne = testIssue(1, {
  country: 'Швейцарія',
  fashion: 'Dior',
  art: 'Клод Моне',
  science: 'Квантова суперпозиція',
});
export const issueTwo = testIssue(2, {
  country: 'Сінгапур',
  fashion: 'Chanel',
  art: 'Густав Клімт',
  science: 'Когнітивні упередження',
});
