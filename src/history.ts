import type { App } from "obsidian";

const KEY = "fast-code-viewer:positions:v1";
const CAPACITY = 64;
const HASH = /^[0-9a-f]{64}$/;

export interface Revision {
  key: string;
  version: string;
}

interface Saved extends Revision {
  sourceOffset: number;
}

function valid(value: unknown): value is Saved {
  if (!value || typeof value !== "object") return false;
  const { key, version, sourceOffset } = value as Saved;
  return typeof key === "string" && HASH.test(key) && typeof version === "string" && HASH.test(version)
    && Number.isSafeInteger(sourceOffset) && sourceOffset > 0;
}

async function hash(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  // Newer desktop runtimes can format the digest without a string per byte.
  const result: Uint8Array & { toHex?: () => string } = new Uint8Array(digest);
  return result.toHex?.() ?? Array.from(result, n => n.toString(16).padStart(2, "0")).join("");
}

// Web Crypto copies its input. For large files only give it one chunk
// at a time. The fingerprint covers the entire byte sequence, including BOM.
async function fingerprint(data: ArrayBuffer, current: () => boolean): Promise<string | null> {
  const chunk = 1024 * 1024;
  if (data.byteLength <= chunk) return hash(data);
  const parts: string[] = [];
  for (let i = 0; i < data.byteLength; i += chunk) {
    if (i && !current()) return null;
    parts.push(await hash(new Uint8Array(data, i, Math.min(data.byteLength - i, chunk))));
  }
  return current() ? hash(new TextEncoder().encode(parts.join(""))) : null;
}

export class ReadingHistory {
  private readonly records = new Map<string, Saved>();
  private latest?: Saved;
  private dirty = false;

  constructor(private readonly app: Pick<App, "loadLocalStorage" | "saveLocalStorage">) {
    try {
      const raw: unknown = app.loadLocalStorage(KEY);
      if (Array.isArray(raw)) {
        for (const entry of raw.slice(-CAPACITY)) {
          if (!valid(entry)) continue;
          const { key, version, sourceOffset } = entry;
          if (Object.keys(entry).length !== 3) this.dirty = true;
          this.records.delete(key);
          this.latest = { key, version, sourceOffset };
          this.records.set(key, this.latest);
        }
        // Invalid, duplicate and over-capacity entries need a clean rewrite.
        if (this.records.size !== raw.length) this.dirty = true;
      }
    } catch { /* A storage failure must not prevent reading. */ }
  }

  identify(path: string, data: ArrayBuffer, current: () => boolean): Promise<Revision | null> | null {
    if (!globalThis.crypto?.subtle || !current()) return null;
    return Promise.all([hash(new TextEncoder().encode(path)), fingerprint(data, current)])
      .then(([key, version]) => version && current() ? { key, version } : null, () => null);
  }

  // A negative result means the prior revision needs a visible reset.
  resume(item: Revision): number {
    const record = this.records.get(item.key);
    if (!record) return 0;
    if (record.version !== item.version) {
      this.save(item, 0);
      return -1;
    }
    this.save(item, record.sourceOffset);
    return record.sourceOffset;
  }

  save(item: Revision, sourceOffset: number): void {
    if (!Number.isSafeInteger(sourceOffset) || sourceOffset < 0) return;
    const { key, version } = item;
    // An identical older record must still move to the end for LRU eviction.
    if (!this.dirty && this.latest?.key === key && this.latest.version === version &&
        this.latest.sourceOffset === sourceOffset) return;
    if (!this.records.delete(key) && !sourceOffset && !this.dirty) return;
    if (sourceOffset) this.records.set(key, { key, version, sourceOffset });
    if (this.records.size > CAPACITY) this.records.delete(this.records.keys().next().value!);
    const rows = [...this.records.values()];
    this.latest = rows[rows.length - 1];
    try {
      this.app.saveLocalStorage(KEY, rows.length ? rows : null);
      this.dirty = false;
    } catch {
      // Keep the session position but retry even if the next save is identical.
      this.dirty = true;
    }
  }
}
