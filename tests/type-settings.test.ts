// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import type { Setting, SettingGroup } from "obsidian";
import { afterEach, expect, it, vi } from "vitest";
import { Associations } from "../src/associations";
import { FILE_TYPES } from "../src/file-types";
import { ViewerSettings } from "../src/settings";
import { typeSettings } from "../src/type-settings";

const mock = vi.hoisted(() => ({ language: "en", notice: vi.fn() }));
vi.mock("obsidian", () => ({
  PluginSettingTab: class {},
  getLanguage: () => mock.language,
  Notice: mock.notice,
}));

afterEach(() => {
  document.body.replaceChildren();
  mock.language = "en";
  mock.notice.mockClear();
});

async function setup(data: unknown = {}) {
  const saveData = vi.fn(async (next: unknown) => { data = next; });
  const store = new ViewerSettings({ loadData: async () => data, saveData });
  await store.load();
  const session = new Associations(store.current.defaultOpen, ext => {
    if (ext === "xml") throw new Error("occupied");
  }, store.current.customExtensions);
  const el = document.createElement("div");
  document.body.append(el);
  const dispose = typeSettings(store, session)[0]!.render({
    settingEl: el,
    setClass: (cls: string) => el.classList.add(cls),
  } as unknown as Setting, {} as SettingGroup);
  const attr = (key: string) => el.querySelector<HTMLInputElement>("[data-fcv-" + key + "]")!;
  const row = (key: string) => attr('type="' + key + '"');
  const control = (ext: string, field: string) =>
    row(ext).querySelector<HTMLInputElement>('[data-fcv-option="' + field + '"]')!;
  const choose = (value: string) => {
    attr("category").value = value;
    attr("category").dispatchEvent(new Event("change"));
  };
  const search = (value: string) => {
    attr("search").value = value;
    attr("search").dispatchEvent(new Event("input"));
  };
  const visible = () => Array.from(el.querySelectorAll<HTMLElement>("[data-fcv-type]:not([hidden])"),
    item => item.dataset.fcvType);
  return { el, attr, row, control, choose, search, visible, store, dispose, saveData };
}

it("keeps a single set of rows when searching by suffix, name and localized category", async () => {
  mock.language = "zh-CN";
  const ui = await setup();
  expect(ui.visible()).toHaveLength(FILE_TYPES.length);
  expect(ui.el.querySelectorAll("section:not([hidden])")).toHaveLength(7);
  for (const { extension, language } of FILE_TYPES) {
    expect(ui.control(extension, "highlight").disabled).toBe(!language);
    if (!language) expect(ui.row(extension).textContent).toContain("仅纯文本");
  }
  expect(ui.row("pm").textContent).toContain("Perl 模块");
  expect(ui.row("xml").textContent).toContain("冲突或注册失败");
  expect(ui.row("json").textContent).toContain("已注册");
  expect(ui.control("pm", "highlight").getAttribute("aria-label")).toBe(".pm · 语法高亮");
  for (const query of ["模块", "module"]) {
    ui.search(query);
    expect(ui.visible()).toEqual(["pm", "mjs"]);
  }
  const original = ui.row("py");
  ui.search(" .PYW ");
  expect(ui.visible()).toEqual(["pyw"]);
  ui.search("Python");
  expect(ui.visible()).toEqual(["py", "pyw"]);
  ui.search("脚本");
  expect(ui.visible()).toContain("pl");
  ui.choose("database");
  expect(ui.visible()).toEqual([]);
  expect(ui.attr('bulk="on"').disabled).toBe(true);
  ui.search("");
  expect(ui.visible()).toEqual(["sql"]);
  expect(ui.row("py")).toBe(original);
  expect(ui.saveData).not.toHaveBeenCalled();
  const detached = ui.attr("scripts");
  ui.dispose?.();
  detached.click();
  expect(ui.saveData).not.toHaveBeenCalled();
});

it("updates only changed filter results and reuses text nodes during continuous search", async () => {
  const ui = await setup();
  ui.search("Python");
  const mutations = new MutationObserver(() => {});
  mutations.observe(ui.el, { subtree: true, attributes: true, childList: true, characterData: true });
  try {
    for (const query of ["PyThOn", "python ", ".PY", "Python"]) ui.search(query);
    expect(mutations.takeRecords()).toHaveLength(0);
    ui.search(".pyw");
    const changes = mutations.takeRecords();
    expect(changes.filter(m => m.type === "childList")).toHaveLength(0);
    const attributes = changes.filter(m => m.type === "attributes");
    expect(attributes).toHaveLength(1);
    expect(attributes[0]!.target).toBe(ui.row("py"));
    expect(attributes[0]!.attributeName).toBe("hidden");
    expect(ui.visible()).toEqual(["pyw"]);
    expect(ui.el.querySelector('[aria-live="polite"]')!.textContent).toBe("1 of 52 types");
    expect(ui.attr('bulk="on"').textContent).toBe("Associate matches (1)");
    ui.attr('bulk="on"').click();
    expect(ui.store.current.defaultOpen).toEqual(["xml", "json", "pyw"]);
  } finally {
    mutations.disconnect();
  }
});

