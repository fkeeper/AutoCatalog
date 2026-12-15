import { expect, test } from "@playwright/test";
import { fixture, launch, openPanel, sites, titles } from "../integration/pages.mjs";

test("marked answer units take priority over prompt tools and never cross a missing response", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
      <main><div data-turn-key="one"><div data-content-search-unit-key="q1"><div data-user-message-bubble>问题一</div><div><p>干扰提示</p><p>更多操作</p></div></div>
      <div data-content-search-unit-key="a1"><h4 data-conversation-role="assistant">ChatGPT 说</h4><div>第一条回答</div></div></div>
      <div data-turn-key="two"><div data-content-search-unit-key="q2"><div data-user-message-bubble>问题二</div></div></div>
      <div data-turn-key="three"><div data-content-search-unit-key="q3"><div data-user-message-bubble>问题三</div></div>
      <div data-content-search-unit-key="a3"><h4 data-conversation-role="assistant">ChatGPT 说</h4><h2>小节三</h2><p>第三条回答</p></div></div></main>`,
      }),
    );
    await page.goto(`${sites[0]}units`);
    await f.locator("#toggle").click();
    await expect.poll(() => titles(f)).toEqual(["问题一", "问题二", "问题三", "小节三"]);
    await f.locator("#foldAll").click();
    await expect(f.locator(".answer-detail").first()).toContainText("第一条回答");
    await expect(f.locator(".answer-detail").nth(1)).toContainText("暂未显示回答");
    await expect(f.locator(".answer-detail").last()).toContainText("第三条回答");
  } finally {
    await context.close();
  }
});

test("collapsed initially, bulk toggle, individual folding and section search", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({ contentType: "text/html;charset=utf-8", body: fixture(sites[0], 1, 3, 3) }),
    );
    await page.goto(`${sites[0]}fold`);
    await f.locator("#toggle").click();
    await expect(f.locator(".fold[aria-expanded=false]")).toHaveCount(3);
    await expect(f.locator(".child:visible")).toHaveCount(0);
    await f.getByRole("button", { name: "全部展开" }).click();
    await expect(f.locator(".answer-detail")).toHaveCount(3);
    await expect(f.locator(".child:visible")).toHaveCount(6);
    await f.getByRole("button", { name: "全部折叠" }).click();
    await expect(f.locator(".answer-detail")).toHaveCount(0);
    await f.locator(".fold").last().click();
    await expect(f.locator(".child:visible")).toHaveCount(2);
    await f.locator("#search").fill("步骤1");
    await expect(f.locator(".child:visible")).toHaveCount(1);
    await f.locator("#search").fill("");
    await expect(f.locator(".child:visible .entry")).toHaveText(["步骤3", "样例3"]);
  } finally {
    await context.close();
  }
});

test("a directory jump stops on first match, then a fresh click remeasures the recycled pair", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(50000);
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<style>main{height:460px;overflow:auto;overflow-anchor:none}h2{margin:0}</style><main><div id="pad"></div><div id="window"></div><div id="tail"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}delayed`);
    const main = page.locator("main");
    await main.evaluate((m) => {
      let first = 3,
        previous = "",
        timer = 0,
        initialized = false;
      const heights = Array(10).fill(310),
        ready = new Set([8, 9]);
      const sum = (a, b) => heights.slice(a, b).reduce((x, y) => x + y, 0);
      const render = () => {
        let start = first;
        while (start < 8 && sum(first, start + 1) <= m.scrollTop) start++;
        const ids = [start, start + 1];
        const signature = JSON.stringify([ids, heights, first]);
        if (signature === previous) return;
        previous = signature;
        document.getElementById("pad").style.height = `${sum(first, start)}px`;
        document.getElementById("tail").style.height = `${sum(start + 2, 10)}px`;
        document.getElementById("window").innerHTML = ids
          .map(
            (i) =>
              `<div data-turn-key="t${i}" style="height:${heights[i]}px"><div><div data-user-message-bubble>提问${i}</div><div><p><button>编辑</button></p></div></div><div>${ready.has(i) ? `<h2>小节${i}</h2><p>正文${i}</p>` : ""}</div></div>`,
          )
          .join("");
        clearTimeout(timer);
        if (ids.some((i) => !ready.has(i)))
          timer = setTimeout(() => {
            for (const i of ids) {
              ready.add(i);
              heights[i] = 550 + i * 25;
            }
            render();
          }, 480);
        if (initialized && start === 3 && first === 3)
          setTimeout(() => {
            first = 0;
            m.dataset.prepended = "yes";
            render();
          }, 750);
      };
      m.onscroll = render;
      render();
      m.scrollTop = 5000;
      initialized = true;
      m.addEventListener("late", () => {
        setTimeout(() => {
          heights[0] += 2600;
          render();
        }, 1700);
      });
    });
    // Wait for the initial scroll to replace the first pair with the last
    // pair, and for the cross-origin frame to receive its expanded layout.
    await expect.poll(() => titles(f)).toEqual(["提问8", "小节8", "提问9", "小节9"]);
    await openPanel(f);
    await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
    await f.locator("#load").click();
    await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", { timeout: 30000 });
    const expected = Array.from({ length: 10 }, (_, i) => [`提问${i}`, `小节${i}`]).flat();
    await expect.poll(() => titles(f)).toEqual(expected);
    await expect(f.locator("#count")).toContainText("已扫描全页");
    await expect(f.locator("output")).toContainText("10 条回答摘录");
    await f.locator(".fold").nth(5).click();
    await expect(f.locator(".answer-detail")).toContainText("正文5");
    await f.locator(".row:not(.child) .entry").nth(5).click();
    const target = page.locator("[data-turn-key=t5] [data-user-message-bubble]");
    await expect(target).toBeInViewport();
    const landed = await main.evaluate((m) => m.scrollTop);
    await main.evaluate((m) => m.dispatchEvent(new Event("late")));
    await page.waitForTimeout(2600);
    expect(await main.evaluate((m) => m.scrollTop)).toBe(landed);
    await expect(target).not.toBeInViewport();
    const retry = f.locator(".row:not(.child) .entry").nth(5);
    await expect(retry).toHaveClass(/active/);
    await retry.click();
    await expect(target).toBeInViewport({ timeout: 3500 });
    await expect.poll(() => titles(f)).toEqual(expected);
    await page.mouse.move(500, 250);
    await page.mouse.wheel(0, -2000);
    await page.waitForTimeout(650);
    await expect(target).not.toBeInViewport();
    // Once the reader scrolls, an even later prepend should pin the NEW
    // reading position, not undo the input or abandon layout corrections.
    const reading = await main.evaluate((m) => {
      const bubble = [...m.querySelectorAll("[data-user-message-bubble]")].find((n) => {
        const y = n.getBoundingClientRect().top - m.getBoundingClientRect().top;
        return y >= 0 && y < m.clientHeight;
      });
      return {
        key: bubble.closest("[data-turn-key]").dataset.turnKey,
        y: bubble.getBoundingClientRect().top,
      };
    });
    await page.waitForTimeout(3800);
    await main.evaluate((m) => m.dispatchEvent(new Event("late")));
    await page.waitForTimeout(2150);
    const next = page.locator(`[data-turn-key="${reading.key}"] [data-user-message-bubble]`);
    await expect(next).toBeInViewport({ timeout: 3500 });
    await expect
      .poll(async () => Math.abs((await next.boundingBox()).y - reading.y))
      .toBeLessThan(5);
    await expect(target).not.toBeInViewport();
    await expect.poll(() => titles(f)).toEqual(expected);
  } finally {
    await context.close();
  }
});
