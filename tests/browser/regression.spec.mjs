import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { fixture, labels, launch, range, rename, sites, titles } from "../integration/pages.mjs";

for (const site of sites) {
  test(`T37 T38 T40 T41 T43 ${new URL(site).hostname}`, async ({ browserName }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(75000);
    const { context, page, f } = await launch(info.project.name);
    try {
      const unexpected = [];
      await context.route(/^https?:/, (route) => {
        if (
          route.request().resourceType() !== "document" ||
          route.request().url() !== `${site}example`
        ) {
          unexpected.push(route.request().resourceType());
          return route.abort();
        }
        return route.fulfill({
          contentType: "text/html;charset=utf-8",
          body: fixture(site, 81, 120, 120),
        });
      });
      await page.goto(`${site}example`);
      const rows = f.locator(".entry");
      const count = f.locator("#count");
      const load = f.locator("#load");
      await expect(rows).toHaveCount(120);
      await f.locator("#toggle").click();
      await expect(f.locator("nav")).toBeVisible();
      await expect(count).toContainText("未确认完整");
      await page.evaluate(() => window.scrollTo(0, 2150));
      await load.hover();
      await page.waitForFunction(() => scrollY === 2150);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
          ),
      );
      await load.click();
      await expect(load).toHaveAccessibleName("取消加载");
      await load.click();
      await expect(load).toHaveAccessibleName("刷新并加载完整目录");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(2150);
      await load.click();
      await expect(load).toHaveAccessibleName("取消加载");
      await page.mouse.move(600, 300);
      await page.mouse.wheel(0, 440);
      await expect(load).toHaveAccessibleName("刷新并加载完整目录");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(440);
      await load.click();
      await expect(load).toHaveAccessibleName("取消加载");
      await range(page, site, 61, 90, 120);
      await expect(rows).toHaveCount(180);
      await range(page, site, 1, 40, 120);
      await expect(rows).toHaveCount(300);
      await expect(count).toContainText("未确认完整");
      // Even the first paint claiming completeness must be ready to navigate.
      await count.evaluate((element) => {
        const watch = new MutationObserver(() => {
          if (!element.textContent.includes("已完整")) return;
          element.dataset.firstReady = document.getElementById("load").getAttribute("aria-label");
          watch.disconnect();
        });
        watch.observe(element, { childList: true });
      });
      await range(page, site, 41, 60, 120);
      await expect(count).toHaveText("120 轮 · 已完整");
      expect(await count.getAttribute("data-first-ready")).toBe("刷新并加载完整目录");
      await expect.poll(() => titles(f)).toEqual(labels(1, 120));
      // The old target is no longer in the DOM. A matching text is not a fallback.
      const before = await page.evaluate(() => scrollY);
      await rows.first().click();
      await expect(f.locator("output")).toContainText("尚未加载");
      expect(await page.evaluate(() => scrollY)).toBe(before);
      await range(page, site, 1, 121, 121);
      await expect(count).toHaveText("121 轮 · 已完整");
      await f.locator(".fold").nth(24).click();
      await rename(f, 73, "重点小节");
      await f.locator(".star").nth(73).click();
      await expect(f.locator(".star").nth(73)).toHaveText("★");
      await f.locator("#favorites").click();
      await f.locator("#search").fill("重点");
      await expect(rows).toHaveCount(2);
      await rows.last().click();
      await expect(page.locator("h2").nth(24)).toBeInViewport();
      await expect(rows.last()).toHaveClass(/active/);
      page.once("dialog", (d) => d.accept());
      const download = page.waitForEvent("download", { timeout: 6000 });
      await f.locator("#export").click();
      const md = await readFile(await (await download).path(), "utf8");
      const all = labels(1, 121);
      all[73] = "重点小节";
      expect(md.split("\n").filter((l) => l.includes("- "))).toEqual(
        all.map((s, k) => (k % 3 ? "  - " : "- ") + s),
      );
      expect(md).toContain("已确认完整");
      expect(md).not.toContain("BODY_MARKER");
      await f.locator("#search").fill("不存在");
      await expect(f.locator("nav")).toContainText("没有匹配");
      await f.locator("#search").fill("");
      await f.locator("#favorites").click();
      await f.locator("#bottom").click();
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY),
        )
        .toBeLessThan(2);
      await f.locator("#top").click();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      // Simulate a denied Blob without touching the host page's APIs.
      await f.locator("body").evaluate(() => {
        URL.createObjectURL = () => {
          throw new Error("denied");
        };
      });
      page.once("dialog", (d) => d.accept());
      await f.locator("#export").click();
      await expect(f.locator("output")).toContainText("无法导出");
      await page.locator("textarea").press("End");
      await page.keyboard.type("ok");
      await expect(page.locator("textarea")).toHaveValue("草稿ok");
      await range(page, site, 1, 2, 2);
      const prefix = "字".repeat(30);
      await page.locator("main").evaluate((main, p) => {
        main.children[0].textContent = `${p}甲`;
        main.children[2].textContent = `${p}乙`;
      }, prefix);
      await expect(rows.nth(3)).toHaveAttribute("title", `${prefix}乙`);
      await expect(rows.nth(3)).toContainText(`${prefix}…`);
      await page
        .locator("main > *")
        .first()
        .evaluate((n) => n.replaceChildren());
      await expect(rows.first()).toContainText("附件提问 1");
      await page.locator("main").evaluate((n) => {
        n.dataset.branchId = "alternate";
        n.replaceChildren();
      });
      await expect(page.locator("iframe[title=AutoCatalog]")).toHaveCount(0);
      await expect(page.locator("textarea")).toHaveValue("草稿ok");
      expect(unexpected).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
