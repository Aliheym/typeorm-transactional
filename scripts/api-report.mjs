import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Extractor, ExtractorConfig } from '@microsoft/api-extractor';

const root = resolve(import.meta.dirname, '..');
const packageJsonFullPath = resolve(root, 'package.json');
const { exports: packageExports } = JSON.parse(readFileSync(packageJsonFullPath, 'utf8'));

const reportFolder = resolve(root, 'api');

const reportNameOf = (entryPoint) => {
  if (entryPoint === '.') return 'index';

  return entryPoint.slice('./'.length).replaceAll('/', '-');
};

const configFor = (entryPoint, typesPath) =>
  ExtractorConfig.prepare({
    packageJsonFullPath,
    configObjectFullPath: undefined,
    configObject: {
      projectFolder: root,
      mainEntryPointFilePath: resolve(root, typesPath),
      compiler: { tsconfigFilePath: resolve(root, 'tsconfig.build.json') },
      newlineKind: 'lf',
      apiReport: {
        enabled: true,
        includeForgottenExports: true,
        reportFileName: `${reportNameOf(entryPoint)}.api.md`,
        reportFolder,
        reportTempFolder: resolve(root, 'node_modules/.cache/api-report'),
      },
      docModel: { enabled: false },
      dtsRollup: { enabled: false },
      tsdocMetadata: { enabled: false },
      messages: {
        extractorMessageReporting: {
          'ae-undocumented': { logLevel: 'none' },
          'ae-missing-release-tag': { logLevel: 'none' },
        },
      },
    },
  });

const silenceExpected = (message) => {
  const isExpected =
    message.logLevel === 'info' || message.messageId === 'console-api-report-created';
  if (isExpected) message.handled = true;
};

const writeReport = (entryPoint, typesPath) => {
  const { succeeded } = Extractor.invoke(configFor(entryPoint, typesPath), {
    localBuild: true,
    messageCallback: silenceExpected,
  });
  if (!succeeded) process.exitCode = 1;
};

// Starting empty makes a removed entry point show up as a deleted report.
rmSync(reportFolder, { recursive: true, force: true });
mkdirSync(reportFolder);

for (const [entryPoint, { types }] of Object.entries(packageExports)) {
  if (types) writeReport(entryPoint, types);
}
