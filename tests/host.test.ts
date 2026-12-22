// @vitest-environment jsdom
import type { App, Menu, PluginManifest, WorkspaceLeaf } from "obsidian";
import { TFile } from "obsidian";
import { beforeEach, expect, it, vi } from "vitest";
import FastCodeViewer from "../src/main";
import { CodeFileView, VIEW_TYPE } from "../src/view";
import { mountViewer } from "../src/viewer";

const host = vi.hoisted(() => ({
  read: vi.fn<(file: TFile) => Promise<string>>(),
  registerExtensions: vi.fn(),
  registerView: vi.fn(),
  registerEvent: vi.fn(),
  notice: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("obsidian", () => ({
  Plugin: class {
    app: App;
    constructor(app: App) { this.app = app; }
    registerExtensions = host.registerExtensions;
    registerView = host.registerView;
    registerEvent = host.registerEvent;
  },
  FileView: class {
    app = { vault: { read: host.read } };
    contentEl = document.createElement("div");
    async onClose() {}
  },
  TFile: class {},
  Notice: host.notice,
}));

vi.mock("../src/viewer", () => ({
  mountViewer: vi.fn((parent: HTMLElement, text: string) => {
    parent.textContent = text;
    return host.dispose;
  }),
}));

const file = (extension = "xml", size = 10) =>
  Object.assign(new TFile(), { extension, path: `test.${extension}`, stat: { size } });
const view = () => new CodeFileView({} as WorkspaceLeaf);

beforeEach(() => {
  vi.resetAllMocks();
  host.read.mockResolvedValue("<r/>");
});

it("opens silently when both file associations register", () => {
  const app = { workspace: { on: vi.fn() } } as unknown as App;
  new FastCodeViewer(app, {} as PluginManifest).onload();
  expect(host.notice).not.toHaveBeenCalled();
});

it("combines registration failures into one temporary notice without private details", () => {
  host.registerExtensions.mockImplementation(() => { throw new Error("private path"); });
  const app = { workspace: { on: vi.fn() } } as unknown as App;
  new FastCodeViewer(app, {} as PluginManifest).onload();
  expect(host.notice).toHaveBeenCalledTimes(1);
  const [message, duration] = host.notice.mock.calls[0]!;
  expect(message).toContain(".xml");
  expect(message).toContain(".json");
  expect(message).toContain("Open in Fast Code Viewer");
  expect(message).not.toContain("private path");
  expect(duration).toBeGreaterThan(0);
});

it("keeps a manual menu when XML is occupied and registers JSON separately", async () => {
  host.registerExtensions.mockImplementationOnce(() => { throw new Error("occupied"); });
  const on = vi.fn<(event: string, cb: (menu: Menu, file: TFile) => void) => object>()
    .mockReturnValue({});
  const setViewState = vi.fn();
  const workspace = { on, getLeaf: vi.fn(() => ({ setViewState })) };
  new FastCodeViewer({ workspace } as unknown as App, {} as PluginManifest).onload();
  expect(host.registerView).toHaveBeenCalledWith(VIEW_TYPE, expect.any(Function));
  expect(host.registerExtensions.mock.calls).toEqual([[["xml"], VIEW_TYPE], [["json"], VIEW_TYPE]]);
  expect(on).toHaveBeenCalledWith("file-menu", expect.any(Function));
  expect(host.registerEvent).toHaveBeenCalledWith(on.mock.results[0]!.value);
  const [message] = host.notice.mock.calls[0]!;
  expect(message).toContain(".xml");
  expect(message).not.toContain(".json");

  const item = {
    setTitle: vi.fn().mockReturnThis(),
    setIcon: vi.fn().mockReturnThis(),
    onClick: vi.fn<(handler: () => Promise<void>) => void>(),
  };
  const menu = { addItem: (cb: (i: typeof item) => void) => cb(item) } as unknown as Menu;
  const show = on.mock.calls[0]![1];
  show(menu, file("png"));
  expect(item.onClick).not.toHaveBeenCalled();
  for (const extension of ["xml", "log"]) {
    show(menu, file(extension));
    expect(message).toContain(item.setTitle.mock.lastCall![0]);
    await item.onClick.mock.lastCall![0]();
    expect(setViewState).toHaveBeenLastCalledWith({
      type: VIEW_TYPE, active: true, state: { file: `test.${extension}` },
    });
  }
  expect(host.notice).toHaveBeenCalledTimes(1);
});

it("does not read unsupported files or large files without explicit confirmation", async () => {
  const reader = view();
  await reader.onLoadFile(file("png"));
  expect(host.read).not.toHaveBeenCalled();
  const large = file("xml", 21 * 1024 * 1024);
  await reader.onLoadFile(large);
  expect(host.read).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("21.0 MiB");
  reader.contentEl.querySelector("button")!.click();
  await Promise.resolve();
  expect(host.read).toHaveBeenCalledExactlyOnceWith(large);
  expect(reader.contentEl.textContent).toBe("<r/>");
});

it("discards stale confirmations and superseded reads", async () => {
  const reader = view();
  await reader.onLoadFile(file("xml", 50 * 1024 * 1024));
  const oldConfirmation = reader.contentEl.querySelector("button")!;
  let resolve!: (value: string) => void;
  host.read.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const pending = reader.onLoadFile(file("txt"));
  oldConfirmation.click();
  await reader.onLoadFile(file());
  resolve("old file");
  await pending;
  expect(host.read).toHaveBeenCalledTimes(2);
  expect(reader.contentEl.textContent).toBe("<r/>");
});

it("offers a retry without disclosing error details", async () => {
  const reader = view();
  host.read.mockRejectedValueOnce(new Error("private path"));
  await reader.onLoadFile(file());
  expect(reader.contentEl.textContent).not.toContain("private path");
  reader.contentEl.querySelector("button")!.click();
  await Promise.resolve();
  expect(reader.contentEl.textContent).toBe("<r/>");
});

it("falls back to plain text without reading the file twice if highlighting fails", async () => {
  const reader = view();
  const mount = vi.mocked(mountViewer);
  mount.mockImplementationOnce(() => { throw new Error("language unavailable"); });
  await reader.onLoadFile(file());
  expect(host.read).toHaveBeenCalledTimes(1);
  expect(mount).toHaveBeenNthCalledWith(1, reader.contentEl, "<r/>", "xml");
  expect(mount).toHaveBeenNthCalledWith(2, reader.contentEl, "<r/>", null);
  expect(reader.contentEl.textContent).toBe("<r/>");
});

it("releases each reader once and ignores pending work after close", async () => {
  class TestView extends CodeFileView {
    close() { return this.onClose(); }
  }
  const reader = new TestView({} as WorkspaceLeaf);
  for (let i = 0; i < 20; i++) {
    await reader.onLoadFile(file());
    await reader.onUnloadFile();
  }
  const pending = reader.onLoadFile(file());
  await reader.close();
  await pending;
  expect(reader.contentEl.childElementCount).toBe(0);
  expect(reader.contentEl.textContent).toBe("");
  expect(host.dispose).toHaveBeenCalledTimes(20);
});

it("finishes the host transition before I/O and ignores old failures even on A → B → A", async () => {
  const reader = view();
  const a = file("xml");
  let failOld!: (reason: Error) => void;
  let finishB!: (value: string) => void;
  host.read
    .mockReturnValueOnce(new Promise((_, reject) => { failOld = reject; }))
    .mockReturnValueOnce(new Promise(resolve => { finishB = resolve; }))
    .mockResolvedValueOnce("<new/>");
  // Both transitions must resolve without waiting for any older read.
  await reader.onLoadFile(a);
  expect(reader.contentEl.textContent).toContain("Loading");
  await reader.onLoadFile(file("json"));
  await reader.onLoadFile(a);
  finishB("{}");
  failOld(new Error("stale error"));
  await Promise.resolve();
  expect(reader.contentEl.textContent).toBe("<new/>");
  expect(mountViewer).toHaveBeenCalledTimes(1);
  expect(reader.contentEl.querySelector("button")).toBeNull();
});

it("does not mount a reader after closing a tab during I/O, even with another tab open", async () => {
  const first = view();
  const second = view();
  const same = file("xml");
  let finish!: (value: string) => void;
  host.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await first.onLoadFile(same);
  await second.onLoadFile(same);
  await first.onUnloadFile();
  finish("late");
  await Promise.resolve();
  expect(first.contentEl.childElementCount).toBe(0);
  expect(second.contentEl.textContent).toBe("<r/>");
  expect(mountViewer).toHaveBeenCalledTimes(1);
  expect(host.dispose).not.toHaveBeenCalled();
});

it("only uses vault.read through open, retry, rename and unload", async () => {
  const reader = view();
  const accesses: PropertyKey[] = [];
  // Record attempted API access even when the reader catches a host exception.
  Object.defineProperty(reader.app, "vault", {
    value: new Proxy({ read: host.read }, {
      get(target, key) {
        accesses.push(key);
        return Reflect.get(target, key);
      },
    }),
  });
  const original = file("xml");
  host.read.mockRejectedValueOnce(new Error("unavailable"));
  await reader.onLoadFile(original);
  reader.contentEl.querySelector("button")!.click();
  await Promise.resolve();
  await reader.onRename(file("json"));
  await reader.onRename(file("png"));
  expect(reader.contentEl.textContent).toContain("not supported");
  await reader.onUnloadFile();
  expect(accesses).toEqual(["read", "read", "read"]);
  expect(host.read).toHaveBeenCalledTimes(3);
});

it("rechecks the file size before accepting a pending large-file confirmation", async () => {
  const reader = view();
  const large = file("xml", 21 * 1024 * 1024);
  await reader.onLoadFile(large);
  const first = reader.contentEl.querySelector("button")!;
  large.stat.size *= 2;
  first.click();
  expect(host.read).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("42.0 MiB");
  const current = reader.contentEl.querySelector("button")!;
  current.click();
  current.click();
  await Promise.resolve();
  expect(host.read).toHaveBeenCalledExactlyOnceWith(large);
  await reader.onUnloadFile();
});
