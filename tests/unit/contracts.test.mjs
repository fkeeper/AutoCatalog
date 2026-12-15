import { expect, it } from "vitest";
import defaults from "../../contracts/defaults.json";
import { Diagnostics, settings, validSettings } from "../../extension/src/common";
import cases from "../fixtures/invalid-settings.json";

it("reads the shared defaults and rejects unknown, sensitive and out-of-range fields", () => {
  expect(settings).toEqual(defaults);
  expect(validSettings(defaults)).toBe(true);
  for (const { group, key, value } of cases) {
    const bad = structuredClone(defaults);
    bad[group][key] = value;
    expect(validSettings(bad)).toBe(false);
  }
  expect(validSettings({ ...defaults, extra: "SECRET" })).toBe(false);
});
it("records only bounded, typed metadata", () => {
  const log = new Diagnostics();
  for (let i = 0; i < 110; i++)
    log.record("chatgpt", "chrome", "records", "STORE_UNAVAILABLE", 10, i);
  log.record("chatgpt", "chrome", "records", "SECRET", 1, 1);
  expect(log.snapshot()).toHaveLength(100);
  expect(log.snapshot()[0].count).toBe(10);
  expect(JSON.stringify(log.snapshot())).not.toContain("SECRET");
});
