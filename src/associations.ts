import { allTypes, normalizeCustom } from "./policy";

type Status = "registered" | "unselected" | "pending" | "failed";

// The host owns registrations until plugin unload. Keep the startup results
// separate from preferences so edits cannot claim an association prematurely.
export class Associations {
  private readonly startup = new Map<string, boolean>();

  constructor(selected: readonly string[], register: (extension: string) => void, custom: readonly string[] = []) {
    const wanted = new Set(selected);
    for (const { extension, preview } of allTypes(custom)) {
      if (!preview || !wanted.has(extension)) continue;
      try {
        register(extension);
        this.startup.set(extension, true);
      } catch {
        this.startup.set(extension, false);
      }
    }
  }

  status(extension: string, selected: readonly string[]): Status {
    if (!selected.includes(extension)) return this.startup.get(extension) ? "pending" : "unselected";
    if (!this.startup.has(extension)) return "pending";
    return this.startup.get(extension) ? "registered" : "failed";
  }

  // Deleted custom types have no row, but a successful registration still
  // belongs to the host until plugin unload. Failed attempts need no release.
  pendingRemoved(selected: readonly string[], custom: readonly string[]): string[] {
    return [...this.startup.keys()].filter(extension =>
      normalizeCustom(extension) && !custom.includes(extension) && this.status(extension, selected) === "pending");
  }

  failures(): string[] {
    return [...this.startup].filter(([, ok]) => !ok).map(([ext]) => "." + ext);
  }
}
