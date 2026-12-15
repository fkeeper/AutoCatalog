import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("shared transcript fills placeholders in place only after all question IDs agree", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const user = (i) =>
      `<li id="q${i}" data-message-role="user" style="height:1000px">${i === 3 ? "<p data-user-message-copy>末尾</p>" : "<div data-transcript-spacer></div>"}</li>`;
    const script = (id) =>
      JSON.stringify({
        rows: [
          { key: id, model: { role: "user", id, text: "首轮" } },
          { key: "a1", model: { role: "assistant", id: "a1", text: "不得加入" } },
          { key: "q2", model: { role: "user", id: "q2", text: "继续" } },
          { key: "q3", model: { role: "user", id: "q3", text: "末尾" } },
        ],
      });
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main><ol data-conversation-transcript>${user(1)}${user(2)}${user(3)}</ol></main><script id="shared-conversation-transcript" type="application/json">${script("wrong")}</script>`,
      }),
    );
    await page.goto("https://chatgpt.com/share/embedded");
    await expect(f.locator(".entry").first()).toContainText("待加载");
    await page.evaluate(() => {
      window.scrollTo(0, 1600);
    });
    const before = await page.evaluate(() => scrollY);
    const node = page.locator("#shared-conversation-transcript");
    await node.evaluate((n, json) => {
      n.textContent = json;
    }, script("q1"));
    await expect.poll(() => titles(f)).toEqual(["首轮", "继续", "末尾"]);
    expect(await page.evaluate(() => scrollY)).toBe(before);
    await expect(f.locator("#count")).toContainText("页面提问");
    // A share page may keep following the bottom while its answers hydrate.
    // Opening a directory entry must work even before the first manual scroll.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      document.querySelector("#q1").addEventListener("wheel", (event) => {
        if (event.deltaY < 0) document.body.dataset.unpinned = "1";
      });
      document.addEventListener(
        "scroll",
        () => {
          setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 1700);
        },
        { once: true },
      );
    });
    await f.locator("#toggle").click();
    await f.locator(".entry").first().click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator("body")).toHaveAttribute("data-unpinned", "1");
    await page.waitForTimeout(2250);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(600);
    await expect(f.locator(".entry").first()).toHaveClass(/active/);
    await f.locator(".entry").first().click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await page.mouse.move(450, 250);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(450);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(600);
    await node.evaluate((n) => {
      n.textContent = "{broken";
    });
    await expect(f.locator(".entry").first()).toContainText("待加载");
  } finally {
    await context.close();
  }
});

test("an indexed spacer keeps the matching answer and refreshes an in-place JSON update", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const payload = (question) =>
      JSON.stringify({
        rows: [
          { key: "q1", model: { role: "user", id: "q1", text: question } },
          { key: "a1", model: { role: "assistant", id: "a1", text: "隐藏的元数据" } },
        ],
      });
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main><ol data-conversation-transcript>
      <li data-message-role="user" id="q1"><div data-transcript-spacer></div></li>
      <li data-message-role="assistant" id="a1"><div data-assistant-markdown-root><h2>第一节</h2><p>真实摘录</p></div></li>
      </ol></main><script type="application/json" id="shared-conversation-transcript">${payload("继续")}</script>`,
      }),
    );
    await page.goto("https://chatgpt.com/share/details");
    await expect.poll(() => titles(f)).toEqual(["继续", "第一节"]);
    await f.locator("#toggle").click();
    await f.locator(".fold").click();
    await expect(f.locator(".answer-detail")).toContainText("真实摘录");
    await expect(f.locator(".answer-detail")).not.toContainText("隐藏的元数据");
    await page.locator("#shared-conversation-transcript").evaluate((script, newText) => {
      script.firstChild.data = newText;
    }, payload("更新的问题"));
    await expect.poll(() => titles(f)).toEqual(["更新的问题", "第一节"]);
  } finally {
    await context.close();
  }
});

