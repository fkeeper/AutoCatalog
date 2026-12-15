import { expect, test } from "@playwright/test";
import { launch, messages, openPanel, sites } from "../integration/pages.mjs";

test("an ordinary chat stops after its first jump and a repeat click uses the new geometry", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<style>main{height:480px;overflow:auto;overflow-anchor:none}</style><main>${messages(sites[0], 1, 12)}</main>`,
      }),
    );
    await page.goto(`${sites[0]}ordinary`);
    const main = page.locator("main");
    const entry = f.locator(".row:not(.child) .entry").nth(6);
    const target = page.locator("[data-message-id=q7]");
    await openPanel(f);
    await main.evaluate((m) =>
      m.addEventListener("scroll", () => {
        m.dataset.moves = String(Number(m.dataset.moves || 0) + 1);
      }),
    );
    await entry.click();
    await expect(target).toBeInViewport();
    await expect(entry).toHaveClass(/active/);
    const before = await main.evaluate((m) => m.scrollTop);
    for (const h of [2500, 1350, 5000]) {
      await page.locator("[data-message-id=r1]").evaluate((n, height) => {
        n.style.height = `${height}px`;
      }, h);
      await page.waitForTimeout(280);
      expect(await main.evaluate((m) => m.scrollTop)).toBe(before);
    }
    expect(await main.getAttribute("data-moves")).toBe("1");
    await expect(target).not.toBeInViewport();
    await expect(entry).toHaveClass(/active/);
    await expect(f.locator("output")).toContainText("再点");
    await entry.click();
    await expect(target).toBeInViewport();
    await expect(f.locator("output")).toBeEmpty();
    await expect(main).toHaveAttribute("data-moves", "2");
  } finally {
    await context.close();
  }
});

// A host with stale slots may keep showing its previous window for seconds.
// It must not trigger a new search step until a different window is measured.
async function slowWindow(channel) {
  const session = await launch(channel);
  const { context, page, f } = session;
  try {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      id: `t${i}`,
      role: "user",
      content: "继续",
    }));
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<style>main{height:480px;overflow:auto;overflow-anchor:none}</style><main><div id="pad"></div><section></section><div id="tail"></div></main><script type="application/json" id="active-conversation-transcript">${JSON.stringify({ conversation: { id: "slow-window", messages: rows } })}</script>`,
      }),
    );
    await page.goto(`${sites[0]}slow-window`);
    const main = page.locator("main");
    await main.evaluate((m) => {
      m.addEventListener("show", ({ detail: i }) => {
        document.querySelector("#pad").style.height = `${i * 1000}px`;
        document.querySelector("#tail").style.height = `${(8 - i) * 1000}px`;
        m.querySelector("section").innerHTML = [i, i + 1]
          .map(
            (n) =>
              `<div data-turn-key="t${n}" style="height:1000px"><div data-user-message-bubble data-message-id="q${n}">继续</div><p>回答</p></div>`,
          )
          .join("");
      });
      m.dispatchEvent(new CustomEvent("show", { detail: 8 }));
      m.scrollTop = 9500;
    });
    const prompts = f.locator(".row:not(.child) .entry");
    await expect(prompts).toHaveCount(10);
    await openPanel(f);
    return { ...session, main, prompts };
  } catch (e) {
    await context.close();
    throw e;
  }
}

test("one estimate while the old window is frozen, first match only, no correction on a later resize", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, main, prompts, page, f } = await slowWindow(info.project.name);
  try {
    const choice = prompts.nth(4);
    await choice.click();
    await expect.poll(() => main.evaluate((m) => m.scrollTop)).toBeLessThan(4100);
    const nearby = await main.evaluate((m) => m.scrollTop);
    expect(nearby).toBeGreaterThan(3400);
    await page.waitForTimeout(850);
    expect(await main.evaluate((m) => m.scrollTop)).toBe(nearby);
    await expect(choice).toHaveClass(/active/);
    await main.evaluate((m) => {
      m.dispatchEvent(new CustomEvent("show", { detail: 3 }));
      document.querySelector("#pad").style.height = "3810px";
    });
    const node = page.locator("[data-message-id=q4]");
    await expect(node).toBeInViewport();
    await expect(choice).toHaveClass(/active/);
    await expect(f.locator("output")).toHaveText("");
    const y = await main.evaluate((m) => m.scrollTop);
    await page.locator("#pad").evaluate((n) => {
      n.style.height = "6000px";
    });
    await page.waitForTimeout(650);
    expect(await main.evaluate((m) => m.scrollTop)).toBe(y);
    await expect(node).not.toBeInViewport();
    await expect(choice).toHaveClass(/active/);
    await choice.click();
    await expect(node).toBeInViewport();
  } finally {
    await context.close();
  }
});

