import { describe, expect } from 'vitest';
import { same, scenario } from './support/intent';
import { useLedger } from './support/ledger';
import { Abort } from './support/outcomes';
import { subject } from './support/subject';

const { Transactional } = subject;

const ledger = useLedger();

class Accounts {
  readonly prefix = 'account';

  @Transactional()
  async open(name: string) {
    await ledger.write(`${this.prefix}:${name}`);
    return name;
  }

  @Transactional()
  async openThenFail(name: string) {
    await this.open(name);
    throw new Abort();
  }

  @Transactional({ propagation: 'requiresNew' })
  async openIndependently(name: string) {
    await ledger.write(`${this.prefix}:${name}`);
  }

  @Transactional()
  async openIndependentlyThenFail(name: string) {
    await this.openIndependently(name);
    throw new Abort();
  }
}

const accounts = new Accounts();

describe('@Transactional() on a method', () => {
  scenario(
    'D01',
    'keeps this, arguments and the return value, and commits on success',
    same,
    async () => {
      expect(await accounts.open('a')).toBe('a');
      expect(await ledger.committedLabels()).toEqual(['account:a']);
    },
  );

  scenario('D02', 'a decorated method calling another joins its transaction', same, async () => {
    await expect(accounts.openThenFail('a')).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('D03', 'propagation options apply as with runInTransaction', same, async () => {
    await expect(accounts.openIndependentlyThenFail('a')).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual(['account:a']);
  });

  scenario('D04', 'keeps the method name', same, async () => {
    expect(Accounts.prototype.open.name).toBe('open');
  });
});
