import { Compartment, EditorState, Text } from "@codemirror/state";
import { drawSelection, EditorView, lineNumbers } from "@codemirror/view";
import { sourcePositions } from "./positions";
import { highlighting } from "./highlight";

export function mountViewer(
  parent: HTMLElement,
  text: string,
  language: "xml" | "json" | null,
): () => void {
  const doc = parent.ownerDocument;
  const toolbar = doc.createElement("div");
  toolbar.className = "fcv-toolbar";
  const finder = doc.createElement("div");
  finder.className = "fcv-find";
  finder.setAttribute("role", "search");
  finder.hidden = true;
  const status = doc.createElement("span");
  status.setAttribute("role", "status");

  const content = Text.of(text.split(/\r\n?|\n/));
  const positions = sourcePositions(text, content.length);
  const syntax = new Compartment();
  const highlighter = highlighting(language, text, positions);
  const gutter = new Compartment();
  const state = EditorState.create({
    doc: content,
    extensions: [
      EditorState.readOnly.of(true),
      EditorState.changeFilter.of(() => false),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({ tabindex: "0", "aria-label": "Source", "aria-readonly": "true" }),
      drawSelection(),
      gutter.of(lineNumbers()),
      syntax.of(highlighter),
    ],
  });
  parent.append(toolbar, finder);
  const editor = new EditorView({ state, parent });
  const summary = (language?.toUpperCase() ?? "Text") + " · " +
    state.doc.lines.toLocaleString() + (state.doc.lines === 1 ? " line" : " lines");
  status.textContent = summary;

  function button(label: string, action: () => void) {
    const b = doc.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", action);
    return b;
  }

  const query = doc.createElement("input");
  query.type = "search";
  query.placeholder = "Find (case sensitive)";
  query.setAttribute("aria-label", query.placeholder);
  query.spellcheck = false;
  query.autocomplete = "off";

  function toggleFind(open: boolean) {
    finder.hidden = !open;
    findButton.setAttribute("aria-expanded", String(open));
    status.textContent = summary;
    if (open) {
      query.focus();
      query.select();
    } else {
      editor.focus();
    }
    editor.requestMeasure();
  }

  // Search the complete source only on demand, without collecting matches.
  function find(backwards: boolean) {
    const needle = query.value;
    if (!needle) {
      query.focus();
      return;
    }
    const { from, to } = editor.state.selection.main;
    const start = positions.toSource(backwards ? from : to);
    let index = backwards
      ? (start === 0 ? -1 : text.lastIndexOf(needle, start - 1))
      : text.indexOf(needle, start);
    if (index < 0) index = backwards ? text.lastIndexOf(needle) : text.indexOf(needle);
    if (index < 0) {
      status.textContent = "No match";
    } else {
      const anchor = positions.toDocument(index);
      editor.dispatch({
        selection: { anchor, head: anchor + needle.length },
        scrollIntoView: true,
      });
      status.textContent = "Line " + state.doc.lineAt(anchor).number.toLocaleString();
    }
    query.focus();
  }

  const lines = button("Line numbers", () => {
    const show = lines.getAttribute("aria-pressed") !== "true";
    editor.dispatch({ effects: gutter.reconfigure(show ? lineNumbers() : []) });
    lines.setAttribute("aria-pressed", String(show));
  });
  lines.setAttribute("aria-pressed", "true");
  const findButton = button("Find", () => toggleFind(finder.hidden));
  findButton.setAttribute("aria-expanded", "false");
  const copy = button("Copy source", async () => {
    try {
      await doc.defaultView!.navigator.clipboard.writeText(text);
      status.textContent = "Copied";
    } catch {
      status.textContent = "Copy failed";
    }
  });
  toolbar.append(status);
  if (language) {
    const toggle = button("Highlight", () => {
      const enable = toggle.getAttribute("aria-pressed") !== "true";
      editor.dispatch({ effects: syntax.reconfigure(enable ? highlighter : []) });
      toggle.setAttribute("aria-pressed", String(enable));
    });
    toggle.setAttribute("aria-pressed", "true");
    toolbar.append(toggle);
  }
  toolbar.append(lines, findButton, copy);
  finder.append(query, button("Previous", () => find(true)), button("Next", () => find(false)),
    button("Close", () => toggleFind(false)));

  function handleKeys(event: KeyboardEvent) {
    if (event.isComposing || event.altKey) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "f") {
      toggleFind(true);
    } else if (mod && event.key.toLowerCase() === "a" && event.target === editor.contentDOM) {
      editor.dispatch({ selection: { anchor: 0, head: state.doc.length } });
    } else if (!finder.hidden && event.key === "Escape") {
      toggleFind(false);
    } else if (event.target === query && event.key === "Enter") {
      find(event.shiftKey);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function copySelection(event: ClipboardEvent) {
    const { from, to, empty } = editor.state.selection.main;
    if (empty || !event.clipboardData) return;
    const original = text.slice(positions.toSource(from), positions.toSource(to));
    event.clipboardData.setData("text/plain", original);
    event.preventDefault();
  }

  parent.addEventListener("keydown", handleKeys, true);
  editor.contentDOM.addEventListener("copy", copySelection, true);
  return () => {
    parent.removeEventListener("keydown", handleKeys, true);
    editor.contentDOM.removeEventListener("copy", copySelection, true);
    editor.destroy();
    toolbar.remove();
    finder.remove();
  };
}
