import { issueSchema, type Issue } from '../contract/schema';
import type { ErudytDb } from './db';

export interface FieldError {
  path: string;
  message: string;
}

export type ParseResult = { ok: true; issue: Issue } | { ok: false; errors: FieldError[] };

export type ImportPlan =
  | { kind: 'new'; issue: Issue }
  | { kind: 'identical'; issue: Issue }
  | { kind: 'update'; issue: Issue; existing: Issue; changedStepIds: string[] }
  | { kind: 'conflict'; issue: Issue; existing: Issue; reason: string };

export function parseIssueJson(raw: string): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, errors: [{ path: '', message: 'Файл не є коректним JSON' }] };
  }
  const result = issueSchema.safeParse(value);
  if (result.success) return { ok: true, issue: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  };
}

/** Key order must not make two identical issues look different. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );
}

const normalise = (text: string) => text.replace(/\s+/g, ' ').trim();

export function planImport(issue: Issue, stored: readonly Issue[]): ImportPlan {
  const sameId = stored.find((item) => item.id === issue.id);
  const sameNumber = stored.find((item) => item.number === issue.number);
  const existing = sameId ?? sameNumber;
  if (!existing) {
    const taken = new Set(stored.flatMap((item) => item.sections.map((section) => section.id)));
    const clash = issue.sections.find((section) => taken.has(section.id));
    if (clash) {
      const owner = stored.find((item) => item.sections.some((s) => s.id === clash.id))!;
      return {
        kind: 'conflict',
        issue,
        existing: owner,
        reason: `ID розділу «${clash.id}» уже використано у випуску ${owner.number}`,
      };
    }
    return { kind: 'new', issue };
  }
  if (canonical(existing) === canonical(issue)) return { kind: 'identical', issue };
  const titles = new Set(existing.sections.map((section) => normalise(section.title)));
  const related = issue.sections.some((section) => titles.has(normalise(section.title)));
  if (!sameId || sameId.number !== issue.number || !related) {
    return {
      kind: 'conflict',
      issue,
      existing,
      reason: `Випуск ${existing.number} «${existing.title}» уже збережено, але це інший випуск`,
    };
  }
  const before = new Map(
    existing.sections.flatMap((section) =>
      section.steps.map((step) => [step.id, normalise(`${step.heading} ${step.markdown}`)]),
    ),
  );
  const changedStepIds = issue.sections.flatMap((section) =>
    section.steps
      .filter((step) => before.get(step.id) !== normalise(`${step.heading} ${step.markdown}`))
      .map((step) => step.id),
  );
  return { kind: 'update', issue, existing, changedStepIds };
}

/** Saves atomically. Past attempts hold frozen questions, so they are never touched. */
export async function applyImport(db: ErudytDb, issue: Issue): Promise<ImportPlan> {
  return db.transaction('rw', db.issues, db.progress, async () => {
    // Planned again inside the transaction, in case another tab saved something.
    const plan = planImport(issue, await db.issues.toArray());
    if (plan.kind === 'conflict') throw new Error(plan.reason);
    if (plan.kind === 'identical') return plan;
    await db.issues.put(plan.issue);
    if (plan.kind === 'update') {
      const changed = new Set(plan.changedStepIds);
      for (const section of plan.issue.sections) {
        const saved = await db.progress.get(section.id);
        if (!saved) continue;
        const stepIds = section.steps.map((step) => step.id);
        const completed = saved.completedStepIds.filter((id) => stepIds.includes(id));
        const reread = stepIds.filter(
          (id) =>
            saved.rereadStepIds.includes(id) ||
            (changed.has(id) && (completed.includes(id) || saved.completedAt !== undefined)),
        );
        await db.progress.put({
          ...saved,
          completedStepIds: completed,
          rereadStepIds: reread,
          lastStepId: stepIds.includes(saved.lastStepId) ? saved.lastStepId : stepIds[0]!,
        });
      }
    }
    return plan;
  });
}
