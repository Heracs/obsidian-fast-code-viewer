import { FileView, Notice, TFile, type TAbstractFile, type WorkspaceLeaf } from "obsidian";
import { openExternal } from "./external";
import { fileTypeFor, highlightFor, previewTypeFor, requiresConfirmation, DEFAULT_LIMITS, type Limits } from "./policy";
import { t } from "./i18n";
import { SaveBatch, type ReadInput } from "./refresh";
import { decodeSource } from "./reading";
import type { ReadingHistory, Revision } from "./history";
import type { ReadingAnchor } from "./positions";
import type { Typography } from "./typography";
import { mountViewer, type ViewerHandle } from "./viewer";

export const VIEW_TYPE = "fast-code-viewer";

interface ReadPreferences extends Partial<Typography> {
  limits: Limits;
  disabledPreview: readonly string[];
  customExtensions?: readonly string[];
  disabledHighlight: readonly string[];
}

const defaults: ReadPreferences = {
  limits: DEFAULT_LIMITS, disabledPreview: [], disabledHighlight: [],
};

export class CodeFileView extends FileView {
  private revision = 0;
  private target?: TFile;
  private path = "";
  private missing = false;
  private cancelled = false;
  private opening?: AbortController;
  private cancelPending?: () => void;
  private mode?: string;
  private disposeReader: ViewerHandle | undefined;

  private documentId?: Revision;
  private lastAnchor?: ReadingAnchor;
  private timer?: number;

