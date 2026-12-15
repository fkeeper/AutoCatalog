import { expect, test } from "@playwright/test";
import { launch } from "../integration/pages.mjs";

async function openShare(channel) {
  const session = await launch(channel);
  const { page, f } = session;
  try {
    const rows = Array.from({ length: 12 }, (_, n) => ({
      key: `q-${n}`,
      model: { role: "user", id: `q-${n}`, text: "继续" },
    }));
    const html = rows
      .map(
        ({ key }) =>
          `<li id="${key}" data-message-role="user"><div data-transcript-spacer style="height:72px"></div></li><li data-message-role="assistant" style="height:980px"><div data-assistant-markdown-root></div></li>`,
      )
      .join("");
    await session.context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<!doctype html><style>html{overflow-anchor:none}body,ol{margin:0}</style><main><ol data-conversation-transcript>${html}</ol></main><script type="application/json" id="shared-conversation-transcript">${JSON.stringify({ rows })}</script>`,
      }),
    );
    await page.goto("https://chatgpt.com/share/partial");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(f.locator("#count")).toHaveText("12 轮 · 已读取页面提问");
    await f.locator("#toggle").click();
    await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
    return { ...session, prompts: f.locator(".row:not(.child) .entry") };
  } catch (error) {
    await session.context.close();
    throw error;
  }
}

test("after the first anchor the share never pins or pulls back during late layout changes", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts, f } = await openShare(info.project.name);
  try {
    const selected = page.locator("#q-6");
    await prompts.nth(6).click();
    await expect(selected).toBeInViewport();
    await expect(f.locator("output")).toContainText("正在等待", { timeout: 1500 });
    // No active scroll policy may outlive a directory jump. An explicit
    // host scroll is observable, but AutoCatalog must never undo it.
    expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
    const result = await selected.evaluate(async (node) => {
      const earlier = document.querySelector("#q-1+li");
      const changes = [];
      for (let i = 0; i < 8; i++) {
        const before = scrollY;
        if (i === 3) node.innerHTML = '<p data-user-message-copy style="height:1600px">继续</p>';
        earlier.style.height = `${[2100, 6400, 1200][i % 3]}px`;
        await new Promise((resolve) => setTimeout(resolve, 180));
        changes.push(Math.round(scrollY - before));
      }
      return changes;
    });
    expect(result).toEqual(Array(8).fill(0));
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(450);
    await expect(selected).not.toBeInViewport();
    await expect(prompts.nth(6)).toHaveClass(/active/);
    await expect(f.locator("output")).toContainText("再点");
    await expect(f.locator("#count")).toContainText("12 轮");
    await prompts.nth(6).click();
    await expect(selected).toBeInViewport();
    await expect(f.locator("output")).toHaveText("");
    await page.mouse.move(420, 390);
    const before = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, 2120);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(before + 2060);
    await expect(selected).not.toBeInViewport();
  } finally {
    await context.close();
  }
});

test("a share jump does not animate through other turns and only the latest selection survives replacement", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts } = await openShare(info.project.name);
  try {
    const moves = await page.evaluateHandle(() => {
      const positions = new Set();
      document.addEventListener("scroll", () => positions.add(Math.round(scrollY)));
      return positions;
    });
    await prompts.nth(3).click();
    await expect(page.locator("#q-3")).toBeInViewport();
    await page.waitForTimeout(410);
    const stops = await moves.evaluate((s) => s.size);
    process.stdout.write(`initial share scroll positions=${stops}\n`);
    expect(stops).toBeLessThanOrEqual(2);
    await prompts.nth(8).click();
    await expect(page.locator("#q-8")).toBeInViewport();
    const landed = await page.evaluate(() => scrollY);
    await page.evaluate(() => {
      const slot = document.getElementById("q-8");
      const copy = slot.cloneNode(false);
      copy.innerHTML = "<p data-user-message-copy>继续</p>";
      slot.replaceWith(copy);
      document.querySelector("#q-3").innerHTML = "<p data-user-message-copy>继续</p>";
      document.querySelector("#q-5+li").style.height = "9700px";
    });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => scrollY)).toBe(landed);
    await expect(page.locator("#q-8")).not.toBeInViewport();
    await expect(prompts.nth(8)).toHaveClass(/active/);
    await prompts.nth(8).click();
    await page.waitForTimeout(500);
    await expect(page.locator("#q-3")).not.toBeInViewport();
    await expect(page.locator("#q-8")).toBeInViewport();
    await page.mouse.move(450, 300);
    await page.evaluate(() => window.focus());
    await page.keyboard.press("PageDown");
    await expect(page.locator("#q-8")).not.toBeInViewport();
  } finally {
    await context.close();
  }
});

test("a press survives the arrival of answer headings before the mouse is released", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts, f } = await openShare(info.project.name);
  try {
    await prompts.nth(4).hover();
    await page.mouse.down();
    await page.locator("#q-2+li > div").evaluate((n) => {
      n.innerHTML = "<h2>较早的标题</h2>";
    });
    await page.waitForTimeout(400);
    await page.mouse.up();
    await expect(page.locator("#q-4")).toBeInViewport({ timeout: 2000 });
    await expect(f.locator(".child .entry")).toHaveCount(1);
    await expect(prompts.nth(4)).toHaveClass(/active/);
  } finally {
    await context.close();
  }
});

test("the selected item remains available for a second click when earlier sections appear", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts, f } = await openShare(info.project.name);
  try {
    await f.locator("#foldAll").click();
    const selected = prompts.nth(8);
    await selected.click();
    await expect(page.locator("#q-8")).toBeInViewport();
    await expect(selected).toHaveClass(/active/);
    await expect(selected).toBeInViewport();
    const oldY = await page.evaluate(() => scrollY);
    await page.locator("#q-1+li > div").evaluate((n) => {
      n.innerHTML = "<h2>前面新显示的小节</h2>".repeat(28);
      n.parentElement.style.height = "5000px";
    });
    await expect(f.locator(".child .entry")).toHaveCount(28);
    await expect(page.locator("#q-8")).not.toBeInViewport();
    await expect(selected).toBeInViewport({ timeout: 1700 });
    expect(await page.evaluate(() => scrollY)).toBe(oldY);
    await selected.click();
    await expect(page.locator("#q-8")).toBeInViewport();
    // Scroll the panel away deliberately. New headings must not pull it back.
    await f.locator("nav").evaluate((n) => {
      n.scrollTop = 0;
    });
    await page
      .locator("#q-1+li > div")
      .evaluate((n) => n.insertAdjacentHTML("beforeend", "<h2>另一个小节</h2>"));
    await expect(f.locator(".child .entry")).toHaveCount(29);
    await expect(selected).not.toBeInViewport();
    expect(await f.locator("nav").evaluate((n) => n.scrollTop)).toBe(0);
  } finally {
    await context.close();
  }
});

test("a delayed placeholder stays highlighted without undoing a late host scroll", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts, f } = await openShare(info.project.name);
  try {
    const q = page.locator("#q-5");
    await prompts.nth(5).click();
    await expect(q).toBeInViewport();
    await page.waitForTimeout(5400);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(250);
    await expect(q).not.toBeInViewport();
    await q.evaluate((n) => {
      n.innerHTML = "<div data-user-message-copy>继续</div>";
    });
    await expect(f.locator("output")).toContainText("再点");
    await expect(q).not.toBeInViewport();
    await expect(prompts.nth(5)).toHaveClass(/active/);
    await prompts.nth(5).click();
    await expect(f.locator("output")).toHaveText("");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType), {
        timeout: 7000,
      })
      .toBe("none");
    await expect(q).toBeInViewport();
    await expect.poll(() => page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
  } finally {
    await context.close();
  }
});

test("a ready question requires a second click when the host owns the scroll policy", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts, f } = await openShare(info.project.name);
  try {
    const policy = await page.evaluate(() => {
      document.documentElement.style.scrollSnapType = "y proximity";
      return document.documentElement.style.scrollSnapType;
    });
    expect(policy).toBeTruthy();
    const target = page.locator("#q-4");
    await prompts.nth(4).click();
    await expect(target).toBeInViewport();
    await expect(f.locator("output")).toContainText("正在等待");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await target.evaluate((el) => {
      el.innerHTML = "<div data-user-message-copy>继续</div>";
    });
    await expect(f.locator("output")).toContainText("再点");
    await page.waitForTimeout(450);
    await expect(target).not.toBeInViewport();
    await prompts.nth(4).click();
    await expect(target).toBeInViewport({ timeout: 1800 });
    await expect(f.locator("output")).toHaveText("");
    expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.style.scrollSnapType)).toBe(policy);
  } finally {
    await context.close();
  }
});

test("a share answer or section moves only on the next click after an earlier reply resizes", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, prompts, f } = await openShare(info.project.name);
  try {
    await page.locator("#q-6").evaluate((n) => {
      n.innerHTML = "<div data-user-message-copy>继续</div>";
      n.nextElementSibling.firstChild.innerHTML =
        '<p style="height:420px">回答正文</p><h2>回答小节</h2>';
    });
    await expect(f.locator(".child .entry")).toHaveCount(1);
    await f.locator(".fold").nth(6).click();
    await expect(prompts).toHaveCount(12);
    for (const [entry, selector, height] of [
      [".child .entry", "#q-6+li h2", 14600],
      [".answer-link", "#q-6+li > div", 2990],
    ]) {
      await f.locator(entry).click();
      const item = page.locator(selector);
      const diff = () =>
        item.evaluate((n) => Math.abs(n.getBoundingClientRect().top - innerHeight * 0.32));
      await expect.poll(diff).toBeLessThan(5);
      const before = await page.evaluate(() => scrollY);
      await page.locator("#q-1+li").evaluate((el, px) => {
        el.style.height = `${px}px`;
      }, height);
      await page.waitForTimeout(550);
      // Chromium clamps the old offset when the shortened document no
      // longer reaches it. Any further movement would be a correction.
      const limit = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
      expect(limit < before).toBe(entry === ".answer-link");
      expect(await page.evaluate(() => scrollY)).toBe(Math.min(before, limit));
      await expect(item).not.toBeInViewport();
      await f.locator(entry).click();
      await expect.poll(diff, { timeout: 1600 }).toBeLessThan(5);
    }
  } finally {
    await context.close();
  }
});
