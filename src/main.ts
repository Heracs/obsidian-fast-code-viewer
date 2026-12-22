import { Notice, Plugin, TFile } from "obsidian";
import { canView } from "./policy";
import { CodeFileView, VIEW_TYPE } from "./view";

const OPEN_LABEL = "Open in Fast Code Viewer";

export default class FastCodeViewer extends Plugin {
  override onload(): void {
    this.registerView(VIEW_TYPE, (leaf) => new CodeFileView(leaf));

    // One occupied extension must not prevent registration of the other.
    const unavailable: string[] = [];
    for (const extension of ["xml", "json"]) {
      try {
        this.registerExtensions([extension], VIEW_TYPE);
      } catch {
        unavailable.push(`.${extension}`);
      }
    }
    if (unavailable.length) {
      new Notice(
        `Fast Code Viewer could not register ${unavailable.join(", ")}. ` +
        `Right-click a file and choose “${OPEN_LABEL}”.`,
        8000,
      );
    }

    const { workspace } = this.app;
    this.registerEvent(
      workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || !canView(file.extension)) return;
        menu.addItem((item) => {
          item.setTitle(OPEN_LABEL)
            .setIcon("file-code")
            .onClick(async () => {
              try {
                await workspace.getLeaf("tab").setViewState({
                  type: VIEW_TYPE,
                  active: true,
                  state: { file: file.path },
                });
              } catch {
                new Notice("Fast Code Viewer could not open the file.");
              }
            });
        });
      }),
    );
  }
}
