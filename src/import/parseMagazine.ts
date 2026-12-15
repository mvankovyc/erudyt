import {
  CONTRACT_VERSION,
  isSafeHttpsUrl,
  TOPICS,
  type Issue,
  type Question,
  type Section,
  type Step,
  type Topic,
} from '../contract/schema';

/**
 * An issue being edited. It has the shape of the contract but may still hold
 * empty or wrong values; issueSchema decides whether it can be published.
 */
export interface DraftContent {
  issue: Issue;
  /** Text that could not be placed. It is never dropped silently. */
  unparsed: string;
}

export const MISSING_SOURCE = '[потрібне джерело]';

const TOPIC_WORDS: Record<Topic, RegExp> = {
  country: /^(країна|країни)(?!\p{L})/iu,
  fashion: /^(модний дім|мода|дім моди)(?!\p{L})/iu,
  art: /^(художник|художниця|мистецтво|митець)(?!\p{L})/iu,
  science: /^(наука|квантова фізика|психологія|нейронаука|нейробіологія)(?!\p{L})/iu,
};
const RECAP = /^(підсумков|загальн|фінальн|тест за випуском)/iu;
const QUIZ =
  /^(міні-?\s?)?(тест|вікторина|квіз|запитання|питання|перевірте себе|перевір себе)(?!\p{L})/iu;
const ANSWERS = /^(відповіді|ключ|правильні відповіді)(?!\p{L})/iu;
const SOURCES = /^(джерела|додаткові матеріали|посилання|що почитати)(?!\p{L})/iu;
const MONTHS = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];

export function emptyDraft(prefix: string): DraftContent {
  return {
    unparsed: '',
    issue: {
      contractVersion: CONTRACT_VERSION,
      id: prefix,
      number: 0,
      publishedOn: '',
      title: '',
      revision: 1,
      origin: 'imported',
      sections: TOPICS.map((topic) => ({
        id: `${prefix}-${topic}`,
        topic,
        title: '',
        minutes: 30,
        steps: [],
        media: [],
        sources: [],
        questions: [],
      })),
    },
  };
}

/** Replaces the temporary draft prefix in every ID with the final issue number. */
export function withFinalIds(issue: Issue): Issue {
  if (!issue.id.startsWith('draft-')) return issue;
  const final = `issue-${issue.number}`;
  const rename = (id: string) =>
    id === issue.id || id.startsWith(`${issue.id}-`) ? final + id.slice(issue.id.length) : id;
  return {
    ...issue,
    id: final,
    ...(issue.coverMediaId ? { coverMediaId: rename(issue.coverMediaId) } : {}),
    sections: issue.sections.map((section) => ({
      ...section,
      id: rename(section.id),
      steps: section.steps.map((step) => ({
        ...step,
        id: rename(step.id),
        mediaIds: step.mediaIds.map(rename),
      })),
      media: section.media.map((media) => ({ ...media, id: rename(media.id) })),
      questions: section.questions.map((question) => ({
        ...question,
        id: rename(question.id),
        stepId: rename(question.stepId),
        ...(question.mediaId ? { mediaId: rename(question.mediaId) } : {}),
      })),
    })),
  };
}

/** The next free ID, so that deleting an item never makes two share one. */
export function nextId(prefix: string, items: readonly { id: string }[]): string {
  const used = new Set(items.map((item) => item.id));
  let n = items.length + 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

function findDate(text: string): string | undefined {
  const pad = (value: string | number) => String(value).padStart(2, '0');
  const numeric = /(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/.exec(text);
  if (numeric) return `${numeric[3]}-${pad(numeric[2]!)}-${pad(numeric[1]!)}`;
  const words = new RegExp(`(\\d{1,2})\\s+(${MONTHS.join('|')})\\s+(\\d{4})`, 'iu').exec(text);
  if (!words) return undefined;
  const month = MONTHS.indexOf(words[2]!.toLocaleLowerCase('uk')) + 1;
  return `${words[3]}-${pad(month)}-${pad(words[1]!)}`;
}

/** A question plus the letters printed in the text, needed to match the key. */
interface ParsedQuestion {
  number: number;
  labels: string[];
  question: Question;
}

const headingOf = (line: string) => {
  const match = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) ?? /^\s*()\*\*([^*]+)\*\*:?\s*$/.exec(line);
  if (!match) return undefined;
  const text = match[2]!
    .replace(/\*\*/g, '')
    .replace(/^[^\p{L}\d]+/u, '')
    .replace(/^(розділ\s+)?\d+[.):]\s*/iu, '')
    .trim();
  return { level: match[1]!.length || 6, text };
};

