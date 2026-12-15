import { resolve } from "node:path";
import { chromium, expect, test } from "@playwright/test";

test("ChatGPT transcript skips role labels and keeps the question across spacer replacement", async ({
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
        body: `<main><ol data-conversation-transcript>
 <li data-message-role="user"><h4>提问者</h4><p data-user-message-copy>第一问</p></li>
 <li data-message-role="assistant"><h4>回答者</h4><section data-assistant-reasoning-summary><h2>思考过程</h2></section><div data-assistant-markdown-root><h2>步骤</h2></div></li>
 <li data-message-role="user"><div data-transcript-spacer style="height:100px"></div></li>
 <li data-message-role="assistant"><h4>回答者</h4><div data-assistant-markdown-root></div></li>
 </ol></main>`,
      }),
    );
    await page.goto("https://chatgpt.com/share/test");
    const f = page.frameLocator('iframe[title="AutoCatalog"]');
    const entries = f.locator(".entry");
    await f.locator("#toggle").click();
    await expect(entries).toHaveCount(3);
    await expect(entries.first()).toHaveAttribute("title", "第一问");
    await expect(entries.nth(1)).toHaveText("步骤");
    await expect(entries.last()).toContainText("待加载");
    const user = page.locator('[data-message-role="user"]').last();
    await entries.last().click();
    await page.waitForTimeout(450);
    await user.evaluate((el) => {
      el.innerHTML = "<p data-user-message-copy>第二问</p>";
    });
    await expect(entries.last()).toHaveAttribute("title", "第二问");
    await expect(entries.last()).toHaveClass(/active/);
    await page
      .locator("[data-assistant-markdown-root]")
      .last()
      .evaluate((n) => {
        n.innerHTML = "<h3>补充</h3>";
      });
    await expect(entries.last()).toHaveText("补充");
    await user.evaluate((el) => {
      el.innerHTML = "<div data-transcript-spacer></div>";
    });
    await page.waitForTimeout(350);
    await expect(entries.nth(2)).toHaveAttribute("title", "第二问");
    await expect(f.locator("#count")).toContainText("未确认完整");
    // A placeholder counts as a landing. Let late rendering move the
    // question, keep the same entry selected, then measure it on demand.
    await page.evaluate(() => {
      const messages = document.querySelectorAll("li");
      document.documentElement.style.overflowAnchor = "none";
      messages[1].style.height = "2400px";
      messages[3].style.height = "2000px";
      window.addEventListener(
        "scroll",
        () => {
          messages[1].style.height = "3800px";
          messages[2].innerHTML = "<p data-user-message-copy>第二问</p>";
        },
        { once: true },
      );
    });
    await entries.nth(2).click();
    await expect(f.locator("output")).toContainText("再点");
    await expect(user).not.toBeInViewport();
    await expect(entries.nth(2)).toHaveClass(/active/);
    await entries.nth(2).click();
    await expect(user).toBeInViewport();
    await expect(entries.nth(2)).toHaveClass(/active/);
    await page.mouse.move(600, 350);
    await page.mouse.wheel(0, -1800);
    await page.waitForTimeout(1300);
    await expect(user).not.toBeInViewport();
    await page.evaluate(() => {
      const list = document.querySelector("ol");
      list.insertAdjacentHTML(
        "beforeend",
        '<li data-message-role="user"><div data-transcript-spacer style="height:90px"></div></li><li data-message-role="assistant" style="height:1100px"></li>',
      );
      const lazy = list.children[4];
      const observe = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
          lazy.innerHTML = "<p data-user-message-copy>第三问</p>";
          observe.disconnect();
        }
      });
      observe.observe(lazy);
    });
    await expect(entries.last()).toContainText("待加载");
    const before = await page.evaluate(() => scrollY);
    await f.locator("#load").click();
    await expect(entries.last()).toHaveAttribute("title", "第三问");
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录");
    expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(3);
    await expect(f.locator("#count")).toContainText("未确认完整");
  } finally {
    await context.close();
  }
});
