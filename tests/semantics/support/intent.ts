import { it } from 'vitest';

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

const isPending = (id: string) => subject.pendingCases?.has(id) ?? false;

const testFor = (id: string, intent: Intent) => {
  if (!appliesToSubject(intent)) return it.skip;
  return isPending(id) ? it.fails : it;
};

export const scenario = (id: string, title: string, intent: Intent, body: () => Promise<void>) =>
  testFor(id, intent)(`[${id}] ${title} | ${describeIntent(intent)}`, body);