export function parseMagazine(source: string, prefix: string): DraftContent {
  const draft = emptyDraft(prefix);
  const { issue } = draft;
  const unparsed: string[] = [];
  const seen = new Set<Topic>();
  const groups = new Map<Section | undefined, ParsedQuestion[]>();
  let section: Section | undefined;
  let step: Step | undefined;
  let mode: 'text' | 'quiz' | 'answers' | 'sources' = 'text';
  let recap = false;
  let last: ParsedQuestion | undefined;

  const group = () => {
    const key = recap ? undefined : section;
    if (!groups.has(key)) groups.set(key, []);
    return groups.get(key)!;
  };
  const addStep = (heading: string) => {
    step = {
      id: nextId(`${section!.id}-s`, section!.steps),
      heading,
      markdown: '',
      mediaIds: [],
      sourceIds: [],
    };
    section!.steps.push(step);
  };
  const addSource = (title: string, url: string) => {
    if (!section || !isSafeHttpsUrl(url)) return;
    let found = section.sources.find((item) => item.url === url);
    if (!found) {
      found = { id: nextId('src', section.sources), title: title || url, url };
      section.sources.push(found);
    }
    if (mode === 'text' && step && !step.sourceIds.includes(found.id)) step.sourceIds.push(found.id);
  };
  const addMedia = (hint: string, url?: string) => {
    if (!section) return void unparsed.push(`Зображення: ${hint}`);
    if (!step) addStep(section.title || 'Вступ');
    const id = nextId(`${section.id}-m`, section.media);
    const usable = url !== undefined && isSafeHttpsUrl(url);
    section.media.push({
      id,
      kind: usable ? 'image' : 'unresolved',
      ...(usable ? { url } : {}),
      caption: hint,
      alt: hint,
      searchHint: hint,
      cacheable: false,
    });
    step!.mediaIds.push(id);
  };
  const setAnswer = (target: ParsedQuestion, letter: string) => {
    // Matched only against the printed letters: «B» and «В» are never guessed.
    const index = target.labels.indexOf(letter.toLocaleUpperCase('uk'));
    const choice = target.question.choices[index];
    if (choice) target.question.correctChoiceId = choice.id;
  };

  /** Removes tags and opaque tokens, keeping what they refer to as hints. */
  const clean = (line: string) =>
    line
      .replace(/<AsyncImage\b[^>]*?query=(["“])(.*?)["”][^>]*>/giu, (_all, _quote, hint: string) => {
        addMedia(hint.trim() || 'Зображення без опису');
        return '';
      })
      .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_all, alt: string, url: string) => {
        addMedia(alt.trim() || 'Зображення без опису', url);
        return '';
      })
      .replace(/<\/?[a-z][^>]*>/giu, '')
      .replace(/【[^】]*】|[^]*|:contentReference\[[^\]]*\](\{[^}]*\})?/gu, ` ${MISSING_SOURCE}`)
      .replace(/(?<!!)\[([^\]]+)\]\((\S+?)\)/g, (all, title: string, url: string) => {
        addSource(title, url);
        return isSafeHttpsUrl(url) ? all : title;
      })
      .trimEnd();

  for (const rawLine of source.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = headingOf(rawLine);
    if (heading) {
      const { text, level } = heading;
      const topic = TOPICS.find((item) => TOPIC_WORDS[item].test(text));
      if (RECAP.test(text) || QUIZ.test(text)) {
        mode = 'quiz';
        recap = RECAP.test(text) || (seen.size === TOPICS.length && level <= 2);
        last = undefined;
      } else if (ANSWERS.test(text)) {
        mode = 'answers';
      } else if (SOURCES.test(text)) {
        mode = 'sources';
      } else if (topic && mode !== 'text' && seen.has(topic)) {
        // A subject heading inside a shared quiz or key identifies its section.
        section = issue.sections.find((item) => item.topic === topic);
        recap = false;
        last = undefined;
      } else if (topic && !seen.has(topic)) {
        seen.add(topic);
        section = issue.sections.find((item) => item.topic === topic)!;
        section.title = text.replace(TOPIC_WORDS[topic], '').replace(/^[\s:—–.-]+/u, '') || text;
        step = undefined;
        mode = 'text';
        recap = false;
      } else if (section) {
        mode = 'text';
        addStep(text);
      } else {
        issue.number ||= Number(/випуск\s*№?\s*(\d+)/iu.exec(text)?.[1] ?? 0);
        issue.publishedOn ||= findDate(text) ?? '';
        issue.title ||= text;
      }
      continue;
    }

    const line = clean(rawLine);
    if (!section && mode === 'text') {
      const number = /випуск\s*№?\s*(\d+)/iu.exec(line);
      const date = findDate(line);
      if (number) issue.number ||= Number(number[1]);
      if (date) issue.publishedOn ||= date;
      if (line.trim() && !number && !date) unparsed.push(line);
      continue;
    }

    if (mode === 'text') {
      if (!line.trim() && !step) continue;
      if (!step) addStep(section!.title);
      step!.markdown += `${line}\n`;
      continue;
    }

    if (!line.trim()) continue;
    if (mode === 'sources') {
      const bare = /(?<![(\]])https:\/\/[^\s)<>]+/.exec(line);
      const linked = /\]\(https:/.test(line);
      if (bare && !linked) addSource(line.replace(bare[0], '').replace(/^[\s\d.*:–—-]+|[\s:–—-]+$/gu, ''), bare[0]);
      else if (!linked) unparsed.push(line);
      continue;
    }
    const plain = line.replace(/\*\*/g, '').trim();
    if (mode === 'answers') {
      const entries = [
        ...plain.matchAll(/(\d+)\s*[.):–—-]+\s*([А-ЕҐA-F])(?!\p{L})(?:[).:–—\s-]+([^\d,;].*))?/giu),
      ];
      let matched = false;
      for (const [, number, letter, explanation] of entries) {
        const target = group().find((item) => item.number === Number(number));
        if (!target) continue;
        setAnswer(target, letter!);
        if (explanation) target.question.explanation ||= explanation.trim();
        matched = true;
      }
      if (!matched) unparsed.push(line);
      continue;
    }

    const choice = /^(?:[-*]\s*)?([А-ЕҐA-F])[).]\s+(.+)$/iu.exec(plain);
    const numbered = /^(\d+)[.)]\s+(.+)$/u.exec(plain);
    const answer = /^(?:правильна\s+)?відповідь\s*[:–—-]\s*([А-ЕҐA-F])(?!\p{L})/iu.exec(plain);
    const explanation = /^пояснення\s*[:–—-]\s*(.+)$/iu.exec(plain);
    if (numbered) {
      const questions = group();
      const base = recap ? `${prefix}-recap-q` : `${section!.id}-q`;
      last = {
        number: Number(numbered[1]),
        labels: [],
        question: {
          id: nextId(base, questions.map((item) => item.question)),
          revision: 1,
          stepId: '',
          prompt: numbered[2]!,
          choices: [],
          correctChoiceId: '',
          explanation: '',
          sourceIds: [],
        },
      };
      questions.push(last);
    } else if (choice && last) {
      last.labels.push(choice[1]!.toLocaleUpperCase('uk'));
      last.question.choices.push({ id: `c${last.labels.length}`, text: choice[2]! });
    } else if (answer && last) setAnswer(last, answer[1]!);
    else if (explanation && last) last.question.explanation = explanation[1]!;
    else unparsed.push(line);
  }

  for (const [owner, questions] of groups) {
    if (owner) {
      owner.questions = questions.map((item) => item.question);
      continue;
    }
    // Recap questions without a subject wait for review instead of being guessed.
    for (const { number, labels, question } of questions) {
      const correct = question.choices.findIndex((item) => item.id === question.correctChoiceId);
      unparsed.push(
        '',
        `${number}. ${question.prompt}`,
        ...question.choices.map((item, index) => `${labels[index]}) ${item.text}`),
        ...(correct >= 0 ? [`Відповідь: ${labels[correct]}`] : []),
        ...(question.explanation ? [`Пояснення: ${question.explanation}`] : []),
      );
    }
  }
  for (const item of issue.sections) {
    item.steps.forEach((entry) => {
      entry.markdown = entry.markdown.replace(/\n{3,}/g, '\n\n').trim();
    });
  }
  draft.unparsed = unparsed.join('\n').trim();
  return draft;
}
