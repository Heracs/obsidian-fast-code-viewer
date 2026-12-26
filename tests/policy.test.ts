// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  allTypes, canView, DEFAULT_LIMITS, FILE_TYPES, fileTypeFor, highlightFor, normalizeCustom,
  normalizeExtension, normalizeExtensions, previewTypeFor, requiresConfirmation,
} from '../src/policy';

const MiB = 1024 * 1024;

describe('reader policy', () => {
  it('accepts text extensions independently of highlighting', () => {
    for (const ext of ['XML', 'Json', 'log', 'txt', 'ts', 'py', 'ini', 'yml', 'sh']) {
      expect(canView(ext)).toBe(true);
    }
    for (const ext of ['pdf', 'png', '', 'xml.zip', 'exe']) expect(canView(ext)).toBe(false);
    expect(highlightFor('txt', 0, '')).toBeNull();
  });

  it('keeps the automatic read and highlighting budgets independent', () => {
    expect(requiresConfirmation(20 * MiB)).toBe(false);
    expect(requiresConfirmation(20 * MiB + 1)).toBe(true);
    expect(highlightFor('XML', 5 * MiB, '<r/>')).toBe('xml');
    expect(highlightFor('XML', 5 * MiB + 1, '<r/>')).toBeNull();
  });

  it('counts UTF-16 units on every line, including the last', () => {
    const atLimit = '🌍'.repeat(8192);
    const text = [atLimit, '\r\n', atLimit, '\r', atLimit, '\n', atLimit].join('');
    expect(highlightFor('JSON', text.length, text)).toBe('json');
    expect(highlightFor('json', text.length + 1, text + 'x')).toBeNull();
    expect(highlightFor('xml', 16_385, 'x'.repeat(16_385))).toBeNull();
  });
});

describe('file types', () => {
  it('supports all built-in formats and categories without changing default associations', () => {
    const groups = {
      data: 'xml json jsonl ndjson csv tsv',
      script: 'py pyw pl pm perl sh bash ps1 rb lua',
      web: 'js jsx mjs cjs ts tsx html css vue',
      language: 'java c h cpp cc cxx hpp cs go rs swift kt kts php',
      database: 'sql',
      config: 'ini conf cfg yaml yml toml properties',
      text: 'log out trace txt text',
    };
    const syntax = new Map(Object.entries({
      xml: 'xml', json: 'json', py: 'python', pyw: 'python', pl: 'perl', pm: 'perl', perl: 'perl',
      sh: 'shell', bash: 'shell', js: 'javascript', mjs: 'javascript', cjs: 'javascript',
      jsx: 'jsx', ts: 'typescript', tsx: 'tsx', yaml: 'yaml', yml: 'yaml',
    }));
    const keys = Object.values(groups).flatMap(group => group.split(' '));
    for (const [category, expected] of Object.entries(groups)) {
      expect(FILE_TYPES.filter(f => f.category === category).map(f => f.extension)).toEqual(expected.split(' '));
    }
    expect(FILE_TYPES.map(f => f.extension).sort()).toEqual(keys.sort());
    expect(FILE_TYPES.filter(f => f.defaultOpen).map(f => f.extension)).toEqual(['xml', 'json']);
    for (const key of keys) {
      const raw = '.' + key.toUpperCase();
      expect(canView(raw)).toBe(true);
      expect(normalizeCustom(raw)).toBeNull();
      expect(fileTypeFor(raw)).toBe(fileTypeFor(key));
      expect(highlightFor(raw, 0, '')).toBe(syntax.get(key) ?? null);
      if (syntax.has(key)) {
        const atLimit = '🌍'.repeat(8192);
        expect(highlightFor(raw, 5 * MiB, atLimit)).toBe(syntax.get(key));
        expect(highlightFor(raw, 5 * MiB, atLimit + 'x')).toBeNull();
        expect(highlightFor(raw, 5 * MiB + 1, 'x')).toBeNull();
      }
    }
    expect(FILE_TYPES.filter(f => f.scriptOptIn).map(f => f.extension)).toEqual(['py', 'pyw', 'pl', 'pm', 'perl']);
    expect(previewTypeFor('.Pm', ['pm'])).toBeUndefined();
    expect(previewTypeFor('.Pm', ['pl'])).toBe(fileTypeFor('pm'));
    expect(previewTypeFor('exe', [])).toBeUndefined();
    expect(highlightFor('html', 1, '<')).toBeNull();
  });

  it('adds plain text only for valid, distinct custom extensions in the current settings', () => {
    const custom = ['.Example', 'example', 'Test_1', 'test-2', 'c++', 'zip', 'js', '.XML'];
    const types = allTypes(custom).slice(FILE_TYPES.length);
    expect(types.map(f => f.extension)).toEqual(['example', 'test_1', 'test-2', 'c++']);
    for (const t of types) {
      expect(t).toMatchObject({ category: 'custom', preview: true, defaultOpen: false, language: null });
      expect(fileTypeFor('.' + t.extension.toUpperCase(), custom)).toEqual(t);
      expect(previewTypeFor(t.extension, [t.extension], custom)).toBeUndefined();
      expect(previewTypeFor(t.extension, [], [])).toBeUndefined();
    }
    expect(allTypes([])).toEqual(FILE_TYPES);
    expect(fileTypeFor('xml', custom)).toBe(fileTypeFor('xml'));
    expect(fileTypeFor('zip', custom)).toBeUndefined();
  });

  it('never lets custom opt-in bypass the host, binary, executable and archive exclusions', () => {
    for (const raw of [
      'md', '.MARKDOWN', 'canvas', 'base', 'svg', 'svgz', 'zip', 'tgz', '.7Z', 'tar', 'bz2', 'xz',
      'apk', 'msix', 'exe', 'bat', 'cmd', 'dylib', 'app', 'iso', 'command', 'lnk', 'sys',
      'pdf', 'png', 'mp3', 'm4a', 'webm', 'sqlite3', 'bin', 'class', 'pyc', 'wasm', 'woff2',
      '', ' ', 'x.*', 'test.file', '..example', '/x', 'foo/bar', 'e?', 'x:y', 'test\\file',
    ]) {
      expect(normalizeCustom(raw), raw).toBeNull();
      expect(previewTypeFor(raw, [], [raw]), raw).toBeUndefined();
    }
  });

  it('normalizes a single leading dot and rejects collisions without silently changing associations', () => {
    expect(normalizeExtensions(['.PY', 'jSoN', 'xml'])).toEqual(['py', 'json', 'xml']);
    expect(normalizeExtensions([])).toEqual([]);
    expect(normalizeExtensions(['xml', '.XmL'])).toBeNull();
    expect(normalizeExtensions(['.py', '*.txt'])).toBeNull();
    expect(normalizeExtensions(['.demo'])).toEqual(['demo']);
    expect(canView('demo')).toBe(false);
  });

  it('rejects malformed and unsafe suffixes before any registry lookup', () => {
    for (const suffix of [
      '', '.', '..xml', '../xml', 'test.xml', '*.xml', '?ml', 'xml\n', ' xml', 'x/ml', 'x\\ml',
      'ZIP', '.7z', 'pdf', 'png', '.exe', 'dll', 'mp4', '.APK', 'docx', 'dmg', 'so',
    ]) {
      expect(normalizeExtension(suffix)).toBeNull();
      expect(canView(suffix)).toBe(false);
    }
  });
});

