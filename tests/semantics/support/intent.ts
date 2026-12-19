import { it } from 'vitest';

type Intent =
  | { kind: 'same' }
  | { kind: 'change'; section: string; outcome: string }
  | { kind: 'open'; question: string };

export const same: Intent = { kind: 'same' };

export const change = (section: string, outcome: string): Intent => ({
  kind: 'change',
  section,
  outcome,
});

export const open = (question: string): Intent => ({ kind: 'open', question });

const describeIntent = (intent: Intent) => {
  switch (intent.kind) {
    case 'same':
      return '1.0: same';
    case 'change':
      return `1.0: change ${intent.section}: ${intent.outcome}`;
    case 'open':
      return `1.0: open: ${intent.question}`;
  }
};

export const scenario = (id: string, title: string, intent: Intent, body: () => Promise<void>) =>
  it(`[${id}] ${title} | ${describeIntent(intent)}`, body);
