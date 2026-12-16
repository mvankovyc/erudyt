import { TOPICS, type Topic } from '../src/contract/schema';
import { readControl, type Store } from './agents';
import { scienceFields } from './schedule';

export interface Subject {
  name: string;
  original?: string | undefined;
}
/** A topic is missing once its list has run out. The issue is then shorter. */
export type Plan = Partial<Record<Topic, Subject>>;

/** For reports and instructions. Lessons use the Ukrainian names. */
export const TOPIC_NAMES: Record<Topic, string> = {
  country: 'Country',
  fashion: 'Fashion house',
  art: 'Painter',
  science: 'Science',
};
export const englishName = ({ name, original }: Subject) => original ?? name;

const LISTS = ['country', 'fashion', 'art', 'quantum', 'psychology', 'neuroscience'] as const;
type ListName = (typeof LISTS)[number];
export type TopicLists = Record<ListName, Subject[]>;

/** One topic per line: «- Назва (Original name)». Everything else is a comment. */
export function parseList(text: string): Subject[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^[-*]\s+([^()]+?)\s*(?:\((.+)\))?\s*$/.exec(line);
    return match ? [{ name: match[1]!, original: match[2] }] : [];
  });
}

export async function readLists(store: Store): Promise<TopicLists> {
  const entries = await Promise.all(
    LISTS.map(async (name) => {
      const list = parseList(await readControl(store, `topics/${name}.md`));
      return [name, list] as const;
    }),
  );
  return Object.fromEntries(entries) as TopicLists;
}

const normalise = (text: string) =>
  text.toLocaleLowerCase('uk').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** «Клод Моне (Claude Monet)» counts as both names. */
const namesIn = (title: string) =>
  title
    .replace(/^(країна|модний дім|художник|художниця|наука)\s*[:—–-]\s*/i, '')
    .split(/[()]/)
    .map(normalise)
    .filter(Boolean);

/** Takes the highest topic of each list that has not been used yet. No model is involved. */
export function choosePlan(lists: TopicLists, past: readonly string[], issueNumber: number): Plan {
  const used = new Set(past.flatMap(namesIn));
  const first = (...names: ListName[]): Subject | undefined =>
    names
      .flatMap((name) => lists[name])
      .find(
        ({ name, original }) =>
          !used.has(normalise(name)) && !used.has(normalise(original ?? name)),
      );
  const found = {
    country: first('country'),
    fashion: first('fashion'),
    art: first('art'),
    // If this week's field has run out, the next one takes its turn.
    science: first(...scienceFields(issueNumber)),
  };
  const plan: Plan = {};
  for (const topic of TOPICS) if (found[topic]) plan[topic] = found[topic];
  if (Object.keys(plan).length === 0) throw new Error('The topic lists have nothing new left');
  return plan;
}

export const namesOf = (plan: Plan): string[] =>
  TOPICS.flatMap((topic) => plan[topic]?.name ?? []);

/** A preview of the coming issues, so that the order can be changed in time. */
export function upcoming(lists: TopicLists, past: readonly string[], next: number, count = 10) {
  const used = [...past];
  const lines: string[] = [];
  for (let number = next; number < next + count; number += 1) {
    let plan: Plan;
    try {
      plan = choosePlan(lists, used, number);
    } catch (cause) {
      lines.push(`- **Issue ${number}:** ${(cause as Error).message}`);
      break;
    }
    used.push(...namesOf(plan));
    const names = TOPICS.flatMap((topic) => (plan[topic] ? englishName(plan[topic]) : []));
    lines.push(`- **Issue ${number}:** ${names.join(' · ')}`);
  }
  return `# Coming issues

This file is created automatically. To change the order, move lines in the files of the \`topics\` folder.

${lines.join('\n')}
`;
}
