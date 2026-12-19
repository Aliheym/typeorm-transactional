import { execFileSync } from 'child_process';
import { join } from 'path';

const filesNpmAlwaysPublishes = ['package.json', 'README.md', 'LICENSE.txt'];
const filesWePublish = [...filesNpmAlwaysPublishes, 'CHANGELOG.md'];

const listPublishedFiles = (): string[] => {
  const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: join(__dirname, '..'),
    encoding: 'utf8',
  });
  const [packResult] = JSON.parse(output) as [{ files: { path: string }[] }];

  return packResult.files.map(({ path }) => path);
};

describe('npm package', () => {
  it('should publish only the compiled library and its docs', () => {
    const unexpectedFiles = listPublishedFiles().filter(
      (path) => !path.startsWith('dist/') && !filesWePublish.includes(path),
    );

    expect(unexpectedFiles).toEqual([]);
  });
});
