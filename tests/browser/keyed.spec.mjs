import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("keyed ChatGPT rows pair plain responses, retain real repeats and seek after reflow", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(45000);
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<style>main{height:500px;overflow:auto;overflow-anchor:none}h2{margin:0}</style><main><div id="before"></div><div id="rows"></div><div id="after"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}keyed`);
    const main = page.locator("main");
    await main.evaluate((m) => {
      const total = 12;
      const render = () => {
        const size = Number(m.dataset.size) || 460;
        const start = Math.min(total - 3, Math.max(0, Math.floor(m.scrollTop / size) - 1));
        if (m.dataset.window === `${start}-${size}`) return;
        m.dataset.window = `${start}-${size}`;
        document.getElementById("before").style.height = `${start * size}px`;
        document.getElementById("after").style.height = `${(total - start - 3) * size}px`;
        document.getElementById("rows").innerHTML = [1, 2, 3]
          .map((i) => {
            const n = start + i;
            const q =
              n === 2
                ? '<button><img alt="Uploaded image"></button>'
                : '<div data-user-message-bubble><div class="whitespace-pre-wrap">继续</div></div>';
            return `<div data-turn-key="k${n}" style="height:${size}px"><div><div>${q}<button>复制</button></div><span>编辑</span></div>
          <div><div data-thinking><h2>略</h2>隐藏</div><div><h2>小节${n}</h2><p>第${n}条答复</p></div><button>反馈</button></div></div>`;
          })
          .join("");
      };
      m.onscroll = render;
      render();
      m.scrollTop = 5000;
    });
    await expect(f.locator(".tick")).toHaveCount(3);
    await f.locator("#toggle").click();
    await expect.poll(() => titles(f)).toContain("小节11");
    const expected = Array.from({ length: 12 }, (_, i) => [
      i === 1 ? "1 张图片" : "继续",
      `小节${i + 1}`,
    ]).flat();
    for (const size of [460, 630]) {
      await main.evaluate((m, s) => {
        m.dataset.size = s;
        m.dispatchEvent(new Event("scroll"));
      }, size);
      await f.locator("#load").click();
      await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
      await expect(f.locator("#count")).toHaveText("12 轮 · 已扫描全页", { timeout: 15000 });
      await expect(f.locator("output")).toContainText("12 条回答摘录");
      await expect.poll(() => titles(f)).toEqual(expected);
    }
    const fold = f.locator(".fold").nth(4);
    if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
    await fold.click();
    await expect(f.locator(".answer-detail")).toContainText("第5条答复");
    await expect(f.locator(".answer-detail")).not.toContainText(/复制|编辑|隐藏|反馈/);
    await main.evaluate((m) => {
      m.dataset.size = "1300";
      m.dispatchEvent(new Event("scroll"));
    });
    // A direct scrollTop assignment races the scan's layout correction.
    // Move as a reader would before testing a jump from the last window.
    await page.mouse.move(500, 250);
    await page.mouse.wheel(0, 16000);
    await expect(page.locator("[data-turn-key=k12]")).toBeVisible();
    await f.locator(".row:not(.child) .entry").nth(4).click();
    await expect(page.locator("[data-turn-key=k5] [data-user-message-bubble]")).toBeInViewport({
      timeout: 7500,
    });
    await expect(f.locator("output")).not.toContainText(/目标已变化|未重新显示/);
    await expect.poll(() => titles(f)).toEqual(expected);
  } finally {
    await context.close();
  }
});

test("key on prompt side, no headings, and no cross-turn answer leakage", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
      <main><div><div data-turn-key="a"><div data-user-message-bubble>重复</div></div><div><p>第一条</p></div></div>
      <div data-turn-key="b"><div data-user-message-bubble>重复</div><button>复制</button></div>
      <div data-turn-key="c"><div data-user-message-bubble>重复</div><div><p>第三条</p></div></div>
      <div data-turn-key="d"><button data-file-name="案例.pdf"></button><div><p>附件答复</p></div></div></main>`,
      }),
    );
    await page.goto(`${sites[0]}siblings`);
    await expect(f.locator(".tick")).toHaveCount(4);
    expect((await titles(f))[3]).toContain("案例.pdf");
    await f.locator("#toggle").click();
    for (const [i, answer] of ["第一条", "暂未显示回答", "第三条", "附件答复"].entries()) {
      await f.locator(".fold").nth(i).click();
      await expect(f.locator(".answer-detail").nth(i)).toContainText(answer);
    }
  } finally {
    await context.close();
  }
});
