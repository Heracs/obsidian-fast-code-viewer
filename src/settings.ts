import type { Associations } from "./associations";
import { Notice, PluginSettingTab, type App, type Plugin, type SettingDefinitionRender } from "obsidian";
import { t } from "./i18n";
import { allTypes, FILE_TYPES, normalizeCustom, normalizeExtension } from "./file-types";
import { DEFAULT_LIMITS, type Limits } from "./policy";
import { typeSettings } from "./type-settings";
import { readingPreferences, readingSettings, type ReadingPreferences, type Typography } from "./typography";

interface Preferences extends ReadingPreferences {
  limits: Limits;
  customExtensions: string[];
  defaultOpen: string[];
  disabledPreview: string[];
  disabledHighlight: string[];
}

const fields = [
  { key: "readMiB", max: 256, description: "readDesc" },
  { key: "highlightMiB", max: 32, description: "highlightDesc" },
  { key: "lineUnits", max: 65_536, description: "lineDesc" },
] as const;

function valid(n: unknown, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max;
}

// A malformed or obsolete extension must not reset the other choices.
function keys(value: unknown, normalize = normalizeExtension): Set<string> {
  const result = new Set<string>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      const key = typeof entry === "string" && normalize(entry);
      if (key) result.add(key);
    }
  }
  return result;
}

function preferences(raw: unknown): Preferences {
  const input = raw && typeof raw === "object" ? raw as Partial<Preferences> : {};
  const limits = { ...DEFAULT_LIMITS };
  for (const { key, max } of fields) {
    const value = input.limits?.[key];
    if (valid(value, max)) limits[key] = value;
  }
  const customExtensions = [...keys(input.customExtensions, normalizeCustom)];
  const previews = keys(input.disabledPreview);
  const highlights = keys(input.disabledHighlight);
  // Keep the old defaults on first load. An explicit list, even if empty
  // after removing an extension, never opts in to additional file types.
  const selected = Array.isArray(input.defaultOpen) ? keys(input.defaultOpen)
    : new Set(FILE_TYPES.filter(type => type.defaultOpen).map(type => type.extension));
  const enabled = new Set<string>();
  const disabledPreview: string[] = [];
  const disabledHighlight: string[] = [];
  for (const { extension, language, preview } of allTypes(customExtensions)) {
    if (!preview || previews.has(extension)) disabledPreview.push(extension);
    else enabled.add(extension);
    if (language && (!enabled.has(extension) || highlights.has(extension))) disabledHighlight.push(extension);
  }
  return {
    limits, customExtensions, disabledPreview, disabledHighlight,
    defaultOpen: [...selected].filter(key => enabled.has(key)),
    ...readingPreferences(input),
  };
}

export class ViewerSettings {
  private snapshot = preferences(null);
  private pending = Promise.resolve();
  private readonly listeners = new Set<(value: Typography) => void>();

  constructor(private readonly storage: Pick<Plugin, "loadData" | "saveData">) {}

  get current(): Readonly<Preferences> { return this.snapshot; }

  async load(): Promise<void> {
    this.snapshot = preferences(await this.storage.loadData());
  }

  onTypographyChange(listener: (value: Typography) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  setAssociations(extensions: readonly string[], on: boolean): Promise<void> {
    const { customExtensions, defaultOpen, disabledPreview } = this.snapshot;
    const targets = keys(extensions);
    const selected = new Set(defaultOpen);
    const disabled = new Set(disabledPreview);
    for (const { extension, preview } of allTypes(customExtensions)) {
      if (!targets.has(extension) || !preview || disabled.has(extension)) continue;
      if (on) selected.add(extension);
      else selected.delete(extension);
    }
    // A batch only adds or only removes, so equal sizes mean no change.
    if (selected.size === defaultOpen.length) return Promise.resolve();
    return this.update({ defaultOpen: [...selected] });
  }

  addCustom(value: string): Promise<void> {
    const key = normalizeCustom(value);
    const { customExtensions } = this.snapshot;
    if (!key || customExtensions.includes(key)) return Promise.resolve();
    return this.update({ customExtensions: [...customExtensions, key] });
  }

  removeCustom(extension: string): Promise<void> {
    const key = normalizeCustom(extension);
    const { customExtensions } = this.snapshot;
    if (!key || !customExtensions.includes(key)) return Promise.resolve();
    // preferences() removes all stale associations and opt-outs in this save.
    return this.update({ customExtensions: customExtensions.filter(item => item !== key) });
  }

  resetTypes(): Promise<void> {
    return this.update({
      customExtensions: [], disabledPreview: [], disabledHighlight: [],
      defaultOpen: FILE_TYPES.filter(type => type.defaultOpen || type.scriptOptIn).map(type => type.extension),
    });
  }

  update(patch: Partial<Preferences>): Promise<void> {
    const previous = this.snapshot;
    const manual = patch.fontPx !== undefined || patch.lineHeight !== undefined;
    const next = preferences({
      ...previous, ...patch, preset: patch.preset ?? (manual ? "custom" : previous.preset),
    });
    this.snapshot = next;
    // Serialize immutable snapshots, even when the last attempt failed.
    const saving = this.pending.then(() => this.storage.saveData(next));
    this.pending = saving.catch(() => undefined);
    if (next.fontPx !== previous.fontPx || next.lineHeight !== previous.lineHeight) {
      for (const listener of this.listeners) listener({ fontPx: next.fontPx, lineHeight: next.lineHeight });
    }
    return saving;
  }
}

export class ViewerSettingsTab extends PluginSettingTab {
  constructor(app: App, plugin: Plugin, private readonly store: ViewerSettings,
    private readonly associations?: Associations) {
    super(app, plugin);
  }

  override getSettingDefinitions(): SettingDefinitionRender[] {
    const definitions = fields.map<SettingDefinitionRender>(({ key, max, description }) => {
      const name = t(key);
      const value = DEFAULT_LIMITS[key];
      return {
        id: key,
        name,
        desc: t(description) + " " + t("range", { max, value }),
        render: setting => {
          setting.addText(text => {
            const input = text.inputEl;
            input.type = "number";
            input.min = "1";
            input.max = String(max);
            input.step = "1";
            input.dataset.fcvLimit = key;
            input.setAttribute("aria-label", name);
            text.setValue(String(this.store.current.limits[key]));
            const commit = (n: number) => {
              const limits = this.store.current.limits;
              if (!valid(n, max)) {
                text.setValue(String(limits[key]));
                new Notice(t("invalid", { max }));
                return;
              }
              text.setValue(String(n));
              void this.store.update({ limits: { ...limits, [key]: n } })
                .catch(() => new Notice(t("saveFailed")));
            };
            input.addEventListener("change", () => commit(input.valueAsNumber));
            setting.addButton(button => button.setButtonText(t("reset")).onClick(() => commit(value)));
          });
        },
      };
    });
    definitions.unshift(...readingSettings(this.store));
    if (this.associations) definitions.push(...typeSettings(this.store, this.associations));
    // Keep searchable metadata, but also populate imperative rows explicitly.
    return definitions.map(definition => ({
      ...definition,
      render: (setting, group) => {
        setting.setName(definition.name);
        if (definition.desc) setting.setDesc(definition.desc);
        return definition.render(setting, group);
      },
    }));
  }
}
