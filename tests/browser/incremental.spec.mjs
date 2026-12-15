import { appendFile, cp, readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

// Only this test copy gets a clock jump, triggered by a synthetic transcript.
// The installed extension and the production time limits are unchanged.
async function timedFixture(info) {
  const path = info.outputPath("clock");
  await cp("dist/extension", path, { recursive: true });
  const script = `${path}/content.js`;
  const code = await readFile(script, "utf8");
  await writeFile(
    script,
    `{
    const now = Date.now;
    Date.now = () => now() + Number(document.documentElement.dataset.elapsed || 0);
  }\n`,
  );
  await appendFile(script, code);
  return path;
}

for (const timeout of [0, 2, 1, 16]) {
  test(`late prefix joins the existing scan without a second trip to the tail, timeout=${timeout}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(50000);
    const { context, page, f } = await launch(
      info.project.name,
      timeout ? await timedFixture(info) : undefined,
    );
    try {
      await context.route(/^https?:/, (r) =>
        r.fulfill({
          contentType: "text/html;charset=utf-8",
          body: '<main style="height:500px;overflow:auto;overflow-anchor:none"><div id="pad"></div><div id="rows"></div><div id="tail"></div></main>',
        }),
      );
      await page.goto(`${sites[0]}late`);
      const main = page.locator("main");
      await main.evaluate((m, timeout) => {
        let first = timeout === 16 ? 1 : 5,
          heads = 0;
        let size = 1500;
        const trips = [];
        const render = () => {
          const n = Math.min(27, first + Math.floor(m.scrollTop / size));
          if (first === 1) {
            trips.push(n);
            m.dataset.trips = JSON.stringify(trips);
            if (n === timeout) document.documentElement.dataset.elapsed = "200000";
          }
          document.getElementById("pad").style.height = `${(n - first) * size}px`;
          document.getElementById("tail").style.height = `${(27 - n) * size}px`;
          document.getElementById("rows").innerHTML = [n, n + 1]
            .map(
              (i) =>
                `<div data-turn-key="k${i}" style="height:${size}px"><div data-user-message-bubble>第${i}轮</div><div><p>答复${i}</p></div></div>`,
            )
            .join("");
        };
        m.onscroll = () => {
          if (first === 5 && m.scrollTop === 0 && ++heads === 2)
            setTimeout(() => {
              first = 1;
              render();
            }, 350);
          render();
        };
        m.addEventListener("grow", () => {
          trips.length = 0;
          size *= 2;
          render();
        });
        render();
        m.scrollTop = m.scrollHeight;
      }, timeout);
      await expect.poll(() => titles(f)).toContain("第28轮");
      await f.locator("#toggle").click();
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "344px");
      const load = async (resume = false) => {
        await f.locator("#load").click({ modifiers: resume ? ["Shift"] : [] });
        await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
        await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录", {
          timeout: 30000,
        });
      };
      const start = Date.now();
      await load();
      if (timeout) {
        await expect(f.locator("output")).toContainText("超时");
        await expect(f.locator("#count")).not.toContainText("已扫描全页");
        await expect.poll(async () => (await titles(f)).slice(0, 2)).toEqual(["第1轮", "第2轮"]);
        await page.waitForTimeout(650);
        expect((await titles(f))[0]).toBe("第1轮");
        if (timeout === 16) await main.evaluate((m) => m.dispatchEvent(new Event("grow")));
        await load(true);
      }
      await expect(f.locator("#count")).toHaveText("28 轮 · 已扫描全页");
      await expect
        .poll(() => titles(f))
        .toEqual(Array.from({ length: 28 }, (_, i) => `第${i + 1}轮`));
      const visits = await main.evaluate((m) => JSON.parse(m.dataset.trips));
      const redundant = visits.filter((n) =>
        timeout === 16 ? n > 1 && n < 15 : n > 5 && n < 26,
      ).length;
      process.stdout.write(
        `timeout=${timeout} elapsed=${Date.now() - start} redundant=${redundant}\n`,
      );
      if (timeout === 16) expect(redundant).toBeLessThan(5);
      else expect(redundant).toBe(0);
    } finally {
      await context.close();
    }
  });
}
