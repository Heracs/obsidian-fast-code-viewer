// @vitest-environment node
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { FILE_TYPES } from '../src/file-types';

const languages = [
  { readme: 'README.md', other: 'README.zh-CN.md', guide: /^usage-v[\d.]+\.md$/, yes: 'Yes', opt: 'Opt in', no: 'No' },
  { readme: 'README.zh-CN.md', other: 'README.md', guide: /^usage\.zh-CN-v[\d.]+\.md$/, yes: '是', opt: '可选', no: '否' },
];

function localLinks(file: string) {
  const markdown = readFileSync(file, 'utf8');
  const links = [...markdown.matchAll(/\]\(([^)#\s]+)/g)]
    .map(match => match[1]!)
    .filter(link => !link.startsWith('https://'))
    .map(link => resolve(dirname(file), link));
  for (const link of links) expect(statSync(link).isFile(), link).toBe(true);
  return links;
}

it.each(languages)('$readme documents each built-in extension exactly once', ({ readme, yes, opt, no }) => {
  const actual = new Map<string, string[]>();
  for (const row of readFileSync(readme, 'utf8').split('\n')) {
    if (!row.startsWith('|')) continue;
    const [extensions = '', ...cells] = row.split('|').slice(1, -1).map(cell => cell.trim());
    for (const [, extension] of extensions.matchAll(/`\.([^`]+)`/g)) {
      expect(actual.has(extension!), extension).toBe(false);
      actual.set(extension!, cells);
    }
  }
  const expected = new Map(FILE_TYPES.map(type => [
    type.extension, [type.preview ? yes : no, type.defaultOpen ? yes : opt, type.language ? yes : no],
  ]));
  expect(actual).toEqual(expected);
});

it('connects the two READMEs and their respective user guides', () => {
  const guides = languages.map(({ readme, other, guide }) => {
    const links = localLinks(readme);
    expect(links).toContain(resolve(other));
    const file = links.find(link => guide.test(basename(link)));
    expect(file).toBeDefined();
    return file!;
  });
  for (const [index, { readme }] of languages.entries()) {
    expect(localLinks(guides[index]!)).toEqual(expect.arrayContaining([resolve(readme), guides[1 - index]]));
  }
});

it('keeps the current documentation, release notes and desktop compatibility history in sync', () => {
  const manifest = JSON.parse(readFileSync('manifest.json', 'utf8')) as { version: string; minAppVersion: string };
  const versions = JSON.parse(readFileSync('versions.json', 'utf8')) as Record<string, string>;
  expect(versions['0.1.0']).toBe('1.15.1');
  expect(versions[manifest.version]).toBe(manifest.minAppVersion);

  const changelog = localLinks('CHANGELOG.md');
  const currentNotes = changelog.filter(file => basename(file).startsWith(manifest.version + '-'));
  expect(currentNotes).toHaveLength(1);
  const notes = currentNotes[0]!;
  expect(basename(notes)).toMatch(/^\d+\.\d+\.\d+-v\d+\.\d+\.md$/);
  const releaseUrl = 'https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/' + manifest.version;
  const release = readFileSync(notes, 'utf8');
  expect(release).toContain('# Fast Code Viewer ' + manifest.version);
  expect(release).toContain(manifest.minAppVersion);
  expect(release).toContain(releaseUrl);
  expect(release).not.toMatch(/draft|unreleased|release candidate/i);
  expect(readFileSync('CHANGELOG.md', 'utf8')).toContain(releaseUrl);
  const links = localLinks(notes);
  for (const { readme, guide } of languages) {
    const targets = localLinks(readme);
    expect(targets).toContain(notes);
    const userGuide = targets.find(file => guide.test(basename(file)))!;
    expect(links).toContain(userGuide);
    expect(readFileSync(userGuide, 'utf8')).toContain('`' + manifest.version + '`');
    expect(readFileSync(readme, 'utf8')).toContain(manifest.minAppVersion);
  }
});
