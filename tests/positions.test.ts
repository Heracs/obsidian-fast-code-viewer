// @vitest-environment node
import { describe, expect, it } from "vitest";
import { sourcePositions } from "../src/positions";

describe("UTF-16 source positions", () => {
  it.each(["", "\n", "\r", "\r\n", "🐙中文", "甲\n乙\r丙\r\n👩‍💻\r\n\r\n"])(
    "round-trips all document boundaries in %j", source => {
      const doc = source.replace(/\r\n?/g, "\n");
      const map = sourcePositions(source, doc.length);
      for (let i = 0; i <= doc.length; i++) {
        const offset = map.toSource(i);
        expect(map.toDocument(offset)).toBe(i);
        expect(source.slice(0, offset).replace(/\r\n?/g, "\n")).toBe(doc.slice(0, i));
      }
      expect(map.toSource(doc.length)).toBe(source.length);
    },
  );

  it("maps a boundary inside CRLF to the next line, including at a checkpoint", () => {
    const source = "a\r\n".repeat(513);
    const map = sourcePositions(source, 2 * 513);
    for (const i of [1, 255, 256, 257, 511, 512, 513]) {
      expect(map.toDocument(i * 3 - 1)).toBe(i * 2);
      expect(map.toSource(i * 2)).toBe(i * 3);
    }
  });

  it("keeps the same distant half-open selection after mixed newlines", () => {
    const prefix = "🐙\r\n甲\r乙\n".repeat(32_769);
    const snippet = "正文\r\n🌎";
    const source = prefix + snippet + "\r\n";
    const map = sourcePositions(source, source.replace(/\r\n/g, "\n").length);
    const from = map.toDocument(prefix.length);
    const to = map.toDocument(prefix.length + snippet.length);
    expect(from).toBe(prefix.replace(/\r\n/g, "\n").length);
    expect(source.slice(map.toSource(from), map.toSource(to))).toBe(snippet);
  });
});
