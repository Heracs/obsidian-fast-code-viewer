// @vitest-environment node
import { language, syntaxTree } from "@codemirror/language";
import { EditorState, Text } from "@codemirror/state";
import { beforeEach, expect, it, vi } from "vitest";
import { highlighting, viewportMarks } from "../src/highlight";
import { sourcePositions } from "../src/positions";

// Anchor and syntax assertions should not depend on the speed of the host.
// Leave timers alone and control only the synchronous parser's deadline.
beforeEach(() => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  return () => { clock.mockRestore(); };
});

function xml(text: string) {
  const doc = Text.of(text.split(/\r\n?|\n/));
  const marks = viewportMarks("xml", text, sourcePositions(text, doc.length));
  return (from: number, to: number) => {
    const a = doc.line(from).from, b = doc.line(to).to;
    const decorated: string[] = [];
    marks(doc, a, b).between(a, b, (start, end) => {
      decorated.push(doc.sliceString(start, end));
    });
    return decorated;
  };
}

it.each([["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?pi", "?>"]])(
  "does not parse tags within multiline %s, even after jumping backwards",
  (open, close) => {
    const marks = xml('<root>\r\n' + open + '\r\n<fake/>\r\n' + close +
      '\r\n<real name="🌎"/>\r\n</root>');
    expect(marks(5, 6)).toContain("real");
    expect(marks(3, 3)).toEqual([]);
    expect(marks(3, 6)).toEqual(["real", "name", '"🌎"', "root"]);
  }
);

it("skips opaque content longer than a viewport and unsupported declarations", () => {
  const literal = xml("<r><![CDATA[\n" + "<fake/>\n".repeat(10_000) + "]]>\n<real/></r>");
  expect(literal(5_000, 5_010)).toEqual([]);
  expect(literal(10_001, 10_003)).toContain("real");
  expect(xml("<!DOCTYPE r [\n<fake/>\n]>\n<r/>")(2, 4)).toEqual([]);
});

it("does not color the continuation of a partial attribute as a fresh tag", () => {
  const marks = xml('<r\n attr="a>value">\n<real/>\n</r>');
  expect(marks(2, 4)).toEqual(["real", "r"]);
});

it("leaves an unfinished fragment plain at 8 ms and retries on the next paint", () => {
  const marks = xml("<root>\n" + "<item/>\n".repeat(100) + "</root>");
  const clock = vi.mocked(performance.now);
  clock.mockReturnValueOnce(0).mockReturnValue(8);
  expect(marks(1, 102)).toEqual([]);
  clock.mockReturnValueOnce(0).mockReturnValue(7);
  expect(marks(1, 102)).toContain("item");
});

it.each([200, 2000])("centers bounded fragments on a visible %i-character row", width => {
  const rows = Array.from({ length: 700 }, (_, i) => '<r' + i + ' value="' + 'x'.repeat(width) + '"/>');
  const source = rows.join("\n");
  const doc = Text.of(rows);
  const paint = viewportMarks("xml", source, sourcePositions(source, doc.length));
  for (const [start, end, anchor] of [[1, 90, 1], [210, 300, 275], [610, 700, 700]] as const) {
    const line = doc.line(anchor);
    const marks = paint(doc, doc.line(start).from, doc.line(end).to, line.from);
    const styles: string[] = [];
    marks.between(line.from, line.to, (a,b) => { styles.push(doc.sliceString(a,b)); });
    expect(styles).toContain("r" + (anchor - 1));
  }
});

function fullLanguage(source: string, mode: "xml" | "json" = "xml") {
  const doc = Text.of(source.split(/\r\n?|\n/));
  const extensions = highlighting(mode, source, sourcePositions(source, doc.length));
  return EditorState.create({ doc, extensions }).facet(language);
}

const attributes = Array.from({ length: 1600 }, (_, i) => 'key' + i + '="v>="');

