// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { language, syntaxTree } from "@codemirror/language";
import type { FileType } from "../src/file-types";
import * as syntax from "../src/highlight";
import type { SharedDocument } from "../src/refresh";
import { mountViewer } from "../src/viewer";
import { sourcePositions } from "../src/positions";
import { t } from "../src/i18n";

const mock = vi.hoisted(() => ({ language: "en" }));
vi.mock("obsidian", () => ({ getLanguage: () => mock.language }));

const container = document.createElement("div");
container.className = "fcv-view";
document.body.append(container);
let dispose: ReturnType<typeof mountViewer> | undefined;

function mount(source: string, mode: FileType["language"] = null, enabled = true, reason?: string) {
  dispose = mountViewer(container, source, mode, enabled, reason);
  const editor = EditorView.findFromDOM(container.querySelector(".cm-editor")!);
  if (!editor) throw new Error("Missing CodeMirror instance");
  return editor;
}

function press(target: Element, key: string, options: KeyboardEventInit = {}) {
  return target.dispatchEvent(new KeyboardEvent("keydown", {
    bubbles: true, cancelable: true, key, ...options,
  }));
}

const action = (id: string) => container.querySelector<HTMLButtonElement>('[data-fcv-action="' + id + '"]')!;

function copy(view: EditorView) {
  const event = new Event("copy", { bubbles: true, cancelable: true });
  const setData = vi.fn();
  Object.defineProperty(event, "clipboardData", { value: { setData } });
  view.contentDOM.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(setData).toHaveBeenCalledTimes(1);
  return setData.mock.calls[0]![1];
}

afterEach(() => {
  dispose?.();
  dispose = undefined;
  mock.language = "en";
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
});

