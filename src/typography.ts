import { Notice, type SettingDefinitionRender } from "obsidian";
import { t } from "./i18n";
import type { ViewerSettings } from "./settings";

const presets = {
  compact: { fontPx: 14, lineHeight: 1.4 },
  standard: { fontPx: 15, lineHeight: 1.4 },
  comfortable: { fontPx: 16, lineHeight: 1.5 },
};

export interface Typography {
  fontPx: number;
  lineHeight: number;
}

export interface ReadingPreferences extends Typography {
  preset: keyof typeof presets | "custom";
}

const ranges = {
  fontPx: { min: 12, max: 24, step: 1, precision: 0, hint: "fontHint" },
  lineHeight: { min: 1.2, max: 2, step: 0.01, precision: 2, hint: "heightHint" },
} as const;

function valid(key: keyof Typography, n: unknown): n is number {
  const { min, max, precision } = ranges[key];
  return typeof n === "number" && n >= min && n <= max && Number(n.toFixed(precision)) === n;
}

// Named presets are authoritative even in settings saved before custom sizing.
export function readingPreferences(input: Partial<ReadingPreferences>): ReadingPreferences {
  const { preset, fontPx, lineHeight } = input;
  if (preset === "custom") {
    return {
      preset,
      fontPx: valid("fontPx", fontPx) ? fontPx : presets.standard.fontPx,
      lineHeight: valid("lineHeight", lineHeight) ? lineHeight : presets.standard.lineHeight,
    };
  }
  const name = preset === "compact" || preset === "comfortable" ? preset : "standard";
  return { preset: name, ...presets[name] };
}

export function readingSettings(store: ViewerSettings): SettingDefinitionRender[] {
  // Settings search can render a subset of these rows. Synchronize only the
  // mounted controls without retaining panel elements on the plugin instance.
  const controls = new Set<() => void>();
  function connect(refresh: () => void, dispose: () => void) {
    refresh();
    controls.add(refresh);
    return () => { controls.delete(refresh); dispose(); };
  }
  function commit(patch: Partial<ReadingPreferences>) {
    void store.update(patch).catch(() => new Notice(t("saveFailed")));
    for (const refresh of controls) refresh();
  }
  const selector: SettingDefinitionRender = {
    id: "preset", name: t("preset"), desc: t("presetHint"),
    render: setting => {
      let select: HTMLSelectElement;
      let reset: HTMLButtonElement;
      setting.addDropdown(dropdown => {
        select = dropdown.selectEl;
        select.dataset.fcvPreset = "";
        select.setAttribute("aria-label", t("preset"));
        for (const name of ["compact", "standard", "comfortable"] as const) {
          const { fontPx, lineHeight } = presets[name];
          dropdown.addOption(name, t(name) + " · " + fontPx + " px × " + lineHeight);
        }
        dropdown.addOption("custom", t("custom"));
        select.onchange = () => {
          const value = select.value;
          if (store.current.preset === value) return;
          if (value === "compact" || value === "standard" || value === "comfortable" || value === "custom") {
            commit({ preset: value });
          }
        };
      });
      setting.addButton(button => {
        reset = button.buttonEl;
        reset.dataset.fcvResetReading = "";
        button.setButtonText(t("resetReading"));
        reset.onclick = () => {
          if (store.current.preset !== "standard") commit({ preset: "standard" });
        };
      });
      return connect(() => { select.value = store.current.preset; }, () => {
        select.onchange = reset.onclick = null;
      });
    },
  };

  function numeric(key: keyof Typography): SettingDefinitionRender {
    const { min, max, step, hint } = ranges[key];
    return {
      id: key, name: t(key), desc: t(hint),
      render: setting => {
        let input: HTMLInputElement;
        setting.addText(text => {
          input = text.inputEl;
          input.type = "number";
          input.min = String(min);
          input.max = String(max);
          input.step = String(step);
          input.dataset.fcvReading = key;
          input.setAttribute("aria-label", t(key));
          input.onchange = () => {
            const n = input.valueAsNumber;
            if (!valid(key, n)) {
              input.value = String(store.current[key]);
              new Notice(t(hint));
              return;
            }
            if (store.current[key] !== n) commit({ [key]: n });
          };
        });
        return connect(() => { input.value = String(store.current[key]); }, () => { input.onchange = null; });
      },
    };
  }
  return [selector, numeric("fontPx"), numeric("lineHeight")];
}
