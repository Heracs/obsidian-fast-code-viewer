// @vitest-environment node
import { expect, it } from 'vitest';
import { decodeSource } from '../src/reading';

const bytes = (text: string) => new TextEncoder().encode(text).buffer;

it('preserves text, whitespace, UTF-8 BOM, ANSI log colors and literal markup', () => {
  for (const text of [
    '', '\ufeff', '\ufeff中文\r\n🌍\r\n', 'a\r\nb\rc\nd\t\f', '\x1b[31mERROR\x1b[0m',
    '<script>sample</script>', 'replacement \ufffd', 'x'.repeat(1024 * 1024),
  ]) {
    expect(decodeSource(bytes(text))).toBe(text);
  }
});

it('rejects ill-formed UTF-8 and other encodings without replacement characters', () => {
  for (const data of [[0xc0, 0xaf], [0x80], [0xff, 0xfe, 0x41], [0xf0, 0x90, 0x80], [0xe0, 0x80, 0x80]]) {
    expect(decodeSource(Uint8Array.from(data).buffer)).toBeNull();
  }
});

it('rejects disguised binary data and NUL beyond the starting sample', () => {
  for (const text of [
    'GIF89a', 'PK\x03\x04' + 'x'.repeat(50), '\ufeff%PDF-1.6', '\x7fELF', '\x01\x02\x03',
    'a'.repeat(1024 * 1024) + '\0', '<r/>\x00',
  ]) {
    expect(decodeSource(bytes(text))).toBeNull();
  }
});

it('checks dense controls in the middle and tail without rejecting sparse separators', () => {
  const prefix = 'a'.repeat(9000);
  for (const suffix of ['', prefix]) {
    expect(decodeSource(bytes(prefix + '\x03'.repeat(3000) + suffix))).toBeNull();
    const log = prefix + ('x'.repeat(9) + '\x01').repeat(400) + suffix;
    expect(decodeSource(bytes(log))).toBe(log);
  }
});

it('keeps readable source even when it does not match XML or JSON grammar', () => {
  for (const text of ['not structured data', '<r><oops>', '{"key":[}', '<script>literal</script>']) {
    expect(decodeSource(bytes(text))).toBe(text);
  }
});