it("resets a scrolled list without writing scrollTop on every keystroke", async () => {
  const ui = await setup();
  const list = ui.el.querySelector<HTMLElement>(".fcv-type-list")!;
  const write = vi.spyOn(list, "scrollTop", "set");
  try {
    ui.search("a");
    ui.search("");
    expect(write).not.toHaveBeenCalled();
    list.scrollTop = 180;
    list.dispatchEvent(new Event("scroll"));
    write.mockClear();
    ui.choose("script");
    expect(list.scrollTop).toBe(0);
    ui.search("p");
    ui.search("pe");
    expect(write).toHaveBeenCalledTimes(1);
    ui.dispose?.();
    expect(list.onscroll).toBeNull();
  } finally {
    write.mockRestore();
  }
});

it("changes only filtered previewable types, in one save with per-status feedback", async () => {
  const ui = await setup({ defaultOpen: ["xml", "json", "py"], disabledPreview: ["csv"] });
  ui.choose("data");
  ui.attr('bulk="on"').click();
  expect(ui.store.current.defaultOpen).toEqual(["xml", "json", "py", "jsonl", "ndjson", "tsv"]);
  expect(ui.attr("result").textContent).toContain("Registered · .json");
  expect(ui.attr("result").textContent).toContain("failure · .xml");
  expect(ui.attr("result").textContent).toContain("apply · .jsonl");
  expect(ui.attr("result").textContent).toContain("Preview off · .csv");
  await vi.waitFor(() => expect(ui.saveData).toHaveBeenCalledTimes(1));
  ui.search("tsv");
  ui.attr('bulk="off"').click();
  expect(ui.store.current.defaultOpen).toEqual(["xml", "json", "py", "jsonl", "ndjson"]);
  expect(ui.control("tsv", "preview").checked).toBe(true);
  expect(ui.attr('bulk="off"').disabled).toBe(true);
});

it("keeps preview, saved association and highlighting independent until explicit opt-out", async () => {
  const ui = await setup({ disabledPreview: ["pm"] });
  ui.control("json", "highlight").click();
  expect(ui.store.current.defaultOpen).toContain("json");
  ui.control("json", "defaultOpen").click();
  expect(ui.row("json").dataset.fcvStatus).toBe("pending");
  expect(ui.control("json", "preview").checked).toBe(true);
  ui.control("xml", "preview").click();
  expect(ui.control("xml", "defaultOpen").disabled).toBe(true);
  expect(ui.control("xml", "highlight").disabled).toBe(true);
  ui.control("xml", "preview").click();
  expect(ui.control("xml", "defaultOpen").checked).toBe(false);
  expect(ui.control("xml", "highlight").checked).toBe(false);
  ui.attr("scripts").click();
  expect(ui.store.current.defaultOpen).toEqual(["py", "pyw", "pl", "perl"]);
  expect(ui.attr("scripts").disabled).toBe(true);
});

it("keeps highlighting independent for aliases, including after saving and reloading", async () => {
  const ui = await setup({ defaultOpen: ["pyw", "pm"], disabledHighlight: [".PYW", ".yml"] });
  for (const ext of ["py", "pyw", "pm", "pl", "perl", "sh", "bash", "js", "jsx", "ts", "tsx", "yaml", "yml"]) {
    expect(ui.control(ext, "highlight").disabled).toBe(false);
    expect(ui.control(ext, "highlight").checked).toBe(!["pyw", "yml"].includes(ext));
  }
  ui.control("py", "highlight").click();
  ui.control("pyw", "highlight").click();
  ui.control("pm", "highlight").click();
  await vi.waitFor(() => expect(ui.saveData).toHaveBeenCalledTimes(3), { interval: 1 });
  const next = await setup(ui.saveData.mock.lastCall![0]);
  expect(next.store.current.defaultOpen).toEqual(["pyw", "pm"]);
  expect(next.store.current.disabledHighlight).toEqual(["py", "pm", "yml"]);
  expect(next.control("pl", "highlight").checked).toBe(true);
  expect(next.control("pm", "highlight").checked).toBe(false);
  expect(next.control("pyw", "highlight").checked).toBe(true);
});

