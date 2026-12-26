export type HighlightLanguage = 'xml' | 'json' | 'python' | 'perl' | 'shell' |
  'javascript' | 'jsx' | 'typescript' | 'tsx' | 'yaml';

export interface FileType {
  readonly extension: string;
  readonly category: 'data' | 'script' | 'web' | 'language' | 'database' | 'config' | 'text' | 'custom';
  readonly name: string;
  readonly preview: boolean;
  readonly defaultOpen: boolean;
  readonly scriptOptIn?: boolean;
  readonly language: HighlightLanguage | null;
}

// Apply the same exclusions to UI input, stored preferences and runtime lookups.
// Unknown text suffixes are still subject to byte-level validation after reading.
const excluded = new Set([
  'md', 'markdown', 'canvas', 'base', 'svg', 'svgz',
  'exe', 'com', 'dll', 'so', 'dylib', 'bin', 'elf', 'msi', 'scr', 'app', 'pkg',
  'bat', 'cmd', 'lnk', 'dmg', 'iso', 'class', 'wasm', 'pyc', 'pyd', 'node',
  'o', 'obj', 'a', 'lib', 'sys', 'pyo', 'dylibstub', 'deb', 'rpm', 'appimage', 'msix', 'cab',
  'command', 'vbs', 'vbe', 'wsf', 'wsh', 'jse', 'hta', 'pif', 'cpl', 'scf', 'reg', 'url',
  'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'jar', 'apk',
  'bz', 'tbz', 'tbz2', 'txz', 'lz', 'lz4', 'lzma', 'z', 'zstd', 'war', 'ear', 'asar', 'xpi',
  'epub', 'odt', 'ods', 'odp', 'db3', 'mdb', 'docm', 'xlsm', 'pptm',
  'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'db', 'sqlite', 'sqlite3',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff', 'heic', 'ico', 'avif',
  'tif', 'heif', 'psd', 'otf', 'eot', 'm4a', 'm4v', 'mpeg', 'mpg', 'avi', '3gp', 'opus', 'aac', 'oga', 'ogv',
  'mp3', 'mp4', 'wav', 'mov', 'webm', 'mkv', 'ogg', 'flac', 'woff', 'woff2', 'ttf',
]);

export function normalizeExtension(value: string): string | null {
  if (typeof value !== 'string' || !/^\.?[a-z0-9][a-z0-9_+-]*$/i.test(value)) return null;
  const key = (value.startsWith('.') ? value.slice(1) : value).toLowerCase();
  return excluded.has(key) ? null : key;
}

export function normalizeExtensions(values: readonly string[]): string[] | null {
  const keys = new Set<string>();
  for (const value of values) {
    const key = normalizeExtension(value);
    if (!key || keys.has(key)) return null;
    keys.add(key);
  }
  return [...keys];
}

function type(
  extension: string, category: FileType['category'], name: string,
  defaultOpen = false, language: FileType['language'] = null,
): FileType {
  return Object.freeze({ extension, category, name, preview: true, defaultOpen, language });
}

// Eligible for the settings shortcut. Preserve existing associations until opt-in.
function script(extension: string, name: string, language: 'python' | 'perl'): FileType {
  return Object.freeze({ ...type(extension, 'script', name, false, language), scriptOptIn: true });
}

// Registration preferences and runtime failures belong to the host, not here.
export const FILE_TYPES: readonly FileType[] = Object.freeze([
  type('xml', 'data', 'XML', true, 'xml'),
  type('json', 'data', 'JSON', true, 'json'),
  type('jsonl', 'data', 'JSON Lines'),
  type('ndjson', 'data', 'Newline-delimited JSON'),
  type('csv', 'data', 'CSV'),
  type('tsv', 'data', 'TSV'),

  script('py', 'Python', 'python'),
  script('pyw', 'Python', 'python'),
  script('pl', 'Perl', 'perl'),
  script('pm', 'Perl module', 'perl'),
  script('perl', 'Perl', 'perl'),
  type('sh', 'script', 'Shell', false, 'shell'),
  type('bash', 'script', 'Bash', false, 'shell'),
  type('ps1', 'script', 'PowerShell'),
  type('rb', 'script', 'Ruby'),
  type('lua', 'script', 'Lua'),

  type('js', 'web', 'JavaScript', false, 'javascript'),
  type('jsx', 'web', 'JSX', false, 'jsx'),
  type('mjs', 'web', 'JavaScript module', false, 'javascript'),
  type('cjs', 'web', 'CommonJS', false, 'javascript'),
  type('ts', 'web', 'TypeScript', false, 'typescript'),
  type('tsx', 'web', 'TSX', false, 'tsx'),
  type('html', 'web', 'HTML'),
  type('css', 'web', 'CSS'),
  type('vue', 'web', 'Vue'),

  type('java', 'language', 'Java'),
  type('c', 'language', 'C'),
  type('h', 'language', 'C/C++ header'),
  type('cpp', 'language', 'C++'),
  type('cc', 'language', 'C++'),
  type('cxx', 'language', 'C++'),
  type('hpp', 'language', 'C++ header'),
  type('cs', 'language', 'C#'),
  type('go', 'language', 'Go'),
  type('rs', 'language', 'Rust'),
  type('swift', 'language', 'Swift'),
  type('kt', 'language', 'Kotlin'),
  type('kts', 'language', 'Kotlin script'),
  type('php', 'language', 'PHP'),

  type('sql', 'database', 'SQL'),

  type('ini', 'config', 'INI'),
  type('conf', 'config', 'Configuration'),
  type('cfg', 'config', 'Configuration'),
  type('yaml', 'config', 'YAML', false, 'yaml'),
  type('yml', 'config', 'YAML', false, 'yaml'),
  type('toml', 'config', 'TOML'),
  type('properties', 'config', 'Properties'),

  type('log', 'text', 'Log'),
  type('out', 'text', 'Output'),
  type('trace', 'text', 'Trace'),
  type('txt', 'text', 'Text'),
  type('text', 'text', 'Text'),
]);

const byExtension = new Map(FILE_TYPES.map(type => [type.extension, type]));

export function normalizeCustom(value: string): string | null {
  const key = normalizeExtension(value);
  return key && !byExtension.has(key) ? key : null;
}

function customType(key: string): FileType {
  return type(key, 'custom', key.toUpperCase());
}

export function allTypes(custom: readonly string[] = []): readonly FileType[] {
  if (!custom.length) return FILE_TYPES;
  const keys = new Set<string>();
  for (const extension of custom) {
    const key = normalizeCustom(extension);
    if (key) keys.add(key);
  }
  return [...FILE_TYPES, ...Array.from(keys, customType)];
}

export function fileTypeFor(extension: string, custom: readonly string[] = []): FileType | undefined {
  const key = normalizeExtension(extension);
  if (!key) return undefined;
  const builtin = byExtension.get(key);
  if (builtin || !custom.some(value => normalizeCustom(value) === key)) return builtin;
  return customType(key);
}
