import { expect, test } from "@playwright/test";
import { fixture, launch, rename, sites, titles } from "../integration/pages.mjs";

test("one circular control rebuilds a complete catalog without losing annotations or drafts", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: fixture(sites[1], 1, 3, 3, "test"),
      }),
    );
    await page.goto(`${sites[1]}complete`);
    await f.locator("#toggle").click();
    await expect(f.locator("#count")).toContainText("已完整");
    await expect(f.locator("header")).not.toContainText("会话目录");
    await expect(f.locator("footer button")).toHaveCount(4);
    for (const button of await f.locator("header button,#favorites,footer button").all()) {
      await expect(button).toHaveAccessibleName(/.+/);
      await expect(button).toHaveAttribute("title", /.+/);
      await expect(button.locator("svg")).toHaveCount(1);
      await expect(button).toHaveText("");
    }
    await f.locator(".star").first().click();
    await expect(f.locator(".star").first()).toHaveText("★");
    await rename(f, 0, "我的标题");
    await page.locator("textarea").fill("不要丢失草稿");
    await f.locator("#load").click();
    await expect(f.locator("output")).toContainText("已刷新");
    await expect(f.locator(".entry").first()).toContainText("我的标题");
    await expect(f.locator(".star").first()).toHaveText("★");
    await expect(page.locator("textarea")).toHaveValue("不要丢失草稿");
  } finally {
    await context.close();
  }
});

test("reloading a scanned window drops obsolete turns and refreshes navigation", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const row = (key) =>
      `<div data-turn-key="${key}" style="height:420px"><div data-user-message-bubble>继续</div><div><h2>小节${key}</h2></div></div>`;
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main style="height:480px;overflow:auto">${[1, 2, 3].map(row).join("")}</main>`,
      }),
    );
    await page.goto(`${sites[0]}rebuild`);
    await f.locator("#toggle").click();
    const load = f.locator("#load");
    for (const revision of [2, 4]) {
      if (revision === 4) {
        await f.locator(".star").first().click();
        await expect(f.locator(".star").first()).toHaveText("★");
        await rename(f, 0, "首轮别名");
        // Remount a surviving key while replacing a different question.
        await page
          .locator("[data-turn-key='1']")
          .evaluate((node) => node.replaceWith(node.cloneNode(true)));
        await page.locator("[data-turn-key='2']").evaluate((node, html) => {
          node.outerHTML = html;
        }, row(4));
        await expect.poll(() => titles(f)).toContain("小节4");
      }
      await load.click();
      await expect(load).toHaveAccessibleName("取消加载");
      await expect(f.locator("#count")).toHaveText("3 轮 · 已扫描全页", { timeout: 10000 });
      await expect
        .poll(() => titles(f))
        .toEqual(["继续", "小节1", "继续", `小节${revision}`, "继续", "小节3"]);
    }
    await expect(f.locator(".entry").first()).toContainText("首轮别名");
    await expect(f.locator(".star").first()).toHaveText("★");
    await f.locator(".row:not(.child) .entry").nth(1).click();
    await expect(page.locator("[data-turn-key='4'] [data-user-message-bubble]")).toBeInViewport();
  } finally {
    await context.close();
  }
});

test("a share refresh rereads collapsed question slots without moving the page", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main><ol data-conversation-transcript><li data-message-role="user" id="q1" style="height:3000px"><div data-user-message-copy>旧提问</div></li></ol></main><script type="application/json" id="shared-conversation-transcript">{"rows":[{"key":"q1","model":{"role":"user","id":"q1","text":"新提问"}}]}</script>',
      }),
    );
    await page.goto("https://chatgpt.com/share/rebuild");
    await f.locator("#toggle").click();
    await expect.poll(() => titles(f)).toEqual(["旧提问"]);
    await page.locator("#q1").evaluate((el) => {
      el.innerHTML = "<div data-transcript-spacer></div>";
      window.scrollTo(0, 1200);
    });
    await f.locator("#load").click();
    await expect.poll(() => titles(f)).toEqual(["新提问"]);
    await expect(f.locator("#load")).toBeVisible();
    await expect(f.locator("output")).toContainText("已刷新");
    expect(await page.evaluate(() => scrollY)).toBe(1200);
  } finally {
    await context.close();
  }
});
