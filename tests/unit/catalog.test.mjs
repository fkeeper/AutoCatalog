import { expect, it } from "vitest";
import { Catalog, preview, toItems } from "../../extension/src/catalog";
import { makeTurns, sample } from "../samples.mjs";

it("previews visible characters, replaces streams and retains verified selections only", () => {
  expect(preview("😀".repeat(30))).toBe("😀".repeat(30));
  expect(preview("😀".repeat(31))).toBe(`${"😀".repeat(30)}…`);
  const c = new Catalog();
  const epoch = c.reset();
  c.merge(epoch, 1, sample.turns);
  const a = toItems(c.turns);
  expect(a).toHaveLength(6);
  expect(new Set(a.map((t) => t.id)).size).toBe(6);
  expect(a[1].title).toBe(a[5].title);
  c.merge(epoch, 1, [{ ...sample.turns[0], revision: "a4", headings: ["新标题"] }]);
  expect(toItems(c.turns)).toHaveLength(5);
  expect(c.locate(a[1].id)).toBeUndefined();
  c.reset();
  c.reset();
  expect(c.merge(epoch, 1, sample.turns)).toBe(false);
  expect(c.turns).toHaveLength(0);
});
it("requires continuous first to last coverage and refuses conflicting positions", () => {
  const c = new Catalog();
  const e = c.reset();
  const turns = makeTurns(120);
  for (const w of sample.history) {
    expect(c.merge(e, w.start, turns.slice(w.start - 1, w.end), 120)).toBe(true);
    expect(c.turns).toHaveLength(w.count);
    expect(c.complete).toBe(w.complete);
  }
  expect(c.merge(e, 1, [turns[2]])).toBe(false);
  expect(c.complete).toBe(false);
});

it("distinguishes an unavailable total from a missing prefix, a gap or a confirmed total", () => {
  const c = new Catalog();
  const e = c.reset();
  const turns = makeTurns(5);
  expect(c.totalUnknownWithoutGaps).toBe(false);
  expect(c.merge(e, 4, turns.slice(3))).toBe(true);
  expect(c.totalUnknownWithoutGaps).toBe(false);
  expect(c.merge(e, 1, turns.slice(0, 2))).toBe(true);
  expect(c.totalUnknownWithoutGaps).toBe(false);
  expect(c.merge(e, 3, [turns[2]])).toBe(true);
  expect(c.totalUnknownWithoutGaps).toBe(true);
  expect(c.complete).toBe(false);
  expect(c.merge(e, 1, turns, 5)).toBe(true);
  expect(c.totalUnknownWithoutGaps).toBe(false);
  expect(c.complete).toBe(true);
});
