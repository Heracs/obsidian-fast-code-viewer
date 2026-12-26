// Developer probe only. All values are process-wide byte counts. Never retain
// a strong reference to a source document, view, DOM tree, or user path.
export type Memory = Pick<NodeJS.MemoryUsage, 'rss' | 'heapUsed' | 'external'>;

export function snapshot(): Memory {
  const { rss, heapUsed, external } = process.memoryUsage();
  return { rss, heapUsed, external };
}

export class MemoryTrace {
  private readonly editors: WeakRef<object>[] = [];
  private readonly documents: WeakRef<object>[] = [];
  private peak = snapshot();

  sample(): Memory {
    const current = snapshot();
    for (const key of ['rss', 'heapUsed', 'external'] as const) {
      this.peak[key] = Math.max(this.peak[key], current[key]);
    }
    return current;
  }

  track(editor: object, doc: object) {
    this.editors.push(new WeakRef(editor));
    this.documents.push(new WeakRef(doc));
  }

  report(elapsedSeconds: number) {
    const alive = (refs: WeakRef<object>[]) => refs.filter(ref => ref.deref() !== undefined).length;
    return {
      event: 'memory' as const, elapsedSeconds, peak: { ...this.peak }, current: snapshot(),
      opened: this.editors.length, editors: alive(this.editors), documents: alive(this.documents),
    };
  }
}

export type MemoryReport = ReturnType<MemoryTrace['report']>;
