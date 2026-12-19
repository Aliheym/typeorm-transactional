import { execFileSync } from 'child_process';
import { join } from 'path';

const runFixture = (outcome: 'commit' | 'rollback'): string[] => {
  const output = execFileSync(
    process.execPath,
    [
      join(__dirname, 'fixtures/run-typescript.js'),
      join(__dirname, 'fixtures/throwing-hook.ts'),
      outcome,
    ],
    { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } },
  );

  return JSON.parse(output) as string[];
};

describe('a hook that throws', () => {
  it('does not stop the commit and complete hooks after it, and is still raised as an uncaught exception', () => {
    expect(runFixture('commit')).toEqual([
      'commit hook 1',
      'commit hook 2',
      'complete: undefined',
      'uncaught: hook failed',
    ]);
  });

  it('does not stop the rollback and complete hooks after it, and is still raised as an uncaught exception', () => {
    expect(runFixture('rollback')).toEqual([
      'rejected: transaction failed',
      'rollback hook 1',
      'rollback hook 2',
      'complete: transaction failed',
      'uncaught: hook failed',
    ]);
  });
});
