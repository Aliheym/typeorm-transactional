import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { chooseNpmDistTag } = createRequire(import.meta.url)('../../scripts/npm-dist-tag.js') as {
  chooseNpmDistTag: (version: string, currentLatestVersion: string) => string;
};
describe('npm dist-tag for a release', () => {
  it.each([
    ['a pre-release', '0.6.0-rc.0', '0.5.1', 'next'],
    ['a pre-release of a maintenance line', '0.5.3-rc.0', '0.6.0', 'next'],
    ['a patch on the newest line', '0.5.2', '0.5.1', 'latest'],
    ['the first release of a new line', '0.6.0', '0.5.2', 'latest'],
    ['a patch on an older line', '0.5.3', '0.6.0', 'release-0.5'],
    ['a patch on an older major', '0.6.4', '1.0.0', 'release-0.6'],
  ])(
    'should tag %s (%s, latest is %s) as %s',
    (_case, version, currentLatestVersion, expectedTag) => {
      expect(chooseNpmDistTag(version, currentLatestVersion)).toBe(expectedTag);
    },
  );

  it('should refuse to guess when the current latest version is unknown', () => {
    expect(() => chooseNpmDistTag('0.5.3', '')).toThrow();
  });
});
