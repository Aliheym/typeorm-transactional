import { createRequire } from 'node:module';

const packageName = 'typeorm-transactional';

const commonJsEntry = createRequire(import.meta.url)(packageName);
const esmEntry = await import(packageName);

const commonJsExportNames = Object.keys(commonJsEntry).filter((name) => name !== '__esModule');
const exportsNotShared = commonJsExportNames.filter(
  (name) => !(name in esmEntry) || esmEntry[name] !== commonJsEntry[name],
);

if (exportsNotShared.length > 0) {
  console.error(
    `${packageName}: named ESM imports missing or not shared with CommonJS`,
    exportsNotShared,
  );
  process.exit(1);
}

console.log(`ESM and CommonJS entries share all ${commonJsExportNames.length} exports`);
