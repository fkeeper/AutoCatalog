import { expect, test } from "@playwright/test";
import { fixture, launch, range, sites } from "../integration/pages.mjs";

for (const site of sites)
  test(`T43 stalled history, unreadable structure, recovery and draft safety ${new URL(site).hostname}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(70000);
    const { page, f, context } = await launch(info.project.name);
    try {
      await context.route(/^https?:/, (r) =>
        r.fulfill({ contentType: "text/html;charset=utf-8", body: fixture(site, 81, 120, 120) }),
      );
      await page.goto(`${site}fault`);
      await expect(f.locator(".entry")).toHaveCount(120);
      await f.locator("#toggle").click();
      await expect(f.locator("nav")).toBeVisible();
      await f.locator("#load").hover();
      await f.locator("#load").focus();
      await f.locator("#load").click();
      await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
      await expect(f.locator("output")).toContainText("可重试", { timeout: 20500 });
      await expect(f.locator("#count")).toHaveText("40 轮 · 未确认完整");
      await f.locator("#load").click();
      await range(page, site, 1, 120, 120);
      await expect(f.locator("#count")).toHaveText("120 轮 · 已完整");
      // The site still has messages but their roles are gone.
      await page.locator("main").evaluate((root) => {
        for (const node of root.children) {
          if (node.hasAttribute("data-message-author-role"))
            node.removeAttribute("data-message-author-role");
          else node.setAttribute("aria-hidden", "true");
        }
      });
      await expect(page.locator("iframe[title=AutoCatalog]")).toHaveCount(0);
      await expect(page.getByRole("status")).toContainText("无法识别");
      await page.locator("textarea").focus();
      await page.keyboard.press("Control+a");
      expect(
        await page
          .locator("textarea")
          .evaluate((n) => n.value.slice(n.selectionStart, n.selectionEnd)),
      ).toBe("草稿");
      await page.mouse.move(120, 320);
      await page.mouse.wheel(0, 420);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await range(page, site, 1, 2, 2);
      await expect(f.locator(".entry")).toHaveCount(6);
      await expect(page.getByRole("status")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
