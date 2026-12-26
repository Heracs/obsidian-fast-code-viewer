import { jsonLanguage } from "@codemirror/lang-json";
import { xmlLanguage } from "@codemirror/lang-xml";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { StateEffect, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { highlightTree, tags } from "@lezer/highlight";
import type { FileType } from "./file-types";
import { codeLanguage } from "./languages";
import type { sourcePositions } from "./positions";

const colors = HighlightStyle.define([
  { tag: tags.comment, color: "var(--code-comment)" },
  { tag: [tags.keyword, tags.modifier, tags.tagName, tags.propertyName], color: "var(--code-keyword)" },
  { tag: [tags.attributeName, tags.typeName, tags.definition(tags.variableName)], color: "var(--code-property)" },
  { tag: [tags.function(tags.variableName), tags.standard(tags.variableName)], color: "var(--code-function)" },
  { tag: [tags.string, tags.attributeValue, tags.regexp], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.self], color: "var(--code-value)" },
]);

type Positions = ReturnType<typeof sourcePositions>;
const FULL_PARSE_LIMIT = 512 * 1024;
const MAX_FRAGMENT = 16_384;
const MAX_MARKS = 1024;
// Even a minimal a="" plus a separator uses five units for two marks.
// Reserve room for a partial attribute and the synthetic opening context.
const DENSE_FRAGMENT = MAX_MARKS * 2;
const SETTLE_MS = 55;
const repaint = StateEffect.define<DecorationSet>();

function opaqueEnd(source: string, from: number) {
  const end = source.startsWith("<!--", from) ? "-->" :
    source.startsWith("<![CDATA[", from) ? "]]>" :
    source.startsWith("<?", from) ? "?>" : null;
  const at = end ? source.indexOf(end, from + 2) : -1;
  return at < 0 || !end ? source.length : at + end.length;
}

// A viewport may start inside a long opaque section. Track only these sections
// in source coordinates. Never interpret markup inside a comment or CDATA.
// Unsupported declarations or excessive sections keep the rest plain.
function xmlStart(source: string, positions: Positions) {
  const opener = /<[!?]/g;
  const sections: { from: number; to: number }[] = [];
  let next = opener.exec(source);
  return (start: number) => {
    if (start === 0) return 0;
    const offset = positions.toSource(start);
    while (next && next.index < offset) {
      const from = next.index;
      const to = sections.length < 2048 ? opaqueEnd(source, from) : source.length;
      sections.push({ from, to });
      opener.lastIndex = to;
      next = opener.exec(source);
    }
    const inside = sections.find(s => s.from < offset && s.to > offset);
    return inside ? positions.toDocument(inside.to) : start;
  };
}

// Even a small XML file can contain a single tag with thousands of attributes.
// Look only between distant "<" delimiters in otherwise full-parse candidates.
// Attribute values cannot contain a literal "<", but can contain ">" and "=".
function denseTags(source: string) {
  const tags: { start: number; end: number }[] = [];
  if (source.length <= MAX_FRAGMENT || source.length >= FULL_PARSE_LIMIT) return tags;
  let start = source.indexOf("<");
  while (start >= 0) {
    if (source[start + 1] === "!" || source[start + 1] === "?") {
      start = source.indexOf("<", opaqueEnd(source, start));
      continue;
    }
    const next = source.indexOf("<", start + 1);
    const end = next < 0 ? source.length : next;
    if (end - start > MAX_FRAGMENT && source[start + 1] !== "/") {
      let attributes = 0;
      let quote = "";
      for (let i = start + 1; i < end; i++) {
        const c = source[i]!;
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === "=") attributes++;
        else if (c === ">") {
          if (i - start >= MAX_FRAGMENT && attributes > MAX_MARKS) tags.push({ start, end: i });
          break;
        }
      }
    }
    start = next;
  }
  return tags;
}