test("a new choice or a wheel gesture takes precedence over an earlier pending jump", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, main, prompts, page, f } = await slowWindow(info.project.name);
  try {
    await prompts.nth(2).click();
    await expect(prompts.nth(2)).toHaveClass(/active/);
    await prompts.nth(6).click();
    await expect(prompts.nth(6)).toHaveClass(/active/);
    const nearby = await main.evaluate((n) => n.scrollTop);
    await main.evaluate((m) => m.dispatchEvent(new CustomEvent("show", { detail: 1 })));
    await page.waitForTimeout(400);
    expect(await main.evaluate((n) => n.scrollTop)).toBe(nearby);
    await main.evaluate((m) => m.dispatchEvent(new CustomEvent("show", { detail: 5 })));
    await expect(page.locator("[data-message-id=q6]")).toBeInViewport();
    await expect(f.locator("output")).toBeEmpty();
    await prompts.nth(3).click();
    await expect(f.locator("output")).toContainText("正在定位");
    await page.mouse.move(530, 220);
    await page.mouse.wheel(0, 700);
    await expect(f.locator("output")).toBeEmpty();
    await page.waitForTimeout(350);
    const manual = await main.evaluate((n) => n.scrollTop);
    expect(manual).toBeGreaterThan(3200);
    await main.evaluate((m) => {
      m.dispatchEvent(new CustomEvent("show", { detail: 2 }));
      document.querySelector("#pad").style.height = "5200px";
    });
    await page.waitForTimeout(600);
    expect(await main.evaluate((n) => n.scrollTop)).toBe(manual);
  } finally {
    await context.close();
  }
});

test("a timed out jump never returns to the old bottom and a late mount waits for the next click", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, main, prompts, page, f } = await slowWindow(info.project.name);
  try {
    await prompts.nth(2).click();
    await expect.poll(() => main.evaluate((m) => m.scrollTop)).toBeLessThan(2100);
    const nearby = await main.evaluate((m) => m.scrollTop);
    await expect(f.locator("output")).toContainText("再点", { timeout: 7200 });
    expect(await main.evaluate((m) => m.scrollTop)).toBe(nearby);
    await main.evaluate((m) => {
      m.dispatchEvent(new CustomEvent("show", { detail: 1 }));
      document.querySelector("#pad").style.height = "4000px";
    });
    await page.waitForTimeout(550);
    await expect(prompts.nth(2)).toHaveClass(/active/);
    expect(await main.evaluate((m) => m.scrollTop)).toBe(nearby);
    await prompts.nth(2).click();
    await expect(page.locator("[data-message-id=q2]")).toBeInViewport();
  } finally {
    await context.close();
  }
});

test("a pending jump follows its verified turn key across a new scroll container only until landing", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, main, prompts, page, f } = await slowWindow(info.project.name);
  try {
    const choice = prompts.nth(4);
    await choice.click();
    await expect(f.locator("output")).toContainText("正在定位");
    await main.evaluate((m) => {
      // The transcript root and conversation are unchanged. The site
      // replaces its inner scrolling area while the old window is pending.
      const pane = document.createElement("div");
      pane.id = "reader";
      pane.style.cssText = "height:430px;overflow:auto;overflow-anchor:none";
      pane.append(...m.childNodes);
      m.append(pane);
      m.dispatchEvent(new CustomEvent("show", { detail: 3 }));
    });
    const node = page.locator("#reader [data-message-id=q4]");
    await expect(node).toBeInViewport({ timeout: 2400 });
    await expect(choice).toHaveClass(/active/);
    await expect(f.locator("output")).toBeEmpty();
    const reader = page.locator("#reader");
    const before = await reader.evaluate((n) => n.scrollTop);
    await reader.locator("#pad").evaluate((n) => {
      n.style.height = "5100px";
    });
    await page.waitForTimeout(500);
    expect(await reader.evaluate((n) => n.scrollTop)).toBe(before);
    await expect(node).not.toBeInViewport();
    await choice.click();
    await expect(node).toBeInViewport();
  } finally {
    await context.close();
  }
});