test("an attachment-only share row leaves just its own placeholder for manual loading", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const rows = ["首轮", "", "继续"].map((text, i) => ({
      key: `q${i}`,
      model: { role: "user", id: `q${i}`, text },
    }));
    const anchors = rows
      .map(
        (r) => `<li id="${r.key}" data-message-role="user"><div data-transcript-spacer></div></li>`,
      )
      .join("");
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main><ol data-conversation-transcript>${anchors}</ol></main><script type="application/json" id="shared-conversation-transcript">${JSON.stringify({ rows })}</script>`,
      }),
    );
    await page.goto("https://chatgpt.com/share/mixed");
    await expect.poll(() => titles(f)).toEqual(["首轮", "提问 2（待加载）", "继续"]);
    await f.locator("#toggle").click();
    await expect(f.locator("#load")).toBeVisible();
    await page.locator("#q1").evaluate((el) => {
      el.innerHTML = '<button><img alt="Uploaded image"></button>';
    });
    await expect.poll(() => titles(f)).toEqual(["首轮", "1 张图片", "继续"]);
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录");
    // Offscreen attachments become spacers again. Keep the confirmed label
    // for the same message, but drop it when the host recycles that slot.
    await page.locator("#q1").evaluate((el) => {
      el.innerHTML = "<div data-transcript-spacer></div>";
    });
    await page.waitForTimeout(350);
    await expect.poll(() => titles(f)).toEqual(["首轮", "1 张图片", "继续"]);
    await page.locator("#q1").evaluate((el) => {
      el.dataset.messageId = "new-id";
    });
    await expect.poll(() => titles(f)).toEqual(["首轮", "提问 2（待加载）", "继续"]);
    await page.locator("#q1").evaluate((el) => {
      el.innerHTML = '<button data-file-name="新文件.pdf"></button>';
    });
    await expect.poll(() => titles(f)).toEqual(["首轮", "文件 · 新文件.pdf", "继续"]);
  } finally {
    await context.close();
  }
});
test("a verified list survives a new question appended to the active branch", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const messages = Array.from({ length: 6 }, (_, i) => ({
      role: "user",
      id: `t${i + 1}`,
      content: `问题${i + 1}`,
    }));
    const row = (i) =>
      `<div data-turn-key="t${i}" style="height:520px"><div data-user-message-bubble>问题${i}</div><p>回答</p></div>`;
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main style="height:500px;overflow:auto">${row(5)}${row(6)}</main><script id="active-conversation-transcript" type="application/json">${JSON.stringify({ conversation: { id: "branch", messages } })}</script>`,
      }),
    );
    await page.goto(`${sites[0]}branch`);
    await expect(f.locator(".entry")).toHaveCount(6);
    await page
      .locator("main")
      .evaluate((n, html) => n.insertAdjacentHTML("beforeend", html), row(7));
    const expected = Array.from({ length: 7 }, (_, i) => `问题${i + 1}`);
    await expect.poll(() => titles(f)).toEqual(expected);
    await page.locator("main").evaluate((n, html) => {
      n.innerHTML = html;
    }, row(1) + row(2));
    await expect.poll(() => titles(f)).toEqual(expected);
    await page.locator("main").evaluate((n, html) => {
      n.dataset.branchId = "new";
      n.innerHTML = html;
    }, row(9));
    await expect.poll(() => titles(f)).toEqual(["问题9"]);
  } finally {
    await context.close();
  }
});
test("a conversation-bound message list can index offscreen questions and seek by key", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const payload = (id) =>
      JSON.stringify({
        conversation: {
          id,
          messages: Array.from({ length: 16 }, (_, i) => ({
            id: `t${i + 1}`,
            role: "user",
            content: i === 9 || i === 11 ? "继续" : `提问${i + 1}`,
          })),
        },
      });
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<main style="height:500px;overflow:auto;overflow-anchor:none"><div style="height:16000px"></div></main><script type="application/json" id="active-conversation-transcript">${payload("other")}</script>`,
      }),
    );
    await page.goto(`${sites[0]}embedded`);
    const main = page.locator("main");
    await main.evaluate((m) => {
      const render = () => {
        const first = Math.min(15, Math.floor(m.scrollTop / 1000) + 1);
        m.firstChild.style.boxSizing = "border-box";
        m.firstChild.style.paddingTop = `${(first - 1) * 1000}px`;
        m.firstChild.innerHTML = [first, first + 1]
          .map(
            (i) =>
              `<div data-turn-key="t${i}" style="height:1000px"><div data-user-message-bubble data-message-id="question-${i}">${i === 10 || i === 12 ? "继续" : `提问${i}`}</div><div><p>答复${i}</p></div></div>`,
          )
          .join("");
      };
      m.onscroll = render;
      render();
      m.scrollTop = 15500;
    });
    await expect.poll(() => titles(f)).toContain("提问16");
    expect(await titles(f)).not.toContain("提问10");
    await expect(f.locator(".entry")).toHaveCount(2);
    await page.locator("#active-conversation-transcript").evaluate((n, json) => {
      n.textContent = json;
    }, payload("embedded"));
    await expect(f.locator(".entry")).toHaveCount(16);
    expect(await main.evaluate((m) => m.scrollTop)).toBe(15500);
    await f.locator("#toggle").click();
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录");
    await f.locator(".entry").nth(9).click();
    await expect(main.locator("[data-turn-key=t10] [data-user-message-bubble]")).toBeInViewport();
    await expect(f.locator(".entry").nth(9)).toHaveClass(/active/);
    await expect(f.locator("output")).toHaveText("", { timeout: 2500 });
    await expect(f.locator("#count")).not.toContainText("已完整");
  } finally {
    await context.close();
  }
});
