import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("loads the unpacked shell without changing synthetic pages", async ({ playwright }, info) => {
  // Use a disposable profile and Playwright's private pipe, never a personal profile.
  const context = await playwright.chromium.launchPersistentContext("", {
    channel: info.project.name,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    const page = context.pages()[0];
    const protocol = await context.browser().newBrowserCDPSession();
    const { id } = await protocol.send("Extensions.loadUnpacked", {
      path: resolve("dist/extension"),
    });
    expect(id).toMatch(/^[a-p]{32}$/);

    // All page requests are answered locally, including the negative control.
    const body = '<main id="fixture">合成页面</main>';
    await context.route("**/*", (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body }),
    );
    for (const host of ["chatgpt.com", "gemini.google.com", "example.invalid"]) {
      await page.goto(`https://${host}/fixture`);
      expect(await page.locator("body").innerHTML()).toBe(body);
    }
  } finally {
    await context.close();
  }
});
