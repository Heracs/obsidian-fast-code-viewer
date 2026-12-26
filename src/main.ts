import { Notice, Plugin, TFile } from "obsidian";
import { SaveBatch } from "./refresh";
import { Associations } from "./associations";
import { ReadingHistory } from "./history";
import { t } from "./i18n";
import { ViewerSettings, ViewerSettingsTab } from "./settings";
import { previewTypeFor } from "./policy";
import { CodeFileView, VIEW_TYPE } from "./view";

export default class FastCodeViewer extends Plugin {
  override async onload(): Promise<void> {
    let stopped = false;
    this.register(() => { stopped = true; });
    const settings = new ViewerSettings(this);
    try {
      await settings.load();
    } catch {
      if (!stopped) new Notice(t("loadFailed"));
    }
    if (stopped) return;
    const history = new ReadingHistory(this.app);
    this.registerView(VIEW_TYPE, leaf => new CodeFileView(leaf, () => settings.current, history));
    const associations = new Associations(settings.current.defaultOpen,
      extension => this.registerExtensions([extension], VIEW_TYPE), settings.current.customExtensions);
    const unavailable = associations.failures();
    if (unavailable.length) new Notice(t("blocked", { extensions: unavailable.join(", ") }), 8000);
    this.addSettingTab(new ViewerSettingsTab(this.app, this, settings, associations));

    const { workspace, vault } = this.app;
    const enabled = (file: TFile) => {
      const { disabledPreview, customExtensions } = settings.current;
      return previewTypeFor(file.extension, disabledPreview, customExtensions);
    };
    this.registerEvent(
      workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || !enabled(file)) return;
        menu.addItem((item) => {
          item.setTitle(t("openMenu"))
            .setIcon("file-code")
            .onClick(async () => {
              if (stopped || !enabled(file)) return;
              try {
                await workspace.getLeaf("tab").setViewState({
                  type: VIEW_TYPE,
                  active: true,
                  state: { file: file.path },
                });
              } catch {
                new Notice(t("openFailed"));
              }
            });
        });
      }),
    );

    const readers = () => workspace.getLeavesOfType(VIEW_TYPE)
      .map(leaf => leaf.view).filter((view): view is CodeFileView => view instanceof CodeFileView);
    this.register(settings.onTypographyChange(value => {
      for (const view of readers()) view.applyTypography(value);
    }));
    this.registerEvent(workspace.on("active-leaf-change", () => {
      const current = workspace.getActiveViewOfType(CodeFileView);
      // Flush the old view before a second tab opens the same file.
      for (const view of readers()) if (view !== current) view.flushPosition();
    }));
    // One listener per event for the whole vault. A rename can be delivered
    // both here and via FileView.onRename, in either order.
    if (vault) {
      this.registerEvent(vault.on("modify", file => {
        if (stopped || !(file instanceof TFile)) return;
        const batch = new SaveBatch();
        for (const view of readers()) view.modified(file, batch);
      }));
      this.registerEvent(vault.on("rename", (file, oldPath) => {
        if (!stopped) for (const view of readers()) view.renamed(file, oldPath);
      }));
      this.registerEvent(vault.on("delete", file => {
        if (!stopped) for (const view of readers()) view.deleted(file);
      }));
      this.registerEvent(vault.on("create", file => {
        if (!stopped && workspace.layoutReady && file instanceof TFile) {
          for (const view of readers()) view.created(file);
        }
      }));
    }
    this.register(() => { for (const view of readers()) view.shutdown(); });
    for (const [id, name, action] of [
      ["go-to-line", t("commandGoToLine"), "showGoToLine"],
      ["go-to-end", t("commandGoToEnd"), "goToEnd"],
    ] as const) {
      this.addCommand({
        id, name,
        checkCallback: checking => {
          const current = workspace.getActiveViewOfType(CodeFileView);
          return current?.runNavigation(action, checking) ?? false;
        },
      });
    }
    this.addCommand({
      id: "refresh",
      name: t("commandRefresh"),
      checkCallback: checking => workspace.getActiveViewOfType(CodeFileView)?.refresh(checking) ?? false,
    });
  }
}
