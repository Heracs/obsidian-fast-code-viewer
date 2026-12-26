// In an unwrapped viewer, anchor the first at least partially visible line.
// Coordinates are meaningful only for this version of the source text.
export interface ReadingAnchor {
  readonly sourceOffset: number;
  /** Line top relative to the scroll viewport in CSS pixels (may be negative). */
  readonly offsetY: number;
  readonly scrollLeft: number;
}

// CodeMirror counts each line break as one UTF-16 unit. Only CRLF adds
// an extra unit to the source. Keep a sparse checkpoint every 256 pairs.
const STRIDE = 256;

export function sourcePositions(source: string, documentLength: number) {
  const pairs = source.length - documentLength;
  let checkpoints: Uint32Array | undefined;

  function countPairs(position: number, inDocument: boolean): number {
    if (!pairs || !position) return 0;
    if (!checkpoints) {
      checkpoints = new Uint32Array(Math.floor(pairs / STRIDE) + 1);
      let after = 0;
      for (let i = 1; i < checkpoints.length; i++) {
        for (let n = 0; n < STRIDE; n++) after = source.indexOf("\r\n", after) + 2;
        checkpoints[i] = after;
      }
    }

    // Find the last checkpoint at or before the requested boundary.
    let lo = 0, hi = checkpoints.length;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const boundary = checkpoints[mid]! - (inDocument ? mid * STRIDE : 0);
      if (boundary <= position) lo = mid;
      else hi = mid;
    }

    let count = lo * STRIDE;
    let after = checkpoints[lo]!;
    while (count < pairs) {
      after = source.indexOf("\r\n", after) + 2;
      if (after - (inDocument ? count + 1 : 0) > position) break;
      count++;
    }
    return count;
  }

  // Positions are UTF-16 boundaries, ranges are [from, to). A raw boundary
  // inside CRLF maps forward to the boundary after the document line break.
  return {
    toSource: (position: number) => position + countPairs(position, true),
    toDocument: (position: number) => position - countPairs(position, false),
  };
}
