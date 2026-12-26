import type { Text } from "@codemirror/state";
import type { Stat } from "obsidian";
import type { Revision } from "./history";

// A fresh holder per multi-pane event. Never put views, selections, promises
// or callbacks here: the only reusable value is CodeMirror's immutable text.
export interface SharedDocument {
  doc?: Text;
}

// A single read, shared only by panes responding to the same vault event.
// Each pane checks its own revision, settings and approval before consuming it.
export interface ReadInput {
  current?: () => boolean;
  stat?: Promise<Stat | null>;
  data?: Promise<ArrayBuffer>;
  identity?: Promise<Revision | null> | null;
  text?: string | null;
  mounting?: boolean;
  document?: SharedDocument;
}

// One timer per save. A new save gets a fresh batch even if the old file's
// path, size and mtime are identical. No pane retains a completed batch.
export class SaveBatch {
  private readonly panes = new Map<() => boolean, (input: ReadInput) => void>();
  private timer?: number;

  schedule(current: () => boolean, start: (input: ReadInput) => void): () => void {
    this.panes.set(current, start);
    this.timer ??= window.setTimeout(() => {
      // Cancelling the first pane must not stop hashing for its neighbours.
      const checks = Array.from(this.panes.keys());
      const input: ReadInput = { current: () => checks.some(check => check()) };
      if (checks.length > 1) input.document = {};
      for (const [valid, run] of this.panes) if (valid()) run(input);
      this.panes.clear();
    }, 150);
    return () => {
      this.panes.delete(current);
      if (!this.panes.size) window.clearTimeout(this.timer);
    };
  }
}
