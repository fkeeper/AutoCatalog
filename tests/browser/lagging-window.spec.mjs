import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("a slow virtual list still shows the old pair until scrolling stops", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main style="height:500px;overflow:auto;overflow-anchor:none"><div id="pad"></div><div id="rows"></div><div id="tail"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}slow`);
    const main = page.locator("main");
    await main.evaluate((m) => {
      let timer = 0;
      const render = () => {
        const n = Math.min(11, 1 + Math.floor(m.scrollTop / 900));
        document.getElementById("pad").style.height = `${(n - 1) * 900}px`;
        document.getElementById("tail").style.height = `${(11 - n) * 900}px`;
        document.getElementById("rows").innerHTML = [n, n + 1]
          .map(
            (i) =>
              `<div data-turn-key="k${i}" style="height:900px"><div data-user-message-bubble>问题${i}</div><div><p>答复${i}</p></div></div>`,
          )
          .join("");
      };
      m.onscroll = () => {
        clearTimeout(timer);
        timer = window.setTimeout(render, 165);
      };
      render();
      m.scrollTop = m.scrollHeight;
    });
    await expect.poll(() => titles(f)).toContain("问题12");
    await f.locator("#toggle").click();
    await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
    await f.locator("#load").click();
    await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", { timeout: 15000 });
    expect(await titles(f)).toEqual(Array.from({ length: 12 }, (_, i) => `问题${i + 1}`));
    await expect(f.locator("#count")).toHaveText("12 轮 · 已扫描全页");
  } finally {
    await context.close();
  }
});