  constructor(leaf: WorkspaceLeaf, private readonly preferences: () => ReadPreferences = () => defaults,
    private readonly history?: ReadingHistory) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE;
  }

  override async onLoadFile(file: TFile): Promise<void> {
    this.shutdown();
    this.contentEl.classList.add("fcv-view");
    this.target = file;
    this.path = file.path;
    // The host must be able to switch files without waiting for I/O.
    void this.read(file, this.revision, false);
  }

  private invalidate(): void {
    // Invalidate synchronously, even while a burst of saves is settling.
    this.revision++;
    this.opening?.abort();
    this.opening = undefined;
    this.cancelPending?.();
    this.cancelPending = undefined;
  }

  private current(file: TFile, revision: number): boolean {
    return this.revision === revision && this.target === file && this.path === file.path && !this.missing;
  }

  private allowed(file: TFile): boolean {
    const prefs = this.preferences();
    return !!previewTypeFor(file.extension, prefs.disabledPreview, prefs.customExtensions);
  }

  private external(file: TFile): void {
    const revision = this.revision;
    const valid = () => this.current(file, revision) && this.allowed(file);
    if (!valid() || this.opening) return;
    const controller = this.opening = new AbortController();
    void openExternal(this.app, file, valid, undefined, controller.signal).then(result => {
      if (controller !== this.opening) return;
      this.opening = undefined;
      if (result === "failed" && valid()) new Notice(t("externalFailed"));
    });
  }

  modified(file: TFile, batch?: SaveBatch): void {
    if (this.target === file && !this.missing) this.schedule(file, batch);
  }

  renamed(entry: TAbstractFile, oldPath: string): void {
    const file = this.target;
    if (!file) return;
    if (entry instanceof TFile && entry.path === this.path && (this.missing || entry !== file)) {
      // Atomic saves may rename a temporary file onto a deleted path.
      this.created(entry);
    } else if (this.missing) return;
    else if (entry === file || this.path.startsWith(oldPath + "/")) {
      if (file.path !== this.path) this.schedule(file);
    }
  }

  deleted(entry: TAbstractFile): void {
    if (!this.target || (this.target !== entry && !this.path.startsWith(entry.path + "/"))) return;
    this.invalidate();
    this.missing = true;
    this.status(t("deleted"));
  }

  created(file: TFile): void {
    if (!this.target || file.path !== this.path || (file === this.target && !this.missing)) return;
    if (this.app.vault.getFileByPath(file.path) !== file) return;
    // A host that kept the tab open can now be bound to the replacement.
    this.target = this.file = file;
    this.missing = false;
    this.schedule(file);
  }

  private schedule(file: TFile, batch = new SaveBatch()): void {
    this.invalidate();
    this.path = file.path;
    if (!this.allowed(file)) {
      this.unsupported(file);
      return;
    }
    if (this.cancelled) return this.cancelRead(file);
    if (!this.disposeReader) this.status(t("refreshing"));
    const revision = this.revision;
    this.cancelPending = batch.schedule(() => this.current(file, revision), input => {
      this.cancelPending = undefined;
      void this.read(file, revision, true, undefined, input);
    });
  }

  refresh(checking = false): boolean {
    const file = this.target;
    if (!file || this.missing) return false;
    if (!checking) {
      this.cancelled = false;
      this.invalidate();
      this.path = file.path;
      void this.read(file, this.revision, true);
    }
    return true;
  }

  private cancelRead(file: TFile): void {
    this.cancelled = true;
    this.status(t("cancelled"), t("retry"), () => {
      this.cancelled = false;
      void this.read(file, this.revision, true);
    });
  }

  private unsupported(file: TFile): void {
    this.status(fileTypeFor(file.extension, this.preferences().customExtensions) ? t("previewDisabled") : t("unsupported"));
  }

  private nextMountTask(): Promise<void> {
    return new Promise(resolve => {
      const timer = window.setTimeout(() => {
        this.cancelPending = undefined;
        resolve();
      }, 0);
      this.cancelPending = () => {
        window.clearTimeout(timer);
        resolve(); // invalidate() has already advanced this pane's revision.
      };
    });
  }

  private previewOptions(file: TFile, revision: number, refreshing: boolean, bytes: number, approved?: number) {
    if (!this.current(file, revision)) return;
    if (refreshing && this.app.vault.getFileByPath(file.path) !== file) throw new Error("File replaced");
    const prefs = this.preferences();
    const type = previewTypeFor(file.extension, prefs.disabledPreview, prefs.customExtensions);
    if (!type) return this.unsupported(file);
    if (requiresConfirmation(bytes, prefs.limits) && bytes !== approved) {
      return this.status(t("sizeChanged"), t("retry"), () => this.refresh());
    }
    const highlight = !prefs.disabledHighlight.includes(type.extension);
    const { readMiB, highlightMiB, lineUnits } = prefs.limits;
    const mode = [type.extension, highlight, readMiB, highlightMiB, lineUnits].join("/");
    return { prefs, type, highlight, mode };
  }

  private async read(
    file: TFile, revision: number, refreshing: boolean, approvedSize?: number, input: ReadInput = {},
  ): Promise<void> {
    if (!this.allowed(file)) return this.unsupported(file);
    if (this.disposeReader) {
      this.contentEl.querySelector(".fcv-stale")?.remove();
      this.disposeReader.notify(t("refreshing"));
    } else this.status(t(refreshing ? "refreshing" : "loading"));
    try {
      const { vault } = this.app;
      const { size, mtime } = file.stat;
      let bytes = size;
      if (refreshing) {
        // File watcher metadata can lag a save. Check the adapter before
        // reading; never infer identical content from a matching stat.
        const stat = await (input.stat ??= vault.adapter.stat(file.path));
        if (!this.current(file, revision)) return;
        if (!stat || stat.type !== "file" || vault.getFileByPath(file.path) !== file) {
          throw new Error("File unavailable");
        }
        bytes = stat.size;
      }
      if (!this.allowed(file)) return this.unsupported(file);
      if (requiresConfirmation(bytes, this.preferences().limits) && approvedSize !== bytes) {
        const amount = (bytes / 1024 / 1024).toFixed(1);
        this.status(
          t("tooLarge", { amount }),
          t("openAnyway"),
          () => {
            if (!this.current(file, revision)) return;
            const accepted = file.stat.size === size && file.stat.mtime === mtime ? bytes : undefined;
            void this.read(file, revision, true, accepted);
          },
          () => this.cancelRead(file),
          () => this.external(file),
        );
        return;
      }

      let data: ArrayBuffer | undefined = await (input.data ??= vault.readBinary(file));
      // All panes joined the same promise after the shared stat. Drop the
      // resolved promise so it cannot retain the buffer across render tasks.
      input.data = undefined;
      if (!this.current(file, revision)) return;
      if (!this.allowed(file)) return this.unsupported(file);
      if (requiresConfirmation(data.byteLength, this.preferences().limits) && data.byteLength !== approvedSize) {
        this.status(t("sizeChanged"), t("retry"), () => this.refresh());
        return;
      }
      // Reject binary files on first open before computing any digest. For
      // a live reader, compare all bytes before decoding or scanning lines.
      if (!this.documentId && input.text === undefined) input.text = decodeSource(data);
      if (input.text === null) return this.status(t("binary"));
      if (input.identity === undefined) {
        input.identity = this.history?.identify(file.path, data, input.current ?? (() => this.current(file, revision)));
      }
      const id = input.identity ? await input.identity : null;
      const length = data.byteLength;
      let options = this.previewOptions(file, revision, refreshing, length, approvedSize);
      if (!options) return;
      const unchanged = !!id && id.version === this.documentId?.version;
      if (unchanged && id.key === this.documentId?.key && this.disposeReader && options.mode === this.mode) {
        this.disposeReader.notify(t("refreshed"));
        return;
      }
      if (input.text === undefined) input.text = decodeSource(data);
      const text = input.text;
      if (text === null) return this.status(t("binary"));
      data = undefined;
      // The first pane mounts immediately. Other panes reuse the decoded
      // text, but each starts a separate task and rechecks live policy.
      if (input.mounting) {
        await this.nextMountTask();
        options = this.previewOptions(file, revision, refreshing, length, approvedSize);
        if (!options) return;
      }
      input.mounting = true;
      const { type, prefs, mode, highlight } = options;
      const language = highlightFor(type.extension, length, text, prefs.limits);
      const enabled = language !== null && highlight;
      const snapshot = this.disposeReader?.snapshot?.(this.lastAnchor);
      this.release();
      this.mode = undefined;
      // Pass only the document holder, never the batch or its live checks.
      const shared = input.document ? [input.document] : [];
      const reason = type.language && !language ? t("highlightLimit") : undefined;
      try {
        this.disposeReader = mountViewer(this.contentEl, text, language, enabled, reason, ...shared);
        this.mode = mode;
      } catch (error) {
        if (!language) throw error;
        this.contentEl.replaceChildren();
        this.disposeReader = mountViewer(this.contentEl, text, null, false, t("highlightFailed"), ...shared);
      }
      const reader = this.disposeReader;
      reader.bindActions?.({
        refresh: () => { if (this.disposeReader === reader) this.refresh(); },
        external: () => { if (this.disposeReader === reader && this.target) this.external(this.target); },
      });
      if (prefs.fontPx !== undefined && prefs.lineHeight !== undefined) {
        reader.setTypography({ fontPx: prefs.fontPx, lineHeight: prefs.lineHeight });
      }
      if (id) this.trackPosition(id, reader, !snapshot);
      if (snapshot) reader.restoreSnapshot?.(snapshot, unchanged);
    } catch {
      if (!this.current(file, revision)) return;
      if (this.disposeReader) this.stale();
      else this.status(t("displayFailed"), t("retry"), () => this.refresh());
    }
  }

  private stale(): void {
    const panel = this.contentEl.ownerDocument.createElement("div");
    panel.className = "fcv-stale";
    panel.setAttribute("role", "alert");
    panel.textContent = t("stale");
    const retry = panel.ownerDocument.createElement("button");
    retry.dataset.fcvAction = "retry";
    retry.textContent = t("retry");
    retry.onclick = () => { if (panel.parentNode === this.contentEl) this.refresh(); };
    panel.append(retry);
    this.contentEl.prepend(panel);
    this.disposeReader?.notify("");
  }

  runNavigation(action: "showGoToLine" | "goToEnd", checking: boolean): boolean {
    if (!this.disposeReader) return false;
    if (!checking) this.disposeReader[action]();
    return true;
  }

  applyTypography(value: Typography): void {
    const reader = this.disposeReader;
    if (!reader) return;
    const hidden = !reader.captureAnchor();
    reader.setTypography(value);
    if (hidden && this.lastAnchor) reader.restoreAnchor(this.lastAnchor);
  }

  private trackPosition(id: Revision, reader: ViewerHandle, restore: boolean): void {
    this.documentId = id;
    const sourceOffset = this.history!.resume(id);
    if (restore && sourceOffset) {
      const anchor = { sourceOffset, offsetY: 0, scrollLeft: 0 };
      if (sourceOffset > 0 && reader.restoreAnchor(anchor, true)) this.lastAnchor = anchor;
      else {
        this.history!.save(id, 0);
        reader.notify(t("positionReset"));
      }
    }
    this.contentEl.addEventListener("scroll", this.onScroll, true);
    this.contentEl.ownerDocument.defaultView!.addEventListener("pagehide", this.flushPosition);
  }

  // Scroll and layout remain local to each pane. Only an active reader may
  // update the shared reopening point. Closing a dormant tab never writes.
  private onScroll = (event: Event) => {
    const target = event.target as HTMLElement;
    if (!target.classList?.contains("cm-scroller") ||
        this.app.workspace.getActiveViewOfType(CodeFileView) !== this) return;
    this.lastAnchor = this.disposeReader?.captureAnchor() ?? this.lastAnchor;
    const win = this.contentEl.ownerDocument.defaultView!;
    win.clearTimeout(this.timer);
    this.timer = win.setTimeout(this.flushPosition, 250);
  };

  flushPosition = (): void => {
    if (this.timer === undefined) return;
    this.contentEl.ownerDocument.defaultView!.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.lastAnchor && this.documentId) this.history?.save(this.documentId, this.lastAnchor.sourceOffset);
  };

  private status(message: string, action?: string, callback?: () => void, cancel?: () => void, external?: () => void): void {
    this.release();
    const doc = this.contentEl.ownerDocument;
    const panel = doc.createElement("div");
    panel.className = "fcv-status";
    panel.setAttribute("role", "status");
    const label = doc.createElement("p");
    label.textContent = message;
    panel.append(label);
    const addAction = (label: string, run: () => void, id: string) => {
      const button = doc.createElement("button");
      button.textContent = label;
      button.dataset.fcvAction = id;
      button.addEventListener("click", () => {
        if (panel.parentNode === this.contentEl) run();
      });
      panel.append(button);
    };
    if (action && callback) addAction(action, callback, cancel ? "open-anyway" : "retry");
    if (cancel) addAction(t("cancel"), cancel, "cancel");
    if (external) addAction(t("external"), external, "external");
    this.contentEl.replaceChildren(panel);
  }

  override onRename(file: TFile): Promise<void> {
    if (!this.target || (this.file && this.file !== file)) return Promise.resolve();
    if (file !== this.target) return this.onLoadFile(file);
    if (file.path !== this.path) this.schedule(file);
    return Promise.resolve();
  }

  override async onUnloadFile(file?: TFile): Promise<void> {
    if (!file || file === this.target) this.shutdown();
  }

  protected override onClose(): Promise<void> {
    this.shutdown();
    return super.onClose();
  }

  shutdown(): void {
    this.invalidate();
    this.target = undefined;
    this.path = "";
    this.missing = false;
    this.cancelled = false;
    this.release();
  }

  private release(): void {
    if (!this.disposeReader) {
      this.contentEl.replaceChildren();
      return;
    }
    this.flushPosition();
    this.contentEl.removeEventListener("scroll", this.onScroll, true);
    this.contentEl.ownerDocument.defaultView!.removeEventListener("pagehide", this.flushPosition);
    this.documentId = this.lastAnchor = undefined;
    this.disposeReader?.();
    this.disposeReader = undefined;
    this.contentEl.replaceChildren();
  }
}
