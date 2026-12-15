import { useState } from 'react';
import { isUnlocked, TOPIC_LABELS, TOPICS, type Topic } from '../contract/schema';
import { SectionCard } from './parts';
import type { Library } from './store';

export function TopicsPage({ library }: { library: Library }) {
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState<Topic | 'all'>('all');
  const needle = query.trim().toLocaleLowerCase('uk');
  const found = library.issues
    .filter((issue) => isUnlocked(issue, new Date()))
    .flatMap((issue) => issue.sections.map((section) => ({ issue, section })))
    .filter(
      ({ section }) =>
        (topic === 'all' || section.topic === topic) &&
        `${section.title} ${section.originalTitle ?? ''}`
          .toLocaleLowerCase('uk')
          .includes(needle),
    );
  return (
    <>
      <h1>Теми</h1>
      <label>
        Пошук за назвою
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <label>
        Предмет
        <select value={topic} onChange={(event) => setTopic(event.target.value as Topic | 'all')}>
          <option value="all">Усі предмети</option>
          {TOPICS.map((item) => (
            <option key={item} value={item}>
              {TOPIC_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
      {found.length === 0 && <p role="status">Нічого не знайдено.</p>}
      <div className="grid">
        {found.map(({ issue, section }) => (
          <SectionCard
            key={section.id}
            library={library}
            issue={issue}
            section={section}
            note={`${TOPIC_LABELS[section.topic]} · випуск ${issue.number}`}
          />
        ))}
      </div>
    </>
  );
}
