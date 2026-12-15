import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

// Recycle all message nodes as the reading window changes. Deliberately omit
// data-start-turn and totals. A jump to the top can't see the middle windows.
for (const mode of ["message IDs", "recreated bubbles", "recycled nodes"])
  test(`ChatGPT virtual transcript with ${mode} retains titles, restores position and remounts jumps`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(55000);
    const { context, page, f } = await launch(info.project.name);
    try {
      await context.route(/^https?:/, (r) =>
        r.fulfill({
          contentType: "text/html;charset=utf-8",
          body: `
    <style>main{height:540px;overflow:auto;overflow-anchor:none}section{height:480px}h2{margin:0}</style>
    <main><div id="before"></div><div id="rows"></div><div id="after"></div></main>`,
        }),
      );
      await page.goto(`${sites[0]}windowed`);
      await page.locator("main").evaluate((main, mode) => {
        const total = 14;
        const render = () => {
          const start = Math.min(total - 3, Math.max(0, Math.floor(main.scrollTop / 480) - 1));
          if (main.dataset.start === String(start)) return;
          main.dataset.start = String(start);
          document.getElementById("before").style.height = `${start * 480}px`;
          document.getElementById("after").style.height = `${(total - start - 3) * 480}px`;
          const html = [];
          for (let n = start + 1; n <= start + 3; n++) {
            const id = mode === "message IDs" ? `data-message-id="q${n}"` : "";
            html.push(`<section><div data-user-message-bubble ${id}>${n === 7 ? "问题3" : `问题${n}`}</div>
            <div class="markdown"><h2>小节${n}</h2><p>回答${n}</p></div></section>`);
          }
          const rows = document.getElementById("rows");
          if (mode === "recycled nodes" && rows.children.length) {
            for (const [i, section] of [...rows.children].entries()) {
              const n = i + start + 1;
              section.querySelector("[data-user-message-bubble]").textContent =
                n === 7 ? "问题3" : `问题${n}`;
              section.querySelector("h2").textContent = `小节${n}`;
              section.querySelector("p").textContent = `回答${n}`;
            }
          } else rows.innerHTML = html.join("");
        };
        main.onscroll = render;
        render();
        main.scrollTop = 6000;
        // Seed the initial window synchronously. Otherwise the extension
        // can index rows 1–3 before the asynchronous scroll event.
        render();
      }, mode);
      const main = page.locator("main");
      const scroll = (top) =>
        main.evaluate((n, t) => {
          n.scrollTop = t;
        }, top);
      await expect(f.locator(".tick")).toHaveCount(3);
      await expect.poll(() => titles(f)).toContain("问题14");
      await f.locator("#toggle").click();
      await scroll(4500);
      await expect.poll(() => titles(f)).toContain("问题9");
      await expect(f.locator(".entry")).toHaveCount(12);
      await scroll(6000);
      await expect(page.getByText("问题14", { exact: true })).toBeAttached();
      await expect.poll(() => titles(f)).toContain("问题9");
      await f.locator("#load").click();
      await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
      await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", {
        timeout: 18000,
      });
      await expect.poll(() => main.evaluate((n) => n.scrollTop)).toBe(6000);
      const expected = Array.from({ length: 14 }, (_, i) => [
        i === 6 ? "问题3" : `问题${i + 1}`,
        `小节${i + 1}`,
      ]).flat();
      await expect.poll(() => titles(f)).toEqual(expected);
      await expect(f.locator("#count")).toContainText("已扫描全页");
      await expect(f.locator("output")).toContainText("14 条回答摘录");
      await f.locator(".fold").nth(6).click();
      await f.locator(".entry").nth(13).click();
      await expect(page.getByRole("heading", { name: "小节7", exact: true })).toBeInViewport();
      await expect.poll(() => titles(f)).toEqual(expected);
      await f.locator(".fold").nth(6).click();
      await f.locator(".fold").first().click();
      await expect(f.locator(".answer-detail button")).toHaveAccessibleName("重新定位");
      await expect(f.locator(".answer-detail")).toContainText("回答1");
      await expect(f.locator(".answer-detail")).not.toContainText("回答7");
      await f.locator(".answer-detail button").click();
      await expect(page.getByText("问题1", { exact: true })).toBeInViewport();
      await expect(f.locator(".answer-detail")).toContainText("回答1");
      await f.locator("#load").click();
      await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
      await f.locator("#load").click();
      await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录");
      await expect(f.locator("#count")).not.toContainText("已扫描全页");
      await page.evaluate(() => {
        history.pushState({}, "", "/c/next");
        document.querySelector("main").innerHTML = "<div data-user-message-bubble>新话题</div>";
      });
      await expect.poll(() => titles(f)).toEqual(["新话题"]);
    } finally {
      await context.close();
    }
  });
