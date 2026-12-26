import { fileTypeFor, type FileType } from './file-types';
export {
  FILE_TYPES, allTypes, fileTypeFor, normalizeCustom, normalizeExtension, normalizeExtensions, type FileType,
} from './file-types';

const MiB = 1024 * 1024;
export type Limits = { readMiB: number; highlightMiB: number; lineUnits: number };
export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  readMiB: 20, highlightMiB: 5, lineUnits: 16_384,
});

export function canView(extension: string): boolean {
  return fileTypeFor(extension)?.preview === true;
}

export function previewTypeFor(
  extension: string, disabled: readonly string[], custom?: readonly string[],
): FileType | undefined {
  const type = fileTypeFor(extension, custom);
  return type?.preview && !disabled.includes(type.extension) ? type : undefined;
}

function withinBudget(bytes: number, limitMiB: number): boolean {
  return Number.isSafeInteger(bytes) && bytes >= 0 &&
    Number.isFinite(limitMiB) && limitMiB >= 0 && bytes <= limitMiB * MiB;
}

export function requiresConfirmation(bytes: number, limits: Limits = DEFAULT_LIMITS): boolean {
  return !withinBudget(bytes, limits.readMiB);
}

export function highlightFor(
  extension: string, bytes: number, text: string, limits: Limits = DEFAULT_LIMITS,
): FileType['language'] {
  const type = fileTypeFor(extension);
  if (!type?.preview || !type.language || !withinBudget(bytes, limits.highlightMiB)) return null;
  if (!Number.isSafeInteger(limits.lineUnits) || limits.lineUnits < 0) return null;

  // Avoid allocating an array of all lines. Bail out early on minified input.
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13) length = 0;
    else if (++length > limits.lineUnits) return null;
  }
  return type.language;
}
