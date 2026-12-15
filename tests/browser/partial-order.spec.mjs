import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

for (const during of [true, false])
  test(
    during
      ? "a partial scan corrects a four-row rotation before the full walk can finish"
      : "canceling a refresh never restores unverified entries from the previous directory",
    async ({ browserName }, info) => {
      expect(browserName).toBe("chromium");
      const { context, page, f } = await launch(info.project.name);
      try {
        await context.route(/^https?:/, (r) =>
          r.fulfill({
            contentType: "text/html;charset=utf-8",
            body: '<main style="height:640px;overflow:auto;overflow-anchor:none"><div id="pad"></div><div id="rows"></div><div style="height:36000px"></div></main>',
          }),
        );
        await page.goto(`${sites[0]}rotate`);
        const main = page.locator("main");
        const render = (first, count, offset) =>
          main.evaluate(
            (m, { first, count, offset }) => {
              // A large upload precedes the text bubble. At scrollTop=0 the first
              // turn is present even though its text bubble starts below the fold.
              document.getElementById("rows").innerHTML = Array.from(
                { length: count },
                (_, i) =>
                  `<div data-turn-key="t${first + i}" style="height:6000px"><div style="height:${first + i === 1 ? 900 : 0}px"></div><div data-user-message-bubble>提问${first + i}</div><div><p>答复</p></div></div>`,
              ).join("");
              m.scrollTop = offset;
            },
            { first, count, offset },
          );
        await render(13, 4, 20);
        await expect(f.locator(".tick")).toHaveCount(4);
        if (!during) {
          await render(1, 2, 350);
          await expect(f.locator(".tick")).toHaveCount(6);
        }
        await f.locator("#toggle").click();
        await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
        await f.locator("#load").click();
        await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
        // Keep the tail only when it was observed in this walk. In the other
        // case the overwritten rows belong exclusively to the discarded index.
        if (during) await render(1, 2, 0);
        await page.waitForTimeout(1300);
        await f.locator("#load").click();
        await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录");
        await expect
          .poll(() => titles(f))
          .toEqual(
            during
              ? ["提问1", "提问2", "提问13", "提问14", "提问15", "提问16"]
              : ["提问1", "提问2"],
          );
        await expect(f.locator("#count")).not.toContainText("已扫描全页");
      } finally {
        await context.close();
      }
    },
  );
