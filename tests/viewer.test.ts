// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { language } from "@codemirror/language";
import { mountViewer } from "../src/viewer";
import { sourcePositions } from "../src/positions";

const container = document.createElement("div");
container.className = "fcv-view";
document.body.append(container);
let dispose: (() => void) | undefined;

function mount(source: string, mode: "xml" | "json" | null = null) {
  dispose = mountViewer(container, source, mode);
  const editor = EditorView.findFromDOM(container.querySelector(".cm-editor")!);
  if (!editor) throw new Error("Missing CodeMirror instance");
  return editor;
}

function press(target: Element, key: string, options: KeyboardEventInit = {}) {
  return target.dispatchEvent(new KeyboardEvent("keydown", {
    bubbles: true, cancelable: true, key, ...options,
  }));
}

function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(b => b.textContent === label);
  if (!button) throw new Error("Missing button " + label);
  button.click();
}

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
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
});

describe("reader", () => {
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
    click("Line numbers");
    expect(container.querySelector(".cm-lineNumbers")).toBeNull();
    click("Line numbers");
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
    click("Next");
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
    expect(copy(view)).toBe("a.");
    press(query, "Enter", { shiftKey: true });
    expect(view.state.selection.main.from).toBe(0);
    click("Previous");
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
    press(query, "Escape");
    expect(document.activeElement).toBe(view.contentDOM);
    expect(press(view.contentDOM, "f", { ctrlKey: true })).toBe(false);
    query.value = "unmatched";
    press(query, "Enter");
    expect(container.textContent).toContain("No match");
    click("Close");
    click("Find");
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
    click("Copy source");
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(source);
    expect(container.textContent).toContain("Copied");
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
  it("unloads the language without replacing the editor or selection", () => {
    const view = mount("<a>text</a>\r\n", "xml");
    const original = view.state.doc;
    click("Find");
    const query = container.querySelector("input")!;
    query.value = "text";
    click("Next");
    click("Highlight");
    expect(view.state.facet(language)).toBeNull();
    expect(container.querySelector(".cm-line span")).toBeNull();
    expect(copy(view)).toBe("text");
    click("Highlight");
    expect(view.state.facet(language)).not.toBeNull();
    expect(view.state.doc).toBe(original);
    expect(query.value).toBe("text");
    expect(copy(view)).toBe("text");
  });

  it("never offers to bypass the plain-text policy", () => {
    mount("x".repeat(20_000));
    expect(container.textContent).not.toContain("Highlight");
  });

  it.each(["xml", "json"] as const)("decorates large %s without activating a whole-document parser", mode => {
    const row = mode === "xml" ? '<r id="a"/>\n' : '{"a":1},\n';
    // Test the decoration toggle independently of the parser time budget.
    vi.spyOn(performance, "now").mockReturnValue(0);
    const view = mount(row.repeat(70_000), mode);
    const original = view.state.doc;
    expect(view.state.facet(language)).toBeNull();
    expect(container.querySelector(".cm-line span[class]")).not.toBeNull();
    click("Highlight");
    expect(container.querySelector(".cm-line span[class]")).toBeNull();
    click("Highlight");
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
    click("Highlight");
    dispatch.mockClear();
    vi.advanceTimersByTime(100);
    expect(dispatch).not.toHaveBeenCalled();
    click("Highlight");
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
  it.each(["xml", "json"] as const)("keeps markup inert even in highlighted %s", mode => {
    const markup = '<img src="x" onerror="alert(1)"/><script>1</script><a href="x">go</a>';
    const source = mode === "xml" ? "<root>" + markup + "</root>" : JSON.stringify({ markup });
    const view = mount(source, mode);
    for (let i = 0; i < 3; i++) {
      expect(view.contentDOM.querySelector("img, script, a, [onerror], [href], [src]")).toBeNull();
      expect(view.contentDOM.textContent).toBe(source);
      click("Highlight");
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
    click("Find");
    const query = container.querySelector("input")!;
    query.value = marker;
    press(query, "Enter");
    expect(copy(view)).toBe(marker);
    query.value = "é";
    press(query, "Enter");
    expect(container.textContent).toContain("No match");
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
    click("Copy source");
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(source);
    expect(container.textContent).toContain("Copy failed");
    expect(container.textContent).not.toContain("sensitive clipboard error");
    expect(copy(view)).toBe(source);
  });
});
