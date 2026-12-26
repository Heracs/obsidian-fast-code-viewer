// @vitest-environment jsdom
import type { App, Menu, PluginManifest, WorkspaceLeaf } from "obsidian";
import { TFile } from "obsidian";
import { beforeEach, expect, it, vi } from "vitest";
import FastCodeViewer from "../src/main";
import { CodeFileView, VIEW_TYPE } from "../src/view";
import { ReadingHistory } from "../src/history";
import { SaveBatch } from "../src/refresh";
import * as reading from "../src/reading";
import * as policy from "../src/policy";
import { mountViewer } from "../src/viewer";
import { DEFAULT_LIMITS, FILE_TYPES } from "../src/policy";
import { t } from "../src/i18n";

const host = vi.hoisted(() => ({
  language: "en",
  read: vi.fn<(file: TFile) => Promise<ArrayBuffer>>(),
  registerExtensions: vi.fn(),
  registerView: vi.fn<(name: string, create: (leaf: WorkspaceLeaf) => CodeFileView) => void>(),
  registerEvent: vi.fn(),
  notice: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("obsidian", () => ({
  getLanguage: () => host.language,
  PluginSettingTab: class {},
  Plugin: class {
    register = vi.fn();
    addSettingTab = vi.fn();
    addCommand = vi.fn();
    loadData = vi.fn(async () => null);
    app: App;
    constructor(app: App) { this.app = app; }
    registerExtensions = host.registerExtensions;
    registerView = host.registerView;
    registerEvent = host.registerEvent;
  },
  FileView: class {
    app = { vault: { readBinary: host.read } };
    contentEl = document.createElement("div");
    async onClose() {}
  },
  TFile: class {},
  Notice: host.notice,
}));

vi.mock("../src/viewer", () => ({
  mountViewer: vi.fn((parent: HTMLElement, text: string) => {
    parent.textContent = text;
    return Object.assign(host.dispose, { setTypography: vi.fn() });
  }),
}));

const binary = (text: string) => new TextEncoder().encode(text).buffer;
const file = (extension = "xml", size = 10) =>
  Object.assign(new TFile(), { extension, path: `test.${extension}`, stat: { size } });
const view = () => new CodeFileView({} as WorkspaceLeaf);

beforeEach(() => {
  vi.resetAllMocks();
  host.language = "en";
  host.read.mockResolvedValue(binary("<r/>"));
});

it("opens silently when both file associations register", async () => {
  const app = { workspace: { on: vi.fn() } } as unknown as App;
  await new FastCodeViewer(app, {} as PluginManifest).onload();
  expect(host.notice).not.toHaveBeenCalled();
});

it("combines registration failures into one temporary notice without private details", async () => {
  host.registerExtensions.mockImplementation(() => { throw new Error("private path"); });
  const app = { workspace: { on: vi.fn() } } as unknown as App;
  await new FastCodeViewer(app, {} as PluginManifest).onload();
  expect(host.notice).toHaveBeenCalledTimes(1);
  const [message, duration] = host.notice.mock.calls[0]!;
  expect(message).toContain(".xml");
  expect(message).toContain(".json");
  expect(message).toContain("Open in Fast Code Viewer");
  expect(message).not.toContain("private path");
  expect(duration).toBeGreaterThan(0);
});

it.each(["en", "zh"])("keeps a localized manual menu when XML is occupied in %s", async language => {
  host.language = language;
  host.registerExtensions.mockImplementationOnce(() => { throw new Error("occupied"); });
  const on = vi.fn<(event: string, cb: (menu: Menu, file: TFile) => void) => object>()
    .mockReturnValue({});
  const setViewState = vi.fn();
  const workspace = { on, getLeaf: vi.fn(() => ({ setViewState })) };
  await new FastCodeViewer({ workspace } as unknown as App, {} as PluginManifest).onload();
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
  for (const { extension } of FILE_TYPES) {
    show(menu, file(extension));
    expect(item.setTitle).toHaveBeenLastCalledWith(t("openMenu"));
    expect(message).toContain(item.setTitle.mock.lastCall![0]);
    await item.onClick.mock.lastCall![0]();
    expect(setViewState).toHaveBeenLastCalledWith({
      type: VIEW_TYPE, active: true, state: { file: `test.${extension}` },
    });
  }
  expect(host.notice).toHaveBeenCalledTimes(1);
});

it("registers opted-in scripts independently and keeps all readable on conflicts", async () => {
  const scripts = ["py", "pyw", "pl", "pm", "perl"];
  host.registerExtensions.mockImplementation(([ext]: string[]) => {
    if (ext === "pl" || ext === "pyw") throw new Error("occupied");
  });
  const app = { workspace: { on: vi.fn() } } as unknown as App;
  const plugin = new FastCodeViewer(app, {} as PluginManifest);
  vi.mocked(plugin.loadData).mockResolvedValue({ defaultOpen: scripts.map(ext => "." + ext.toUpperCase()) });
  await plugin.onload();
  expect(host.registerExtensions.mock.calls).toEqual(scripts.map(ext => [[ext], VIEW_TYPE]));
  expect(host.notice).toHaveBeenCalledExactlyOnceWith(t("blocked", { extensions: ".pyw, .pl" }), 8000);
  const reader = host.registerView.mock.calls[0]![1]({} as WorkspaceLeaf);
  for (const ext of scripts) {
    const source = "# " + ext + "\r\n# 原文 🔍\n";
    host.read.mockResolvedValueOnce(binary(source));
    await reader.onLoadFile(file(ext.toUpperCase()));
    await vi.waitFor(() => expect(reader.contentEl.textContent).toBe(source), { interval: 1 });
    expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, source, ext.startsWith("py") ? "python" : "perl", true, undefined);
    expect(reader.contentEl.textContent).toBe(source);
  }
  expect(host.read).toHaveBeenCalledTimes(scripts.length);
});

it("omits disabled types from registration, menus, opens and renames", async () => {
  const on = vi.fn<(event: string, cb: (menu: Menu, file: TFile) => void) => object>();
  const plugin = new FastCodeViewer({ workspace: { on } } as unknown as App, {} as PluginManifest);
  vi.mocked(plugin.loadData).mockResolvedValue({
    defaultOpen: ["py", "xml", "json"], disabledPreview: [".Py", "XML"], disabledHighlight: [".json"],
  });
  await plugin.onload();
  expect(host.registerExtensions.mock.calls).toEqual([[["json"], VIEW_TYPE]]);
  const addItem = vi.fn();
  const show = on.mock.calls[0]![1];
  const reader = host.registerView.mock.calls[0]![1]({} as WorkspaceLeaf);
  for (const ext of ["PY", "xml"]) {
    show({ addItem } as unknown as Menu, file(ext));
    await reader.onLoadFile(file(ext));
    expect(reader.contentEl.textContent).toBe(t("previewDisabled"));
  }
  expect(host.read).not.toHaveBeenCalled();
  expect(addItem).not.toHaveBeenCalled();
  await reader.onRename(file("JSON"));
  await vi.waitFor(() => expect(reader.contentEl.textContent).toBe("<r/>"), { interval: 1 });
  expect(mountViewer).toHaveBeenCalledWith(reader.contentEl, "<r/>", "json", false, undefined);
  await reader.onRename(file("py"));
  expect(host.read).toHaveBeenCalledTimes(1);
  expect(host.dispose).toHaveBeenCalledOnce();
  expect(reader.contentEl.textContent).toBe(t("previewDisabled"));
});

it("honors a preview opt-out before confirmation and before mounting an in-flight read", async () => {
  const prefs = { limits: DEFAULT_LIMITS, disabledPreview: [] as string[], disabledHighlight: [] };
  const reader = new CodeFileView({} as WorkspaceLeaf, () => prefs);
  await reader.onLoadFile(file("PM", 21 * 1024 * 1024));
  prefs.disabledPreview.push("pm");
  reader.contentEl.querySelector("button")!.click();
  expect(host.read).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toBe(t("previewDisabled"));
  let finish!: (value: ArrayBuffer) => void;
  host.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await reader.onLoadFile(file("pyw"));
  prefs.disabledPreview.push("pyw");
  finish(binary("# late"));
  await Promise.resolve();
  expect(host.read).toHaveBeenCalledOnce();
  expect(mountViewer).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toBe(t("previewDisabled"));
});

it.each(FILE_TYPES.filter(type => type.language))("applies .$extension highlight preferences without bypassing the budget", async ({ extension: ext, language }) => {
  const prefs = { limits: { ...DEFAULT_LIMITS }, disabledPreview: [], disabledHighlight: [ext] };
  const reader = new CodeFileView({} as WorkspaceLeaf, () => prefs);
  const item = file(ext.toUpperCase());
  await reader.onLoadFile(item);
  expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", language, false, undefined);
  prefs.disabledHighlight = [];
  await reader.onLoadFile(item);
  expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", language, true, undefined);
  prefs.limits.lineUnits = 3;
  await reader.onLoadFile(item);
  expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", null, false, t("highlightLimit"));
  expect(host.read).toHaveBeenCalledTimes(3);
});

it("does not read unsupported files or large files without explicit confirmation", async () => {
  const large = file("xml", 21 * 1024 * 1024);
  const { reader } = watchedReader(large);
  await reader.onLoadFile(file("png"));
  expect(host.read).not.toHaveBeenCalled();
  await reader.onLoadFile(large);
  expect(host.read).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("21.0 MiB");
  reader.contentEl.querySelector("button")!.click();
  await vi.waitFor(() => expect(reader.contentEl.textContent).toBe("<r/>"), { interval: 1 });
  expect(host.read).toHaveBeenCalledExactlyOnceWith(large);
  expect(reader.contentEl.textContent).toBe("<r/>");
});

it.each(["zh", "en"])("explains the rounded limit, cancellation and retry in %s", async language => {
  host.language = language;
  const reader = view();
  const action = (id: string) =>
    reader.contentEl.querySelector<HTMLButtonElement>('[data-fcv-action="' + id + '"]')!;
  await reader.onLoadFile(file("xml", 20 * 1024 * 1024 + 1));
  expect(reader.contentEl.textContent).toContain(language === "zh" ? "已超过自动读取上限" : "exceeds the automatic");
  expect(action("open-anyway").textContent).toBe(t("openAnyway"));
  expect(action("external").textContent).toBe(t("external"));
  expect(action("cancel").textContent).toBe(t("cancel"));
  action("cancel").click();
  expect(action("retry").textContent).toBe(t("retry"));
  expect(host.read).not.toHaveBeenCalled();
  host.read.mockRejectedValueOnce(new Error("private path"));
  await reader.onLoadFile(file());
  expect(reader.contentEl.querySelector("p")!.textContent).toBe(t("displayFailed"));
});

it("discards stale confirmations and superseded reads", async () => {
  const reader = view();
  await reader.onLoadFile(file("xml", 50 * 1024 * 1024));
  const oldConfirmation = reader.contentEl.querySelector("button")!;
  let resolve!: (value: ArrayBuffer) => void;
  host.read.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const pending = reader.onLoadFile(file("txt"));
  oldConfirmation.click();
  await reader.onLoadFile(file());
  resolve(binary("old file"));
  await pending;
  expect(host.read).toHaveBeenCalledTimes(2);
  expect(reader.contentEl.textContent).toBe("<r/>");
});

it("offers a retry without disclosing error details", async () => {
  const item = file();
  const { reader } = watchedReader(item);
  host.read.mockRejectedValueOnce(new Error("private path"));
  await reader.onLoadFile(item);
  expect(reader.contentEl.textContent).not.toContain("private path");
  reader.contentEl.querySelector("button")!.click();
  await vi.waitFor(() => expect(reader.contentEl.textContent).toBe("<r/>"), { interval: 1 });
});

it.each(FILE_TYPES.filter(type => type.language))("falls back to plain text without rereading .$extension if highlighting fails", async ({ extension, language }) => {
  const reader = view();
  const mount = vi.mocked(mountViewer);
  mount.mockImplementationOnce(() => { throw new Error("language unavailable"); });
  await reader.onLoadFile(file(extension));
  expect(host.read).toHaveBeenCalledTimes(1);
  expect(mount).toHaveBeenNthCalledWith(1, reader.contentEl, "<r/>", language, true, undefined);
  expect(mount).toHaveBeenNthCalledWith(2, reader.contentEl, "<r/>", null, false, t("highlightFailed"));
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
  let finishB!: (value: ArrayBuffer) => void;
  host.read
    .mockReturnValueOnce(new Promise((_, reject) => { failOld = reject; }))
    .mockReturnValueOnce(new Promise(resolve => { finishB = resolve; }))
    .mockResolvedValueOnce(binary("<new/>"));
  // Both transitions must resolve without waiting for any older read.
  await reader.onLoadFile(a);
  expect(reader.contentEl.textContent).toContain("Loading");
  await reader.onLoadFile(file("json"));
  await reader.onLoadFile(a);
  finishB(binary("{}"));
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
  let finish!: (value: ArrayBuffer) => void;
  host.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await first.onLoadFile(same);
  await second.onLoadFile(same);
  await first.onUnloadFile();
  finish(binary("late"));
  await Promise.resolve();
  expect(first.contentEl.childElementCount).toBe(0);
  expect(second.contentEl.textContent).toBe("<r/>");
  expect(mountViewer).toHaveBeenCalledTimes(1);
  expect(host.dispose).not.toHaveBeenCalled();
});

it("only uses metadata and vault.readBinary through open, retry, rename and unload", async () => {
  const reader = view();
  const accesses: PropertyKey[] = [];
  // Record attempted API access even when the reader catches a host exception.
  Object.defineProperty(reader.app, "vault", {
    value: new Proxy({
      readBinary: host.read, getFileByPath: () => original,
      adapter: { stat: async () => ({ type: "file", size: original.stat.size }) },
    }, {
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
  await vi.waitFor(() => expect(host.read).toHaveBeenCalledTimes(2), { interval: 1 });
  await reader.onRename(file("json"));
  await reader.onRename(file("png"));
  expect(reader.contentEl.textContent).toContain("not supported");
  await reader.onUnloadFile();
  expect(accesses).toEqual(["readBinary", "adapter", "getFileByPath", "readBinary", "getFileByPath", "readBinary"]);
  expect(host.read).toHaveBeenCalledTimes(3);
});

it("rechecks the file size before accepting a pending large-file confirmation", async () => {
  const large = file("xml", 21 * 1024 * 1024);
  const { reader, stat } = watchedReader(large);
  await reader.onLoadFile(large);
  const first = reader.contentEl.querySelector("button")!;
  stat.mockResolvedValue({ type: "file", size: large.stat.size * 2, mtime: 2 });
  first.click();
  await Promise.resolve();
  expect(host.read).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("42.0 MiB");
  const current = reader.contentEl.querySelector("button")!;
  current.click();
  current.click();
  await Promise.resolve();
  expect(host.read).toHaveBeenCalledExactlyOnceWith(large);
  await reader.onUnloadFile();
});

it("cancels before any read and rechecks the current type on retry", async () => {
  const reader = new CodeFileView({} as WorkspaceLeaf, () => ({
    limits: { readMiB: 1, highlightMiB: 5, lineUnits: 128 }, disabledPreview: [], disabledHighlight: [],
  }));
  const item = file("xml", 1024 * 1024 + 1);
  await reader.onLoadFile(item);
  const [confirm, cancel] = reader.contentEl.querySelectorAll("button");
  cancel!.click();
  confirm!.click();
  expect(reader.contentEl.textContent).toContain("cancelled");
  Object.assign(item, { extension: "zip" });
  reader.contentEl.querySelector("button")!.click();
  expect(host.read).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("not supported");
});

it("rejects disguised binary and malformed UTF-8 before creating a viewer", async () => {
  const reader = view();
  for (const data of [binary("a\0b"), new Uint8Array([0xc3, 0x28]).buffer]) {
    host.read.mockResolvedValueOnce(data);
    await reader.onLoadFile(file());
    expect(reader.contentEl.textContent).toContain("binary");
  }
  expect(mountViewer).not.toHaveBeenCalled();
});

it("uses current limits and the actual byte count on a metadata race", async () => {
  const reader = new CodeFileView({} as WorkspaceLeaf, () => ({
    limits: { readMiB: 1, highlightMiB: 1, lineUnits: 3 }, disabledPreview: [], disabledHighlight: [],
  }));
  host.read.mockResolvedValueOnce(binary("x".repeat(1024 * 1024 + 1)));
  await reader.onLoadFile(file("xml", 9));
  expect(mountViewer).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("size changed");
  await reader.onLoadFile(file());
  expect(mountViewer).toHaveBeenCalledWith(reader.contentEl, "<r/>", null, false, t("highlightLimit"));
});

it("does not register after unloading while preferences are still loading", async () => {
  const plugin = new FastCodeViewer({ workspace: { on: vi.fn() } } as unknown as App, {} as PluginManifest);
  let unload!: () => void;
  vi.mocked(plugin.register).mockImplementation(fn => { unload = fn; });
  const boot = plugin.onload();
  unload();
  await boot;
  expect(host.registerView).not.toHaveBeenCalled();
  expect(host.registerExtensions).not.toHaveBeenCalled();
});

it("respects custom associations, conflicts, manual-only defaults and disabled previews", async () => {
  const on = vi.fn<(event: string, cb: (menu: Menu, file: TFile) => void) => object>();
  const getLeaf = vi.fn(() => ({ setViewState: vi.fn() }));
  const plugin = new FastCodeViewer({ workspace: { on, getLeaf } } as unknown as App, {} as PluginManifest);
  vi.mocked(plugin.loadData).mockResolvedValue({
    customExtensions: [".Sensor", "metrics", "taskfile", "manual"],
    defaultOpen: ["SENSOR", "metrics", "taskfile", "sql"],
    disabledPreview: [".TASKFILE"],
  });
  host.registerExtensions.mockImplementation(([ext]: string[]) => {
    if (ext === "sensor") throw new Error("occupied");
  });
  await plugin.onload();
  expect(host.registerExtensions.mock.calls).toEqual([[["sql"], VIEW_TYPE], [["sensor"], VIEW_TYPE], [["metrics"], VIEW_TYPE]]);
  expect(host.notice).toHaveBeenCalledExactlyOnceWith(t("blocked", { extensions: ".sensor" }), 8000);
  const show = on.mock.calls[0]![1];
  const item = {
    setTitle: vi.fn().mockReturnThis(),
    setIcon: vi.fn().mockReturnThis(),
    onClick: vi.fn<(handler: () => Promise<void>) => void>(),
  };
  const menu = { addItem: (cb: (i: typeof item) => void) => cb(item) } as unknown as Menu;
  const reader = host.registerView.mock.calls[0]![1]({} as WorkspaceLeaf);
  for (const ext of ["taskfile", "unlisted", "zip", "canvas"]) {
    show(menu, file(ext));
    await reader.onLoadFile(file(ext));
  }
  expect(host.read).not.toHaveBeenCalled();
  expect(item.onClick).not.toHaveBeenCalled();
  for (const ext of ["Sensor", "METRICS", "manual"]) {
    const sample = file(ext);
    show(menu, sample);
    const open = item.onClick.mock.lastCall![0];
    await open();
    await reader.onLoadFile(sample);
    await vi.waitFor(() => expect(reader.contentEl.textContent).toBe("<r/>"), { interval: 1 });
    expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", null, false, undefined);
    // A menu callback captured before a rename must check the current type.
    Object.assign(sample, { extension: "exe", path: "test.exe" });
    await open();
  }
  expect(getLeaf).toHaveBeenCalledTimes(3);
  expect(host.read).toHaveBeenCalledTimes(3);
});

it("rechecks custom extensions on removal, retries, pending confirmations and in-flight reads", async () => {
  const prefs = {
    limits: DEFAULT_LIMITS, disabledPreview: [] as string[], disabledHighlight: [], customExtensions: ["sensor"],
  };
  const reader = new CodeFileView({} as WorkspaceLeaf, () => prefs);
  const large = file("sensor", 21 * 1024 * 1024);
  await reader.onLoadFile(large);
  const [confirm, cancel] = reader.contentEl.querySelectorAll("button");
  cancel!.click();
  confirm!.click();
  prefs.customExtensions = [];
  reader.contentEl.querySelector("button")!.click();
  expect(reader.contentEl.textContent).toContain("not supported");
  prefs.customExtensions = ["sensor"];
  await reader.onLoadFile(large);
  prefs.customExtensions = [];
  reader.contentEl.querySelector("button")!.click();
  expect(host.read).not.toHaveBeenCalled();
  prefs.customExtensions = ["sensor"];
  let finish!: (value: ArrayBuffer) => void;
  host.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await reader.onLoadFile(file("SENSOR"));
  prefs.customExtensions = [];
  finish(binary("late"));
  await Promise.resolve();
  expect(mountViewer).not.toHaveBeenCalled();
  expect(reader.contentEl.textContent).toContain("not supported");
  prefs.customExtensions = ["sensor"];
  await reader.onRename(file("sensor"));
  expect(mountViewer).toHaveBeenCalledOnce();
  prefs.disabledPreview.push("sensor");
  await reader.onRename(file("sensor"));
  expect(reader.contentEl.textContent).toBe(t("previewDisabled"));
  expect(host.dispose).toHaveBeenCalledOnce();
  expect(host.read).toHaveBeenCalledTimes(2);
});

it("rejects malformed and disguised binary content even for configured custom aliases", async () => {
  const reader = new CodeFileView({} as WorkspaceLeaf, () => ({
    limits: DEFAULT_LIMITS, disabledPreview: [], disabledHighlight: [], customExtensions: ["testdata", "exe"],
  }));
  await reader.onLoadFile(file("exe"));
  expect(host.read).not.toHaveBeenCalled();
  for (const payload of [binary("abc\0def"), new Uint8Array([0xc3, 0x28]).buffer]) {
    host.read.mockResolvedValueOnce(payload);
    await reader.onLoadFile(file("testdata"));
    expect(reader.contentEl.textContent).toBe(t("binary"));
  }
  expect(mountViewer).not.toHaveBeenCalled();
});

function testReader() {
  return Object.assign(vi.fn(), {
    captureAnchor: vi.fn(() => ({ sourceOffset: 12, offsetY: -2, scrollLeft: 9 })),
    restoreAnchor: vi.fn(() => true),
    showGoToLine: vi.fn(),
    goToEnd: vi.fn(),
    notify: vi.fn(),
    setTypography: vi.fn(),
  });
}

it("routes commands only to a loaded active viewer and resizes without reading again", async () => {
  let current: CodeFileView | null = null;
  const workspace = { on: vi.fn(), getActiveViewOfType: () => current };
  const plugin = new FastCodeViewer({ workspace } as unknown as App, {} as PluginManifest);
  await plugin.onload();
  const commands = vi.mocked(plugin.addCommand).mock.calls.map(([cmd]) => cmd);
  expect(commands.map(cmd => cmd.id)).toEqual(["go-to-line", "go-to-end", "refresh"]);
  const [line, end] = commands.map(cmd => cmd.checkCallback!);
  expect(line!(true)).toBe(false);
  current = host.registerView.mock.calls[0]![1]({} as WorkspaceLeaf);
  expect(end!(false)).toBe(false);
  const handle = testReader();
  vi.mocked(mountViewer).mockReturnValueOnce(handle);
  await current.onLoadFile(file());
  await vi.waitFor(() => expect(line!(true)).toBe(true), { interval: 1 });
  expect(handle.showGoToLine).not.toHaveBeenCalled();
  expect(handle.setTypography).toHaveBeenCalledWith({ fontPx: 15, lineHeight: 1.4 });
  line!(false);
  end!(false);
  expect(handle.showGoToLine).toHaveBeenCalledOnce();
  expect(handle.goToEnd).toHaveBeenCalledOnce();
  current.applyTypography({ fontPx: 14, lineHeight: 1.4 });
  expect(handle.setTypography).toHaveBeenLastCalledWith({ fontPx: 14, lineHeight: 1.4 });
  expect(host.read).toHaveBeenCalledOnce();
  await current.onUnloadFile();
  expect(end!(false)).toBe(false);
});

it("keeps only the active tab's scroll and rejects a changed revision on reopen", async () => {
  const storage = { loadLocalStorage: () => null, saveLocalStorage: vi.fn() };
  const history = new ReadingHistory(storage);
  const id = { key: "a".repeat(64), version: "b".repeat(64) };
  const identify = vi.spyOn(history, "identify").mockResolvedValue(id);
  let current: CodeFileView | null = null;
  const open = async () => {
    const reader = new CodeFileView({} as WorkspaceLeaf, undefined, history);
    Object.assign(reader.app, { workspace: { getActiveViewOfType: () => current } });
    const handle = testReader();
    vi.mocked(mountViewer).mockReturnValueOnce(handle);
    current = reader;
    await reader.onLoadFile(file());
    await Promise.resolve();
    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    reader.contentEl.append(scroller);
    return { reader, handle, scroll: () => scroller.dispatchEvent(new Event("scroll")) };
  };
  const first = await open();
  first.scroll();
  first.reader.flushPosition();
  const second = await open();
  expect(second.handle.restoreAnchor).toHaveBeenCalledWith({ sourceOffset: 12, offsetY: 0, scrollLeft: 0 }, true);
  second.handle.captureAnchor.mockReturnValue({ sourceOffset: 92, offsetY: 0, scrollLeft: 14 });
  first.scroll();
  expect(first.handle.captureAnchor).toHaveBeenCalledOnce();
  second.scroll();
  await second.reader.onUnloadFile();
  await first.reader.onUnloadFile();
  expect(history.resume(id)).toBe(92);
  identify.mockResolvedValue({ ...id, version: "c".repeat(64) });
  const changed = await open();
  expect(changed.handle.restoreAnchor).not.toHaveBeenCalled();
  expect(changed.handle.notify).toHaveBeenCalledWith(t("positionReset"));
  expect(storage.saveLocalStorage).toHaveBeenLastCalledWith("fast-code-viewer:positions:v1", null);
  await changed.reader.onUnloadFile();
});

it("does not mount a stale reader after an asynchronous revision check", async () => {
  const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
  let finish!: () => void;
  vi.spyOn(history, "identify").mockImplementationOnce(() =>
    new Promise(resolve => { finish = () => resolve(null); }));
  const reader = new CodeFileView({} as WorkspaceLeaf, undefined, history);
  await reader.onLoadFile(file());
  await reader.onUnloadFile();
  finish();
  await Promise.resolve();
  expect(mountViewer).not.toHaveBeenCalled();
});

it.each(["xml", "json"])("shows readable mismatches but blocks disguised binaries in .%s", async extension => {
  const reader = view();
  for (const source of ["ordinary text", extension === "xml" ? '{"id":1}' : "<r/>", "<broken", "{]"]) {
    const data = binary(source);
    host.read.mockResolvedValueOnce(data);
    await reader.onLoadFile(file(extension, data.byteLength));
    expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, source, extension, true, undefined);
  }
  for (const data of [binary("\ufeff%PDF-1.4"), binary("x".repeat(9000) + "\x03".repeat(3000)),
    binary("x".repeat(9000) + "\0"), Uint8Array.of(0xff, 0xfe, 0x78, 0).buffer]) {
    host.read.mockResolvedValueOnce(data);
    await reader.onLoadFile(file(extension, data.byteLength));
    expect(reader.contentEl.textContent).toBe(t("binary"));
  }
  expect(mountViewer).toHaveBeenCalledTimes(4);
  expect(host.read).toHaveBeenCalledTimes(8);
});

function watchedReader(
  item: TFile, history?: ReadingHistory, preferences?: ConstructorParameters<typeof CodeFileView>[1],
) {
  const reader = new CodeFileView({} as WorkspaceLeaf, preferences, history);
  const stat = vi.fn(async () => ({ type: "file", size: item.stat.size, mtime: item.stat.mtime }));
  const resolve = vi.fn((): TFile | null => item);
  Object.assign(reader.app.vault, { adapter: { stat }, getFileByPath: resolve });
  reader.file = item;
  const mounted = vi.mocked(mountViewer);
  mounted.mockImplementation((parent, source) => {
    parent.textContent = source;
    return Object.assign(testReader(), {
      bindActions: vi.fn(),
      snapshot: vi.fn(() => ({
        anchor: null, line: 1, from: 0, to: 0, reverse: false, finder: false, searched: false,
        query: "", wrap: false, numbers: true,
      })),
      restoreSnapshot: vi.fn(),
    });
  });
  return { reader, stat, resolve, mounted, last: () => mounted.mock.results.at(-1)!.value };
}

it("merges saves, always reads the current bytes and keeps the live editor if they match", async () => {
  vi.useFakeTimers();
  try {
    const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
    const stamp = { key: "a".repeat(64), version: "b".repeat(64) };
    vi.spyOn(history, "identify").mockResolvedValue(stamp);
    const item = file();
    const { reader, stat, last } = watchedReader(item, history);
    await reader.onLoadFile(item);
    await vi.advanceTimersByTimeAsync(0);
    const initial = last();
    for (let i = 0; i < 20; i++) {
      reader.modified(item);
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(host.read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(200);
    expect(stat).toHaveBeenCalledOnce();
    expect(host.read).toHaveBeenCalledTimes(2);
    expect(mountViewer).toHaveBeenCalledOnce();
    expect(initial.notify).toHaveBeenLastCalledWith(t("refreshed"));
    vi.mocked(history.identify).mockResolvedValue({ ...stamp, version: "c".repeat(64) });
    host.read.mockResolvedValueOnce(binary("<s/>"));
    reader.modified(item);
    initial.bindActions.mock.calls[0][0].refresh();
    await vi.advanceTimersByTimeAsync(250);
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(initial).toHaveBeenCalledOnce();
    expect(initial.snapshot).toHaveBeenCalledOnce();
    expect(last().restoreSnapshot).toHaveBeenCalledWith(expect.objectContaining({ line: 1 }), false);
    expect(reader.contentEl.textContent).toBe("<s/>");
    initial.bindActions.mock.calls[0][0].refresh();
    expect(stat).toHaveBeenCalledTimes(2);
    await reader.onUnloadFile();
  } finally { vi.useRealTimers(); }
});

it("keeps the old preview marked stale until retry and drops rejected binary replacements", async () => {
  const item = file();
  const { reader, last } = watchedReader(item);
  await reader.onLoadFile(item);
  const initial = last();
  host.read.mockRejectedValueOnce(new Error("private path"));
  reader.refresh();
  await vi.waitFor(() => expect(reader.contentEl.querySelector(".fcv-stale")).not.toBeNull(), { interval: 1 });
  expect(reader.contentEl.textContent).toContain("<r/>");
  expect(reader.contentEl.textContent).not.toContain("private path");
  expect(initial).not.toHaveBeenCalled();
  host.read.mockResolvedValueOnce(binary("<new/>"));
  reader.contentEl.querySelector<HTMLButtonElement>("[data-fcv-action=retry]")!.click();
  await vi.waitFor(() => expect(reader.contentEl.textContent).toBe("<new/>"), { interval: 1 });
  expect(initial).toHaveBeenCalledOnce();
  host.read.mockResolvedValueOnce(binary("a\0b"));
  reader.refresh();
  await vi.waitFor(() => expect(reader.contentEl.textContent).toBe(t("binary")), { interval: 1 });
  expect(last()).toHaveBeenCalledOnce();
});

it("rechecks actual size before refresh, invalidates old approvals, and keeps cancel sticky during saves", async () => {
  vi.useFakeTimers();
  try {
    const item = file();
    const { reader, stat } = watchedReader(item);
    await reader.onLoadFile(item);
    stat.mockResolvedValue({ type: "file", size: 21 * 1024 * 1024, mtime: 1 });
    reader.refresh();
    await vi.advanceTimersByTimeAsync(1);
    expect(host.read).toHaveBeenCalledOnce();
    const buttons = () => reader.contentEl.querySelectorAll("button");
    const confirm = buttons()[0]!;
    expect(buttons()[2]?.dataset.fcvAction).toBe("external");
    reader.modified(item);
    confirm.click();
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledOnce();
    buttons()[1]!.click();
    stat.mockResolvedValue({ type: "file", size: 12, mtime: 2 });
    reader.modified(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledOnce();
    expect(reader.contentEl.textContent).toContain(t("cancelled"));
    buttons()[0]!.click();
    await vi.advanceTimersByTimeAsync(1);
    expect(host.read).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it.each([true, false])("invalidates superseded refresh results immediately during debounce, success=%s", async ok => {
  vi.useFakeTimers();
  try {
    const item = file();
    const { reader } = watchedReader(item);
    await reader.onLoadFile(item);
    let complete!: () => void;
    host.read.mockReturnValueOnce(new Promise((resolve, reject) => {
      complete = () => ok ? resolve(binary("<late/>")) : reject(new Error("old"));
    }));
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    reader.modified(item);
    complete();
    await vi.advanceTimersByTimeAsync(5);
    expect(reader.contentEl.textContent).toBe("<r/>");
    host.read.mockResolvedValueOnce(binary("<last/>"));
    await vi.advanceTimersByTimeAsync(250);
    expect(reader.contentEl.textContent).toBe("<last/>");
    expect(host.read).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

it("handles folder moves, suffix changes and old events after a delete and recreate", async () => {
  vi.useFakeTimers();
  try {
    const item = Object.assign(file(), { path: "old/view.xml" });
    const { reader, resolve } = watchedReader(item);
    await reader.onLoadFile(item);
    item.path = "new/view.xml";
    reader.renamed({ path: "new" } as TFile, "old");
    await reader.onRename(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(2);
    Object.assign(item, { path: "new/view.json", extension: "json" });
    await reader.onRename(item);
    reader.renamed(item, "new/view.xml");
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", "json", true, undefined);
    Object.assign(item, { path: "test.png", extension: "png" });
    reader.renamed(item, "new/view.json");
    expect(reader.contentEl.textContent).toBe(t("unsupported"));
    Object.assign(item, { path: "test.xml", extension: "xml" });
    reader.renamed(item, "test.png");
    reader.deleted(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(reader.contentEl.textContent).toBe(t("deleted"));
    expect(reader.refresh()).toBe(false);
    const replacement = file();
    resolve.mockReturnValue(replacement);
    reader.created(replacement);
    reader.deleted(item);
    await reader.onUnloadFile(item);
    await reader.onRename(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(4);
    expect(host.read).toHaveBeenLastCalledWith(replacement);
    expect(reader.file).toBe(replacement);
    reader.shutdown();
    reader.created(item);
    await reader.onRename(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(reader.contentEl.childElementCount).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("routes vault events once to both tabs, manual refresh only to the active one, and cancels on unload", async () => {
  vi.useFakeTimers();
  try {
    const item = file();
    const first = watchedReader(item).reader;
    const second = watchedReader(item).reader;
    const views = [first, second];
    const on = vi.fn();
    const workspace = {
      on: vi.fn(), layoutReady: true, getActiveViewOfType: () => second,
      getLeavesOfType: () => views.map(view => ({ view })),
    };
    const app = { workspace, vault: { on } } as unknown as App;
    const plugin = new FastCodeViewer(app, {} as PluginManifest);
    await plugin.onload();
    expect(on.mock.calls.map(([event]) => event).sort()).toEqual(["create", "delete", "modify", "rename"]);
    const modify = on.mock.calls.find(([event]) => event === "modify")![1];
    const refresh = vi.mocked(plugin.addCommand).mock.calls.find(([cmd]) => cmd.id === "refresh")![0].checkCallback!;
    expect(refresh(true)).toBe(false);
    await first.onLoadFile(item);
    await second.onLoadFile(item);
    modify(file("json"));
    expect(refresh(true)).toBe(true);
    expect(refresh(false)).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(3);
    host.read.mockResolvedValueOnce(binary("<both/>"));
    modify(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(4);
    expect(views.map(v => v.contentEl.textContent)).toEqual(["<both/>", "<both/>"]);
    modify(item);
    for (const [dispose] of vi.mocked(plugin.register).mock.calls) dispose();
    modify(item);
    await vi.advanceTimersByTimeAsync(200);
    expect(host.read).toHaveBeenCalledTimes(4);
    expect(views.every(v => !v.contentEl.childElementCount)).toBe(true);
  } finally { vi.useRealTimers(); }
});

it("ignores repeated edits to another file with the same basename in a sibling folder", async () => {
  vi.useFakeTimers();
  try {
    const item = Object.assign(file(), { path: "active/test.xml" });
    const other = Object.assign(file(), { path: "active-copy/test.xml" });
    const { reader, stat } = watchedReader(item);
    await reader.onLoadFile(item);
    for (let i = 0; i < 10; i++) reader.modified(other);
    await vi.advanceTimersByTimeAsync(500);
    expect(stat).not.toHaveBeenCalled();
    expect(host.read).toHaveBeenCalledExactlyOnceWith(item);
    expect(mountViewer).toHaveBeenCalledOnce();
    await reader.onUnloadFile(item);
  } finally { vi.useRealTimers(); }
});

it("cancels the trailing read when a tab closes during continuous saves", async () => {
  vi.useFakeTimers();
  try {
    const item = file();
    const { reader, stat, last } = watchedReader(item);
    await reader.onLoadFile(item);
    const initial = last();
    for (let i = 0; i < 30; i++) {
      reader.modified(item);
      await vi.advanceTimersByTimeAsync(25);
    }
    await reader.onUnloadFile(item);
    reader.modified(item);
    await vi.advanceTimersByTimeAsync(500);
    expect(initial).toHaveBeenCalledOnce();
    expect(stat).not.toHaveBeenCalled();
    expect(host.read).toHaveBeenCalledOnce();
    expect(reader.contentEl.childElementCount).toBe(0);
  } finally { vi.useRealTimers(); }
});

it.each([true, false])("ignores an old read settling after a parent folder rename, success=%s", async ok => {
  vi.useFakeTimers();
  try {
    const item = Object.assign(file(), { path: "old/nested/test.xml" });
    const { reader, stat } = watchedReader(item);
    await reader.onLoadFile(item);
    let finish!: () => void;
    host.read.mockReturnValueOnce(new Promise((resolve, reject) => {
      finish = () => ok ? resolve(binary("<obsolete/>")) : reject(new Error("old folder unavailable"));
    }));
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.read).toHaveBeenCalledTimes(2);
    expect(stat).toHaveBeenLastCalledWith("old/nested/test.xml");

    item.path = "moved/nested/test.xml";
    host.read.mockResolvedValueOnce(binary("<current/>"));
    reader.renamed({ path: "moved" } as TFile, "old");
    await vi.advanceTimersByTimeAsync(250);
    expect(stat).toHaveBeenLastCalledWith(item.path);
    expect(reader.contentEl.textContent).toBe("<current/>");
    finish();
    await vi.advanceTimersByTimeAsync(250);
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(mountViewer).toHaveBeenCalledTimes(2);
    expect(reader.contentEl.textContent).toBe("<current/>");
    expect(reader.contentEl.querySelector(".fcv-stale")).toBeNull();
    await reader.onUnloadFile(item);
  } finally { vi.useRealTimers(); }
});

it("skips decoding and line scanning only for a verified, unchanged preview and policy", async () => {
  vi.useFakeTimers();
  try {
    const decode = vi.spyOn(reading, "decodeSource");
    const scan = vi.spyOn(policy, "highlightFor");
    const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
    const stamp = { key: "a".repeat(64), version: "b".repeat(64) };
    const identify = vi.spyOn(history, "identify").mockResolvedValue(stamp);
    const prefs = { limits: { ...DEFAULT_LIMITS }, disabledPreview: [], disabledHighlight: [] as string[] };
    const item = file();
    const { reader } = watchedReader(item, history, () => prefs);
    await reader.onLoadFile(item);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 20; i++) {
      reader.refresh();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(host.read).toHaveBeenCalledTimes(21);
    expect(identify).toHaveBeenCalledTimes(21);
    expect(decode).toHaveBeenCalledOnce();
    expect(scan).toHaveBeenCalledOnce();
    expect(mountViewer).toHaveBeenCalledOnce();
    prefs.disabledHighlight.push("xml");
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", "xml", false, undefined);
    prefs.limits.lineUnits = 3;
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(mountViewer).toHaveBeenLastCalledWith(reader.contentEl, "<r/>", null, false, t("highlightLimit"));
    expect(decode).toHaveBeenCalledTimes(3);
    expect(scan).toHaveBeenCalledTimes(3);
    identify.mockResolvedValueOnce(null);
    host.read.mockResolvedValueOnce(binary("<s/>"));
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(reader.contentEl.textContent).toBe("<s/>");
    expect(decode).toHaveBeenCalledTimes(4);
    await reader.onUnloadFile();
  } finally { vi.useRealTimers(); }
});

it("rejects a binary first open before hashing and rejects changed binary bytes after hashing", async () => {
  vi.useFakeTimers();
  try {
    const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
    const stamp = { key: "a".repeat(64), version: "b".repeat(64) };
    const identify = vi.spyOn(history, "identify").mockResolvedValue(stamp);
    const item = file();
    const { reader } = watchedReader(item, history);
    host.read.mockResolvedValueOnce(binary("\0bad"));
    await reader.onLoadFile(item);
    await vi.advanceTimersByTimeAsync(0);
    expect(identify).not.toHaveBeenCalled();
    expect(reader.contentEl.textContent).toBe(t("binary"));
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(reader.contentEl.textContent).toBe("<r/>");
    identify.mockResolvedValueOnce({ ...stamp, version: "c".repeat(64) });
    host.read.mockResolvedValueOnce(binary("\0bad"));
    reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(identify).toHaveBeenCalledTimes(2);
    expect(reader.contentEl.textContent).toBe(t("binary"));
    expect(mountViewer).toHaveBeenCalledOnce();
    reader.shutdown();
  } finally { vi.useRealTimers(); }
});

it("shares one read, digest and decode per save but never shares a new save or a manual refresh", async () => {
  vi.useFakeTimers();
  try {
    const decode = vi.spyOn(reading, "decodeSource");
    const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
    const stamp = { key: "a".repeat(64), version: "b".repeat(64) };
    const identify = vi.spyOn(history, "identify").mockResolvedValue(stamp);
    const item = file();
    const a = watchedReader(item, history);
    const b = watchedReader(item, history);
    await a.reader.onLoadFile(item);
    await b.reader.onLoadFile(item);
    await vi.advanceTimersByTimeAsync(0);
    const save = async () => {
      const batch = new SaveBatch();
      a.reader.modified(item, batch);
      b.reader.modified(item, batch);
      await vi.advanceTimersByTimeAsync(180);
    };
    host.read.mockResolvedValueOnce(binary("<s/>"));
    identify.mockResolvedValueOnce({ ...stamp, version: "c".repeat(64) });
    await save();
    expect(a.reader.contentEl.textContent).toBe("<s/>");
    expect(b.reader.contentEl.textContent).toBe("<s/>");
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(identify).toHaveBeenCalledTimes(3);
    expect(decode).toHaveBeenCalledTimes(3);
    const mounts = vi.mocked(mountViewer).mock.calls;
    const firstHolder = mounts[2]![5];
    expect(firstHolder).toEqual({});
    expect(mounts[3]![5]).toBe(firstHolder);

    let resolve!: (value: ArrayBuffer) => void;
    host.read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await save();
    host.read.mockResolvedValueOnce(binary("<x/>"));
    identify.mockResolvedValueOnce({ ...stamp, version: "d".repeat(64) });
    a.reader.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(a.reader.contentEl.textContent).toBe("<x/>");
    expect(b.reader.contentEl.textContent).toBe("<s/>");
    await save();
    resolve(binary("<obsolete/>"));
    await vi.advanceTimersByTimeAsync(0);
    expect(host.read).toHaveBeenCalledTimes(6);
    expect(identify).toHaveBeenCalledTimes(5);
    expect(decode).toHaveBeenCalledTimes(5);
    expect(mounts[4]![5]).toBeUndefined(); // manual refresh
    expect(mounts[5]![5]).not.toBe(firstHolder);
    expect(mounts[5]![5]).toEqual({});
    expect(mounts[6]![5]).toBe(mounts[5]![5]);
    expect(a.reader.contentEl.textContent).toBe("<r/>");
    expect(b.reader.contentEl.textContent).toBe("<r/>");
    a.reader.shutdown();
    b.reader.shutdown();
  } finally { vi.useRealTimers(); }
});

it("continues a shared digest only while another interested pane is live", async () => {
  vi.useFakeTimers();
  try {
    const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
    const stamp = { key: "a".repeat(64), version: "b".repeat(64) };
    const identify = vi.spyOn(history, "identify").mockResolvedValue(stamp);
    const item = file();
    const a = watchedReader(item, history);
    const b = watchedReader(item, history);
    await a.reader.onLoadFile(item);
    await b.reader.onLoadFile(item);
    await vi.advanceTimersByTimeAsync(0);
    let finish!: () => void;
    identify.mockImplementationOnce((_path, _data, current) => new Promise(resolve => {
      finish = () => resolve(current() ? { ...stamp, version: "c".repeat(64) } : null);
    }));
    host.read.mockResolvedValueOnce(binary("<next/>"));
    const batch = new SaveBatch();
    a.reader.modified(item, batch);
    b.reader.modified(item, batch);
    await vi.advanceTimersByTimeAsync(200);
    expect(identify).toHaveBeenCalledTimes(3);
    const current = identify.mock.lastCall![2];
    a.reader.shutdown();
    expect(current()).toBe(true);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(a.reader.contentEl.childElementCount).toBe(0);
    expect(b.reader.contentEl.textContent).toBe("<next/>");
    b.reader.shutdown();
    expect(current()).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("keeps each pane's size approval independent of the shared event", async () => {
  vi.useFakeTimers();
  try {
    const item = file();
    const a = watchedReader(item);
    const b = watchedReader(item, undefined, () => ({
      limits: { ...DEFAULT_LIMITS, readMiB: 1 }, disabledPreview: [], disabledHighlight: [],
    }));
    await a.reader.onLoadFile(item);
    await b.reader.onLoadFile(item);
    item.stat.size = 2 * 1024 * 1024;
    const batch = new SaveBatch();
    host.read.mockResolvedValueOnce(binary("<new/>"));
    a.reader.modified(item, batch);
    b.reader.modified(item, batch);
    await vi.advanceTimersByTimeAsync(180);
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(a.reader.contentEl.textContent).toBe("<new/>");
    expect(b.reader.contentEl.textContent).toContain("2.0 MiB");
    b.reader.contentEl.querySelector("button")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.read).toHaveBeenCalledTimes(4);
    expect(b.reader.contentEl.textContent).toBe("<r/>");
    a.reader.shutdown();
    b.reader.shutdown();
  } finally { vi.useRealTimers(); }
});

it.each(["continue", "close", "replace", "switch", "disable", "limit", "highlight", "save"])(
  "separates changed pane mounts and revalidates the deferred one on %s", async action => {
    vi.useFakeTimers();
    try {
      const decode = vi.spyOn(reading, "decodeSource");
      const item = file();
      const prefs = { limits: { ...DEFAULT_LIMITS }, disabledPreview: [] as string[], disabledHighlight: [] as string[] };
      const a = watchedReader(item);
      const b = watchedReader(item, undefined, () => prefs);
      await a.reader.onLoadFile(item);
      await b.reader.onLoadFile(item);
      const batch = new SaveBatch();
      host.read.mockResolvedValueOnce(binary("<new/>"));
      a.reader.modified(item, batch);
      b.reader.modified(item, batch);
      await vi.advanceTimersByTimeAsync(150);
      expect(a.reader.contentEl.textContent).toBe("<new/>");
      expect(b.reader.contentEl.textContent).toBe("<r/>");
      expect(vi.getTimerCount()).toBe(1);
      expect(host.read).toHaveBeenCalledTimes(3);
      expect(decode).toHaveBeenCalledTimes(3);
      if (action === "close") b.reader.shutdown();
      if (action === "switch") await b.reader.onLoadFile(file("json"));
      if (action === "replace") b.resolve.mockReturnValue(file());
      if (action === "disable") prefs.disabledPreview.push("xml");
      if (action === "limit") prefs.limits.readMiB = 0;
      if (action === "highlight") prefs.disabledHighlight.push("xml");
      if (action === "save") b.reader.modified(item);
      await vi.advanceTimersByTimeAsync(5);
      const el = b.reader.contentEl;
      if (action === "continue" || action === "highlight") {
        expect(el.textContent).toBe("<new/>");
        const calls = vi.mocked(mountViewer).mock.calls;
        const holder = calls[2]![5];
        expect(holder).toEqual({});
        expect(calls[3]![5]).toBe(holder);
        expect(mountViewer).toHaveBeenLastCalledWith(el, "<new/>", "xml", action !== "highlight", undefined, holder);
      } else {
        expect(el.textContent).not.toContain("<new/>");
        if (action === "close") expect(el.childElementCount).toBe(0);
        if (action === "replace") expect(el.querySelector(".fcv-stale")).not.toBeNull();
        if (action === "disable") expect(el.textContent).toContain(t("previewDisabled"));
        if (action === "limit") expect(el.textContent).toContain(t("sizeChanged"));
        if (action === "switch") expect(mountViewer).toHaveBeenLastCalledWith(el, "<r/>", "json", true, undefined);
        if (action === "save") expect(el.textContent).toBe("<r/>");
      }
      expect(host.read).toHaveBeenCalledTimes(action === "switch" ? 4 : 3);
      expect(decode).toHaveBeenCalledTimes(action === "switch" ? 4 : 3);
      a.reader.shutdown();
      b.reader.shutdown();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  },
);

it("does not queue another render task for unchanged panes", async () => {
  vi.useFakeTimers();
  try {
    const decode = vi.spyOn(reading, "decodeSource");
    const history = new ReadingHistory({ loadLocalStorage: () => null, saveLocalStorage: vi.fn() });
    const identify = vi.spyOn(history, "identify").mockResolvedValue({ key: "a".repeat(64), version: "b".repeat(64) });
    const item = file();
    const a = watchedReader(item, history);
    const b = watchedReader(item, history);
    await a.reader.onLoadFile(item);
    await b.reader.onLoadFile(item);
    await vi.advanceTimersByTimeAsync(0);
    const batch = new SaveBatch();
    a.reader.modified(item, batch);
    b.reader.modified(item, batch);
    await vi.advanceTimersByTimeAsync(150);
    expect(vi.getTimerCount()).toBe(0);
    expect(host.read).toHaveBeenCalledTimes(3);
    expect(identify).toHaveBeenCalledTimes(3);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(mountViewer).toHaveBeenCalledTimes(2);
    for (const result of vi.mocked(mountViewer).mock.results) {
      expect(result.value.notify).toHaveBeenLastCalledWith(t("refreshed"));
    }
    a.reader.shutdown();
    b.reader.shutdown();
  } finally { vi.useRealTimers(); }
});