describe("reader", () => {
  it.each([
    ["zh", "原文", "查找", "查找（区分大小写）", "第 2 行", "没有匹配项", "2 行"],
    ["en", "Source", "Find", "Find (case sensitive)", "Line 2", "No match", "2 lines"],
  ] as const)("localizes controls and tracks only the current search outcome in %s",
    (locale, source, find, hint, hit, miss, lines) => {
      mock.language = locale;
      const editor = mount("one\ntwo", "python");
      dispose!.bindActions!({ refresh: vi.fn(), external: vi.fn() });
      const status = () => container.querySelector("[role=status]")!.textContent;
      const field = container.querySelector<HTMLInputElement>(".fcv-find input")!;
      const finder = field.parentElement!;
      expect(editor.contentDOM.getAttribute("aria-label")).toBe(source);
      expect(status()).toContain(lines);
      expect(action("find").textContent).toBe(find);
      expect(field.getAttribute("aria-label")).toBe(hint);
      expect(field.placeholder).toBe(hint);
      for (const button of container.querySelectorAll("button")) {
        expect(button.dataset.fcvAction).toBeTruthy();
        expect(/\p{Script=Han}/u.test(button.textContent!)).toBe(locale === "zh");
      }
      action("find").click();
      field.value = "two";
      press(field, "Enter");
      expect(status()).toBe(hit);
      expect(finder.dataset.fcvMatch).toBe("hit");
      expect(copy(editor)).toBe("two");
      field.value = "TWO";
      field.dispatchEvent(new Event("input"));
      expect(finder.dataset.fcvMatch).toBeUndefined();
      expect(status()).toContain(lines);
      action("previous").click();
      expect(status()).toBe(miss);
      expect(finder.dataset.fcvMatch).toBe("miss");
      expect(copy(editor)).toBe("two");
      action("line").click();
      const number = container.querySelector<HTMLInputElement>("[data-fcv-line]")!;
      expect(number.getAttribute("aria-label")).toBe(t("sourceLine", { max: 2 }));
      number.value = "0";
      action("submit-line").click();
      expect(status()).toBe(t("invalidLine", { max: 2 }));
      number.value = "2";
      press(number, "Enter");
      expect(status()).toBe(hit);
      expect(finder.dataset.fcvMatch).toBeUndefined();
    });

  it("shares only immutable content within a refresh and keeps pane state and disposal independent", () => {
    const source = "<r>\r\n<item>数据</item>\r</r>";
    const holder: SharedDocument = {};
    const other = document.body.appendChild(document.createElement("div"));
    const next = document.body.appendChild(document.createElement("div"));
    const close = mountViewer(container, source, "xml", true, undefined, holder);
    const closeOther = mountViewer(other, source, "xml", false, undefined, holder);
    const closeNext = mountViewer(next, source, "xml", false, undefined, {});
    try {
      const a = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
      const b = EditorView.findFromDOM(other.querySelector(".cm-editor")!)!;
      const c = EditorView.findFromDOM(next.querySelector(".cm-editor")!)!;
      expect(holder.doc).toBe(a.state.doc);
      expect(b.state.doc).toBe(a.state.doc);
      expect(c.state.doc).not.toBe(a.state.doc);
      expect(b.state).not.toBe(a.state);
      expect(a.state.facet(language)).not.toBeNull();
      expect(b.state.facet(language)).toBeNull();
      a.dispatch({ selection: { anchor: 0, head: a.state.doc.length } });
      expect(copy(a)).toBe(source);
      expect(b.state.selection.main.empty).toBe(true);
      action("numbers").click();
      expect(other.querySelector(".cm-lineNumbers")).not.toBeNull();
      close();
      b.dispatch({ selection: { anchor: 0, head: b.state.doc.length } });
      expect(copy(b)).toBe(source);
      expect(b.state.readOnly).toBe(true);
    } finally {
      close();
      closeOther();
      closeNext();
      other.remove();
      next.remove();
    }
  });

  it.each(["", "\n", "\n\n"])("preserves mixed runs of repeated LF lines ending with %j", ending => {
    const repeated = "<node/>\n".repeat(33_000);
    const tail = ["", "", "甲🌎", "甲🌎", "甲🌍", "甲🌍X", "e\u0301", "x".repeat(8193), "x", "末尾"];
    const source = repeated + tail.join("\n") + ending;
    const view = mount(source);
    expect(view.state.doc.toString()).toBe(source);
    expect(view.state.doc.lines).toBe(33_000 + tail.length + ending.length);
    expect(view.state.doc.line(33_003).from).toBe(repeated.length + 2);
    press(view.contentDOM, "a", { ctrlKey: true });
    expect(copy(view)).toBe(source);
  });

  it("keeps CRLF offsets in large documents with a repetitive LF prefix", () => {
    const prefix = "<node/>\n".repeat(33_000);
    const source = prefix + "X\r\nY\rZ";
    const view = mount(source);
    expect(view.state.doc.toString()).toBe(prefix + "X\nY\nZ");
    press(view.contentDOM, "a", { ctrlKey: true });
    expect(copy(view)).toBe(source);
  });

  it("renders untrusted code as text and blocks document changes", () => {
    const source = "<script>throw Error()</script>\n";
    const view = mount(source);
    expect(container.querySelector("script")).toBeNull();
    expect(view.state.readOnly).toBe(true);
    expect(view.contentDOM.getAttribute("contenteditable")).toBe("false");
    expect(view.state.facet(language)).toBeNull();
    view.dispatch({ changes: { from: 0, insert: "edited" } });
    expect(view.state.doc.toString()).toBe(source);
    expect(view.state.doc.lines).toBe(2);
    expect(view.lineWrapping).toBe(false);
  });

  it.each(["xml", "json"] as const)("enables %s highlighting and toggles line numbers", mode => {
    const view = mount(mode === "xml" ? "<a/>" : "{}", mode);
    expect(view.state.facet(language)).not.toBeNull();
    expect(container.querySelector(".cm-lineNumbers")).not.toBeNull();
    action("numbers").click();
    expect(container.querySelector(".cm-lineNumbers")).toBeNull();
    action("numbers").click();
    expect(container.querySelector(".cm-lineNumbers")).not.toBeNull();
  });

  it("finds literal matches outside the viewport and navigates in both directions", () => {
    const source = "a.\nA.\r\n" + "ax\r\n".repeat(10_000) + "a.";
    const view = mount(source);
    expect(view.viewport.to).toBeLessThan(view.state.doc.length);
    expect(press(view.contentDOM, "f", { metaKey: true })).toBe(false);
    const query = container.querySelector("input")!;
    expect(document.activeElement).toBe(query);
    query.value = "a.";
    press(query, "Enter");
    expect(view.state.selection.main.from).toBe(0);
    action("next").click();
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
    expect(copy(view)).toBe("a.");
    press(query, "Enter", { shiftKey: true });
    expect(view.state.selection.main.from).toBe(0);
    action("previous").click();
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
    press(query, "Escape");
    expect(document.activeElement).toBe(view.contentDOM);
    expect(press(view.contentDOM, "f", { ctrlKey: true })).toBe(false);
    query.value = "unmatched";
    press(query, "Enter");
    expect(container.textContent).toContain(t("noMatch"));
    action("close-find").click();
    action("find").click();
    expect(document.activeElement).toBe(query);
    expect(container.querySelector("[name=replace]")).toBeNull();
  });

  it("copies selections and the original file without normalizing newlines", async () => {
    const source = "甲\r\n🌎\r乙\n丙\r\n";
    const view = mount(source);
    view.dispatch({ selection: { anchor: 7, head: 1 } });
    expect(copy(view)).toBe("\r\n🌎\r乙\n");
    press(view.contentDOM, "a", { ctrlKey: true });
    expect(copy(view)).toBe(source);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    action("copy-source").click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(source);
    expect(container.textContent).toContain(t("copied"));
  });

  it("destroys the editor and key bindings even for empty files", () => {
    const view = mount("");
    const destroy = vi.spyOn(view, "destroy");
    expect(view.state.doc.length).toBe(0);
    dispose?.();
    dispose = undefined;
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(container.childElementCount).toBe(0);
    expect(press(container, "f", { ctrlKey: true })).toBe(true);
  });
});

