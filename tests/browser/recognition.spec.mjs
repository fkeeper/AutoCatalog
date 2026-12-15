import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("ChatGPT recognizes bubbles, turn labels and repeated IDs without swallowing the conversation", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, f, context } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
    <nav><div data-user-message-bubble>侧栏</div></nav>
    <main>
      <article data-testid="conversation-turn-1"><h5 class="sr-only">你说：</h5><div class="whitespace-pre-wrap">第一问</div></article>
      <article data-testid="conversation-turn-2"><div class="markdown"><h2>步骤</h2><pre class="whitespace-pre-wrap">代码</pre></div></article>
      <div class="user-message-bubble-color">第二问</div>
      <div class="markdown prose"><h2>说明</h2></div>
      <div data-user-message-bubble>第三问</div>
      <div data-message-author-role="assistant"><h2>结论</h2><div class="user-message-bubble-color">引文</div></div>
      <form><div contenteditable="true" class="user-message-bubble-color">草稿</div></form>
      <div hidden><div data-user-message-bubble>旧分支</div></div>
    </main>`,
      }),
    );
    await page.goto(`${sites[0]}bubble`);
    await expect
      .poll(() => titles(f))
      .toEqual(["第一问", "步骤", "第二问", "说明", "第三问", "结论"]);
    await page.locator("main").evaluate(
      (node) =>
        (node.innerHTML = `
      <div data-message-author-role="user" data-message-id="same">甲</div>
      <div data-message-author-role="assistant"><h2>甲节</h2></div>
      <div data-message-author-role="user" data-message-id="same">乙</div>
      <div data-message-author-role="assistant"><h2>乙节</h2></div>`),
    );
    await expect.poll(() => titles(f)).toEqual(["甲", "甲节", "乙", "乙节"]);
    await page.locator("main").evaluate(
      (node) =>
        (node.innerHTML = `
      <article><h5 class="sr-only">You said:</h5><p>第四问</p></article>
      <article><h6 class="sr-only">ChatGPT said:</h6><h2>总结</h2></article>`),
    );
    await expect.poll(() => titles(f)).toEqual(["第四问", "总结"]);
  } finally {
    await context.close();
  }
});

test("ChatGPT answer-only fallback can jump, then upgrades when its question appears", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, f, context } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
      <main><div data-message-author-role="assistant"><p style="height:1600px">段落</p><h2>详细结果</h2><div style="height:900px"></div></div></main>`,
      }),
    );
    await page.goto(`${sites[0]}answer`);
    await expect(f.locator(".tick")).toHaveCount(1);
    await f.locator("#toggle").click();
    await expect(f.locator("#count")).toContainText("1 条回答");
    await f.locator(".fold").first().click();
    await f.locator(".child .entry").click();
    await expect(page.locator("h2")).toBeInViewport();
    await page
      .locator("main")
      .evaluate((node) =>
        node.insertAdjacentHTML("afterbegin", "<div data-user-message-bubble>原提问</div>"),
      );
    await expect.poll(() => titles(f)).toEqual(["原提问", "详细结果"]);
    await expect(f.locator("#count")).toContainText("1 轮");
  } finally {
    await context.close();
  }
});
