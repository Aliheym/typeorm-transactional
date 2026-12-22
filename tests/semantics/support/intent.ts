import { it } from 'vitest';

import { type DatabaseTrait, database, databaseHas } from './database';
import { expectVersion, subject, type Version } from './subject';

type Intent =
  | { kind: 'same' }
  | { kind: 'change'; section: string; outcome: string; compat: Version }
  | { kind: 'added'; section: string }
  | { kind: 'open'; question: string };

export const same: Intent = { kind: 'same' };

interface ChangeOptions {
  compat?: Version;
}

export const change = (
  section: string,
  outcome: string,
  { compat = '0.6' }: ChangeOptions = {},
): Intent => ({
  kind: 'change',
  section,
  outcome,
  compat,
});

export const added = (section: string): Intent => ({ kind: 'added', section });

export const open = (question: string): Intent => ({ kind: 'open', question });

const describeIntent = (intent: Intent) => {
  switch (intent.kind) {
    case 'same':
      return '1.0: same';
    case 'change':
      return `1.0: change ${intent.section}: ${intent.outcome} | compat: as ${intent.compat}`;
    case 'added':
      return `1.0: added ${intent.section}`;
    case 'open':
      return `1.0: open: ${intent.question}`;
  }
};

const appliesToSubject = (intent: Intent) =>
  subject.name === '1.0' ? intent.kind !== 'open' : intent.kind !== 'added';

const expectedVersionFor = (intent: Intent): Version => {
  if (subject.name !== 'compat') return subject.name;

  return intent.kind === 'change' ? intent.compat : '0.6';
};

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
) => {
  const name = `[${id}] ${title} | ${describeIntent(intent)}${describeDatabaseCondition(options)}`;

  testFor(
    id,
    intent,
    options,
  )(name, async () => {
    expectVersion(expectedVersionFor(intent));

    await body();
  });
};
