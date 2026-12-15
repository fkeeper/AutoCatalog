import { expect, test } from "@playwright/test";
import { fixture, launch, openPanel, sites } from "../integration/pages.mjs";

for (const site of sites) {
  test(`saved side is correct from the first visible frame without hovering ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { page, context, f } = await launch(info.project.name);
    try {
      await context.route(/^https?:/, (r) =>
        r.fulfill({ contentType: "text/html;charset=utf-8", body: fixture(site, 1, 3, 3) }),
      );
      await page.addInitScript(() => {
        window.sides = [];
        function sample() {
          const el = document.querySelector('iframe[title="AutoCatalog"]');
          if (el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
            const side = el.getBoundingClientRect().left > innerWidth / 2 ? "right" : "left";
            if (window.sides.at(-1) !== side) window.sides.push(side);
          }
          requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
      await page.goto(`${site}initial`);
      await expect.poll(() => page.evaluate(() => window.sides)).toEqual(["left"]);
      for (const side of ["right", "left"]) {
        await openPanel(f);
        await f.locator("#side").click();
        await page.mouse.move(500, 400);
        await page.keyboard.press("Escape");
        await expect(f.locator("nav")).toBeHidden();
        await page.reload();
        await expect(f.locator(".tick")).toHaveCount(3);
        await expect
          .poll(() => page.evaluate(() => window.sides), { timeout: 1500 })
          .toEqual([side]);
        await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS(side, "8px");
      }
    } finally {
      await context.close();
    }
  });
  test(`rail preview, jump and local records ${site}`, async ({ browserName }, info) => {
    expect(browserName).toBe("chromium");
    const { page, context, f } = await launch(info.project.name);
    try {
      await context.route(/^https?:/, (route) =>
        route.fulfill({
          contentType: "text/html;charset=utf-8",
          body: fixture(site, 1, 300, 300, "test").replaceAll(
            "<p>BODY_MARKER</p>",
            "<div data-thinking><p>SECRET</p></div><pre>CODE</pre><p>回答摘录</p>",
          ),
        }),
      );
      await page.goto(`${site}rail`);
      const ticks = f.locator(".tick"),
        peek = f.locator("#peek");
      await expect(ticks).toHaveCount(300);
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "48px");
      await expect(f.locator("nav")).toBeHidden();
      expect(await page.evaluate(() => document.elementFromPoint(250, 250)?.tagName)).not.toBe(
        "IFRAME",
      );
      await expect(f.locator("#sync")).toContainText("当前浏览器");
      await ticks.nth(4).hover();
      await expect(peek).toBeVisible();
      await expect(peek).toContainText("问题5");
      expect(await page.evaluate(() => document.elementFromPoint(250, 540)?.tagName)).not.toBe(
        "IFRAME",
      );
      await expect(peek).toContainText("回答摘录");
      await expect(peek).toContainText("步骤5");
      await expect(peek).not.toContainText(/SECRET|CODE/);
      await page.locator("[data-message-id=r5] > p").evaluate((n) => {
        n.textContent = "新的摘录";
      });
      await expect(peek).toContainText("新的摘录");
      await f.locator("#save").click();
      await expect(ticks.nth(4)).toHaveClass(/marked/);
      await f.locator("#more").click();
      await expect(f.locator("nav")).toBeVisible();
      await f.locator("#favorites").click();
      await expect(f.locator(".entry")).toHaveCount(1);
      await f.locator("#side").click();
      await page.keyboard.press("Escape");
      await expect(f.locator("nav")).toBeHidden();
      await expect(f.locator("body")).toHaveClass(/right/);
      await page.setViewportSize({ width: 440, height: 640 });
      await ticks.last().hover();
      await expect(peek).toBeVisible();
      await expect(peek).toContainText("问题300");
      await f.locator("#pq").click();
      await expect(page.locator("[data-message-id=q300]")).toBeInViewport();
      await expect(ticks.last()).toHaveAttribute("aria-current", "true");
      await page.reload();
      await expect(ticks.nth(4)).toHaveClass(/marked/);
      await expect(f.locator("body")).toHaveClass(/right/);
      await page.goto(`${site}other`);
      await expect(f.locator("#sync")).toContainText("当前浏览器");
      await expect(ticks.nth(4)).not.toHaveClass(/marked/);
      await expect(page.locator("textarea")).toHaveValue("草稿");
    } finally {
      await context.close();
    }
  });
}
