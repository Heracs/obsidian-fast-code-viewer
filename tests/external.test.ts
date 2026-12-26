// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type App, FileSystemAdapter, type TFile } from "obsidian";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openExternal } from "../src/external";

vi.mock("obsidian", () => ({
  FileSystemAdapter: class {},
  getLanguage: () => "en",
  Modal: class {
    titleEl = document.createElement("h1");
    contentEl = document.createElement("section");
    onClose() {}
    open() { document.body.append(this.contentEl); }
    close() { this.contentEl.remove(); this.onClose(); }
  },
}));

let tmp: string;
let root: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "viewer-local-"));
  root = join(tmp, "vault");
  await mkdir(root);
});
afterEach(async () => {
  document.body.replaceChildren();
  await rm(tmp, { recursive: true, force: true });
});

function setup(path = "data.xml") {
  const file = { path, name: path.split("/").pop(), extension: path.split(".").pop() } as TFile;
  const adapter = Object.assign(Object.create(FileSystemAdapter.prototype) as FileSystemAdapter, {
    getBasePath: () => root,
    getFullPath: (relative: string) => join(root, relative),
  });
  const vault = { adapter, getFileByPath: vi.fn(() => file), readBinary: vi.fn(), read: vi.fn() };
  const app = { vault } as unknown as App;
  const current = vi.fn(() => true);
  const send = vi.fn(async (_path: string) => "");
  return { file, adapter, vault, app, current, send, open: () => openExternal(app, file, current, send) };
}
const button = (key: string) => document.querySelector<HTMLButtonElement>('[data-fcv-action="external-' + key + '"]')!;

it("passes only the exact existing original without reading the body or escaping special characters", async () => {
  const filename = "中文 #$ & ' (copy).XML";
  const path = join(root, filename);
  await writeFile(path, "body");
  const { vault, open, send } = setup(filename);
  expect(await open()).toBe("opened");
  expect(send).toHaveBeenCalledExactlyOnceWith(path);
  expect(vault.readBinary).not.toHaveBeenCalled();
  expect(vault.read).not.toHaveBeenCalled();
});

it.each(["py", "pl", "sh", "js", "php", "mycustom"])("requires explicit approval for .%s and allows cancellation", async extension => {
  const filename = "demo." + extension;
  await writeFile(join(root, filename), "body");
  const { open, send } = setup(filename);
  const first = open();
  expect(send).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("cancel"));
  button("cancel").click();
  expect(await first).toBe("cancelled");
  expect(send).not.toHaveBeenCalled();
  const second = open();
  button("confirm").click();
  expect(await second).toBe("opened");
  expect(send).toHaveBeenCalledExactlyOnceWith(join(root, filename));
});

it("rejects a file that was replaced while the confirmation was open", async () => {
  const { open, vault, send, file } = setup("demo.py");
  const pending = open();
  vault.getFileByPath.mockReturnValue({ ...file } as TFile);
  button("confirm").click();
  expect(await pending).toBe("cancelled");
  expect(send).not.toHaveBeenCalled();
});

it("rechecks current preview after metadata requests and handles shell failures", async () => {
  await writeFile(join(root, "data.xml"), "body");
  const { open, current, send } = setup();
  current.mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect(await open()).toBe("cancelled");
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce("system error").mockRejectedValueOnce(Error("private"));
  expect(await open()).toBe("failed");
  expect(await open()).toBe("failed");
});

it("does not hand off missing files, non-local adapters, folders or banned extensions", async () => {
  const local = setup();
  expect(await local.open()).toBe("failed");
  await mkdir(join(root, "data.xml"));
  expect(await local.open()).toBe("failed");
  local.vault.adapter = {} as FileSystemAdapter;
  expect(await local.open()).toBe("failed");
  expect(local.send).not.toHaveBeenCalled();
  for (const name of ["bad.exe", "../other.xml", "sub/../other.xml", "bad\\item.xml", "/other.xml"]) {
    const sample = setup(name);
    expect(await sample.open()).toBe("failed");
    expect(sample.send).not.toHaveBeenCalled();
  }
});

it.skipIf(process.platform === "win32")("rejects symlinks and paths escaping through a linked directory", async () => {
  await writeFile(join(tmp, "other.xml"), "body");
  await symlink(join(tmp, "other.xml"), join(root, "link.xml"));
  await symlink(tmp, join(root, "outside"));
  for (const name of ["link.xml", "outside/other.xml"]) {
    const sample = setup(name);
    expect(await sample.open()).toBe("failed");
    expect(sample.send).not.toHaveBeenCalled();
  }
});

it("closes the warning if the owning preview changes or is unloaded", async () => {
  const { app, file, current, send } = setup("sample.sh");
  const controller = new AbortController();
  const pending = openExternal(app, file, current, send, controller.signal);
  const approve = button("confirm");
  expect(approve.isConnected).toBe(true);
  controller.abort();
  expect(await pending).toBe("cancelled");
  expect(approve.isConnected).toBe(false);
  approve.click();
  expect(send).not.toHaveBeenCalled();
});