it("round trips UTF-16 offsets across sparse CRLF checkpoints and final blank lines", () => {
  const source = "a\r🌎\n好\r\n".repeat(520) + "\r\n";
  const normalized = source.replace(/\r\n?/g, "\n");
  const map = sourcePositions(source, normalized.length);
  let raw = 0;
  for (let i = 0; i <= normalized.length; i++) {
    expect(map.toSource(i)).toBe(raw);
    expect(map.toDocument(raw)).toBe(i);
    raw += source.startsWith("\r\n", raw) ? 2 : 1;
  }
});

describe("manual highlighting", () => {
  it.each(["xml", "json"] as const)("defers %s setup until the local toggle is used", mode => {
    const init = vi.spyOn(syntax, "highlighting");
    const view = mount(mode === "xml" ? "<x/>" : "{}", mode, false);
    const original = view.state.doc;
    const toggle = container.querySelector("button")!;
    expect(init).not.toHaveBeenCalled();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    action("highlight").click();
    expect(init).toHaveBeenCalledTimes(1);
    expect(view.state.facet(language)).not.toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    action("highlight").click();
    expect(view.state.facet(language)).toBeNull();
    expect(view.state.doc).toBe(original);
    dispose!();
    expect(mount(" ", mode, false).state.facet(language)).toBeNull();
  });

  it.each([
    ["python", "def greet():", "def"],
    ["perl", "my $n = 42;", "my"],
    ["javascript", "const pi = 3.14;", "const"],
    ["typescript", "interface Box { value: number }", "interface"],
    ["jsx", "const b = <Box />;", "Box"],
    ["tsx", "const b: Element = <Box />;", "Box"],
    ["shell", "if true; then echo ok; fi", "if"],
    ["yaml", "label: true", "label"],
  ] as const)("colors %s tokens and preserves mixed line endings and selection on toggle", (mode, line, token) => {
    const source = line + "\r\n\r\n# 甲🌍\r";
    const view = mount(source, mode, false);
    const original = view.state.doc;
    const from = line.indexOf(token);
    view.dispatch({ selection: { anchor: from, head: from + token.length } });
    expect(view.state.facet(language)).toBeNull();
    action("highlight").click();
    expect(view.state.facet(language)?.name).toBe(mode);
    expect([...view.contentDOM.querySelectorAll(".cm-line span[class]")].some(n => n.textContent === token)).toBe(true);
    if (mode === "jsx" || mode === "tsx") expect(syntaxTree(view.state).toString()).toContain("JSX");
    if (mode === "typescript" || mode === "tsx") expect(syntaxTree(view.state).toString()).toContain("Type");
    expect(copy(view)).toBe(token);
    action("highlight").click();
    expect(view.state.facet(language)).toBeNull();
    expect(view.state.doc).toBe(original);
    expect(view.state.readOnly).toBe(true);
    expect(copy(view)).toBe(token);
    press(view.contentDOM, "a", { ctrlKey: true });
    expect(copy(view)).toBe(source);
  });

  it.each([
    ["perl", "my $site = \"Harbor\"; # label", ["my", "$site", "\"Harbor\"", "# label"]],
    ["shell", "site=\"Harbor\"  # label", ["site", "\"Harbor\"", "# label"]],
  ] as const)("renders %s stream tokens and clears every decoration on disable", (mode, source, expected) => {
    const view = mount(source, mode);
    const tokens = () => [...view.contentDOM.querySelectorAll(".cm-line span[class]")].map(n => n.textContent);
    expect(tokens()).toEqual(expect.arrayContaining([...expected]));
    action("highlight").click();
    expect(tokens()).toEqual([]);
    action("highlight").click();
    expect(tokens()).toEqual(expect.arrayContaining([...expected]));
    expect(view.state.doc.toString()).toBe(source);
  });

  it("keeps the original selection readable if manual highlighting cannot start", () => {
    const view = mount("{}", "json", false);
    press(view.contentDOM, "a", { ctrlKey: true });
    vi.spyOn(syntax, "highlighting").mockImplementationOnce(() => { throw Error("private details"); });
    action("highlight").click();
    expect(container.textContent).toContain(t("toggleFailed"));
    expect(container.textContent).not.toContain("private details");
    expect(view.state.facet(language)).toBeNull();
    expect(copy(view)).toBe("{}");
  });

  it("explains plain fallback and does not permit overrides", () => {
    const init = vi.spyOn(syntax, "highlighting");
    const view = mount("{}", null, false, "Limit exceeded");
    expect(container.textContent).toContain("Limit exceeded");
    expect(action("highlight")).toBeNull();
    expect(init).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe("{}");
  });

  it("unloads the language without replacing the editor or selection", () => {
    const view = mount("<a>text</a>\r\n", "xml");
    const original = view.state.doc;
    action("find").click();
    const query = container.querySelector("input")!;
    query.value = "text";
    action("next").click();
    action("highlight").click();
    expect(view.state.facet(language)).toBeNull();
    expect(container.querySelector(".cm-line span")).toBeNull();
    expect(copy(view)).toBe("text");
    action("highlight").click();
    expect(view.state.facet(language)).not.toBeNull();
    expect(view.state.doc).toBe(original);
    expect(query.value).toBe("text");
    expect(copy(view)).toBe("text");
  });

  it("never offers to bypass the plain-text policy", () => {
    mount("x".repeat(20_000));
    expect(action("highlight")).toBeNull();
  });

  it.each(["xml", "json"] as const)("decorates large %s without activating a whole-document parser", mode => {
    const row = mode === "xml" ? '<r id="a"/>\n' : '{"a":1},\n';
    // Test the decoration toggle independently of the parser time budget.
    vi.spyOn(performance, "now").mockReturnValue(0);
    const view = mount(row.repeat(70_000), mode);
    const original = view.state.doc;
    expect(view.state.facet(language)).toBeNull();
    expect(container.querySelector(".cm-line span[class]")).not.toBeNull();
    action("highlight").click();
    expect(container.querySelector(".cm-line span[class]")).toBeNull();
    action("highlight").click();
    expect(view.state.facet(language)).toBeNull();
    expect(container.querySelector(".cm-line span[class]")).not.toBeNull();
    expect(view.state.doc).toBe(original);
  });
});

