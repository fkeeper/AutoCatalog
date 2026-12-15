import { resolve } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { launch, messages, openPanel, sites } from "../integration/pages.mjs";

test("Gemini shared turns collect only answer headings and handle delayed text", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const context = await chromium.launchPersistentContext("", {
    channel: info.project.name,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send("Extensions.loadUnpacked", { path: resolve("dist/extension") });
    const page = context.pages()[0];
    await context.route("https://**/*", (route) =>
      route.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main>
 <share-viewer>
 <h1>分享标题</h1>
 <share-turn-viewer><user-query><h5>提问</h5><div class="query-text">第一问</div></user-query>
 <response-container><h2>回答标签</h2><message-content><h2>步骤</h2><code-block><h3>代码</h3></code-block><sources-carousel-inline><h3>来源</h3></sources-carousel-inline><h3>举例</h3></message-content></response-container></share-turn-viewer>
 <share-turn-viewer><user-query><div class="query-text">第二问</div></user-query></share-turn-viewer>
 <share-turn-viewer><response-container><message-content><h2>无归属</h2></message-content></response-container></share-turn-viewer>
 <share-turn-viewer><user-query><div class="query-text">第三问</div></user-query><response-container><message-content></message-content></response-container></share-turn-viewer>
 </share-viewer></main>`,
      }),
    );
    await page.goto("https://gemini.google.com/share/test");
    const frame = page.frameLocator('iframe[title="AutoCatalog"]');
    const entries = frame.locator(".entry");
    await expect(entries).toHaveCount(5);
    await expect(entries.first()).toHaveAttribute("title", "第一问");
    await expect(frame.locator(".child .entry")).toHaveText(["步骤", "举例"]);
    await page
      .locator("message-content")
      .last()
      .evaluate((n) => {
        n.innerHTML = "<h2>步骤</h2>";
      });
    await expect(entries).toHaveCount(6);
    await expect(entries.nth(4)).toHaveAttribute("title", "第三问");
    await expect(entries.last()).toHaveText("步骤");
    await expect(frame.locator("#count")).toHaveText("已收录 3 轮");
    await expect(frame.locator("#count")).toHaveAttribute("title", /未获取.*总轮数/);
  } finally {
    await context.close();
  }
});

test("Gemini reports indexed prompts when the total is unknown, without hiding cancellations or known gaps", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    const site = sites[1];
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main>${messages(site, 1, 16)}</main>`,
      }),
    );
    await page.goto(`${site}unknown-total`);
    await openPanel(f);
    const count = f.locator("#count"),
      load = f.locator("#load");
    await expect(count).toHaveText("已收录 16 轮");
    await count.hover();
    await expect(count).toHaveAttribute("title", /未获取.*总轮数/);
    await load.click();
    await expect(load).toHaveAccessibleName("取消加载");
    await load.click();
    await expect(f.locator("output")).toContainText("已取消");
    await expect(count).toHaveText("已收录 16 轮");
    await page.locator("main").evaluate((m) => {
      m.dataset.totalTurns = "17";
    });
    await expect(count).toHaveText("16 轮 · 未确认完整");
    await expect(count).not.toHaveAttribute("title", /未获取/);
    await page
      .locator("main")
      .evaluate((m, s) => m.insertAdjacentHTML("beforeend", s), messages(site, 17, 17));
    await expect(count).toHaveText("17 轮 · 已完整");
    await expect(count).not.toHaveAttribute("title", /未获取/);
  } finally {
    await context.close();
  }
});

test("Gemini stops looking for older prompts without reporting a missing page or claiming completeness", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    const site = sites[1];
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main>${messages(site, 1, 3)}</main>`,
      }),
    );
    await page.goto(`${site}settled`);
    await openPanel(f);
    const load = f.locator("#load");
    await load.click();
    await expect(load).toHaveAccessibleName("取消加载");
    await page
      .locator("main")
      .evaluate((m, s) => m.insertAdjacentHTML("beforeend", s), messages(site, 4, 4));
    await expect(f.locator("#count")).toHaveText("已收录 4 轮");
    await expect(load).toHaveAccessibleName("刷新并加载完整目录", { timeout: 21500 });
    await expect(f.locator("#count")).toHaveText("已收录 4 轮");
    await expect(f.locator("output")).toContainText("已收录 4 轮");
    await expect(f.locator("output")).not.toContainText(/未确认|已完整|失败/);
  } finally {
    await context.close();
  }
});
