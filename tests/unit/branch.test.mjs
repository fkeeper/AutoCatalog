import { expect, it } from "vitest";
import { replacedBranch } from "../../extension/src/branch";

const keys = (...sequence) => sequence.map((s) => ({ key: s.split("/")[0], question: s }));
const old = keys("a", "b", "c", "d", "e");

it("replaces the abandoned suffix for both reused and changed turn keys", () => {
  expect(replacedBranch(old, keys("b", "new"), false, true)).toEqual({ from: 2, to: 5 });
  expect(replacedBranch(old, keys("b", "c/edit"), false, true)).toEqual({ from: 3, to: 5 });
  expect(replacedBranch(old, keys("new"), true, true)).toEqual({ from: 0, to: 5 });
});
it("keeps both sides of a replacement and never treats insertion as deletion", () => {
  expect(replacedBranch(old, keys("b", "x", "d"), false, false)).toEqual({ from: 2, to: 3 });
  expect(replacedBranch(old, keys("x", "b", "c"), true, false)).toEqual({ from: 0, to: 1 });
  expect(replacedBranch(old, keys("b", "x", "c"), false, false)).toBeUndefined();
  expect(replacedBranch(old, keys("e", "z"), false, true)).toBeUndefined();
  expect(replacedBranch(old, keys("z", "a", "b"), true, false)).toBeUndefined();
});
it("does not infer an edit from missing, ambiguous, reversed or disjoint windows", () => {
  for (const rows of [
    keys("a", "b"),
    keys("b", "d"),
    keys("b", "x"),
    keys("a", "b", "b"),
    keys("y", "z"),
    keys("d", "x", "a"),
    keys("d", "x", "e", "b"),
    keys("a", ""),
    [],
  ]) {
    expect(replacedBranch(old, rows, false, false)).toBeUndefined();
  }
  expect(replacedBranch(old, keys("d", "e"), false, true)).toBeUndefined();
  expect(replacedBranch(old, keys("x", "y"), false, true)).toBeUndefined();
  expect(replacedBranch(old, keys("d", "d"), false, true)).toBeUndefined();
});
