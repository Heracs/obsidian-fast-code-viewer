// @vitest-environment node
import { expect, it, vi } from "vitest";
import { MemoryTrace } from "../benchmarks/memory";

it("keeps independent byte peaks, separates idle time and omits document contents", () => {
  const usage = vi.spyOn(process, "memoryUsage");
  const mock = (rss: number, heapUsed: number, external: number) =>
    usage.mockReturnValue({ rss, heapUsed, external, arrayBuffers: 0, heapTotal: 999 });
  try {
    mock(100, 42, 5);
    const trace = new MemoryTrace();
    const doc = { text: "not part of the report" };
    trace.track({ doc }, doc);
    mock(130, 30, 25);
    trace.sample();
    mock(150, 23, 7);
    expect(trace.report(5)).toEqual({
      event: "memory", elapsedSeconds: 5, opened: 1, editors: 1, documents: 1,
      peak: { rss: 130, heapUsed: 42, external: 25 }, current: { rss: 150, heapUsed: 23, external: 7 },
    });
    const fresh = new MemoryTrace();
    expect(fresh.report(0).opened).toBe(0);
  } finally {
    usage.mockRestore();
  }
});
