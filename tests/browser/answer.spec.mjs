import { expect, test } from "@playwright/test";
import { launch, sites } from "../integration/pages.mjs";

test("opening an unheaded turn shows an excerpt and a working answer link", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
    <main><div data-user-message-bubble style="height:1200px">第一问</div>
    <div class="markdown"><pre>代码</pre><div data-thinking>思考</div><p>简短回复</p></div>
    <div data-user-message-bubble style="height:1200px">第二问</div></main>`,
      }),
    );
    await page.goto(`${sites[0]}plain`);
    await f.locator("#toggle").click();
    const toggle = f.locator(".fold").first(),
      detail = f.locator(".answer-detail");
    await toggle.click();
    await expect(detail).toContainText("简短回复");
    await expect(detail).not.toContainText(/代码|思考/);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.locator(".markdown p").evaluate((n) => {
      n.textContent = "新的回复";
    });
    await expect(detail).toContainText("新的回复");
    await detail.getByRole("button", { name: "查看回答" }).click();
    await expect(page.locator(".markdown p")).toBeInViewport();
    await toggle.click();
    await expect(detail).toHaveCount(0);
    await f.locator(".fold").last().click();
    await expect(detail).toContainText("暂未显示回答");
  } finally {
    await context.close();
  }
});