// A viewport inside a dense tag may start in a multiline quoted value.
// Resume at a complete boundary, without treating the value as markup.
function resumeAttributes(source: string, start: number, offset: number) {
  let quote = "";
  for (let i = start + 1; i < offset; i++) {
    const c = source[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
  }
  return quote ? source.indexOf(quote, offset) + 1 : offset;
}

export function viewportMarks(
  language: "xml" | "json", source: string, positions: Positions,
  dense = language === "xml" ? denseTags(source) : [],
) {
  const safeStart = language === "xml" ? xmlStart(source, positions) : null;
  const parser = (language === "xml" ? xmlLanguage : jsonLanguage).parser;
  // Decoration values are immutable. Reuse the few token classes across ranges.
  const styles = new Map<string, Decoration>();
  // Only retain the current successful paint, never a history of viewports.
  let previous: { from: number; to: number; marks: DecorationSet } | undefined;
  return (doc: Text, start: number, end: number, anchor?: number): DecorationSet => {
    const first = doc.lineAt(start), last = doc.lineAt(end);
    let from = first.from;
    // A viewport can include a large offscreen buffer. Center the work on
    // a visible line instead of spending the budget on the first buffer row.
    let budget = dense.length ? DENSE_FRAGMENT : MAX_FRAGMENT;
    if (last.to - from > budget) {
      const middle = Math.floor((first.number + last.number) / 2);
      const target = anchor !== undefined ? doc.lineAt(anchor) :
        start === 0 ? first : end === doc.length ? last : doc.line(middle);
      budget = Math.min(MAX_FRAGMENT, Math.max(budget, target.length));
      const space = Math.max(0, budget - target.length);
      const desired = Math.min(last.to - budget, target.from - Math.floor(space / 2));
      const candidate = doc.lineAt(Math.max(first.from, desired));
      from = candidate.from + budget < target.to ? target.from : candidate.from;
    }
    const to = Math.min(last.to, from + budget);
    if (safeStart) from = safeStart(from);
    if (from >= to) return Decoration.none;
    if (previous?.from === from && previous.to === to) return previous.marks;
    previous = undefined;
    const paintFrom = from;
    let prefix = "";
    if (dense.length) {
      const offset = positions.toSource(from);
      const tag = dense.find(t => offset > t.start && offset <= t.end);
      if (tag) {
        from = positions.toDocument(resumeAttributes(source, tag.start, offset));
        if (from >= to) return Decoration.none;
        prefix = "<x ";
      }
    }
    let fragment = doc.sliceString(from, Math.min(to, from + MAX_FRAGMENT - prefix.length));
    if (prefix) {
      fragment = prefix + fragment;
      from -= prefix.length;
    } else if (language === "xml") {
      // Skip a partial opening tag. Valid attribute values cannot contain "<".
      const tag = fragment.indexOf("<");
      if (tag < 0 || fragment.includes("<!DOCTYPE")) return Decoration.none;
      fragment = fragment.slice(tag);
      from += tag;
    } else if (from > 0 && /^\s*"(?:[^"\\]|\\.)*"\s*:/.test(fragment)) {
      // JSON strings cannot span physical lines. A member needs object context.
      fragment = "{" + fragment;
      from--;
    }

    const marks: Range<Decoration>[] = [];
    const work = parser.startParse(fragment);
    const stop = performance.now() + 8;
    let tree = work.advance();
    while (!tree && performance.now() < stop) tree = work.advance();
    if (!tree) return Decoration.none;
    highlightTree(tree, colors, (a, b, cls) => {
      if (marks.length < MAX_MARKS && a < b && a >= prefix.length) {
        let mark = styles.get(cls);
        if (!mark) {
          mark = Decoration.mark({ class: cls });
          styles.set(cls, mark);
        }
        marks.push(mark.range(from + a, from + b));
      }
    });
    const result = Decoration.set(marks);
    previous = { from: paintFrom, to, marks: result };
    return result;
  };
}

