import { lstat, realpath } from "node:fs/promises";
import { extname, isAbsolute, relative, sep } from "node:path";
import { type App, FileSystemAdapter, Modal, type TFile } from "obsidian";
import { t } from "./i18n";
import { fileTypeFor, normalizeExtension } from "./policy";

type OpenPath = (path: string) => Promise<string>;

function systemOpen(path: string) {
  // The desktop host supplies Electron. Resolve it only on an explicit
  // request, so an unavailable shell never prevents read-only previews.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { shell } = require("electron") as { shell: { openPath: OpenPath } };
  return shell.openPath(path);
}

function confirmOpen(app: App, file: TFile, signal?: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const modal = new Modal(app);
    modal.titleEl.textContent = t("external");
    const el = modal.contentEl;
    const doc = el.ownerDocument;
    const name = doc.createElement("strong");
    name.textContent = file.name;
    const warning = doc.createElement("p");
    warning.textContent = t("externalWarning");
    const buttons = doc.createElement("div");
    buttons.className = "modal-button-container";
    const cancel = doc.createElement("button");
    cancel.textContent = t("cancel");
    cancel.dataset.fcvAction = "external-cancel";
    const open = doc.createElement("button");
    open.textContent = t("confirmExternal");
    open.dataset.fcvAction = "external-confirm";
    open.className = "mod-warning";
    let approved = false;
    const abort = () => modal.close();
    cancel.onclick = abort;
    open.onclick = () => { approved = true; modal.close(); };
    modal.onClose = () => {
      signal?.removeEventListener("abort", abort);
      cancel.onclick = open.onclick = null;
      resolve(approved);
    };
    buttons.append(cancel, open);
    el.append(name, warning, buttons);
    modal.open();
    signal?.addEventListener("abort", abort, { once: true });
    cancel.focus();
  });
}

function inside(root: string, path: string) {
  const tail = relative(root, path);
  return tail !== "" && tail !== ".." && !tail.startsWith(".." + sep) && !isAbsolute(tail);
}

// current() also verifies the live preview policy, including custom types.
// Use only metadata here, even if the user has not approved a large read.
export async function openExternal(
  app: App, file: TFile, current: () => boolean, openPath: OpenPath = systemOpen, signal?: AbortSignal,
): Promise<"opened" | "failed" | "cancelled"> {
  try {
    const { vault } = app;
    const { adapter } = vault;
    const { path, extension } = file;
    const key = normalizeExtension(extension);
    if (!(adapter instanceof FileSystemAdapter) || !key ||
        path.includes("\\") || path.includes("\0") || path.split("/").some(part => !part || part === "." || part === "..") ||
        extname(path).toLowerCase() !== "." + key) return "failed";
    const valid = () => !signal?.aborted && current() && vault.adapter === adapter && file.path === path &&
      file.extension === extension && vault.getFileByPath(path) === file;
    if (!valid()) return "cancelled";
    const root = adapter.getBasePath();
    const original = adapter.getFullPath(path);
    if (!isAbsolute(root) || !isAbsolute(original) || /^[\\/]{2}/.test(original) ||
        !inside(root, original) || extname(original).toLowerCase() !== "." + key) return "failed";

    const category = fileTypeFor(key)?.category;
    if (category !== "text" && category !== "config" && category !== "data" && category !== "database") {
      if (!await confirmOpen(app, file, signal) || !valid()) return "cancelled";
    }
    const [base, target, stat] = await Promise.all([realpath(root), realpath(original), lstat(original)]);
    if (!stat.isFile() || !inside(base, target) || extname(target).toLowerCase() !== "." + key) return "failed";
    if (!valid() || adapter.getFullPath(path) !== original) return "cancelled";
    return (await openPath(original)) === "" ? "opened" : "failed";
  } catch {
    // Shell errors can include the full path. Report only a generic failure.
    return "failed";
  }
}
