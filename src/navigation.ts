import { EditorView } from "@codemirror/view";
import { type ReadingAnchor, type sourcePositions } from "./positions";
import type { Typography } from "./typography";

// Separate from the syntax budget. Check lazily on the first wrap request,
// including plain text. No line arrays or extra copy of the source.
export const WRAP_LIMIT = 16_384;
export function allowsWrap(source: string) {
  let length = 0;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (code === 10 || code === 13) length = 0;
    else if (++length > WRAP_LIMIT) return false;
  }
  return true;
}

export function readingLayout(editor: EditorView, positions: ReturnType<typeof sourcePositions>, size: number) {
  const doc = editor.state.doc;
  const scroll = editor.scrollDOM;
  const win = scroll.ownerDocument.defaultView!;
  let pending: ReadingAnchor | undefined;
  let observer: ResizeObserver | undefined;
  let fontPx = 15, lineHeight = 1.4;

  // Layoutless test environments have no ResizeObserver. A background tab
  // cannot be measured until its workspace leaf is visible again.
  function hidden() {
    return !!win.ResizeObserver && !scroll.clientHeight;
  }

  function captureAnchor(): ReadingAnchor | null {
    if (hidden()) return null;
    // Flush pending CodeMirror measurements before using padding and scale.
    editor.lineBlockAtHeight(0);
    const scale = editor.scaleY;
    const top = scroll.scrollTop * scale - editor.documentPadding.top;
    let line = editor.lineBlockAtHeight(Math.max(0, top));
    if (line.bottom <= top && line.to < doc.length) line = editor.lineBlockAt(line.to + 1);
    return {
      sourceOffset: positions.toSource(line.from),
      offsetY: (line.top - top) / scale,
      scrollLeft: scroll.scrollLeft,
    };
  }

  function restoreAnchor(anchor: ReadingAnchor, opening = false): boolean {
    const { sourceOffset, offsetY, scrollLeft } = anchor;
    if (!Number.isSafeInteger(sourceOffset) || sourceOffset < 0 || sourceOffset > size ||
        !Number.isFinite(offsetY) || !Number.isFinite(scrollLeft)) return false;
    const pos = positions.toDocument(sourceOffset);
    if (doc.lineAt(pos).from !== pos || positions.toSource(pos) !== sourceOffset) return false;
    if (hidden()) {
      pending = anchor;
      if (!observer) {
        observer = new win.ResizeObserver(() => {
          if (!hidden() && pending) restoreAnchor(pending);
        });
        observer.observe(scroll);
      }
      return true;
    }
    observer?.disconnect();
    observer = pending = undefined;
    // For a reopened source there is no pixel offset or horizontal scroll
    // to recover. Let CodeMirror measure the target in its first layout
    // pass, without synchronously laying out the document at the top.
    if (opening && !offsetY && !scrollLeft) {
      editor.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 0, x: "start" }) });
      return true;
    }
    editor.requestMeasure();
    editor.lineBlockAtHeight(0);
    const line = editor.lineBlockAt(pos);
    const top = (line.top + editor.documentPadding.top) / editor.scaleY;
    const clipped = Math.max(0, line.height / editor.scaleY - 1);
    const offset = Math.max(-clipped, Math.min(offsetY, pos === 0 ? top : 0));
    scroll.scrollTop = Math.max(0, top - offset);
    scroll.scrollLeft = scrollLeft;
    return true;
  }

  // Persist a logical line, but keep the actual visible character during a
  // live reflow. Selection and search state remain independent of scrolling.
  function reflow(change: () => void) {
    const anchor = captureAnchor();
    const rect = scroll.getBoundingClientRect();
    const first = anchor ? positions.toDocument(anchor.sourceOffset) : 0;
    const x = rect.left + (scroll.querySelector<HTMLElement>(".cm-gutters")?.offsetWidth ?? 0) * editor.scaleX + 6;
    const visible = anchor && rect.height && (editor.lineWrapping || scroll.scrollLeft)
      ? editor.posAtCoords({ x, y: rect.top + 1 }) : null;
    const pos = visible !== null && doc.lineAt(visible).from === first ? visible : first;
    const before = anchor && rect.height ? editor.coordsAtPos(pos) : null;
    change();
    editor.requestMeasure();
    if (!anchor) return;
    if (!before) {
      restoreAnchor(anchor);
      return;
    }
    // A new wrap width can put the desired character outside the viewport.
    // Ask CodeMirror to materialize it before correcting sub-line offsets.
    editor.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 0 }) });
    const after = editor.coordsAtPos(pos);
    if (!after) {
      restoreAnchor(anchor);
      return;
    }
    const next = scroll.getBoundingClientRect();
    scroll.scrollTop += (after.top - next.top - (before.top - rect.top)) / editor.scaleY;
    if (!editor.lineWrapping) {
      scroll.scrollLeft += (after.left - next.left - (before.left - rect.left)) / editor.scaleX;
    }
  }

  function setTypography(value: Typography) {
    if (fontPx === value.fontPx && lineHeight === value.lineHeight) return;
    fontPx = value.fontPx;
    lineHeight = value.lineHeight;
    reflow(() => {
      editor.dom.style.setProperty("--fcv-font-size", fontPx + "px");
      editor.dom.style.setProperty("--fcv-line-height", String(lineHeight));
    });
  }

  return {
    captureAnchor, restoreAnchor, reflow, setTypography,
    destroy() {
      observer?.disconnect();
      observer = pending = undefined;
    },
  };
}
