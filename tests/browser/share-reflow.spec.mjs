import { expect, test } from "@playwright/test";
import { launch } from "../integration/pages.mjs";

test("a share click keeps the selected ID without moving the reader until a second click", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    const rows = Array.from({ length: 4 }, (_, i) => ({
      key: `q${i}`,
      model: { role: "user", id: `q${i}`, text: "继续" },
    }));
    const html = rows
      .map(
        ({ key }) =>
          `<li data-message-role="user" id="${key}"><div data-transcript-spacer style="height:55px"></div></li><li data-message-role="assistant" style="height:1600px"><div data-assistant-markdown-root></div></li>`,
      )
      .join("");
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<style>html{overflow-anchor:none}</style><main><ol data-conversation-transcript>${html}</ol></main><script type="application/json" id="shared-conversation-transcript">${JSON.stringify({ rows })}</script>`,
      }),
    );
    await page.goto("https://chatgpt.com/share/reflow");
    await expect(f.locator("#count")).toContainText("已读取页面提问");
    await f.locator("#toggle").click();
    const q = page.locator("#q2");
    const entry = f.locator(".row:not(.child) .entry").nth(2);
    await entry.click();
    await expect(q).toBeInViewport();
    await page.waitForTimeout(3600);
    // A slow earlier answer grows well after the navigation animation ends.
    const top = () => q.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const offset = await top();
    const initialScroll = await page.evaluate(() => scrollY);
    await page.locator("#q0 + li").evaluate((el) => {
      el.style.height = "22500px";
    });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => scrollY)).toBe(initialScroll);
    await expect(q).not.toBeInViewport();
    // Hydration can replace the row. The duplicate text must not pick q1.
    await q.evaluate((el) => {
      const copy = el.cloneNode(false);
      copy.innerHTML = "<p data-user-message-copy>继续</p>";
      el.replaceWith(copy);
      document.querySelector("#q1 + li").style.height = "9500px";
    });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => scrollY)).toBe(initialScroll);
    await expect(entry).toHaveClass(/active/);
    await entry.click();
    await expect.poll(async () => Math.abs((await top()) - offset)).toBeLessThan(5);
    await expect(entry).toHaveClass(/active/);
    await page.mouse.move(450, 350);
    await page.mouse.wheel(0, 1800);
    await page.waitForTimeout(600);
    await expect(q).not.toBeInViewport();
    const next = page.locator("#q3");
    await expect(next).toBeInViewport();
    const manualOffset = await next.evaluate((node) => node.getBoundingClientRect().top);
    await page.locator("#q0 + li").evaluate((el) => {
      el.style.height = "22300px";
    });
    await page.waitForTimeout(400);
    await expect(q).not.toBeInViewport();
    await expect
      .poll(async () =>
        Math.abs((await next.evaluate((node) => node.getBoundingClientRect().top)) - manualOffset),
      )
      .toBeLessThan(5);
  } finally {
    await context.close();
  }
});
