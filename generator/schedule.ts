const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Prague',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
});

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The Saturday an issue belongs to: today if it is Saturday in Prague, else the last one.
 * A late run therefore fills the missed week, and its issue opens at once.
 */
export function issueSaturday(now: Date): { date: string; unlocksAt: string } {
  const read = Object.fromEntries(parts.formatToParts(now).map((part) => [part.type, part.value]));
  const daysSince = (WEEKDAYS.indexOf(read['weekday']!) + 1) % 7;
  const day = new Date(Date.UTC(Number(read['year']), Number(read['month']) - 1, Number(read['day']) - daysSince));
  const date = day.toISOString().slice(0, 10);
  // 08:00 in Prague is 07:00 UTC in winter and 06:00 UTC in summer.
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Prague',
      hour: '2-digit',
      hour12: false,
    }).format(new Date(`${date}T07:00:00Z`)),
  );
  return { date, unlocksAt: `${date}T08:00:00+0${hour - 7}:00` };
}

const SCIENCE = ['quantum', 'psychology', 'neuroscience'] as const;
export type ScienceField = (typeof SCIENCE)[number];

/** This week's field first. Issue 1 was quantum physics, 2 psychology and 3 neuroscience. */
export function scienceFields(issueNumber: number): ScienceField[] {
  const turn = (issueNumber - 1) % SCIENCE.length;
  return [...SCIENCE.slice(turn), ...SCIENCE.slice(0, turn)];
}
