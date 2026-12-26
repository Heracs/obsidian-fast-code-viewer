// @vitest-environment node
import { expect, it, vi } from "vitest";
import { ReadingHistory } from "../src/history";

const storage = (raw: unknown = null) => ({
  loadLocalStorage: vi.fn(() => raw),
  saveLocalStorage: vi.fn((_key: string, data: unknown) => { raw = data; }),
});

const revision = (n: number) => ({ key: n.toString(16).padStart(64, "0"), version: "f".repeat(64) });

it("uses only digests and source offsets across restarts, invalidating same-size changes", async () => {
  const app = storage();
  const history = new ReadingHistory(app);
  const path = "sample-folder/example.xml";
  const text = "<sample>中</sample>";
  const bytes = new TextEncoder().encode(text).buffer;
  const identify = (where: string) => history.identify(where, bytes, () => true);
  const item = (await identify(path))!;
  history.save(item, 13);
  const raw = app.loadLocalStorage();
  expect(raw).toEqual([{ key: expect.stringMatching(/^[0-9a-f]{64}$/),
    version: expect.stringMatching(/^[0-9a-f]{64}$/), sourceOffset: 13 }]);
  expect(JSON.stringify(raw)).not.toContain(path);
  expect(JSON.stringify(raw)).not.toContain(text);
  expect(app.saveLocalStorage).toHaveBeenCalledWith("fast-code-viewer:positions:v1", raw);

  const reopened = new ReadingHistory(app);
  expect(reopened.resume((await identify("elsewhere.xml"))!)).toBe(0);
  expect(reopened.resume((await identify(path))!)).toBe(13);
  new Uint8Array(bytes)[1] = 0x72;
  expect(reopened.resume((await identify(path))!)).toBe(-1);
  expect(app.loadLocalStorage()).toBeNull();
});

it("covers middle and final chunks without keeping superseded work running", async () => {
  const history = new ReadingHistory(storage());
  const bytes = new Uint8Array(2 * 1024 * 1024 + 1);
  const id = () => history.identify("file.xml", bytes.buffer, () => true);
  const a = await id();
  bytes[1234567] = 1;
  const b = await id();
  bytes[bytes.length - 1] = 1;
  const c = await id();
  expect(a?.version).not.toEqual(b?.version);
  expect(c?.version).not.toEqual(b?.version);
  const current = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  expect(await history.identify("file.xml", bytes.buffer, current)).toBeNull();
  expect(current).toHaveBeenCalledTimes(2);
});

it("bounds storage, refreshes recency, and drops invalid or extra fields", () => {
  const app = storage([
    null, 1, { ...revision(3), sourceOffset: -1 }, { ...revision(4), sourceOffset: 1.3 },
    { key: "bad", version: "no", sourceOffset: 1 },
    { ...revision(1), sourceOffset: 2, query: "secret" },
  ]);
  const history = new ReadingHistory(app);
  expect(history.resume(revision(1))).toBe(2);
  expect(app.loadLocalStorage()).toEqual([{ ...revision(1), sourceOffset: 2 }]);
  for (let i = 2; i <= 64; i++) history.save(revision(i), 3);
  expect(history.resume(revision(1))).toBe(2);
  history.save(revision(65), 5);
  expect(app.loadLocalStorage()).toHaveLength(64);
  expect(history.resume(revision(2))).toBe(0);
  expect(history.resume(revision(1))).toBe(2);
  history.save(revision(1), 0);
  expect(history.resume(revision(1))).toBe(0);
});

it("keeps session position usable if storage cannot be read or written", () => {
  const unavailable = () => { throw new Error("unavailable"); };
  const history = new ReadingHistory({ loadLocalStorage: unavailable, saveLocalStorage: unavailable });
  history.save(revision(7), 24);
  expect(history.resume(revision(7))).toBe(24);
});

it("does not rewrite a clean, most recent position during repeated reopens and scrolls", () => {
  const app = storage([{ ...revision(1), sourceOffset: 7 }, { ...revision(2), sourceOffset: 8 }]);
  const history = new ReadingHistory(app);
  for (let i = 0; i < 21; i++) {
    expect(history.resume(revision(2))).toBe(8);
    history.save(revision(2), 8);
  }
  expect(app.saveLocalStorage).not.toHaveBeenCalled();

  // Touching an older item must still make it most recent after restart.
  expect(history.resume(revision(1))).toBe(7);
  expect(app.loadLocalStorage()).toEqual([
    { ...revision(2), sourceOffset: 8 }, { ...revision(1), sourceOffset: 7 },
  ]);
  const restarted = new ReadingHistory(app);
  expect(restarted.resume(revision(1))).toBe(7);
  expect(app.saveLocalStorage).toHaveBeenCalledTimes(1);
  restarted.save(revision(1), 9);
  const changed = { ...revision(1), version: "0".repeat(64) };
  restarted.save(changed, 9);
  expect(app.saveLocalStorage).toHaveBeenCalledTimes(3);
  expect(restarted.resume(changed)).toBe(9);
  restarted.save(changed, 0);
  restarted.save(changed, 0);
  expect(restarted.resume(revision(2))).toBe(8);
  expect(app.saveLocalStorage).toHaveBeenCalledTimes(4);
});

it("retries failed storage and sanitizes duplicate positions before skipping writes", () => {
  const app = storage([
    { ...revision(1), sourceOffset: 7 }, { ...revision(2), sourceOffset: 8 },
    { ...revision(1), sourceOffset: 9, extra: true },
  ]);
  const history = new ReadingHistory(app);
  app.saveLocalStorage.mockImplementationOnce(() => { throw Error("temporary"); });
  for (let i = 0; i < 3; i++) expect(history.resume(revision(1))).toBe(9);
  expect(app.saveLocalStorage).toHaveBeenCalledTimes(2);
  expect(app.loadLocalStorage()).toEqual([
    { ...revision(2), sourceOffset: 8 }, { ...revision(1), sourceOffset: 9 },
  ]);
});

it("keeps the exact S4 path and content identity across the chunk boundary", async () => {
  const { createHash } = await import("node:crypto");
  const hash = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");
  const path = "folder/中文🚲.xml";
  const history = new ReadingHistory(storage());
  const chunk = 1024 * 1024;
  const data = new Uint8Array(chunk + 1);
  data.set([0xef, 0xbb, 0xbf]);
  data[chunk] = 32;
  const head = data.slice(0, chunk);
  expect(await history.identify(path, head.buffer, () => true)).toEqual({
    key: hash(path), version: hash(head),
  });
  expect(await history.identify(path, data.buffer, () => true)).toEqual({
    key: hash(path), version: hash(hash(head) + hash(data.subarray(chunk))),
  });
});

it("does not publish work superseded during hashing, even for a single chunk", async () => {
  const history = new ReadingHistory(storage());
  let active = true;
  const id = history.identify("example.xml", new ArrayBuffer(3), () => active);
  active = false;
  expect(await id).toBeNull();
});