it("bounds dense XML below the normal full-parse limit without changing ordinary XML or JSON", () => {
  expect(fullLanguage("<item\n" + attributes.join("\n") + "/>")).toBeNull();
  expect(fullLanguage("<root>" + '<item key="v"/>'.repeat(2000) + "</root>")).not.toBeNull();
  expect(fullLanguage("<item key='" + "x=>".repeat(6000) + "'/>")).not.toBeNull();
  expect(fullLanguage(JSON.stringify(attributes), "json")).not.toBeNull();
  const fakeTag = "<item\n" + attributes.join("\n") + "/>";
  expect(fullLanguage("<r><![CDATA[" + fakeTag + "]]></r>")).not.toBeNull();
  expect(fullLanguage("<r><!--" + fakeTag + "--></r>")).not.toBeNull();
});

it("highlights the middle and end of a dense opening tag without coloring synthetic context", () => {
  const marks = xml("<item\r\n" + attributes.join("\r\n") + ">\r\n</item>");
  expect(marks(1, 2)).toEqual(["item", "key0", '"v>="']);
  expect(marks(754, 754)).toEqual(["key752", '"v>="']);
  expect(marks(1601, 1602)).toEqual(["key1599", '"v>="', "item"]);
});

it("skips a multiline quoted continuation inside a dense opening tag", () => {
  const marks = xml("<item value='a\nnotAnAttribute=\"fake\"'\n" + attributes.join("\n") + "/>");
  expect(marks(2, 3)).toEqual(["key0", '"v>="']);
});

it("reuses only the last successful XML paint on an unchanged fragment", () => {
  const source = "<root>\n<one/>\n<two/>\n</root>";
  const doc = Text.of(source.split("\n"));
  const paint = viewportMarks("xml", source, sourcePositions(source, doc.length));
  const first = paint(doc, 0, doc.line(2).to);
  const initial = first.iter();
  const style = initial.value;
  initial.next();
  expect(style).not.toBeNull();
  expect(initial.value).toBe(style);
  expect(paint(doc, 0, doc.line(2).from)).toBe(first);
  expect(paint(doc, doc.line(3).from, doc.length)).not.toBe(first);
  expect(paint(doc, 0, doc.line(2).to)).not.toBe(first);
});

it.each([10, 20])("keeps the visible anchor colored with %i attributes per line", width => {
  const rows = Array.from({ length: 5000 / width }, (_, i) =>
    Array.from({ length: width }, (_, k) => 'a' + (i * width + k) + '=""').join(" "));
  const doc = Text.of(["<r", ...rows, "/>"]);
  const source = doc.toString();
  const paint = viewportMarks("xml", source, sourcePositions(source, doc.length));
  const center = rows.length / 2 + 1;
  const start = doc.line(center - 60).from;
  const end = doc.line(center + 60).to;
  for (const number of [center, center + 35, center - 35, center]) {
    const line = doc.line(number);
    const marks = paint(doc, start, end, line.from);
    const styled: string[] = [];
    marks.between(line.from, line.to, (a,b) => { styled.push(doc.sliceString(a,b)); });
    expect(styled).toContain("a" + ((number - 2) * width));
    expect(marks.size).toBeLessThanOrEqual(1024);
  }
});

it("reuses one JSON fragment and its styles without keeping prior ranges", () => {
  const source = '[\n{"id":0},\n{"id":1},\n{"id":2}\n]';
  const doc = Text.of(source.split("\n"));
  const paint = viewportMarks("json", source, sourcePositions(source, doc.length));
  const first = paint(doc, 0, doc.line(2).to);
  const key = first.iter().value;
  expect(first.size).toBeGreaterThan(0);
  expect(paint(doc, 0, doc.line(2).from)).toBe(first);
  const tail = paint(doc, doc.line(4).from, doc.length);
  expect(tail).not.toBe(first);
  expect(tail.iter().value).toBe(key);
  expect(paint(doc, 0, doc.line(2).to)).not.toBe(first);
});

it.each([
  "python", "perl", "shell", "javascript", "jsx", "typescript", "tsx", "yaml",
] as const)("starts %s incrementally instead of parsing an entire large source on open", mode => {
  const row = mode === "yaml" ? "- item: 123" : "value = 123";
  const doc = Text.of(Array<string>(50_000).fill(row));
  const source = doc.toString();
  const extensions = highlighting(mode, source, sourcePositions(source, doc.length));
  const state = EditorState.create({ doc, extensions });
  expect(state.facet(language)?.name).toBe(mode);
  expect(syntaxTree(state).length).toBeLessThan(doc.length);
});
