// @vitest-environment jsdom
import type { App, Plugin, Setting, SettingGroup } from "obsidian";
import { beforeEach, expect, it, vi } from "vitest";
import { ViewerSettings, ViewerSettingsTab } from "../src/settings";
import { DEFAULT_LIMITS, FILE_TYPES } from "../src/policy";
import { t } from "../src/i18n";

const mock = vi.hoisted(() => ({ language: "en", notice: vi.fn() }));
vi.mock("obsidian", () => ({
  PluginSettingTab: class {},
  getLanguage: () => mock.language,
  Notice: mock.notice,
}));

function storage(data?: unknown) {
  return {
    loadData: vi.fn(async () => data),
    saveData: vi.fn(async (next: unknown) => { data = next; }),
  };
}

beforeEach(() => {
  mock.language = "en";
  mock.notice.mockClear();
});

it("upgrades an empty installation without writing defaults or opting into other types", async () => {
  for (const data of [null, undefined, {}, "broken", []]) {
    const db = storage(data);
    const settings = new ViewerSettings(db);
    await settings.load();
    expect(settings.current).toEqual({
      preset: "standard", fontPx: 15, lineHeight: 1.4, limits: DEFAULT_LIMITS, defaultOpen: ["xml", "json"], disabledPreview: [], disabledHighlight: [], customExtensions: [],
    });
    expect(db.saveData).not.toHaveBeenCalled();
  }
});

it("validates each limit and omits unrelated state when saving", async () => {
  const db = storage({
    preset: "unknown", search: "private",
    limits: { readMiB: 1, highlightMiB: 33, lineUnits: 128 },
    defaultOpen: [".JSON", "PY"],
  });
  const settings = new ViewerSettings(db);
  await settings.load();
  expect(settings.current).toEqual({
    preset: "standard", fontPx: 15, lineHeight: 1.4, defaultOpen: ["json", "py"], disabledPreview: [], disabledHighlight: [], customExtensions: [],
    limits: { readMiB: 1, highlightMiB: 5, lineUnits: 128 },
  });
  await settings.update({ preset: "compact", defaultOpen: [] });
  expect(db.saveData.mock.calls[0]?.[0]).toEqual({
    preset: "compact", fontPx: 14, lineHeight: 1.4, defaultOpen: [], disabledPreview: [], disabledHighlight: [], customExtensions: [],
    limits: { readMiB: 1, highlightMiB: 5, lineUnits: 128 },
  });
  const reopened = new ViewerSettings(db);
  await reopened.load();
  expect(reopened.current).toEqual(settings.current);
});

it("falls back on malformed limits and non-list association settings", async () => {
  for (const defaultOpen of [false, 0, null, {}, "xml"]) {
    const settings = new ViewerSettings(storage({
      limits: { readMiB: Infinity, highlightMiB: "5", lineUnits: -1 }, defaultOpen,
    }));
    await settings.load();
    expect(settings.current.defaultOpen).toEqual(["xml", "json"]);
    expect(settings.current.limits).toEqual(DEFAULT_LIMITS);
  }
});

it("serializes rapid writes and restores the final choices after restart", async () => {
  let release!: () => void;
  const db = storage();
  const settings = new ViewerSettings(db);
  const wait = new Promise<void>(resolve => { release = resolve; });
  db.saveData.mockImplementationOnce(() => wait);
  const a = settings.update({ defaultOpen: ["json"] });
  const b = settings.update({ limits: { readMiB: 256, highlightMiB: 32, lineUnits: 65536 } });
  const c = settings.update({ preset: "comfortable" });
  await Promise.resolve();
  expect(db.saveData).toHaveBeenCalledTimes(1);
  expect(db.saveData.mock.calls[0]?.[0]).toMatchObject({ limits: DEFAULT_LIMITS });
  release();
  await Promise.all([a, b, c]);
  const reopened = new ViewerSettings(db);
  await reopened.load();
  expect(reopened.current).toEqual({
    defaultOpen: ["json"], preset: "comfortable", fontPx: 16, lineHeight: 1.5, disabledPreview: [], disabledHighlight: [], customExtensions: [],
    limits: { readMiB: 256, highlightMiB: 32, lineUnits: 65536 },
  });
});

it("reports load and save errors without poisoning future changes", async () => {
  const db = storage();
  db.loadData.mockRejectedValueOnce(new Error("read"));
  db.saveData.mockRejectedValueOnce(new Error("write"));
  const settings = new ViewerSettings(db);
  await expect(settings.load()).rejects.toThrow("read");
  expect(settings.current.limits).toEqual(DEFAULT_LIMITS);
  await expect(settings.update({ defaultOpen: [] })).rejects.toThrow("write");
  await settings.update({ preset: "compact" });
  expect(await db.loadData()).toMatchObject({ defaultOpen: [], preset: "compact" });
});

