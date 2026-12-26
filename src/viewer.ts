import type { FileType } from "./file-types";
import type { SharedDocument } from "./refresh";
import { Compartment, EditorState, Text } from "@codemirror/state";
import { drawSelection, EditorView, lineNumbers } from "@codemirror/view";
import { type ReadingAnchor, sourcePositions } from "./positions";
import type { Typography } from "./typography";
import { allowsWrap, readingLayout, WRAP_LIMIT } from "./navigation";
import { highlighting } from "./highlight";
import { t } from "./i18n";

interface ReaderActions {
  refresh(): void;
  external(): void;
}

// Transient, local to one pane during a refresh. Never put this in history.
export interface ReaderSnapshot {
  anchor: ReadingAnchor | null;
  line: number;
  proof?: string;
  from: number;
  to: number;
  reverse: boolean;
  selection?: string;
  query: string;
  finder: boolean;
  searched: boolean;
  wrap: boolean;
  numbers: boolean;
  highlight?: boolean;
  language?: FileType["language"];
}

// A substring may retain the entire source. Copy only small verification
// samples, in normalized document coordinates, and skip very long ranges.
function sample(doc: Text, from: number, to: number): string | undefined {
  if (to - from > 256 || to <= from) return undefined;
  return doc.sliceString(from, to).split("").join("");
}

export interface ViewerHandle {
  (): void;
  bindActions?(actions: ReaderActions): void;
  snapshot?(fallback?: ReadingAnchor): ReaderSnapshot;
  restoreSnapshot?(saved: ReaderSnapshot, unchanged: boolean): void;
  showGoToLine(): void;
  goToEnd(): void;
  setTypography(value: Typography): void;
  notify(message: string): void;
  captureAnchor(): ReadingAnchor | null;
  restoreAnchor(anchor: ReadingAnchor, opening?: boolean): boolean;
}

// A caller may retain a closed handle. Drop the reader closures (and the
// source, document and editor they capture) once the view has shut down.
function releasable(reader: ViewerHandle | null): ViewerHandle {
  return Object.assign(() => {
    const previous = reader;
    reader = null;
    previous?.();
  }, {
    bindActions: (actions: ReaderActions) => reader?.bindActions?.(actions),
    snapshot: (fallback?: ReadingAnchor) => reader?.snapshot?.(fallback) ?? {
      anchor: null, line: 1, from: 0, to: 0, reverse: false, query: "",
      finder: false, searched: false, wrap: false, numbers: true,
    },
    restoreSnapshot: (saved: ReaderSnapshot, unchanged: boolean) => reader?.restoreSnapshot?.(saved, unchanged),
    showGoToLine: () => reader?.showGoToLine(),
    goToEnd: () => reader?.goToEnd(),
    setTypography: (value: Typography) => reader?.setTypography(value),
    notify: (message: string) => reader?.notify(message),
    captureAnchor: () => reader?.captureAnchor() ?? null,
    restoreAnchor: (anchor: ReadingAnchor, opening?: boolean) => reader?.restoreAnchor(anchor, opening) ?? false,
  });
}

// Only pay for a second pass when short adjacent repeats dominate the prefix.
function repetitivePrefix(text: string): boolean {
  const sample = text.slice(0, 8192);
  let start = 0, previous = "", repeats = 0;
  for (let i = 0; i < 256; i++) {
    const end = sample.indexOf("\n", start);
    if (end < 0) break;
    const line = sample.slice(start, end);
    if (i > 0 && line.length <= 64 && line === previous && ++repeats >= 128) return true;
    previous = line;
    start = end + 1;
  }
  return false;
}

function sourceDocument(text: string): Text {
  if (text.includes("\r")) return Text.of(text.split(/\r\n?|\n/));
  if (text.length < 256 * 1024 || !repetitivePrefix(text)) return Text.of(text.split("\n"));

  // Preallocate once. Reuse only the last line, with no document-wide cache.
  let count = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) count++;
  const lines = new Array<string>(count);
  let start = 0, previous = "";
  for (let i = 0; i < count - 1; i++) {
    let end = start + previous.length;
    if (previous.length > 64 || text.charCodeAt(end) !== 10 || !text.startsWith(previous, start)) {
      end = text.indexOf("\n", start);
      previous = text.slice(start, end);
    }
    lines[i] = previous;
    start = end + 1;
  }
  lines[count - 1] = text.slice(start);
  return Text.of(lines);
}

