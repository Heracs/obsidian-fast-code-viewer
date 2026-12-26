import { Notice, type SettingDefinitionRender } from "obsidian";
import type { Associations } from "./associations";
import { allTypes, FILE_TYPES, normalizeCustom, type FileType } from "./file-types";
import { t, typeName } from "./i18n";
import type { ViewerSettings } from "./settings";

const categories = ["data", "script", "web", "language", "database", "config", "text", "custom"] as const;
const scripts = FILE_TYPES.filter(type => type.scriptOptIn).map(type => type.extension);
const defaults = FILE_TYPES.filter(type => type.defaultOpen || type.scriptOptIn).map(type => type.extension);
const extensions = (keys: readonly string[]) => keys.map(key => "." + key).join(", ");

export function typeSettings(store: ViewerSettings, session: Associations): SettingDefinitionRender[] {
  return [{
    id: "associations", name: t("associations"), desc: t("typeGuide"),
    aliases: FILE_TYPES.map(type => type.extension),
    render: setting => {
      setting.setClass("fcv-type-setting");
      const panel = setting.settingEl.ownerDocument.createElement("div");
      panel.className = "fcv-types";
      setting.settingEl.append(panel);
      return renderPanel(panel, store, session);
    },
  }];
}

function renderPanel(panel: HTMLElement, store: ViewerSettings, session: Associations) {
  const doc = panel.ownerDocument;
  function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = "", cls = "") {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function button(parent: HTMLElement, label: string) {
    const el = add(parent, "button", label);
    el.type = "button";
    return el;
  }
  function input(parent: HTMLElement, label: string) {
    const el = add(parent, "input");
    el.type = "text";
    el.placeholder = label;
    el.setAttribute("aria-label", label);
    el.spellcheck = false;
    el.autocomplete = "off";
    return el;
  }
  const tools = add(panel, "div", "", "fcv-type-tools");
  const shortcut = button(tools, t("scriptShortcut"));
  shortcut.dataset.fcvScripts = "";
  shortcut.title = t("scriptList", { extensions: extensions(scripts) });
  const reset = button(tools, t("resetTypes"));
  reset.dataset.fcvResetTypes = "";
  const dialog = add(panel, "div", "", "fcv-type-confirm");
  dialog.hidden = true;
  add(dialog, "div", t("resetDetail", { extensions: extensions(defaults) }));
  const actions = add(dialog, "div", "", "fcv-type-tools");
  const cancel = button(actions, t("cancel"));
  cancel.dataset.fcvCancel = "";
  const confirm = button(actions, t("confirmTypes"));
  confirm.dataset.fcvConfirm = "";
  confirm.className = "mod-warning";

  const custom = add(panel, "div", "", "fcv-type-tools");
  const entry = input(custom, t("extension"));
  entry.dataset.fcvCustom = "";
  const create = button(custom, t("addText"));
  create.dataset.fcvAdd = "";
  const filters = add(panel, "div", "", "fcv-type-tools");
  const category = add(filters, "select", "", "dropdown");
  category.dataset.fcvCategory = "";
  category.setAttribute("aria-label", t("category"));
  for (const key of ["all", ...categories] as const) add(category, "option", t(key)).value = key;
  const search = input(filters, t("search"));
  search.type = "search";
  search.dataset.fcvSearch = "";

  const bulk = add(panel, "div", "", "fcv-type-tools");
  const count = add(bulk, "span");
  count.setAttribute("aria-live", "polite");
  const enableLabel = t("enableMatches"), disableLabel = t("disableMatches");
  const enable = button(bulk, enableLabel);
  enable.dataset.fcvBulk = "on";
  const disable = button(bulk, disableLabel);
  disable.dataset.fcvBulk = "off";
  add(panel, "div", t("bulkHint"), "fcv-type-muted");
  const result = add(panel, "div");
  result.dataset.fcvResult = "";
  result.setAttribute("role", "status");
  const pending = add(panel, "div");
  const list = add(panel, "div", "", "fcv-type-list");

  // Writing scrollTop can force layout between consecutive input events.
  // Track scroll events without asking the browser for layout measurements.
  let scrolled = false;
  list.onscroll = () => { scrolled = true; };
  function resetScroll() {
    if (!scrolled) return;
    scrolled = false;
    list.scrollTop = 0;
  }

  function makeRow(parent: HTMLElement, type: FileType) {
    const { extension, language, category } = type;
    const name = typeName(type.name);
    const el = add(parent, "div", "", "fcv-type-row");
    el.dataset.fcvType = extension;
    const info = add(el, "div");
    add(info, "strong", "." + extension);
    if (category === "custom") {
      const remove = button(info, t("remove"));
      remove.dataset.fcvRemove = extension;
      remove.setAttribute("aria-label", t("remove") + " ." + extension);
    } else add(info, "span", " · " + name);
    const label = add(info, "div", "", "fcv-type-muted");
    const option = (key: "preview" | "defaultOpen" | "highlight") => {
      const wrap = add(el, "label");
      const control = add(wrap, "input");
      control.type = "checkbox";
      control.dataset.fcvOption = key;
      control.setAttribute("aria-label", "." + extension + " · " + t(key));
      return control;
    };
    const preview = option("preview");
    const assoc = option("defaultOpen");
    const highlight = option("highlight");
    const keywords = [("." + extension), type.name, name, category, t(category)].join(" ").toLowerCase();
    function sync() {
      const prefs = store.current;
      const state = session.status(extension, prefs.defaultOpen);
      el.dataset.fcvStatus = state;
      preview.checked = !prefs.disabledPreview.includes(extension);
      assoc.checked = prefs.defaultOpen.includes(extension);
      assoc.disabled = !preview.checked;
      highlight.checked = !!language && !prefs.disabledHighlight.includes(extension);
      highlight.disabled = !preview.checked || !language;
      label.textContent = t(state) + (language ? "" : " · " + t("plainOnly"));
    }
    return { el, keywords, extension, sync, preview, assoc };
  }

  function makeGroups() {
    const types = allTypes(store.current.customExtensions);
    resetScroll();
    list.replaceChildren();
    return categories.map(key => {
      const section = add(list, "section");
      section.dataset.fcvGroup = key;
      const header = add(section, "div", "", "fcv-type-row fcv-type-header");
      const title = add(header, "strong");
      for (const label of ["preview", "defaultOpen", "highlight"] as const) add(header, "span", t(label));
      const rows = types.filter(type => type.category === key).map(type => makeRow(section, type));
      return { key, name: t(key), section, title, rows };
    });
  }
  let groups = makeGroups();
  const visible = () => groups.flatMap(group => group.rows.filter(row => !row.el.hidden));

  // Keep a single text node per label, including the live result count.
  function updateLabel(el: HTMLElement, value: string) {
    const text = el.firstChild;
    if (!text) el.textContent = value;
    else if (text.nodeValue !== value) text.nodeValue = value;
  }

  function updateAction(button: HTMLButtonElement, label: string, changes: number) {
    updateLabel(button, label + " (" + changes + ")");
    const disabled = changes === 0;
    if (button.disabled !== disabled) button.disabled = disabled;
  }

  function filter() {
    const needle = search.value.trim().toLowerCase();
    const selected = category.value;
    let total = 0, matches = 0, additions = 0, removals = 0;
    for (const { section, key, name, title, rows } of groups) {
      const included = selected === "all" || selected === key;
      let hits = 0;
      for (const row of rows) {
        const hidden = !included || !row.keywords.includes(needle);
        if (row.el.hidden !== hidden) row.el.hidden = hidden;
        if (hidden) continue;
        hits++;
        if (!row.preview.checked) continue;
        if (row.assoc.checked) removals++;
        else additions++;
      }
      total += rows.length;
      matches += hits;
      const empty = hits === 0;
      if (section.hidden !== empty) section.hidden = empty;
      updateLabel(title, name + " · " + hits);
    }
    updateLabel(count, matches ? t("matches", { count: matches, total }) : t("empty"));
    updateAction(enable, enableLabel, additions);
    updateAction(disable, disableLabel, removals);
  }
  function sync() {
    for (const group of groups) for (const row of group.rows) row.sync();
    const { defaultOpen, disabledPreview, customExtensions } = store.current;
    shortcut.disabled = scripts.every(ext => defaultOpen.includes(ext) || disabledPreview.includes(ext));
    const removed = session.pendingRemoved(defaultOpen, customExtensions);
    pending.textContent = removed.length ? t("releasing", { extensions: extensions(removed) }) : "";
    filter();
  }
  function feedback(keys: readonly string[]) {
    const { defaultOpen, disabledPreview } = store.current;
    const messages = [t("result", { count: keys.filter(k => defaultOpen.includes(k)).length })];
    for (const state of ["registered", "failed", "pending", "unselected", "skipped"] as const) {
      const subset = keys.filter(k => (disabledPreview.includes(k) ? "skipped" : session.status(k, defaultOpen)) === state);
      if (subset.length) messages.push(t(state) + " · " + extensions(subset));
    }
    return messages.join("\n");
  }
  function change(save: Promise<void>, message = "", rebuild = false) {
    dialog.hidden = true;
    if (rebuild) groups = makeGroups();
    sync();
    result.textContent = message;
    void save.catch(() => new Notice(t("saveFailed")));
  }
  function batch(keys: readonly string[], on: boolean) {
    const save = store.setAssociations(keys, on);
    change(save, feedback(keys));
  }

  search.oninput = category.onchange = () => {
    resetScroll();
    if (result.firstChild) result.textContent = "";
    filter();
  };
  shortcut.onclick = () => batch(scripts, true);
  enable.onclick = disable.onclick = event =>
    batch(visible().map(row => row.extension), event.currentTarget === enable);
  reset.onclick = () => { dialog.hidden = false; cancel.focus(); };
  cancel.onclick = () => { dialog.hidden = true; reset.focus(); };
  confirm.onclick = () => {
    search.value = "";
    category.value = "all";
    change(store.resetTypes(), t("restored"), true);
    reset.focus();
  };
  create.onclick = () => {
    const ext = normalizeCustom(entry.value);
    if (!ext || store.current.customExtensions.includes(ext)) {
      result.textContent = t(ext ? "duplicate" : "invalidExtension");
      entry.focus();
      return;
    }
    category.value = "custom";
    search.value = entry.value = "";
    change(store.addCustom(ext), t("added", { ext }), true);
  };
  entry.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); create.click(); }
  };
  list.onclick = event => {
    const ext = (event.target as HTMLElement).dataset?.fcvRemove;
    if (ext) change(store.removeCustom(ext), t("removed", { ext }), true);
  };
  list.onchange = event => {
    const input = event.target as HTMLInputElement;
    const ext = input.closest<HTMLElement>("[data-fcv-type]")?.dataset.fcvType;
    if (!ext || input.disabled) return;
    const key = input.dataset.fcvOption;
    if (key === "defaultOpen") return change(store.setAssociations([ext], input.checked));
    const field = key === "preview" ? "disabledPreview" : "disabledHighlight";
    const values = store.current[field].filter(k => k !== ext);
    if (!input.checked) values.push(ext);
    change(store.update({ [field]: values }));
  };
  sync();
  return () => {
    search.oninput = category.onchange = entry.onkeydown = list.onchange = list.onclick = list.onscroll = null;
    for (const button of panel.querySelectorAll("button")) button.onclick = null;
    panel.remove();
  };
}