it("renders three independent inputs and restores only the requested default", async () => {
  const db = storage();
  const store = new ViewerSettings(db);
  const tab = new ViewerSettingsTab({} as App, {} as Plugin, store);
  const controls = tab.getSettingDefinitions().filter(row => row.id && row.id in DEFAULT_LIMITS).map(row => {
    const input = document.createElement("input");
    const reset = document.createElement("button");
    const setting = {
      setName: vi.fn(),
      setDesc: vi.fn(),
      addText(callback: (component: object) => void) {
        callback({ inputEl: input, setValue(v: string) { input.value = v; } });
      },
      addButton(callback: (component: object) => void) {
        callback({
          setButtonText(v: string) { reset.textContent = v; return this; },
          onClick(fn: () => void) { reset.addEventListener("click", fn); },
        });
      },
    };
    row.render(setting as unknown as Setting, {} as SettingGroup);
    expect(setting.setName).toHaveBeenCalledWith(row.name);
    expect(setting.setDesc).toHaveBeenCalledWith(expect.stringContaining("Applies on next open"));
    return {
      input, reset,
      enter(value: string) { input.value = value; input.dispatchEvent(new Event("change")); },
    };
  });
  expect(controls.map(c => c.input.value)).toEqual(["20", "5", "16384"]);
  const [read, highlight, line] = controls;
  read!.enter("1");
  highlight!.enter("2");
  line!.enter("128");
  for (const v of ["", "0", "-10", "1.25", "257"]) read!.enter(v);
  expect(mock.notice).toHaveBeenCalledTimes(5);
  expect(read!.input.value).toBe("1");
  highlight!.reset.click();
  expect(store.current.limits).toEqual({ readMiB: 1, highlightMiB: 5, lineUnits: 128 });
  await vi.waitFor(() => expect(db.saveData).toHaveBeenCalledTimes(4));
});

it.each(["zh", "zh-CN", "zh_Hans", "zh-Hans-CN", "zh-SG"])("uses Simplified Chinese for %s", language => {
  mock.language = language;
  expect(t("openMenu")).toBe("用 Fast Code Viewer 打开");
  expect(t("typeGuide")).toContain(t("openMenu"));
  expect(t("blocked", { extensions: ".pl" })).toContain(t("openMenu"));
  expect(t("matches", { total: 52, count: 0 })).toBe("匹配 0 / 52 项");
});

it.each(["en", "zh-TW", "zh-Hant", "es", "ja", ""])("uses English for %s", language => {
  mock.language = language;
  expect(t("openMenu")).toBe("Open in Fast Code Viewer");
  expect(t("typeGuide")).toContain(t("openMenu"));
  expect(t("blocked", { extensions: ".pm" })).toContain(t("openMenu"));
  expect(t("matches", { total: 52, count: 0 })).toBe("0 of 52 types");
});

it("substitutes Chinese strings and falls back to English for other languages", () => {
  mock.language = "zh-CN";
  expect(t("range", { value: 20, max: 256 })).toContain("默认 20");
  expect(t("blocked", { extensions: ".xml" })).toContain("无法注册 .xml");
  mock.language = "fr";
  expect(t("blocked", { extensions: ".json" })).toContain("could not register .json");
});

it("keeps valid preview opt-outs even if another preference was damaged", async () => {
  const settings = new ViewerSettings(storage({
    defaultOpen: ["xml", "json", "py"],
    disabledPreview: [".XML", "unknown", "exe", 5, "py", "xml"],
    disabledHighlight: ["json", "py", "unknown"],
  }));
  await settings.load();
  expect(settings.current).toMatchObject({
    defaultOpen: ["json"], disabledPreview: ["xml", "py"], disabledHighlight: ["xml", "json", "py"],
  });
  await settings.update({ defaultOpen: ["xml", "py"], disabledHighlight: [] });
  expect(settings.current.defaultOpen).toEqual([]);
  expect(settings.current.disabledHighlight).toEqual(["xml", "py"]);
});

it("migrates S1 and S2 selections without claiming the new extensions or writing on load", async () => {
  for (const defaultOpen of [[], ["py", "xml"], ["json", "pm", "pl", "bash"]]) {
    const db = storage({ defaultOpen, disabledPreview: ["pyw"], disabledHighlight: [".JSON"] });
    const store = new ViewerSettings(db);
    await store.load();
    expect(store.current).toMatchObject({
      defaultOpen, disabledPreview: ["pyw"], disabledHighlight: ["json", "pyw"], customExtensions: [],
    });
    expect(db.saveData).not.toHaveBeenCalled();
  }
});

