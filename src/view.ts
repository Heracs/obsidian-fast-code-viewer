import { FileView, type TFile } from "obsidian";
import { canView, highlightFor, requiresConfirmation } from "./policy";
import { mountViewer } from "./viewer";

export const VIEW_TYPE = "fast-code-viewer";

export class CodeFileView extends FileView {
  private revision = 0;
  private disposeReader: (() => void) | undefined;

  override getViewType(): string {
    return VIEW_TYPE;
  }

  override async onLoadFile(file: TFile): Promise<void> {
    this.reset();
    this.contentEl.classList.add("fcv-view");
    if (!canView(file.extension)) {
      this.status("This file type is not supported.");
      return;
    }

    const revision = this.revision;
    const bytes = file.stat.size;
    if (requiresConfirmation(bytes)) {
      const size = (bytes / 1024 / 1024).toFixed(1);
      this.status(
        `This file is ${size} MiB. Opening it loads the entire file into memory.`,
        "Open anyway",
        () => {
          if (file.stat.size !== bytes) void this.onLoadFile(file);
          else void this.read(file, revision);
        },
      );
      return;
    }
    // Obsidian can ignore subsequent opens while a leaf changes its state.
    // Release that transition after showing "Loading…". Only the current
    // revision may later mount the editor or present an error.
    void this.read(file, revision);
  }

  private async read(file: TFile, revision: number): Promise<void> {
    this.status("Loading…");
    try {
      const text = await this.app.vault.read(file);
      if (revision !== this.revision) return;
      const language = highlightFor(file.extension, file.stat.size, text);
      this.contentEl.replaceChildren();
      try {
        this.disposeReader = mountViewer(this.contentEl, text, language);
      } catch (error) {
        if (!language) throw error;
        // A highlighter may fail during initialization. Reuse the original read.
        this.contentEl.replaceChildren();
        this.disposeReader = mountViewer(this.contentEl, text, null);
      }
    } catch {
      if (revision !== this.revision) return;
      this.status("Unable to display the file.", "Retry", () => void this.onLoadFile(file));
    }
  }

  private status(message: string, action?: string, callback?: () => void): void {
    const doc = this.contentEl.ownerDocument;
    const panel = doc.createElement("div");
    panel.className = "fcv-status";
    panel.setAttribute("role", "status");
    const label = doc.createElement("p");
    label.textContent = message;
    panel.append(label);
    if (action && callback) {
      const button = doc.createElement("button");
      button.textContent = action;
      button.addEventListener("click", () => {
        if (panel.parentNode === this.contentEl) callback();
      }, { once: true });
      panel.append(button);
    }
    this.contentEl.replaceChildren(panel);
  }

  override onRename(file: TFile): Promise<void> {
    return this.onLoadFile(file);
  }

  override async onUnloadFile(): Promise<void> {
    this.reset();
  }

  protected override onClose(): Promise<void> {
    this.reset();
    return super.onClose();
  }

  private reset(): void {
    // Vault reads cannot be aborted. Reject every result from a previous mount.
    this.revision++;
    this.disposeReader?.();
    this.disposeReader = undefined;
    this.contentEl.replaceChildren();
  }
}
