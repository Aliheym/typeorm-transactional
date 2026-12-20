import { it } from 'vitest';

import { type DatabaseTrait, database, databaseHas } from './database';
import { subject } from './subject';

type Intent =
  | { kind: 'same' }
  | { kind: 'change'; section: string; outcome: string }
  | { kind: 'added'; section: string }
  | { kind: 'open'; question: string };

export const same: Intent = { kind: 'same' };

export const change = (section: string, outcome: string): Intent => ({
  kind: 'change',
  section,
  outcome,
});

export const added = (section: string): Intent => ({ kind: 'added', section });

export const open = (question: string): Intent => ({ kind: 'open', question });

const describeIntent = (intent: Intent) => {
  switch (intent.kind) {
    case 'same':
      return '1.0: same';
    case 'change':
      return `1.0: change ${intent.section}: ${intent.outcome}`;
    case 'added':
      return `1.0: added ${intent.section}`;
    case 'open':
      return `1.0: open: ${intent.question}`;
  }
};

const appliesToSubject = (intent: Intent) =>
  subject.version === '0.6' ? intent.kind !== 'added' : intent.kind !== 'open';

const isListed = (id: string, cases: ReadonlySet<string> | undefined) => {
  if (!cases) return false;

  return cases.has(id) || cases.has(`${id}:${database.dialect}`);
};

interface ScenarioOptions {
  onlyOn?: DatabaseTrait;
  notOn?: DatabaseTrait;
}

const appliesToDatabase = ({ onlyOn, notOn }: ScenarioOptions) => {
  const hasRequiredTrait = !onlyOn || databaseHas(onlyOn);
  const lacksExcludedTrait = !notOn || !databaseHas(notOn);

  return hasRequiredTrait && lacksExcludedTrait;
};

const testFor = (id: string, intent: Intent, options: ScenarioOptions) => {
  if (!appliesToSubject(intent)) return it.skip;
  if (!appliesToDatabase(options)) return it.skip;
  if (isListed(id, subject.skippedCases)) return it.skip;

  return isListed(id, subject.pendingCases) ? it.fails : it;
};

const describeDatabaseCondition = ({ onlyOn, notOn }: ScenarioOptions) => {
  if (onlyOn) return ` | only on: ${onlyOn}`;
  if (notOn) return ` | not on: ${notOn}`;

  return '';
};

export const scenario = (
  id: string,
  title: string,
  intent: Intent,
  body: () => Promise<void>,
  options: ScenarioOptions = {},
) =>
  testFor(
    id,
    intent,
    options,
  )(`[${id}] ${title} | ${describeIntent(intent)}${describeDatabaseCondition(options)}`, body);