describe('configured thresholds', () => {
  it.each([DEFAULT_LIMITS, { readMiB: 1, highlightMiB: 2, lineUnits: 5 }])(
    'retains the exact upper bound on each budget with %o', limits => {
      for (const delta of [-1, 0, 1]) {
        const read = limits.readMiB * MiB + delta;
        const highlight = limits.highlightMiB * MiB + delta;
        const line = 'x'.repeat(limits.lineUnits + delta);
        expect(requiresConfirmation(read, limits)).toBe(delta === 1);
        expect(highlightFor('xml', highlight, '<r/>', limits)).toBe(delta === 1 ? null : 'xml');
        expect(highlightFor('json', 10, 'a\r\n' + line + '\rb', limits)).toBe(delta === 1 ? null : 'json');
      }
    },
  );

  it('does not change another limit or the defaults', () => {
    const limits = { readMiB: 1, highlightMiB: 2, lineUnits: 3 };
    expect(requiresConfirmation(2 * MiB, limits)).toBe(true);
    expect(highlightFor('json', 2 * MiB, '"a"', limits)).toBe('json');
    expect(highlightFor('json', 4, '"🌍"', limits)).toBeNull();
    expect(requiresConfirmation(2 * MiB)).toBe(false);
    expect(DEFAULT_LIMITS).toEqual({ readMiB: 20, highlightMiB: 5, lineUnits: 16_384 });
  });

  it('never allows an unknown size or invalid budget to bypass a check', () => {
    for (const invalid of [NaN, -1, Infinity]) {
      expect(requiresConfirmation(invalid)).toBe(true);
      expect(requiresConfirmation(1, { ...DEFAULT_LIMITS, readMiB: invalid })).toBe(true);
      expect(highlightFor('json', invalid, '')).toBeNull();
      expect(highlightFor('xml', 1, 'a', { ...DEFAULT_LIMITS, highlightMiB: invalid })).toBeNull();
      expect(highlightFor('xml', 1, 'a', { ...DEFAULT_LIMITS, lineUnits: invalid })).toBeNull();
    }
  });
});
