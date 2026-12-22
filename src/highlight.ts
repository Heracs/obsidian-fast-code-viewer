import { jsonLanguage } from "@codemirror/lang-json";
import { xmlLanguage } from "@codemirror/lang-xml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { StateEffect, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { highlightTree, tags } from "@lezer/highlight";
import type { sourcePositions } from "./positions";

const colors = HighlightStyle.define([
  { tag: tags.comment, color: "var(--code-comment)" },
  { tag: [tags.tagName, tags.propertyName], color: "var(--code-keyword)" },
  { tag: tags.attributeName, color: "var(--code-property)" },
  { tag: [tags.string, tags.attributeValue], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--code-value)" },
]);

type Language = "xml" | "json";
type Positions = ReturnType<typeof sourcePositions>;
const MAX_FRAGMENT = 16_384;
const MAX_MARKS = 1024;
const SETTLE_MS = 55;
const repaint = StateEffect.define<DecorationSet>();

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
      const end = source.startsWith("<!--", from) ? "-->" :
        source.startsWith("<![CDATA[", from) ? "]]>" :
        source.startsWith("<?", from) ? "?>" : null;
      const at = end && sections.length < 2048 ? source.indexOf(end, from + 2) : -1;
      const to = at < 0 || !end ? source.length : at + end.length;
      sections.push({ from, to });
      opener.lastIndex = to;
      next = opener.exec(source);
    }
    const inside = sections.find(s => s.from < offset && s.to > offset);
    return inside ? positions.toDocument(inside.to) : start;
  };
}

export function viewportMarks(
  language: Language, source: string, positions: Positions,
) {
  const safeStart = language === "xml" ? xmlStart(source, positions) : null;
  const parser = (language === "xml" ? xmlLanguage : jsonLanguage).parser;
  return (doc: Text, start: number, end: number, anchor?: number): DecorationSet => {
    const first = doc.lineAt(start), last = doc.lineAt(end);
    let from = first.from;
    // A viewport can include a large offscreen buffer. Center the work on
    // a visible line instead of spending the budget on the first buffer row.
    if (last.to - from > MAX_FRAGMENT) {
      const middle = Math.floor((first.number + last.number) / 2);
      const target = anchor !== undefined ? doc.lineAt(anchor) :
        start === 0 ? first : end === doc.length ? last : doc.line(middle);
      const space = Math.max(0, MAX_FRAGMENT - target.length);
      const desired = Math.min(last.to - MAX_FRAGMENT, target.from - Math.floor(space / 2));
      const candidate = doc.lineAt(Math.max(first.from, desired));
      from = candidate.from + MAX_FRAGMENT < target.to ? target.from : candidate.from;
    }
    const to = Math.min(last.to, from + MAX_FRAGMENT);
    if (safeStart) from = safeStart(from);
    if (from >= to) return Decoration.none;
    let fragment = doc.sliceString(from, to);
    if (language === "xml") {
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
      if (marks.length < MAX_MARKS && a < b) {
        marks.push(Decoration.mark({ class: cls }).range(from + a, from + b));
      }
    });
    return Decoration.set(marks);
  };
}

export function highlighting(language: Language | null, source: string, positions: Positions): Extension {
  if (!language) return [];
  if (source.length < 512 * 1024) {
    return [language === "xml" ? xmlLanguage : jsonLanguage, syntaxHighlighting(colors)];
  }

  // Keep full-language parsing off the editor. Only refresh decorations once
  // scrolling settles. Old decorations refer to immutable source positions.
  const compute = viewportMarks(language, source, positions);
  const plugin = ViewPlugin.fromClass(class {
    private pending?: number;
    decorations: DecorationSet;

    constructor(private view: EditorView) {
      this.decorations = this.paint();
    }

    private paint(settled = false) {
      const { from, to } = this.view.viewport;
      let anchor: number | undefined;
      if (settled && to - from > MAX_FRAGMENT) {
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
        this.view.dispatch({ effects: repaint.of(this.paint(true)) });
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
        if (view.viewport.to - view.viewport.from > MAX_FRAGMENT) this.schedule();
      },
    },
  });
  return [plugin, EditorView.styleModule.of(colors.module!)];
}
