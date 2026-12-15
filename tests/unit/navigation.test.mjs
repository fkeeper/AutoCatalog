import { expect, it } from "vitest";
import { toItems } from "../../extension/src/catalog";
import { filterItems, markdown } from "../../extension/src/presentation";
import { sample } from "../samples.mjs";

it("includes parent for a matching alias and exports all original rows as inert Markdown", () => {
  const items = toItems(sample.turns);
  items[1].alias = "图 ![x](https://example.invalid) <script>";
  expect(filterItems(items, "图", false).map((x) => x.id)).toEqual([items[0].id, items[1].id]);
  const out = markdown(items, false);
  expect(out).toContain("未确认");
  expect(out).toContain("如何验证");
  expect(out).not.toContain("![x](");
  expect(out).not.toContain("<script>");
});