// In Obsidian 1.15.1 a stream parser can produce named syntax nodes but no
// Lezer highlight tags. Use the tokens already parsed by CodeMirror, including
// its older names, and never restart a multiline parser at a viewport boundary.
function streamColors(): Extension {
  const styles = new Map<string, Decoration>();
  function register(names: string[], tag: typeof tags.keyword) {
    const cls = colors.style([tag]);
    if (!cls) return;
    const mark = Decoration.mark({ class: cls });
    for (const name of names) styles.set(name, mark);
  }
  register(["keyword", "meta"], tags.keyword);
  register(["def", "variableName.definition", "attribute"], tags.definition(tags.variableName));
  register(["builtin", "variableName.standard"], tags.standard(tags.variableName));
  register(["variable", "variableName", "variable-2", "variableName.special"], tags.propertyName);
  register(["string", "string-2", "string.special", "regexp"], tags.string);
  register(["number", "atom", "bool"], tags.number);
  register(["comment"], tags.comment);

  function paint(view: EditorView): DecorationSet {
    const tree = syntaxTree(view.state);
    const marks: Range<Decoration>[] = [];
    for (const { from, to } of view.visibleRanges) {
      if (from >= tree.length || marks.length >= MAX_MARKS) break;
      const cursor = tree.cursor();
      // StreamLanguage emits a flat Document containing non-overlapping tokens.
      // Seek to the first token in range, even when the user jumps to the end.
      if (!cursor.childAfter(from)) continue;
      do {
        const mark = styles.get(cursor.name);
        const start = Math.max(from, cursor.from), end = Math.min(to, cursor.to);
        if (mark && end > start) marks.push(mark.range(start, end));
      } while (marks.length < MAX_MARKS && cursor.nextSibling() && cursor.from < to);
    }
    return Decoration.set(marks);
  }

  const plugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = paint(view); }
    update(update: ViewUpdate) {
      if (update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = paint(update.view);
      }
    }
  }, { decorations: value => value.decorations });
  return [plugin, EditorView.styleModule.of(colors.module!)];
}

export function highlighting(language: FileType["language"], source: string, positions: Positions): Extension {
  if (!language) return [];
  // Code can span many lines. Let CodeMirror advance the parser incrementally
  // so multiline strings and comments retain their context after scrolling.
  if (language !== "xml" && language !== "json") {
    const stream = language === "perl" || language === "shell";
    return [codeLanguage(language), stream ? streamColors() : syntaxHighlighting(colors)];
  }
  const dense = language === "xml" ? denseTags(source) : [];
  if (source.length < FULL_PARSE_LIMIT && !dense.length) {
    return [language === "xml" ? xmlLanguage : jsonLanguage, syntaxHighlighting(colors)];
  }

  // Keep full-language parsing off the editor. Only refresh decorations once
  // scrolling settles. Old decorations refer to immutable source positions.
  const compute = viewportMarks(language, source, positions, dense);
  const budget = dense.length ? DENSE_FRAGMENT : MAX_FRAGMENT;
  const plugin = ViewPlugin.fromClass(class {
    private pending?: number;
    decorations: DecorationSet;

    constructor(private view: EditorView) {
      this.decorations = this.paint();
    }

    private paint(settled = false) {
      const { from, to } = this.view.viewport;
      let anchor: number | undefined;
      if (settled && to - from > budget) {
        const scroller = this.view.scrollDOM;
        const y = scroller.scrollTop + scroller.clientHeight / 2;
        const line = this.view.lineBlockAtHeight(y);
        if (scroller.clientHeight && line.from >= from && line.from <= to) anchor = line.from;
      }
      return compute(this.view.state.doc, from, to, anchor);
    }

    update(update: ViewUpdate) {
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(repaint)) this.decorations = effect.value;
        }
      }
      if (update.viewportChanged) this.schedule();
    }

    schedule() {
      this.cancel();
      this.pending = this.view.dom.ownerDocument.defaultView!.setTimeout(() => {
        this.pending = undefined;
        const marks = this.paint(true);
        if (marks !== this.decorations) this.view.dispatch({ effects: repaint.of(marks) });
      }, SETTLE_MS);
    }

    private cancel() {
      if (this.pending !== undefined) this.view.dom.ownerDocument.defaultView!.clearTimeout(this.pending);
    }

    destroy() { this.cancel(); }
  }, {
    decorations: value => value.decorations,
    eventObservers: {
      scroll(_, view) {
        if (view.viewport.to - view.viewport.from > budget) this.schedule();
      },
    },
  });
  return [plugin, EditorView.styleModule.of(colors.module!)];
}
