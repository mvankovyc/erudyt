import { expect, it } from 'vitest';
import { parseIssueJson } from '../data/importIssue';
import { demoIssues } from './issues';

it.each(demoIssues)('$title is valid, labelled and survives a JSON round trip', (issue) => {
  expect(parseIssueJson(JSON.stringify(issue, null, 2))).toEqual({ ok: true, issue });
  expect(issue.origin).toBe('demo');
  expect(issue.title).toContain('Демо');
  for (const section of issue.sections) {
    expect(section.questions.length).toBeGreaterThanOrEqual(4);
    for (const media of section.media) {
      expect(media.license).toBeTruthy();
      expect(media.creditUrl).toBeTruthy();
    }
  }
});
