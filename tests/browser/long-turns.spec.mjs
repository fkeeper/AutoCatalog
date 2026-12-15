import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

for (const previous of [false, true]) {
  test(`16 tall turns with ${previous ? "previous" : "next"} neighbour: ordered scan and repeated tenth prompt`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(55000);
    const { context, page, f } = await launch(info.project.name);
    try {
      await context.route(/^https?:/, (route) =>
        route.fulfill({
          contentType: "text/html;charset=utf-8",
          body: '<style>main{height:700px;overflow:auto;overflow-anchor:none}</style><main><div id="pad"></div><div id="rows"></div><div id="tail"></div></main>',
        }),
      );
      await page.goto(`${sites[0]}tall`);
      const main = page.locator("main");
      await main.evaluate((m, previous) => {
        const sizes = Array.from({ length: 16 }, (_, i) => [15000, 8200, 18000, 6200][i % 4]);
        const sum = (n) => sizes.slice(0, n).reduce((a, b) => a + b, 0);
        const render = () => {
          const first = Math.min(
            14,
            Math.max(0, sizes.findIndex((_, i) => sum(i + 1) > m.scrollTop) - Number(previous)),
          );
          const signature = `${first}/${sum(16)}`;
          if (m.dataset.pair === signature) return;
          m.dataset.pair = signature;
          document.getElementById("pad").style.height = `${sum(first)}px`;
          document.getElementById("tail").style.height = `${sum(16) - sum(first + 2)}px`;
          document.getElementById("rows").innerHTML = [first, first + 1]
            .map((i) => {
              const n = i + 1;
              const prompt = [3, 6, 10, 11, 15].includes(n) ? "继续" : `提问${n}`;
              return `<div data-turn-key="t${n}" style="height:${sizes[i]}px"><div data-user-message-bubble>${prompt}</div><div><h2>小节${n}</h2><p>第${n}条答复</p></div></div>`;
            })
            .join("");
        };
        m.onscroll = () => {
          m.dataset.moves = String(Number(m.dataset.moves || 0) + 1);
          render();
        };
        m.addEventListener("resize-history", () => {
          sizes[0] += 37000;
          render();
        });
        render();
        m.scrollTop = sum(16);
      }, previous);
      await expect.poll(() => titles(f)).toContain("小节16");
      await f.locator("#toggle").click();
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
      const start = Date.now();
      await f.locator("#load").click();
      await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
      await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", {
        timeout: 18000,
      });
      const elapsed = Date.now() - start;
      const moves = Number(await main.getAttribute("data-moves"));
      process.stdout.write(`scan ms=${elapsed}, moves=${moves}, previous=${previous}\n`);
      expect(moves).toBeLessThan(55);
      await expect(f.locator("#count")).toHaveText("16 轮 · 已扫描全页");
      const expected = Array.from({ length: 16 }, (_, i) => `小节${i + 1}`);
      await expect(f.locator(".child .entry")).toHaveText(expected);
      await expect(f.locator("output")).toContainText("16 条回答摘录");
      await main.evaluate((m) => m.dispatchEvent(new Event("resize-history")));
      const ten = f.locator(".row:not(.child) .entry").nth(9);
      await expect(ten).toHaveAttribute("title", "继续");
      await ten.click();
      await expect(page.locator("[data-turn-key=t10] [data-user-message-bubble]")).toBeInViewport({
        timeout: 6500,
      });
      await expect(ten).toHaveClass(/active/);
      await page.waitForTimeout(900);
      await expect(page.locator("[data-turn-key=t10] [data-user-message-bubble]")).toBeInViewport();
      await expect(f.locator(".child .entry")).toHaveText(expected);
      await f.locator(".entry").first().click();
      await expect(page.locator("[data-turn-key=t1] [data-user-message-bubble]")).toBeInViewport();
    } finally {
      await context.close();
    }
  });
}