it("colors the latest jump and cancels scheduled work on disable or disposal", () => {
  const initial = '<r id="a">\n' + '<row a="b"/>\n'.repeat(50_000);
  const source = initial + '<last enabled="true"/>\n</r>';
  const view = mount(source, "xml");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const dispatch = vi.spyOn(view, "dispatch");
    const jump = (anchor: number) => view.dispatch({ selection: { anchor }, scrollIntoView: true });
    jump(300_000);
    vi.advanceTimersByTime(30);
    jump(initial.length);
    vi.advanceTimersByTime(30);
    expect(dispatch).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(35);
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect([...container.querySelectorAll(".cm-line span")].some(span => span.textContent === "last")).toBe(true);
    jump(0);
    action("highlight").click();
    dispatch.mockClear();
    vi.advanceTimersByTime(100);
    expect(dispatch).not.toHaveBeenCalled();
    action("highlight").click();
    jump(initial.length);
    dispose?.();
    dispose = undefined;
    dispatch.mockClear();
    vi.advanceTimersByTime(100);
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

describe("read-only source integrity", () => {
  it.each(["py", "pyw", "pl", "pm", "perl"])("reads, finds and copies the .%s sample", extension => {
    const statement = extension.startsWith("py") ? "print('🐙')" : "print '🐙';";
    const source = "# sample." + extension + "\n" + statement + "\n";
    const view = mount(source);
    expect(view.state.doc.toString()).toBe(source);
    expect(view.state.doc.lines).toBe(3);
    expect(container.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(container.textContent).toContain(t("plain"));
    expect(action("highlight")).toBeNull();
    action("find").click();
    const query = container.querySelector("input")!;
    query.value = statement;
    press(query, "Enter");
    expect(copy(view)).toBe(statement);
    press(view.contentDOM, "a", { ctrlKey: true });
    expect(copy(view)).toBe(source);
  });

  it("disconnects even retained toolbar buttons on disposal", () => {
    const view = mount("a\nb");
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const retained = [...container.querySelectorAll("button")];
    const dispatch = vi.spyOn(view, "dispatch");
    const destroy = vi.spyOn(view, "destroy");
    dispose!();
    dispose!();
    retained.forEach(button => button.click());
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it.each(["xml", "json"] as const)("keeps markup inert even in highlighted %s", mode => {
    const markup = '<img src="x" onerror="alert(1)"/><script>1</script><a href="x">go</a>';
    const source = mode === "xml" ? "<root>" + markup + "</root>" : JSON.stringify({ markup });
    const view = mount(source, mode);
    for (let i = 0; i < 3; i++) {
      expect(view.contentDOM.querySelector("img, script, a, [onerror], [href], [src]")).toBeNull();
      expect(view.contentDOM.textContent).toBe(source);
      action("highlight").click();
    }
  });

  it("keeps the document unchanged through input, paste, cut, drop and replacement attempts", () => {
    const view = mount("<r>🦉</r>\r\n", "xml");
    const original = view.state.doc;
    view.dispatch({ selection: { anchor: 0, head: original.length } });
    const getData = vi.fn(() => "replacement");
    for (const type of ["beforeinput", "paste", "cut", "drop"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        clipboardData: { value: { getData, setData: vi.fn(), clearData: vi.fn() } },
        dataTransfer: { value: { getData, files: [] } },
      });
      view.contentDOM.dispatchEvent(event);
      expect(view.state.doc).toBe(original);
    }
    expect(getData).not.toHaveBeenCalled();
    for (const insert of ["", "replaced"]) {
      view.dispatch({ changes: { from: 0, to: original.length, insert } });
      expect(view.state.doc).toBe(original);
    }
    expect(copy(view)).toBe("<r>🦉</r>\r\n");
  });

  it("preserves BOM, combining marks, ZWJ, supplementary characters and trailing breaks", () => {
    const marker = "𝄞👩‍💻e\u0301";
    const source = "\ufeff" + "行\r\nA\nB\r".repeat(513) + marker + "\r\n\n";
    const view = mount(source);
    action("find").click();
    const query = container.querySelector("input")!;
    query.value = marker;
    press(query, "Enter");
    expect(copy(view)).toBe(marker);
    query.value = "é";
    press(query, "Enter");
    expect(container.textContent).toContain(t("noMatch"));
    expect(copy(view)).toBe(marker);
    press(view.contentDOM, "a", { metaKey: true });
    expect(copy(view)).toBe(source);
  });

  it("handles denied clipboard access without disclosing details or losing the selection", async () => {
    const source = "a\rb\n";
    const view = mount(source);
    press(view.contentDOM, "a", { ctrlKey: true });
    const writeText = vi.fn().mockRejectedValueOnce(new Error("sensitive clipboard error"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    expect(writeText).not.toHaveBeenCalled();
    action("copy-source").click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(source);
    expect(container.textContent).toContain(t("copyFailed"));
    expect(container.textContent).not.toContain("sensitive clipboard error");
    expect(copy(view)).toBe(source);
  });
});

describe("reading anchors", () => {
  it("restores a partially visible distant line without replacing a selection", () => {
    const prefix = "中🌎\r\nA\rB\n".repeat(10_000);
    const view = mount(prefix + "目标\r\n");
    const handle = dispose!;
    const pos = view.state.doc.line(30_001).from;
    view.dispatch({ selection: { anchor: pos, head: pos + 2 } });
    // jsdom cannot measure DOM Range rectangles. Only mock the selection overlay.
    vi.spyOn(view, "coordsAtPos").mockReturnValue(null);
    handle.captureAnchor();
    const top = view.documentPadding.top + view.lineBlockAt(pos).top;
    view.scrollDOM.scrollTop = top + 3;
    view.scrollDOM.scrollLeft = 17;
    const anchor = handle.captureAnchor()!;
    expect(anchor).toEqual({ sourceOffset: prefix.length, offsetY: -3, scrollLeft: 17 });
    view.scrollDOM.scrollTop = view.scrollDOM.scrollLeft = 0;
    expect(handle.restoreAnchor(anchor)).toBe(true);
    expect(view.scrollDOM.scrollTop).toBe(top + 3);
    expect(view.scrollDOM.scrollLeft).toBe(17);
    expect(copy(view)).toBe("目标");
  });

  it("keeps exact row boundaries, including a final blank line", () => {
    const view = mount("a\r\n🌎\n");
    const handle = dispose!;
    vi.spyOn(view, "coordsAtPos").mockReturnValue(null);
    handle.captureAnchor();
    for (const [number, offset] of [[1, 0], [2, 3], [3, 6]] as const) {
      view.scrollDOM.scrollTop = view.documentPadding.top + view.lineBlockAt(view.state.doc.line(number).from).top;
      expect(handle.captureAnchor()?.sourceOffset).toBe(offset);
    }
    for (const sourceOffset of [NaN, -1, 1, 2, 3.5, 4, 7]) {
      expect(handle.restoreAnchor({ sourceOffset, offsetY: 0, scrollLeft: 0 })).toBe(false);
    }
  });

  it("uses the remeasured line block and clips a stale vertical offset", () => {
    const view = mount("甲\r\n乙\n丙");
    vi.spyOn(view, "coordsAtPos").mockReturnValue(null);
    const handle = dispose!;
    const initial = handle.captureAnchor()!;
    expect(initial.offsetY).toBe(view.documentPadding.top);
    const target = view.lineBlockAt(2);
    expect(handle.restoreAnchor({ sourceOffset: 3, offsetY: -400, scrollLeft: 0 })).toBe(true);
    expect(view.scrollDOM.scrollTop).toBe(view.documentPadding.top + target.bottom - 1);
    expect(handle.captureAnchor()?.sourceOffset).toBe(3);
    expect(handle.restoreAnchor(initial)).toBe(true);
    expect(view.scrollDOM.scrollTop).toBe(0);
  });

  it("supports empty text and refuses to reuse disposed anchors", () => {
    mount("");
    const handle = dispose!;
    const start = handle.captureAnchor()!;
    expect(start.sourceOffset).toBe(0);
    expect(handle.restoreAnchor(start)).toBe(true);
    handle();
    expect(handle.captureAnchor()).toBeNull();
    expect(handle.restoreAnchor(start)).toBe(false);
  });
});

describe("reading controls", () => {
  const lineField = () => container.querySelector<HTMLInputElement>("[data-fcv-line]")!;
  function go(value: string) {
    action("line").click();
    const field = lineField();
    field.value = value;
    press(field, "Enter");
  }

  it.each(["xml", null] as const)("reflows %s text while preserving the document, source line and selection", mode => {
    const view = mount("<r>甲\r\n乙🌏\r三\n</r>\n", mode);
    const original = view.state.doc;
    view.dispatch({ selection: { anchor: 8, head: 3 } });
    vi.spyOn(view, "coordsAtPos").mockReturnValue(null);
    const before = dispose!.captureAnchor();
    const selected = copy(view);
    action("wrap").click();
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
    expect(action("wrap").getAttribute("aria-pressed")).toBe("true");
    dispose!.setTypography({ fontPx: 18, lineHeight: 1.57 });
    expect(view.dom.style.getPropertyValue("--fcv-font-size")).toBe("18px");
    expect(view.dom.style.getPropertyValue("--fcv-line-height")).toBe("1.57");
    expect(container.querySelector(".fcv-toolbar")!.hasAttribute("style")).toBe(false);
    expect(copy(view)).toBe(selected);
    action("wrap").click();
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
    expect(view.state.doc).toBe(original);
    expect(dispose!.captureAnchor()).toEqual(before);
    expect(copy(view)).toBe(selected);
    go("3");
    expect(view.state.selection.main.head).toBe(original.line(3).from);
    dispose!.goToEnd();
    expect(view.state.selection.main.head).toBe(original.length);
    action("find").click();
    const query = container.querySelector<HTMLInputElement>(".fcv-find input")!;
    query.value = "甲";
    press(query, "Enter");
    expect(copy(view)).toBe("甲");
  });

  it("jumps only to valid 1-based source lines and preserves the current position on errors", () => {
    const source = "中🌏\r\n甲\r乙\n尾\r\n";
    const view = mount(source);
    const original = view.state.doc;
    view.dispatch({ selection: { anchor: 3, head: 1 } });
    view.scrollDOM.scrollTop = 4;
    for (const value of ["", "-3", "0", "1.5", "1e0", "6", "99999999999999999999"]) {
      go(value);
      expect(lineField().getAttribute("aria-invalid")).toBe("true");
      expect(copy(view)).toBe("🌏");
      expect(view.scrollDOM.scrollTop).toBe(4);
    }
    press(lineField(), "Escape");
    expect(document.activeElement).toBe(view.contentDOM);
    action("wrap").click();
    for (const value of ["1", "4", "5", " 2 "]) {
      go(value);
      expect(view.state.selection.main.head).toBe(original.line(Number(value)).from);
      expect(lineField().hasAttribute("aria-invalid")).toBe(false);
    }
    dispose!.showGoToLine();
    expect(document.activeElement).toBe(lineField());
    action("find").click();
    expect(container.querySelector<HTMLElement>(".fcv-jump")!.hidden).toBe(true);
    action("end").click();
    expect(view.state.selection.main.head).toBe(original.length);
  });

  it.each(["", "甲", "x\n", "a\r\n".repeat(20000) + "end"])("reaches the actual end of the file", source => {
    const view = mount(source);
    action("end").click();
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
    go("1");
    expect(view.state.selection.main.head).toBe(0);
    expect(action("copy-selection").disabled).toBe(true);
  });

  it.each([16383, 16384, 16385])("checks the wrap budget on plain text at %i UTF-16 units", length => {
    const view = mount("a\r\n" + "x".repeat(length - 2) + "🌏");
    action("wrap").click();
    expect(action("wrap").disabled).toBe(length > 16384);
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(length <= 16384);
    if (length > 16384) expect(container.textContent).toContain(t("wrapLimit", { limit: 16384 }));
  });

  it("copies only a nonempty selection with original line breaks and safely handles a denial", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("private"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const view = mount("第一\r\n" + "文字🌏\r".repeat(2000) + "最后\n");
    const selection = action("copy-selection");
    expect(selection.disabled).toBe(true);
    selection.click();
    expect(writeText).not.toHaveBeenCalled();
    view.dispatch({ selection: { anchor: view.state.doc.length - 3, head: 2 } });
    expect(selection.disabled).toBe(false);
    selection.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledExactlyOnceWith("\r\n" + "文字🌏\r".repeat(2000));
    selection.click();
    await Promise.resolve();
    expect(container.textContent).toContain(t("copyFailed"));
    expect(container.textContent).not.toContain("private");
    action("end").click();
    expect(selection.disabled).toBe(true);
  });

  it("releases hidden-tab observers and makes a retained handle inert", () => {
    const disconnect = vi.fn();
    const observe = vi.fn();
    const view = mount("a\nb");
    const handle = dispose!;
    vi.stubGlobal("ResizeObserver", class { observe = observe; disconnect = disconnect; });
    try {
      expect(handle.captureAnchor()).toBeNull();
      expect(handle.restoreAnchor({ sourceOffset: 2, offsetY: 0, scrollLeft: 0 })).toBe(true);
      expect(observe).toHaveBeenCalledWith(view.scrollDOM);
      handle();
      expect(disconnect).toHaveBeenCalledOnce();
      handle.notify("message");
      handle.showGoToLine();
      handle.goToEnd();
      handle.setTypography({ fontPx: 24, lineHeight: 2 });
      expect(container.childElementCount).toBe(0);
      expect(view.state.selection.main.head).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("disposes every XML reader after repeated full-source searches", () => {
  const xml = "<root>\n" + "<node/>\n".repeat(33_000) + "<end/>\n</root>";
  for (let round = 0; round < 21; round++) {
    const view = mount(xml, "xml");
    const original = view.state.doc;
    const handle = dispose!;
    action("find").click();
    const input = container.querySelector<HTMLInputElement>(".fcv-find input")!;
    input.value = "<end/>";
    press(input, "Enter");
    expect(copy(view)).toBe("<end/>");
    expect(view.state.doc).toBe(original);
    expect(container.querySelectorAll(".cm-line").length).toBeLessThan(500);
    handle();
    expect(handle.captureAnchor()).toBeNull();
    expect(container.childElementCount).toBe(0);
    expect(press(container, "f", { ctrlKey: true })).toBe(true);
  }
});

it("queues a validated source row on reopen without a synchronous geometry pass", () => {
  const v = mount("a\r\n🚲\n" + "row\n".repeat(500));
  const measure = vi.spyOn(v, "lineBlockAtHeight");
  const dispatch = vi.spyOn(v, "dispatch");
  const anchor = { sourceOffset: 6, offsetY: 0, scrollLeft: 0 };
  expect(dispose!.restoreAnchor({ ...anchor, sourceOffset: 4 }, true)).toBe(false);
  expect(dispatch).not.toHaveBeenCalled();
  expect(dispose!.restoreAnchor(anchor, true)).toBe(true);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(measure).not.toHaveBeenCalled();
  expect(v.state.selection.main.head).toBe(0);
});

it("avoids a second full scan on a forward miss from the start and still wraps", () => {
  const source = "start\n" + "x".repeat(12000);
  const v = mount(source);
  action("find").click();
  const input = container.querySelector<HTMLInputElement>(".fcv-find input")!;
  input.value = "absent-literal";
  const scan = vi.spyOn(String.prototype, "indexOf");
  try {
    press(input, "Enter");
    const count = scan.mock.calls.filter(([term]) => term === "absent-literal").length;
    expect(count).toBe(1);
  } finally { scan.mockRestore(); }
  v.dispatch({ selection: { anchor: source.length } });
  input.value = "start";
  press(input, "Enter");
  expect(copy(v)).toBe("start");
});

describe("refreshing the reader", () => {
  // CodeMirror measures pending search scrolls during capture. jsdom has
  // no Range geometry, so emulate an invisible range for these tests.
  const nativeRange = "getClientRects" in Range.prototype;
  beforeEach(() => {
    if (!nativeRange) Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true, value: () => [],
    });
  });
  afterEach(() => {
    if (!nativeRange) Reflect.deleteProperty(Range.prototype, "getClientRects");
  });
  const status = () => container.querySelector(".fcv-toolbar [role=status]")!.textContent;
  const input = () => container.querySelector<HTMLInputElement>(".fcv-find input")!;
  const refresh = (source: string, unchanged = false, mode: FileType["language"] = null) => {
    const current = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    vi.spyOn(current, "coordsAtPos").mockReturnValue(null);
    const saved = dispose!.snapshot!();
    dispose!();
    const next = mount(source, mode);
    vi.spyOn(next, "coordsAtPos").mockReturnValue(null);
    dispose!.restoreSnapshot!(saved, unchanged);
    return next;
  };

  it("binds actions only once and disconnects retained controls when closing", () => {
    mount("demo");
    const old = { refresh: vi.fn(), external: vi.fn() };
    const actions = { refresh: vi.fn(), external: vi.fn() };
    const handle = dispose!;
    handle.bindActions!(old);
    handle.bindActions!(actions);
    expect(container.querySelectorAll("[data-fcv-action=refresh]")).toHaveLength(1);
    const reload = action("refresh");
    const external = action("external");
    reload.click();
    external.click();
    handle();
    reload.click();
    external.click();
    expect(old.refresh).not.toHaveBeenCalled();
    expect(old.external).not.toHaveBeenCalled();
    expect(actions.refresh).toHaveBeenCalledOnce();
    expect(actions.external).toHaveBeenCalledOnce();
    expect(handle.snapshot!().query).toBe("");
  });

  it("recomputes moved, missing and newly restored hits with fresh source positions", () => {
    mount("before\r\n🚲\r\n");
    action("find").click();
    input().value = "🚲";
    press(input(), "Enter");
    const next = refresh("new\r\nnew\rline\n🚲");
    expect(input().value).toBe("🚲");
    expect(container.querySelector<HTMLElement>(".fcv-find")!.hidden).toBe(false);
    expect(copy(next)).toBe("🚲");
    expect(status()).toContain(t("lineAt", { line: 4 }));
    const missing = refresh("other");
    expect(missing.state.selection.main.empty).toBe(true);
    expect(action("copy-selection").disabled).toBe(true);
    expect(status()).toContain(t("noMatch"));
    expect(copy(refresh("🚲"))).toBe("🚲");
  });

  it("keeps a selected occurrence and does not search a draft or steal focus", () => {
    const button = document.body.appendChild(document.createElement("button"));
    try {
      mount("x\nx\nx");
      action("find").click();
      input().value = "x";
      press(input(), "Enter");
      press(input(), "Enter");
      button.focus();
      const next = refresh("x\r\nx\r\nx\r\nx");
      expect(next.state.selection.main.from).toBe(2);
      expect(document.activeElement).toBe(button);
      input().value = "draft";
      const draft = refresh("draft");
      expect(draft.state.selection.main.empty).toBe(true);
      expect(document.activeElement).toBe(button);
    } finally { button.remove(); }
  });

  it("keeps verified selections with the new line breaks and drops unrelated replacements", () => {
    const v = mount("中\r\n🚲");
    v.dispatch({ selection: { anchor: 4, head: 0 } });
    const next = refresh("中\n🚲\nappended");
    expect(next.state.selection.main.head).toBe(0);
    expect(copy(next)).toBe("中\n🚲");
    const replaced = refresh("a\nxx\nappended");
    expect(replaced.state.selection.main.empty).toBe(true);
  });

  it("bounds old text in snapshots and restores long selections only on verified bytes", () => {
    const source = "x".repeat(100000);
    const v = mount(source);
    v.dispatch({ selection: { anchor: 0, head: source.length } });
    const saved = dispose!.snapshot!();
    expect(saved.selection).toBeUndefined();
    expect(saved.proof).toBeUndefined();
    expect(refresh(source, true).state.selection.main.to).toBe(source.length);
    expect(refresh(source + "y").state.selection.main.empty).toBe(true);
  });

  it("preserves a verified row across offset changes and announces a truncated anchor", () => {
    const v = mount("a\nsecond\nthird");
    vi.spyOn(v, "coordsAtPos").mockReturnValue(null);
    dispose!.captureAnchor();
    v.scrollDOM.scrollTop = v.documentPadding.top + v.lineBlockAt(2).top;
    expect(dispose!.snapshot!().line).toBe(2);
    const next = refresh("longer\r\nsecond\nthird");
    vi.spyOn(next, "coordsAtPos").mockReturnValue(null);
    expect(dispose!.captureAnchor!()?.sourceOffset).toBe(8);
    const truncated = refresh("x");
    expect(truncated.scrollDOM.scrollTop).toBe(0);
    expect(status()).toContain(t("positionReset"));
  });

  it("retains local display options and rechecks wrapping and language budgets", () => {
    mount("<r/>", "xml");
    action("highlight").click();
    action("numbers").click();
    action("wrap").click();
    const next = refresh("<r>new</r>", false, "xml");
    expect(next.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
    expect(container.querySelector(".cm-lineNumbers")).toBeNull();
    expect(next.state.facet(language)).toBeNull();
    const json = refresh("{}", false, "json");
    expect(json.state.facet(language)).not.toBeNull();
    const long = refresh("x".repeat(16385));
    expect(long.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
    expect(action("wrap").disabled).toBe(true);
    expect(status()).toContain(t("wrapLimit", { limit: 16384 }));
  });
});

it("carries the last visible anchor across consecutive background saves", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  try {
    mount("a\nsecond");
    const snapshot = dispose!.snapshot!({ sourceOffset: 2, offsetY: -2, scrollLeft: 0 });
    dispose!();
    mount("abc\r\nsecond");
    dispose!.restoreSnapshot!(snapshot, false);
    const pending = dispose!.snapshot!();
    expect(pending.anchor).toEqual({ sourceOffset: 5, offsetY: -2, scrollLeft: 0 });
    dispose!();
    mount("abcde\nsecond");
    dispose!.restoreSnapshot!(pending, false);
    expect(dispose!.snapshot!().anchor?.sourceOffset).toBe(6);
  } finally {
    dispose?.();
    vi.unstubAllGlobals();
  }
});
