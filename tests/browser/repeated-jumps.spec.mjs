import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, openPanel, sites } from "../integration/pages.mjs";

// Opt in to verifying the same unpacked files that existing users reload.
const extension =
  process.env.AUTOCATALOG_TEST_PACKAGE === "1"
    ? resolve("artifacts/AutoCatalog-0.1.0/extension")
    : undefined;

// Only two turns exist at once. The site keeps their actual answer content
// on screen even when the keyed element covers just the short question.
async function scannedChat(channel, structure) {
  const session = await launch(channel, extension);
  const { context, page, f } = session;
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<!doctype html><style>body,h2,p{margin:0}main{height:600px;overflow:auto;overflow-anchor:none}</style><main><div id="before"></div><div id="rows"></div><div id="tail"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}repeated`);
    const main = page.locator("main");
    await main.evaluate((m, variant) => {
      const [mode, neighbour, media] = variant.split("-");
      const previous = neighbour === "previous";
      const sizes = Array.from({ length: 14 }, (_, i) =>
        mode === "message" || mode === "bare" ? 840 : [1600, 3400, 5300, 2500][i % 4],
      );
      const sum = (n) => sizes.slice(0, n).reduce((a, b) => a + b, 0);
      const host = document.querySelector("#rows");
      let prior = "";
      const render = () => {
        const first = Math.min(
          sizes.length - 2,
          Math.max(0, sizes.findIndex((_, i) => sum(i + 1) > m.scrollTop) - Number(previous)),
        );
        const signature = JSON.stringify([first, sizes]);
        if (signature === prior) return;
        prior = signature;
        document.querySelector("#before").style.height = `${sum(first)}px`;
        document.querySelector("#tail").style.height = `${sum(sizes.length) - sum(first + 2)}px`;
        host.innerHTML = [first, first + 1]
          .map((i) => {
            const n = i + 1;
            const text = [2, 5, 9, 11, 14].includes(n) ? "继续" : `提问${n}`;
            const key = `data-turn-key="t${n}"`;
            const bodyKey = mode === "row" ? key : "";
            const promptKey =
              mode === "prompt"
                ? key
                : mode === "unit"
                  ? `data-content-search-unit-key="u${n}"`
                  : "";
            const messageId = mode === "message" ? `data-message-id="q${n}"` : "";
            return `<section data-probe="${n}" ${bodyKey} style="height:${sizes[i]}px">
            <div ${promptKey} style="height:40px"><div data-user-message-bubble ${messageId}>${text}</div></div>
            <div class="markdown" style="height:${media ? 72 : sizes[i] - 40}px"><h2>小节${n}</h2><p>答复${n}</p></div>
            ${media ? `<div role="img" style="height:${sizes[i] - 112}px"></div>` : ""}
          </section>`;
          })
          .join("");
      };
      m.addEventListener("resize-past", ({ detail }) => {
        sizes[0] = detail;
        render();
      });
      m.addEventListener("scroll", render);
      render();
      m.scrollTop = m.scrollHeight;
      render();
    }, structure);
    const entries = f.locator(".row:not(.child) .entry");
    await expect(entries.last()).toHaveAttribute("title", "继续");
    await openPanel(f);
    await f.locator("#load").click();
    await expect(f.locator("#load")).toHaveAccessibleName("取消加载");
    await expect(f.locator("#count")).toHaveText("14 轮 · 已扫描全页", { timeout: 26000 });
    await expect(f.locator("#load")).toHaveAccessibleName("刷新并加载完整目录");
    const expected = Array.from({ length: 14 }, (_, i) => `小节${i + 1}`);
    await expect(f.locator(".child .entry")).toHaveText(expected);
    const resize = (height) =>
      main.evaluate(
        (m, detail) => m.dispatchEvent(new CustomEvent("resize-past", { detail })),
        height,
      );
    async function choose(n) {
      const entry = entries.nth(n - 1);
      const prompt = main.locator(`[data-probe="${n}"] [data-user-message-bubble]`);
      await entry.click();
      await expect(prompt, `expected the actual turn ${n} in ${structure}`).toBeInViewport({
        timeout: 6000,
      });
      await expect(entry).toHaveClass(/active/);
      await expect(f.locator("output")).toHaveText("");
      await page.waitForTimeout(320);
      await expect(prompt).toBeInViewport();
      await expect(entry).toHaveClass(/active/);
      await expect(f.locator(".entry.active")).toHaveCount(1);
      await expect(f.locator(".child .entry")).toHaveText(expected);
    }
    return { ...session, entries, choose, resize, main };
  } catch (error) {
    await context.close();
    throw error;
  }
}

for (const bubbleLayout of ["block", "contents"]) {
  test(`a layout-free turn wrapper allows a jump back up after the first hit (${bubbleLayout})`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { context, page, f } = await launch(info.project.name, extension);
    try {
      const html = Array.from(
        { length: 8 },
        (_, i) => `
        <section data-turn-key="wrap${i}" style="display:contents">
          <div style="height:900px">
            <div data-user-message-bubble style="display:${bubbleLayout}"><span data-probe="${i}">${i % 2 ? "继续" : `提问${i + 1}`}</span></div>
            <div class="markdown"><h2>小节${i + 1}</h2><p>答复${i + 1}</p></div>
          </div>
        </section>`,
      ).join("");
      await context.route(/^https?:/, (r) =>
        r.fulfill({
          contentType: "text/html;charset=utf-8",
          body: `<style>body{margin:0}main{height:500px;overflow:auto;overflow-anchor:none}</style><main>${html}</main>`,
        }),
      );
      await page.goto(`${sites[0]}contents`);
      await openPanel(f);
      await f.locator("#load").click();
      await expect(f.locator("#count")).toHaveText("8 轮 · 已扫描全页", { timeout: 8500 });
      const entries = f.locator(".row:not(.child) .entry");
      for (const n of [7, 2, 6, 3, 8, 1]) {
        const choice = entries.nth(n - 1);
        await choice.click();
        await expect(
          page.locator(`[data-probe="${n - 1}"]`),
          `actual rendered text for turn ${n}`,
        ).toBeInViewport({ timeout: 1300 });
        await expect(choice).toHaveAttribute("aria-current", "location");
        await expect(f.locator("output")).toBeEmpty();
      }
    } finally {
      await context.close();
    }
  });
}

for (const structure of [
  "prompt",
  "unit",
  "message",
  "row",
  "unit-previous",
  "unit-previous-media",
  "message-previous",
  "bare",
]) {
  test(`after a full scan, repeated jumps survive large late changes (${structure})`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(65000);
    const { context, choose, resize } = await scannedChat(info.project.name, structure);
    try {
      await choose(5);
      await resize(structure.startsWith("message") || structure === "bare" ? 3700 : 19250);
      await choose(12);
      await choose(2);
      await choose(14);
      await resize(180);
      await choose(5);
      await choose(10);
      await choose(9);
    } finally {
      await context.close();
    }
  });
}

test("an earlier answer changing a few pixels per frame cannot keep the search in the wrong window", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(47000);
  const { context, choose, main, resize, entries, f, page } = await scannedChat(
    info.project.name,
    "row",
  );
  try {
    await choose(5);
    await resize(19250);
    await main.evaluate((m) => {
      let size = 19250;
      const timer = setInterval(() => {
        if (!m.isConnected || size >= 20600) {
          clearInterval(timer);
          return;
        }
        size += 7;
        m.dispatchEvent(new CustomEvent("resize-past", { detail: size }));
      }, 45);
    });
    const choice = entries.nth(11);
    await choice.click();
    await expect(main.locator('[data-probe="12"] [data-user-message-bubble]')).toBeInViewport({
      timeout: 4650,
    });
    await expect(f.locator("output")).toBeEmpty();
    const y = await main.evaluate((m) => m.scrollTop);
    await page.waitForTimeout(600);
    expect(await main.evaluate((m) => m.scrollTop)).toBe(y);
    await expect(choice).toHaveClass(/active/);
  } finally {
    await context.close();
  }
});

test("after scanning, a burst of new choices supersedes the earlier searches", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, choose, resize, entries, f, page, main } = await scannedChat(
    info.project.name,
    "prompt",
  );
  try {
    await choose(5);
    await resize(19250);
    for (const n of [12, 2, 14, 10, 9, 12]) await entries.nth(n - 1).click();
    await choose(11);
    await page.waitForTimeout(850);
    await expect(main.locator('[data-probe="11"] [data-user-message-bubble]')).toBeInViewport();
    await expect(f.locator('.entry[aria-current="location"]')).toHaveText("11 继续");
    await expect(f.locator("#count")).toHaveText("14 轮 · 已扫描全页");
  } finally {
    await context.close();
  }
});

for (const attribute of ["data-turn-key", "data-turn-id"]) {
  test(`a recycled message ID cannot steal the highlight or the next click from the chosen ${attribute}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { context, page, f } = await launch(info.project.name, extension);
    try {
      const html = Array.from(
        { length: 6 },
        (_, i) =>
          `<div ${attribute}="k${i}" style="height:1100px"><div data-user-message-bubble data-message-id="q${i}">继续</div><div class="markdown"><p>答复${i}</p></div></div>`,
      ).join("");
      await context.route(/^https?:/, (r) =>
        r.fulfill({
          contentType: "text/html;charset=utf-8",
          body: `<main style="height:460px;overflow:auto;overflow-anchor:none">${html}</main>`,
        }),
      );
      await page.goto(`${sites[0]}reuse`);
      await openPanel(f);
      await f.locator("#load").click();
      await expect(f.locator("#count")).toContainText("6 轮 · 已扫描全页");
      const entries = f.locator(".row:not(.child) .entry");
      const earlier = entries.nth(1);
      const target = page.locator(`[${attribute}="k1"] [data-user-message-bubble]`);
      await earlier.click();
      await expect(target).toBeInViewport();
      await expect(earlier).toHaveClass(/active/);
      await page.mouse.move(540, 225);
      await page.locator("main").evaluate((m) => {
        // The two recycled wrappers still expose one another's inner IDs.
        const nodes = m.querySelectorAll("[data-user-message-bubble]");
        nodes[1].dataset.messageId = "q5";
        nodes[5].dataset.messageId = "q1";
      });
      await page.waitForTimeout(450);
      await expect(entries).toHaveCount(6);
      await expect(earlier).toHaveClass(/active/, { timeout: 1000 });
      await expect(entries.last()).not.toHaveClass(/active/);
      await entries.last().hover();
      await expect(earlier).toHaveAttribute("aria-current", "location", { timeout: 1000 });
      await expect(earlier).not.toHaveCSS("box-shadow", "none");
      await expect(entries.last()).toHaveCSS("box-shadow", "none");
      await entries.last().click();
      await expect(page.locator(`[${attribute}="k5"] [data-user-message-bubble]`)).toBeInViewport();
      await earlier.click();
      await expect(target).toBeInViewport();
      await expect(earlier).toHaveClass(/active/);
      await target.evaluate((node) => {
        node.removeAttribute("data-message-id");
        setTimeout(() => node.setAttribute("data-message-id", "hydrated-1"), 250);
      });
      await page.waitForTimeout(650);
      await expect(earlier).toHaveAttribute("aria-current", "location", { timeout: 1000 });
      await expect(entries).toHaveCount(6);
    } finally {
      await context.close();
    }
  });
}