export function mountViewer(
  parent: HTMLElement,
  text: string,
  language: FileType["language"],
  initialHighlight = true,
  plainReason?: string,
  shared?: SharedDocument,
): ViewerHandle {
  const doc = parent.ownerDocument;
  const toolbar = doc.createElement("div");
  toolbar.className = "fcv-toolbar";
  const finder = doc.createElement("div");
  finder.className = "fcv-find";
  finder.setAttribute("role", "search");
  finder.setAttribute("aria-label", t("find"));
  finder.hidden = true;
  const status = doc.createElement("span");
  status.setAttribute("role", "status");

  const content = shared?.doc ?? sourceDocument(text);
  if (shared) shared.doc = content;
  const positions = sourcePositions(text, content.length);
  const syntax = new Compartment();
  const gutter = new Compartment();
  const wrapping = new Compartment();
  const listeners = new doc.defaultView!.AbortController();
  const selectionButton = button("copy-selection", t("copySelection"), () => {
    const value = selectedText();
    if (value !== null) void write(value);
  });
  selectionButton.disabled = true;
  let searched: string | undefined;
  const state = EditorState.create({
    doc: content,
    extensions: [
      EditorState.readOnly.of(true),
      EditorState.changeFilter.of(() => false),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({ tabindex: "0", "aria-label": t("source"), "aria-readonly": "true" }),
      drawSelection(),
      gutter.of(lineNumbers()),
      wrapping.of([]),
      EditorView.updateListener.of(update => {
        if (update.selectionSet) {
          resetMatch();
          selectionButton.disabled = update.state.selection.main.empty;
        }
      }),
      syntax.of(language && initialHighlight ? highlighting(language, text, positions) : []),
    ],
  });
  const jumper = doc.createElement("div");
  jumper.className = "fcv-jump";
  jumper.hidden = true;
  parent.append(toolbar, finder, jumper);
  const editor = new EditorView({ state, parent });
  const layout = readingLayout(editor, positions, text.length);
  const summary = (language?.toUpperCase() ?? plainReason ?? t("plain")) + " · " +
    (content.lines === 1 ? t("oneLine") : t("lines", { count: content.lines.toLocaleString() }));
  const lineAt = (position: number) => t("lineAt", { line: content.lineAt(position).number.toLocaleString() });
  status.textContent = summary;

  function button(id: string, label: string, action: () => void) {
    const b = doc.createElement("button");
    b.type = "button";
    b.dataset.fcvAction = id;
    b.textContent = label;
    b.addEventListener("click", action, { signal: listeners.signal });
    return b;
  }

  const query = doc.createElement("input");
  query.type = "search";
  query.placeholder = t("findHint");
  query.setAttribute("aria-label", query.placeholder);
  query.spellcheck = false;
  query.autocomplete = "off";

  function resetMatch() {
    searched = undefined;
    if (finder.dataset.fcvMatch) {
      delete finder.dataset.fcvMatch;
      status.textContent = summary;
    }
  }
  query.addEventListener("input", resetMatch, { signal: listeners.signal });

  function toggleFind(open: boolean) {
    closeJump();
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
    // At the start of the file a forward miss already covered all text.
    if (index < 0 && (backwards || start > 0)) {
      index = backwards ? text.lastIndexOf(needle) : text.indexOf(needle);
    }
    if (index < 0) {
      status.textContent = t("noMatch");
    } else {
      const anchor = positions.toDocument(index);
      editor.dispatch({
        selection: { anchor, head: anchor + needle.length },
        scrollIntoView: true,
      });
      status.textContent = lineAt(anchor);
    }
    finder.dataset.fcvMatch = index >= 0 ? "hit" : "miss";
    searched = needle;
    query.focus();
  }

  const lines = button("numbers", t("lineNumbers"), () => {
    const show = lines.getAttribute("aria-pressed") !== "true";
    layout.reflow(() => editor.dispatch({ effects: gutter.reconfigure(show ? lineNumbers() : []) }));
    lines.setAttribute("aria-pressed", String(show));
  });
  lines.setAttribute("aria-pressed", "true");
  const findButton = button("find", t("find"), () => toggleFind(finder.hidden));
  findButton.setAttribute("aria-expanded", "false");
  function selectedText() {
    const { from, to, empty } = editor.state.selection.main;
    return empty ? null : text.slice(positions.toSource(from), positions.toSource(to));
  }

  async function write(value: string) {
    try {
      await doc.defaultView!.navigator.clipboard.writeText(value);
      status.textContent = t("copied");
    } catch {
      status.textContent = t("copyFailed");
    }
  }
  const copy = button("copy-source", t("copySource"), () => { void write(text); });
  let checkedWrap = false;
  function canWrap() {
    if (!checkedWrap && !allowsWrap(text)) {
      wrap.disabled = true;
      wrap.title = t("wrapLimit", { limit: WRAP_LIMIT });
      return false;
    }
    checkedWrap = true;
    return true;
  }
  const wrap = button("wrap", t("wrap"), () => {
    if (!canWrap()) {
      status.textContent = wrap.title;
      return;
    }
    const enabled = wrap.getAttribute("aria-pressed") !== "true";
    layout.reflow(() => {
      editor.dispatch({ effects: wrapping.reconfigure(enabled ? EditorView.lineWrapping : []) });
    });
    wrap.setAttribute("aria-pressed", String(enabled));
  });
  wrap.setAttribute("aria-pressed", "false");

  const number = doc.createElement("input");
  number.dataset.fcvLine = "";
  number.type = "text";
  number.inputMode = "numeric";
  number.autocomplete = "off";
  number.placeholder = t("sourceLine", { max: content.lines });
  number.setAttribute("aria-label", number.placeholder);
  const jump = button("line", t("commandGoToLine"), showGoToLine);
  jump.setAttribute("aria-expanded", "false");
  const end = button("end", t("commandGoToEnd"), goToEnd);

  function showGoToLine() {
    finder.hidden = true;
    findButton.setAttribute("aria-expanded", "false");
    jumper.hidden = false;
    jump.setAttribute("aria-expanded", "true");
    number.value = "";
    number.removeAttribute("aria-invalid");
    status.textContent = summary;
    number.focus();
  }

  function closeJump() {
    jumper.hidden = true;
    jump.setAttribute("aria-expanded", "false");
  }

  function navigate(pos: number, last: boolean) {
    closeJump();
    editor.focus();
    editor.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: last ? "end" : "start", x: last ? "end" : "start" }),
    });
    status.textContent = lineAt(pos);
  }

  function submit() {
    const raw = number.value.trim();
    const line = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(line) || line < 1 || line > content.lines) {
      number.setAttribute("aria-invalid", "true");
      status.textContent = t("invalidLine", { max: content.lines });
      number.focus();
      number.select();
      return;
    }
    navigate(content.line(line).from, false);
  }

  function goToEnd() { navigate(content.length, true); }

  function cancelJump() {
    closeJump();
    status.textContent = summary;
    editor.focus();
  }
  jumper.append(number, button("submit-line", t("go"), submit),
    button("cancel-line", t("cancel"), cancelJump));
  toolbar.append(status);
  let localHighlight: boolean | undefined;
  let highlightButton: HTMLButtonElement | undefined;
  if (language) {
    const toggle = button("highlight", t("highlight"), () => {
      const enable = toggle.getAttribute("aria-pressed") !== "true";
      try {
        const extension = enable ? highlighting(language, text, positions) : [];
        editor.dispatch({ effects: syntax.reconfigure(extension) });
        localHighlight = enable;
        toggle.setAttribute("aria-pressed", String(enable));
      } catch {
        status.textContent = t("toggleFailed");
        toggle.disabled = true;
      }
    });
    toggle.setAttribute("aria-pressed", String(initialHighlight));
    highlightButton = toggle;
    toolbar.append(toggle);
  }
  const group = (...controls: HTMLButtonElement[]) => {
    const box = doc.createElement("div");
    box.className = "fcv-tool-group";
    box.append(...controls);
    toolbar.append(box);
  };
  group(lines, wrap);
  group(findButton, jump, end);
  group(selectionButton, copy);
  finder.append(query, button("previous", t("previous"), () => find(true)),
    button("next", t("next"), () => find(false)),
    button("close-find", t("close"), () => toggleFind(false)));

  let actions: ReaderActions | undefined;
  function bindActions(next: ReaderActions) {
    if (!actions) {
      const refresh = button("refresh", t("refresh"), () => actions?.refresh());
      const external = button("external", t("external"), () => actions?.external());
      group(refresh, external);
    }
    actions = next;
  }

  // A tab may receive multiple saves before it becomes visible and emits
  // its first scroll event. Carry that pending row into the next snapshot.
  let restoredAnchor: ReadingAnchor | undefined;
  function snapshot(fallback?: ReadingAnchor): ReaderSnapshot {
    const anchor = layout.captureAnchor() ?? fallback ?? restoredAnchor ?? null;
    const line = content.lineAt(positions.toDocument(anchor?.sourceOffset ?? 0));
    const { from, to, head } = editor.state.selection.main;
    return {
      anchor, line: line.number, proof: sample(content, line.from, line.to),
      from, to, reverse: head === from, selection: sample(content, from, to),
      query: query.value, finder: !finder.hidden, searched: searched === query.value,
      wrap: wrap.getAttribute("aria-pressed") === "true",
      numbers: lines.getAttribute("aria-pressed") === "true",
      highlight: localHighlight, language,
    };
  }

  function restoreSnapshot(saved: ReaderSnapshot, unchanged: boolean) {
    // A background reload should never focus the editor or search box.
    query.value = saved.query;
    finder.hidden = !saved.finder;
    findButton.setAttribute("aria-expanded", String(saved.finder));
    if (!saved.numbers) {
      editor.dispatch({ effects: gutter.reconfigure([]) });
      lines.setAttribute("aria-pressed", "false");
    }
    if (saved.wrap && canWrap()) {
      editor.dispatch({ effects: wrapping.reconfigure(EditorView.lineWrapping) });
      wrap.setAttribute("aria-pressed", "true");
    }
    if (highlightButton && saved.language === language && saved.highlight !== undefined) {
      if (saved.highlight !== initialHighlight) highlightButton.click();
      else localHighlight = saved.highlight;
    }

    // Recompute offsets against the new source. Never reapply a selection to
    // unrelated characters just because the new file is long enough.
    const { from, to, reverse } = saved;
    const valid = from >= 0 && from <= to && to <= content.length;
    const keep = valid && (unchanged ||
      (saved.selection !== undefined && sample(content, from, to) === saved.selection));
    const row = saved.line <= content.lines ? content.line(saved.line) : undefined;
    let anchor = saved.anchor;
    if (anchor && !unchanged) {
      anchor = row && saved.proof !== undefined && sample(content, row.from, row.to) === saved.proof
        ? { ...anchor, sourceOffset: positions.toSource(row.from) } : null;
    }

    const messages = [t("refreshed"), summary];
    let followHit = false;
    if (saved.searched && saved.query) {
      const at = valid ? positions.toSource(from) : -1;
      const index = at >= 0 && text.startsWith(saved.query, at) ? at : text.indexOf(saved.query);
      if (index >= 0) {
        const start = positions.toDocument(index);
        followHit = !anchor || start !== from;
        editor.dispatch({ selection: { anchor: start, head: start + saved.query.length }, scrollIntoView: followHit });
        messages.push(lineAt(start));
      } else messages.push(t("noMatch"));
      finder.dataset.fcvMatch = index >= 0 ? "hit" : "miss";
      searched = saved.query;
    } else if (keep) {
      editor.dispatch({ selection: { anchor: reverse ? to : from, head: reverse ? from : to } });
    }

    if (!followHit) {
      if (anchor && layout.restoreAnchor(anchor)) restoredAnchor = anchor;
      else if (saved.anchor?.sourceOffset || saved.anchor?.scrollLeft) messages.push(t("positionReset"));
    }
    if (wrap.disabled) messages.push(wrap.title);
    status.textContent = messages.join(" · ");
  }

  function handleKeys(event: KeyboardEvent) {
    if (event.isComposing || event.altKey) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "f") {
      toggleFind(true);
    } else if (mod && event.key.toLowerCase() === "a" && event.target === editor.contentDOM) {
      editor.dispatch({ selection: { anchor: 0, head: content.length } });
    } else if (!jumper.hidden && event.key === "Escape") {
      cancelJump();
    } else if (event.target === number && event.key === "Enter") {
      submit();
    } else if (!finder.hidden && event.key === "Escape") {
      toggleFind(false);
    } else if (event.target === query && event.key === "Enter") {
      find(event.shiftKey);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function copySelection(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    const original = selectedText();
    if (original === null) return;
    event.clipboardData.setData("text/plain", original);
    event.preventDefault();
  }

  parent.addEventListener("keydown", handleKeys, true);
  editor.contentDOM.addEventListener("copy", copySelection, true);
  function dispose() {
    actions = undefined;
    listeners.abort();
    parent.removeEventListener("keydown", handleKeys, true);
    editor.contentDOM.removeEventListener("copy", copySelection, true);
    layout.destroy();
    editor.destroy();
    toolbar.remove();
    finder.remove();
    jumper.remove();
  }

  return releasable(Object.assign(dispose, {
    bindActions, snapshot, restoreSnapshot, showGoToLine, goToEnd,
    notify: (message: string) => {
      status.textContent = message === t("refreshed") ? message + " · " + summary : message || summary;
    },
    setTypography: layout.setTypography,
    captureAnchor: layout.captureAnchor,
    restoreAnchor: layout.restoreAnchor,
  }));
}