it("sanitizes each saved association and custom extension without replacing unrelated choices", async () => {
  const db = storage({
    customExtensions: ["csv", ".NOTICE", "exe", "notice", "zip", null, "new/suffix", "cadlog", "md"],
    defaultOpen: ["PY", ".py", "stale", "exe", null, "notice", "cadlog", ".SQL"],
    disabledPreview: ["cadlog", "invalid", "zip"],
    disabledHighlight: [".XML", "notice", "sql", "cadlog"],
  });
  const store = new ViewerSettings(db);
  await store.load();
  expect(store.current).toMatchObject({
    customExtensions: ["notice", "cadlog"], defaultOpen: ["py", "notice", "sql"],
    disabledPreview: ["cadlog"], disabledHighlight: ["xml"],
  });
  await store.update({ defaultOpen: ["stale", "exe"] });
  expect(store.current.defaultOpen).toEqual([]);
  await store.addCustom("stale");
  expect(store.current.defaultOpen).toEqual([]);
});

it("saves a filtered batch once and leaves unlisted and preview-disabled extensions alone", async () => {
  const db = storage({ defaultOpen: ["txt", "py"], disabledPreview: ["pm"], customExtensions: ["abc"] });
  const store = new ViewerSettings(db);
  await store.load();
  const batch = ["PY", ".pyw", "pm", "pl", ".PL", "zip", "stale", "*.cpp", "ABC"];
  await store.setAssociations(batch, true);
  expect(store.current.defaultOpen).toEqual(["txt", "py", "pyw", "pl", "abc"]);
  await store.setAssociations(batch, true);
  await store.setAssociations([], false);
  expect(db.saveData).toHaveBeenCalledTimes(1);
  await store.setAssociations(["pyw", "pl", ".ABC"], false);
  expect(db.saveData).toHaveBeenCalledTimes(2);
  const fresh = new ViewerSettings(db);
  await fresh.load();
  expect(fresh.current).toEqual(store.current);
  expect(fresh.current.defaultOpen).toEqual(["txt", "py"]);
  expect(fresh.current.disabledPreview).toEqual(["pm"]);
});

it("rejects invalid or duplicate input and handles rapid custom changes without stale opt-ins", async () => {
  const db = storage({ defaultOpen: [] });
  const store = new ViewerSettings(db);
  await store.load();
  for (const value of ["", ".Xml", "EXE", "zip", "canvas", "md", "..foo", "a/b", "*"]) {
    await store.addCustom(value);
  }
  await store.removeCustom("xml");
  expect(db.saveData).not.toHaveBeenCalled();
  const add = store.addCustom(".WEATHER");
  expect(store.current).toMatchObject({ customExtensions: ["weather"], defaultOpen: [] });
  const duplicate = store.addCustom("weather");
  const optIn = store.setAssociations(["weather"], true);
  expect(store.current.defaultOpen).toEqual(["weather"]);
  const remove = store.removeCustom(".Weather");
  expect(store.current).toMatchObject({ customExtensions: [], defaultOpen: [] });
  const readd = store.addCustom("weather");
  await Promise.all([add, duplicate, optIn, remove, readd]);
  expect(db.saveData).toHaveBeenCalledTimes(4);
  const fresh = new ViewerSettings(db);
  await fresh.load();
  expect(fresh.current).toMatchObject({ customExtensions: ["weather"], defaultOpen: [], disabledPreview: [] });
  await fresh.update({ disabledPreview: ["weather"] });
  await fresh.removeCustom("weather");
  expect(fresh.current.disabledPreview).toEqual([]);
});

it("restores the seven recommended associations only on explicit reset and preserves reading settings", async () => {
  const limits = { readMiB: 9, highlightMiB: 4, lineUnits: 512 };
  const db = storage({
    preset: "compact", limits, defaultOpen: ["txt", "abc"], customExtensions: ["abc"],
    disabledPreview: ["xml", "py"], disabledHighlight: ["json"],
  });
  const store = new ViewerSettings(db);
  await store.load();
  await store.resetTypes();
  expect(db.saveData).toHaveBeenCalledTimes(1);
  const fresh = new ViewerSettings(db);
  await fresh.load();
  const recommended = FILE_TYPES.filter(type => type.defaultOpen || type.scriptOptIn).map(type => type.extension);
  expect(recommended).toEqual(["xml", "json", "py", "pyw", "pl", "pm", "perl"]);
  expect(fresh.current).toEqual({
    limits, preset: "compact", fontPx: 14, lineHeight: 1.4, defaultOpen: recommended, disabledPreview: [], disabledHighlight: [], customExtensions: [],
  });
});

