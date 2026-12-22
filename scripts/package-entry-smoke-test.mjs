import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entryPoints = [
  'typeorm-transactional',
  'typeorm-transactional/compat',
  'typeorm-transactional/testing',
];

const unsharedExportsOf = async (entryPoint) => {
  const commonJsEntry = require(entryPoint);
  const esmEntry = await import(entryPoint);
  const commonJsExportNames = Object.keys(commonJsEntry).filter((name) => name !== '__esModule');
  const unshared = commonJsExportNames.filter(
    (name) => !(name in esmEntry) || esmEntry[name] !== commonJsEntry[name],
  );

  return { count: commonJsExportNames.length, unshared };
};

for (const entryPoint of entryPoints) {
  const { count, unshared } = await unsharedExportsOf(entryPoint);
  if (unshared.length > 0) {
    console.error(`${entryPoint}: named ESM imports missing or not shared with CommonJS`, unshared);
    process.exit(1);
  }

  console.log(`${entryPoint}: ESM and CommonJS entries share all ${count} exports`);
}
