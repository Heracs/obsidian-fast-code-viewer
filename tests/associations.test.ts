// @vitest-environment node
import { expect, it, vi } from "vitest";
import { Associations } from "../src/associations";

it("keeps registration results separate from requested changes", () => {
  const register = vi.fn((ext: string) => { if (ext === "xml") throw new Error("occupied"); });
  const selected = ["xml", "json"];
  const session = new Associations(selected, register);
  expect(session.failures()).toEqual([".xml"]);
  expect(session.status("xml", selected)).toBe("failed");
  expect(session.status("json", selected)).toBe("registered");
  expect(session.status("py", selected)).toBe("unselected");
  expect(session.status("py", ["py"])).toBe("pending");
  expect(session.status("json", [])).toBe("pending");
  expect(register).toHaveBeenCalledTimes(2);
});

it("never attempts unsupported and duplicate associations", () => {
  const register = vi.fn();
  new Associations(["py", "py", "pl", "exe", "zip"], register);
  expect(register.mock.calls).toEqual([["py"], ["pl"]]);
  register.mockClear();
  new Associations([], register);
  expect(register).not.toHaveBeenCalled();
});

it("only shows successfully acquired, now removed custom registrations as pending release", () => {
  const selected = ["xml", "blue", "red", "green", "zip", "ghost"];
  const custom = ["blue", "red", "green", ".Blue", "zip", "xml"];
  const register = vi.fn((ext: string) => { if (ext === "red") throw new Error("taken"); });
  const session = new Associations(selected, register, custom);
  expect(register.mock.calls).toEqual([["xml"], ["blue"], ["red"], ["green"]]);
  expect(session.failures()).toEqual([".red"]);
  expect(session.pendingRemoved(selected, custom)).toEqual([]);
  expect(session.pendingRemoved(["xml"], ["green"])).toEqual(["blue"]);
  expect(session.status("green", [])).toBe("pending");
  expect(session.status("red", [])).toBe("unselected");
  expect(session.pendingRemoved([], [])).toEqual(["blue", "green"]);
  expect(session.pendingRemoved(["blue", "green"], ["blue", "green"])).toEqual([]);
  const afterReload = new Associations([], register);
  expect(afterReload.pendingRemoved([], [])).toEqual([]);
  expect(afterReload.status("green", ["green"])).toBe("pending");
});
