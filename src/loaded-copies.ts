import { dirname } from 'node:path';

const copiesKey = Symbol.for('typeorm-transactional.copies');

const sharedAcrossCopies = globalThis as { [copiesKey]?: Set<string> };

const warnAboutCopies = (folders: Set<string>) => {
  const copies = [...folders].map((folder) => `  - ${folder}`).join('\n');
  process.emitWarning(
    `more than one copy of typeorm-transactional is loaded:\n${copies}\nA transaction started through one copy is invisible to the others, so their calls do not join it. Run "npm ls typeorm-transactional" (or "pnpm why") to find what installs the extra copy, then keep one version.`,
    { type: 'TypeormTransactionalWarning', code: 'TYPEORM_TRANSACTIONAL_WARN002' },
  );
};

export const registerLoadedCopy = (folder: string) => {
  const folders = sharedAcrossCopies[copiesKey] ?? new Set();
  sharedAcrossCopies[copiesKey] = folders;

  const wasLoadedBefore = folders.has(folder);
  if (wasLoadedBefore) return;

  folders.add(folder);
  if (folders.size > 1) warnAboutCopies(folders);
};

export const registerThisCopy = () => {
  const isBundledAsEsm = typeof __filename === 'undefined';
  if (!isBundledAsEsm) registerLoadedCopy(dirname(__filename));
};
