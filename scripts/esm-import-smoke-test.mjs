import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const packageName = 'typeorm-transactional';
const require = createRequire(`${process.cwd()}/`);

const packageEntryPoint = require.resolve(packageName);

const commonJsExports = Object.keys(require(packageEntryPoint)).filter(
  (name) => name !== '__esModule',
);
const esmNamespace = await import(pathToFileURL(packageEntryPoint).href);

const missingNamedExports = commonJsExports.filter((name) => !(name in esmNamespace));
if (commonJsExports.length === 0 || missingNamedExports.length > 0) {
  console.error(`Named ESM imports missing from ${packageName}:`, missingNamedExports);
  process.exit(1);
}

console.log(`ESM import of ${packageName} exposes all ${commonJsExports.length} named exports`);
