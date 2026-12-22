// Initial limits for desktop trials. Bytes and UTF-16 offsets are distinct units.
const MiB = 1024 * 1024;
const AUTO_READ = 20 * MiB;
const AUTO_HIGHLIGHT = 5 * MiB;
const MAX_LINE = 16_384;

const textExtensions = new Set([
  'xml', 'json', 'txt', 'log', 'out', 'ini', 'conf', 'cfg', 'yaml', 'yml', 'toml',
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'sh', 'bash', 'css', 'html',
]);

export function canView(extension: string): boolean {
  return textExtensions.has(extension.toLowerCase());
}

export function requiresConfirmation(bytes: number): boolean {
  return bytes > AUTO_READ;
}

export function highlightFor(
  extension: string, bytes: number, text: string,
): 'xml' | 'json' | null {
  const language = extension.toLowerCase();
  if (bytes > AUTO_HIGHLIGHT || (language !== 'xml' && language !== 'json')) return null;

  // Avoid allocating an array of all lines. Bail out early on minified input.
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13) length = 0;
    else if (++length > MAX_LINE) return null;
  }
  return language;
}
