import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("end-of-scan head check loads history that only becomes available on the second visit", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(45000);
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main style="height:450px; overflow:auto; overflow-anchor:none"><div id="rows"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}verify-head`);
    const main = page.locator("main");
    await main.evaluate((el) => {
      const html = (first) =>
        Array.from(
          { length: 6 },
          (_, i) =>
            `<div style="height:240px" data-turn-key="t${first + i}"><div data-user-message-bubble>第${first + i}轮</div><div><p>回答${first + i}</p></div></div>`,
        ).join("");
      const list = el.querySelector("#rows");
      list.innerHTML = html(7);
      el.scrollTop = 800;
      let hits = 0;
      el.addEventListener("scroll", () => {
        if (el.scrollTop === 0 && ++hits === 2)
          setTimeout(() => list.insertAdjacentHTML("afterbegin", html(1)), 400);
      });
    });
    await expect(f.locator(".tick")).toHaveCount(6);
    await f.locator("#toggle").click();
    await f.locator("#load").click();
    await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", { timeout: 30000 });
    await expect
      .poll(() => titles(f))
      .toEqual(Array.from({ length: 12 }, (_, i) => `第${i + 1}轮`));
    await f.locator(".entry").first().click();
    await expect(main.locator("[data-turn-key=t1] [data-user-message-bubble]")).toBeInViewport();
  } finally {
    await context.close();
  }
});
