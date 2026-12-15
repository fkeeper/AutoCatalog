import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("a 300-turn embedded share indexes 900 entries without scrolling or additional requests", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await launch(info.project.name);
  test.setTimeout(45000);
  try {
    const requested = [];
    await context.route(/^https?:/, (r) => {
      if (r.request().resourceType() !== "document") {
        requested.push(r.request().resourceType());
        return r.abort();
      }
      return r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main><ol data-conversation-transcript></ol></main><script type="application/json" id="shared-conversation-transcript"></script>',
      });
    });
    await page.goto("https://chatgpt.com/share/scale");
    for (const count of [100, 300]) {
      const times = [];
      for (let i = 0; i < 3; i++) {
        const tag = `${count}-${i}-`;
        const started = await page.evaluate(
          ({ count, tag }) => {
            const rows = [];
            const html = [];
            for (let n = 1; n <= count; n++) {
              rows.push({ key: `q${n}`, model: { role: "user", id: `q${n}`, text: tag + n } });
              rows.push({ key: `a${n}`, model: { role: "assistant", id: `a${n}` } });
              html.push(
                `<li data-message-role="user" id="q${n}"><div data-transcript-spacer style="height:64px"></div></li><li data-message-role="assistant" id="a${n}"><div data-assistant-markdown-root><h2>步骤${n}</h2><p>答复${n}</p><h3>说明${n}</h3></div></li>`,
              );
            }
            document.querySelector("ol").innerHTML = html.join("");
            document.querySelector("#shared-conversation-transcript").textContent = JSON.stringify({
              rows,
            });
            return Date.now();
          },
          { count, tag },
        );
        const expected = Array.from({ length: count }, (_, k) => [
          `${tag}${k + 1}`,
          `步骤${k + 1}`,
          `说明${k + 1}`,
        ]).flat();
        await expect(f.locator(".entry").first()).toHaveAttribute("title", `${tag}1`);
        await expect(f.locator(".entry")).toHaveCount(3 * count);
        const elapsed = Date.now() - started;
        expect(await titles(f)).toEqual(expected);
        expect(await page.evaluate(() => scrollY)).toBe(0);
        expect(elapsed).toBeLessThan(count === 100 ? 2000 : 5000);
        times.push(elapsed);
      }
      process.stdout.write(`embedded ${count} turns ms=${times.join(",")}\n`);
    }
    expect(requested).toHaveLength(0);
  } finally {
    await context.close();
  }
});

test("a 300-turn windowed page scans once and only repairs the new leading batch", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  test.setTimeout(95000);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main style="height:600px;overflow:auto;overflow-anchor:none"><div id="pad"></div><div id="rows"></div><div id="tail"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}long-scale`);
    const main = page.locator("main");
    await main.evaluate((m) => {
      let first = 5,
        heads = 0,
        repeated = 0;
      const size = 4000;
      const render = () => {
        if (!m.scrollTop && ++heads === 2) first = 1;
        const n = Math.min(299, first + Math.floor(m.scrollTop / size));
        if (first === 1 && n > 5 && n < 298) repeated++;
        m.dataset.repeated = String(repeated);
        document.getElementById("pad").style.height = `${(n - first) * size}px`;
        document.getElementById("tail").style.height = `${(299 - n) * size}px`;
        document.getElementById("rows").innerHTML = [n, n + 1]
          .map(
            (i) =>
              `<div data-turn-key="k${i}" style="height:${size}px"><div data-user-message-bubble>${i % 10 === 0 ? "继续" : `问题${i}`}</div><div><h2>小节${i}</h2><p>答复${i}</p></div></div>`,
          )
          .join("");
      };
      render();
      heads = 0;
      m.onscroll = render;
      m.scrollTop = m.scrollHeight;
    });
    await expect.poll(() => titles(f)).toContain("小节300");
    await f.locator("#toggle").click();
    await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
    const start = Date.now();
    await f.locator("#load").click();
    await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", { timeout: 75000 });
    const elapsed = Date.now() - start;
    process.stdout.write(`windowed 300 turns ms=${elapsed}\n`);
    await expect(f.locator("#count")).toHaveText("300 轮 · 已扫描全页");
    expect(await main.getAttribute("data-repeated")).toBe("0");
    const entries = Array.from({ length: 300 }, (_, i) => [
      (i + 1) % 10 === 0 ? "继续" : `问题${i + 1}`,
      `小节${i + 1}`,
    ]).flat();
    expect(await titles(f)).toEqual(entries);
    for (const n of [1, 150, 300]) {
      const entry = f.locator(".row:not(.child) .entry").nth(n - 1);
      await entry.click();
      await expect(main.locator(`[data-turn-key=k${n}] [data-user-message-bubble]`)).toBeInViewport(
        { timeout: 6500 },
      );
      await expect(entry).toHaveClass(/active/);
    }
  } finally {
    await context.close();
  }
});
