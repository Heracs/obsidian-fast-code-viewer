// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canView, highlightFor, requiresConfirmation } from '../src/policy';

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
