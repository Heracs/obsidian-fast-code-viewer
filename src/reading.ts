// Run only after the extension and read budget checks. Reject disguised
// binaries even if the first bytes would happen to decode as valid UTF-8.
export function decodeSource(data: ArrayBuffer): string | null {
  const bytes = new Uint8Array(data);
  if (bytes.includes(0)) return null;

  let text: string;
  try {
    // ignoreBOM keeps U+FEFF in the source for exact offsets and copying.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }

  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (text.startsWith('%PDF-', start) || text.startsWith('GIF87a', start) ||
      text.startsWith('GIF89a', start) || text.startsWith('PK\x03\x04', start) ||
      text.startsWith('PK\x05\x06', start) || text.startsWith('\x7fELF', start)) return null;

  // Bound control-density sampling. Keep whitespace, terminal color
  // sequences and occasional separators in otherwise ordinary text logs.
  const width = Math.min(text.length - start, 4096);
  const last = text.length - width;
  const middle = Math.floor((start + last) / 2);
  if (denseControls(text, start, width) ||
      (last > start && denseControls(text, last, width)) ||
      (middle > start && denseControls(text, middle, width))) return null;
  return text;
}

function denseControls(text: string, offset: number, width: number): boolean {
  let controls = 0;
  for (let i = offset; i < offset + width; i++) {
    const c = text.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && c !== 27) || c === 127) controls++;
  }
  return controls * 10 > width;
}
