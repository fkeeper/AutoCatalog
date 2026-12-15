import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { sample } from "../samples.mjs";

import { markup, sites } from "./markup.mjs";

test("ChatGPT and Gemini adapters isolate headings, jump and switch", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const context = await chromium.launchPersistentContext("", {
    channel: info.project.name,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    const page = context.pages()[0];
    const protocol = await context.browser().newBrowserCDPSession();
    await protocol.send("Extensions.loadUnpacked", { path: resolve("dist/extension") });
    await context.route("https://**/*", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: markup(new URL(route.request().url()).hostname),
      }),
    );
    for (const [i, host] of sites.entries()) {
      await page.goto(`https://${host}${["/c/one", "/app/one"][i]}`);
      const frame = page.frameLocator('iframe[title="AutoCatalog"]');
      await expect(frame.locator(".entry")).toHaveCount(6);
      await frame.locator("#toggle").click();
      // Refocusing a guest page must not replace the control under the pointer.
      const fold = await frame.locator(".fold").first().elementHandle();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await fold.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done(true))),
          ),
      );
      expect(await fold.evaluate((button) => button.isConnected)).toBe(true);
      await frame.locator(".fold").first().click();
      await expect(frame.locator(".entry:visible")).toHaveCount(5);
      await frame.locator(".fold").first().click();
      await frame.locator("#search").fill("步骤");
      await expect(frame.locator(".entry")).toHaveCount(4);
      await frame.locator("#search").fill("");
      await frame.locator(".star").first().click();
      await frame.locator("#favorites").click();
      await expect(frame.locator(".entry")).toHaveCount(1);
      await frame.locator("#favorites").click();
      await frame.locator("#foldAll").click();
      await frame.locator(".entry").last().click();
      await expect(page.locator("h2").last()).toBeInViewport();
      await page.evaluate(() =>
        document
          .querySelector("main")
          .lastElementChild.insertAdjacentHTML("beforeend", "<h3>增量</h3>"),
      );
      await expect(frame.locator(".entry")).toHaveCount(7);
      await page.evaluate(() => document.documentElement.classList.add("dark"));
      await expect(frame.locator("body")).toHaveClass(/dark/);
      await frame.locator(".rename").first().click();
      await frame.locator("#alias").fill("新的名称");
      await frame.getByRole("button", { name: "保存", exact: true }).click();
      await expect(frame.locator(".entry").first()).toContainText("新的名称");
      await page.evaluate(() => {
        document.querySelector("main").dataset.totalTurns = "4";
      });
      await frame.locator("#load").click();
      await page.evaluate(() => {
        const main = document.querySelector("main");
        const next = main.firstElementChild.cloneNode(true);
        next.dataset.messageId = "u4";
        main.append(next);
      });
      await expect(frame.locator("#count")).toContainText("4 轮 · 已完整");
      if (i === 0) {
        page.once("dialog", (dialog) => dialog.accept());
        const download = page.waitForEvent("download", { timeout: 5000 });
        await frame.locator("#export").click();
        const file = await download;
        expect(file.suggestedFilename()).toBe("AutoCatalog.md");
        const exported = await readFile(await file.path(), "utf8");
        expect(exported).toContain("新的名称");
        expect(exported).toContain("增量");
        expect(exported).not.toContain(sample.edges.code.source);
      }
      await page
        .locator("main > *")
        .first()
        .evaluate((el) => {
          el.textContent = "修改后的问题";
        });
      await expect(frame.locator(".entry").first()).toContainText("修改后的问题");
      await page
        .locator("main > *")
        .nth(1)
        .evaluate((el) => {
          el.dataset.messageId = "replaced";
          el.innerHTML = "<h2>重新生成</h2><div data-thinking><h3>推理</h3></div>";
        });
      await expect(frame.locator(".entry")).toHaveCount(7);
      await expect(frame.locator(".entry").nth(1)).toHaveText("重新生成");
      await page
        .locator("main > *")
        .nth(1)
        .evaluate((el) => {
          el.hidden = true;
        });
      await expect(frame.locator(".entry")).toHaveCount(6);
      await frame.locator("#toggle").click();
      await expect(frame.locator("nav")).toBeHidden();
      await expect(frame.locator("#export")).toBeHidden();
      await expect(frame.locator("#search")).toBeHidden();
      await expect(frame.locator("#toggle")).toBeInViewport();
      await frame.locator("#toggle").click();
      await page.evaluate(() => {
        history.pushState({}, "", location.pathname.replace("one", "two"));
        document.querySelector("main").replaceChildren();
      });
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCount(0);
    }
  } finally {
    await context.close();
  }
});