it.each([
  [{ preset: "compact" }, 14, 1.4],
  [{ preset: "comfortable", fontPx: 12, lineHeight: 2 }, 16, 1.5],
  [{ preset: "stale", fontPx: 21, lineHeight: 1.9 }, 15, 1.4],
  [{ preset: "custom", fontPx: 24, lineHeight: 2 }, 24, 2],
  [{ preset: "custom", fontPx: 12, lineHeight: 1.2 }, 12, 1.2],
  [{ preset: "custom", fontPx: 13.5, lineHeight: 1.85 }, 15, 1.85],
  [{ preset: "custom", fontPx: 11, lineHeight: 1.9 }, 15, 1.9],
  [{ preset: "custom", fontPx: 22, lineHeight: 1.102 }, 22, 1.4],
  [{ preset: "custom", fontPx: "21", lineHeight: 1.205 }, 15, 1.4],
  [{ preset: "custom", fontPx: 18, lineHeight: Infinity }, 18, 1.4],
])("restores and validates reading dimensions independently for %j", async (prefs, fontPx, lineHeight) => {
  const db = storage(prefs);
  const store = new ViewerSettings(db);
  await store.load();
  expect(store.current).toMatchObject({ fontPx, lineHeight });
  expect(db.saveData).not.toHaveBeenCalled();
});

it("publishes only live typography changes and serializes both custom dimensions", async () => {
  const db = storage({ preset: "comfortable" });
  const store = new ViewerSettings(db);
  await store.load();
  const listener = vi.fn();
  const stop = store.onTypographyChange(listener);
  const size = store.update({ fontPx: 18 });
  const height = store.update({ lineHeight: 1.68 });
  expect(listener.mock.calls).toEqual([
    [{ fontPx: 18, lineHeight: 1.5 }], [{ fontPx: 18, lineHeight: 1.68 }],
  ]);
  await Promise.all([size, height, store.resetTypes()]);
  expect(listener).toHaveBeenCalledTimes(2);
  const fresh = new ViewerSettings(db);
  await fresh.load();
  expect(fresh.current).toMatchObject({ preset: "custom", fontPx: 18, lineHeight: 1.68 });
  stop();
  await store.update({ preset: "standard" });
  expect(listener).toHaveBeenCalledTimes(2);
});

it("keeps preset controls in sync, rejects invalid entries and resets only typography", async () => {
  mock.language = "zh-CN";
  const db = storage({ defaultOpen: ["py"], limits: { readMiB: 12 } });
  const store = new ViewerSettings(db);
  await store.load();
  const tab = new ViewerSettingsTab({} as App, {} as Plugin, store);
  const select = document.createElement("select");
  const reset = document.createElement("button");
  const inputs = new Map<string, HTMLInputElement>();
  const rows = tab.getSettingDefinitions().filter(row => ["preset", "fontPx", "lineHeight"].includes(row.id!));
  const cleanup = rows.map(row => {
    const setting = {
      setName: vi.fn(),
      setDesc: vi.fn(),
      addDropdown(callback: (x: object) => void) {
        callback({
          selectEl: select,
          addOption(value: string, text: string) { select.add(new Option(text, value)); },
        });
      },
      addText(callback: (x: object) => void) {
        const inputEl = document.createElement("input");
        callback({ inputEl });
        inputs.set(inputEl.dataset.fcvReading!, inputEl);
      },
      addButton(callback: (x: object) => void) {
        callback({
          buttonEl: reset,
          setButtonText(text: string) { reset.textContent = text; return this; },
        });
      },
    };
    return row.render(setting as unknown as Setting, {} as SettingGroup);
  });
  const size = inputs.get("fontPx")!, height = inputs.get("lineHeight")!;
  const change = (target: HTMLInputElement | HTMLSelectElement, value: string) => {
    target.value = value;
    target.dispatchEvent(new Event("change"));
  };
  expect(select.options[0]!.textContent).toContain("紧凑");
  expect(reset.textContent).toBe("恢复标准");
  expect([select.value, size.value, height.value]).toEqual(["standard", "15", "1.4"]);
  change(select, "comfortable");
  expect([size.value, height.value]).toEqual(["16", "1.5"]);
  change(size, "24");
  expect([select.value, height.value]).toEqual(["custom", "1.5"]);
  change(height, "1.21");
  for (const v of ["", "11", "25", "12.5"]) change(size, v);
  for (const v of ["", "1.19", "2.01", "1.999"]) change(height, v);
  expect(mock.notice).toHaveBeenCalledTimes(8);
  expect([size.value, height.value]).toEqual(["24", "1.21"]);
  reset.click();
  expect([select.value, size.value, height.value]).toEqual(["standard", "15", "1.4"]);
  expect(store.current).toMatchObject({ limits: { readMiB: 12 }, defaultOpen: ["py"] });
  for (const dispose of cleanup) dispose?.();
  await store.update({ preset: "compact" });
  expect(select.value).toBe("standard");
  change(height, "1.85");
  change(select, "comfortable");
  reset.click();
  expect(store.current.preset).toBe("compact");
  expect(db.saveData).toHaveBeenCalledTimes(5);
});