it("rejects invalid custom input, adds manual-only types and displays pending removals", async () => {
  const ui = await setup({ customExtensions: ["notes2"], defaultOpen: ["notes2"] });
  for (const ext of ["", ".JSON", "py", "a/b", "*.file", "zip", "exe", ".NOTES2"]) {
    ui.attr("custom").value = ext;
    ui.attr("add").click();
    expect(ui.attr("result").textContent).toBeTruthy();
  }
  expect(ui.saveData).not.toHaveBeenCalled();
  ui.choose("web");
  ui.search("vue");
  ui.attr("custom").value = ".STORY";
  ui.attr("custom").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  expect(ui.visible()).toEqual(["notes2", "story"]);
  expect(ui.control("story", "defaultOpen").checked).toBe(false);
  expect(ui.control("story", "highlight").disabled).toBe(true);
  ui.control("story", "defaultOpen").click();
  expect(ui.row("story").dataset.fcvStatus).toBe("pending");
  ui.attr('remove="notes2"').click();
  expect(ui.el.textContent).toContain("release .notes2");
  expect(ui.visible()).toEqual(["story"]);
  expect(ui.store.current.defaultOpen).toEqual(["story"]);
});

it("requires confirmation before resetting types and leaves reading settings alone", async () => {
  const ui = await setup({ customExtensions: ["story"], defaultOpen: [], preset: "compact" });
  ui.attr("reset-types").click();
  expect(ui.el.textContent).toContain("Remove all custom types");
  ui.attr("cancel").click();
  expect(ui.saveData).not.toHaveBeenCalled();
  ui.attr("reset-types").click();
  ui.attr("confirm").click();
  expect(ui.store.current.defaultOpen).toEqual(["xml", "json", "py", "pyw", "pl", "pm", "perl"]);
  expect(ui.store.current.customExtensions).toEqual([]);
  expect(ui.store.current.preset).toBe("compact");
  expect(ui.row("story")).toBeNull();
});

it("reports persistence failures without interpolating private details", async () => {
  const ui = await setup();
  ui.saveData.mockRejectedValueOnce(new Error("sensitive"));
  ui.attr("scripts").click();
  await vi.waitFor(() => expect(mock.notice).toHaveBeenCalledOnce());
  expect(mock.notice.mock.calls[0]![0]).not.toContain("sensitive");
});

it("keeps filtered rows hidden under the plugin grid styles, even in a visible group", async () => {
  const ui = await setup();
  const style = document.createElement("style");
  style.textContent = readFileSync("styles.css", "utf8");
  document.body.append(style);
  const display = (el: Element) => getComputedStyle(el).display;
  const scripts = ui.el.querySelector('[data-fcv-group="script"]')!;
  const confirm = ui.el.querySelector(".fcv-type-confirm")!;
  expect(display(confirm)).toBe("none");
  ui.attr("reset-types").click();
  expect(display(confirm)).not.toBe("none");
  ui.attr("cancel").click();
  expect(display(confirm)).toBe("none");
  ui.search("Python");
  expect(display(scripts)).not.toBe("none");
  expect(display(ui.row("py"))).toBe("grid");
  expect(display(ui.row("pyw"))).toBe("grid");
  expect(display(ui.row("pl"))).toBe("none");
  // JSDOM and Chromium can disagree about the specificity of the hidden
  // selector. Avoid any dependency on precedence between grid and hidden.
  const gridRules = Array.from(style.sheet!.cssRules).filter((rule): rule is CSSStyleRule =>
    "selectorText" in rule && (rule as CSSStyleRule).style.display === "grid");
  const isGrid = (el: Element) => gridRules.some(rule => el.matches(rule.selectorText));
  expect(isGrid(ui.row("py"))).toBe(true);
  expect(isGrid(ui.row("pl"))).toBe(false);
  ui.search("nonsense.search");
  expect(display(scripts)).toBe("none");
  expect(display(ui.row("py"))).toBe("none");
  ui.search("");
  expect(display(ui.row("pl"))).toBe("grid");
});

it("reuses the same rows across 630 searches and detaches each closed panel", async () => {
  for (let cycle = 0; cycle < 3; cycle++) {
    const ui = await setup();
    const query = ui.attr("search");
    const rows = Array.from(ui.el.querySelectorAll<HTMLElement>("[data-fcv-type]"));
    const changes = new MutationObserver(() => {});
    changes.observe(ui.el, { childList: true, subtree: true });
    try {
      for (let i = 0; i < 30; i++) {
        for (const [term, n] of [["py", 2], ["JSON", 3], ["web", 9], ["sql", 1],
          ["perl", 3], ["abcxyz", 0], ["", FILE_TYPES.length]] as const) {
          ui.search(term);
          expect(rows.filter(row => !row.hidden)).toHaveLength(n);
        }
      }
      expect(changes.takeRecords()).toHaveLength(0);
      expect(rows.every(row => row.isConnected)).toBe(true);
      expect(ui.saveData).not.toHaveBeenCalled();
    } finally {
      changes.disconnect();
      ui.dispose?.();
    }
    expect(query.oninput).toBeNull();
    expect(query.isConnected || rows.some(row => row.isConnected)).toBe(false);
    ui.el.remove();
  }
});
