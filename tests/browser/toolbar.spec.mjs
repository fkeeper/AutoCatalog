import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("a click delivered to the outer frame refreshes once, respects Shift, and cannot edit records", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, id } = await launch(info.project.name);
  try {
    // Drive the same port as the content script so this race is deterministic
    // even on a machine where the first frame always paints in time.
    await page.setViewportSize({ width: 344, height: 620 });
    await page.goto(`chrome-extension://${id}/panel.html`);
    await page.evaluate(() => {
      window.requests = [];
      const { port1, port2 } = new MessageChannel();
      window.postMessage("attach", "*", [port2]);
      port1.onmessage = ({ data }) => {
        if (data.history || data.favorite !== undefined || data.alias !== undefined)
          window.requests.push(data);
      };
      port1.postMessage({ items: [{ id: "one", title: "测试问题" }], folded: false });
      window.relayClick = (selector, shiftKey = false) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        port1.postMessage({
          railPointer: "click",
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
          shiftKey,
        });
      };
    });
    await expect(page.locator(".star")).toBeVisible();
    await page.evaluate(() => {
      window.relayClick(".star");
      window.relayClick(".rename");
      window.relayClick("#load");
      window.relayClick("#load", true);
      window.relayClick("#foldAll");
    });
    await expect
      .poll(() => page.evaluate(() => window.requests))
      .toEqual([
        { history: true, resume: false },
        { history: true, resume: true },
      ]);
    await expect(page.locator("dialog")).toBeHidden();
    await expect(page.locator(".answer-detail")).toHaveCount(1);
    await page.evaluate(() => window.relayClick(".fold"));
    await expect(page.locator(".answer-detail")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("ChatGPT main supports alternate message wrappers without duplicate turns", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
      <style>iframe{display:none!important}</style>
      <aside><div data-turn="user">侧栏</div></aside>
      <main><section data-turn="user"><h5>你说</h5><div class="whitespace-pre-wrap">第一问</div></section>
      <section data-turn="assistant"><h2>步骤</h2></section>
      <article data-message-role="user"><p data-user-message-copy>第二问</p></article>
      <article data-message-role="assistant"><div data-assistant-markdown-root><h2>回答</h2></div></article>
      <article data-turn="user">外层<div data-message-author-role="user" data-message-id="q3">第三问</div></article>
      <article data-turn="assistant"><div data-message-author-role="assistant"><h3>细节</h3></div></article>
      <article><div data-user-message-copy>第四问</div><div data-assistant-markdown-root><h2>总结</h2></div></article></main>`,
      }),
    );
    await page.goto(`${sites[0]}wrappers`);
    await expect(f.locator("#toggle")).toBeVisible();
    expect(await titles(f)).toEqual([
      "第一问",
      "步骤",
      "第二问",
      "回答",
      "第三问",
      "细节",
      "第四问",
      "总结",
    ]);
    await expect(f.locator(".tick")).toHaveCount(4);
  } finally {
    await context.close();
  }
});

test("toolbar reports missing injection, no questions and confirmed panel opening", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, id, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({ contentType: "text/html;charset=utf-8", body: "<main><h2>正文标题</h2></main>" }),
    );
    await page.goto("https://example.invalid/");
    // Exercise the real popup document from a background tab with the fixture active.
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    const status = popup.locator("output");
    const retry = async () => {
      await page.bringToFront();
      await popup.evaluate(() => document.querySelector("button").click());
    };
    await expect(status).toContainText("刷新");
    await retry();
    await expect(status).toContainText("站点");
    await page.goto(`${sites[0]}toolbar`);
    await retry();
    await expect(status).toContainText("未识别到提问");
    await expect(status).not.toContainText("结构计数");
    await expect(status).not.toContainText("正文标题");
    await page
      .locator("main")
      .evaluate(
        (node) =>
          (node.innerHTML =
            '<div data-turn-key="PRIVATE_KEY"><div data-user-message-bubble>PRIVATE_MARKER</div><div><h2>PRIVATE_TITLE</h2><p>PRIVATE_TEXT</p></div></div>'),
      );
    await expect(f.locator(".tick")).toHaveCount(1);
    await retry();
    await expect(status).toContainText("已展开");
    await expect(status).toContainText("1 轮");
    await expect(popup.locator("body")).not.toContainText("PRIVATE_MARKER");
    await expect(popup.locator("#diagnosis,#numbers,#copy,textarea")).toHaveCount(0);
    await expect(popup.locator("button")).toHaveAccessibleName("重新打开目录");
    await expect(f.locator("nav")).toBeVisible();
    await retry();
    await expect(status).toContainText("已展开");
    await expect(f.locator("nav")).toBeVisible();
    // A mounted but collapsed-to-zero frame must not report a successful open.
    await page.addStyleTag({ content: "iframe { width:0 !important }" });
    await retry();
    await expect(status).toContainText("面板未能显示");
  } finally {
    await context.close();
  }
});
