import { expect, it } from "vitest";
import { ScanPath } from "../../extension/src/scan-path";

it("connects only overlapping windows and keeps the old tail after a prepend", () => {
  const path = new ScanPath();
  path.record(["5", "6"], true, false);
  path.record(["6", "7"], false, true);
  path.record(["1", "2"], true, false);
  expect(path.prefix).toEqual(["1", "2"]);
  expect(path.covers(7)).toBe(false);
  path.record(["4", "5"], false, false);
  expect(path.covers(7)).toBe(false);
  path.record(["2", "3", "4"], false, false);
  expect(path.prefix).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  expect(path.covers(7)).toBe(true);
  expect(path.covers(8)).toBe(false);
});
it("rejects disconnected or cyclic windows, duplicate keys and changed adjacency", () => {
  const path = new ScanPath();
  path.record(["a", "b"], true, false);
  path.record(["c", "d"], false, true);
  expect(path.covers(4)).toBe(false);
  path.record(["b", "b", "c"], false, false);
  expect(path.covers(4)).toBe(false);
  path.record(["b", "c"], false, false);
  expect(path.covers(4)).toBe(true);
  path.record(["c", "b"], false, false);
  expect(path.covers(4)).toBe(false);
  path.record(["a", "x"], true, false);
  expect(path.prefix).toEqual(["a", "x"]);
});
