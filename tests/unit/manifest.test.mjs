import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

describe("MV3 permissions", () => {
  it("restricts injection, panel resources and platform vocabulary to ChatGPT and Gemini", () => {
    const manifest = readJson("extension/manifest/manifest.json");
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.action?.default_popup).toBe("popup.html");
    expect(manifest.version).toBe(readJson("package.json").version);
    const matches = ["https://chatgpt.com/*", "https://gemini.google.com/*"];
    expect(manifest.web_accessible_resources).toEqual([{ resources: ["panel.html"], matches }]);
    expect(readJson("contracts/vocabulary.json").platform).toEqual(["chatgpt", "gemini"]);
    expect(manifest.content_scripts).toEqual([
      {
        matches,
        js: ["content.js"],
        all_frames: false,
      },
    ]);
    expect(manifest.permissions).toEqual(["nativeMessaging", "storage"]);
    expect(manifest.host_permissions ?? []).toEqual([]);
  });
});
