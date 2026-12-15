import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("history that prepends six older turns promotes the true first question from position seven", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main style="height:440px; overflow:auto; overflow-anchor:none"><div id="pad"></div><div id="rows"></div><div style="height:2800px"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}earliest`);
    const main = page.locator("main");
    const render = (first, top) =>
      main.evaluate(
        (el, { first, top }) => {
          // Older messages appear while the browser is preserving its scroll
          // offset. New and old pixel coordinates have different origins.
          document.getElementById("pad").style.height = "0px";
          document.getElementById("rows").innerHTML = Array.from(
            { length: 6 },
            (_, i) =>
              `<div style="height:260px" data-turn-key="t${first + i}"><div data-user-message-bubble>提问${first + i}</div><div><p>回答${first + i}</p></div></div>`,
          ).join("");
          el.scrollTop = top;
        },
        { first, top },
      );
    await render(7, 0);
    await expect(f.locator(".tick")).toHaveCount(6);
    await f.locator("#toggle").click();
    await render(1, 100);
    await expect(f.locator(".tick")).toHaveCount(12);
    await f.locator("#top").click();
    await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(0);
    // The same early keys mount again at the real top after measuring.
    await main.evaluate((el) => {
      const rows = el.querySelector("#rows");
      while (rows.children.length > 2) rows.lastElementChild.remove();
    });
    const expected = Array.from({ length: 12 }, (_, i) => `提问${i + 1}`);
    await expect.poll(() => titles(f)).toEqual(expected);
    await f.locator(".entry").first().click();
    await expect(page.locator("[data-turn-key=t1] [data-user-message-bubble]")).toBeInViewport();
    await expect(f.locator(".entry").first()).toHaveClass(/active/);
  } finally {
    await context.close();
  }
});
