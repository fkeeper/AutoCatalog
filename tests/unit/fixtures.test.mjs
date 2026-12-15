import { expect, it } from "vitest";
import { makeTurns, sample } from "../samples.mjs";

it("independent expected counts, duplicate headings and load windows agree", () => {
  expect(sample.turns.map((t) => t.headings.length)).toEqual(sample.expected.sections);
  expect(sample.turns.filter((t) => t.headings.includes("步骤")).map((t) => t.id)).toEqual(
    sample.expected.sameHeadingParents,
  );
  for (const spec of sample.sizes) {
    const turns = makeTurns(spec.turns);
    expect(new Set(turns.map((t) => t.id)).size).toBe(spec.turns);
    expect(turns.flatMap((t) => t.headings)).toHaveLength(spec.sections);
  }
  const seen = new Set();
  for (const w of sample.history) {
    for (const t of makeTurns(120).slice(w.start - 1, w.end)) seen.add(t.id);
    expect(seen.size).toBe(w.count);
    expect(seen.size === 120).toBe(w.complete);
  }
});
