// @vitest-environment node
import { Text } from "@codemirror/state";
import { beforeEach, expect, it, vi } from "vitest";
import { viewportMarks } from "../src/highlight";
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
