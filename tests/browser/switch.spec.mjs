import { expect, test } from "@playwright/test";
import { launch, openPanel, sites, titles } from "../integration/pages.mjs";

for (const site of sites) {
  test(`switching chats handles delayed DOM replacements and cached views on ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { page, f, context } = await launch(info.project.name);
    const pair = (number) =>
      site === sites[0]
        ? `<div data-turn-key="k${number}"><div data-user-message-bubble>问题${number}</div><div><p>回答${number}</p></div></div>`
        : `<user-query>问题${number}</user-query><model-response>回答${number}</model-response>`;
    try {
      await context.route(/^https?:/, (r) =>
        r.fulfill({
          contentType: "text/html;charset=utf-8",
          body: `<main><section id="one">${pair(1)}</section></main>`,
        }),
      );
      await page.goto(`${site}one`);
      await expect.poll(() => titles(f)).toEqual(["问题1"]);
      await openPanel(f);
      await f.locator(".star").first().click();
      await expect(f.locator(".star").first()).toHaveText("★");
      await page.evaluate(() => history.pushState({}, "", "two"));
      // The site keeps showing the old DOM until the next conversation arrives.
      await page.waitForTimeout(500);
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCount(0);
      await page.locator("main").evaluate(
        (root, html) => {
          root.firstChild.style.display = "none";
          root.insertAdjacentHTML("beforeend", html);
        },
        `<section id="two">${pair(2)}</section><section id="three" inert>${pair(3)}</section>`,
      );
      await expect.poll(() => titles(f)).toEqual(["问题2"]);
      await expect(f.locator("nav")).toBeVisible();
      await expect(f.locator(".star").first()).toHaveText("☆");
      await page.evaluate(() => {
        history.replaceState({}, "", "three");
        document.getElementById("two").inert = true;
        document.getElementById("three").inert = false;
      });
      await expect.poll(() => titles(f)).toEqual(["问题3"]);
      await page.evaluate(() => {
        window.addEventListener(
          "popstate",
          () => {
            document.getElementById("three").style.display = "none";
            document.getElementById("one").style.display = "";
          },
          { once: true },
        );
        history.back();
      });
      await expect.poll(() => titles(f)).toEqual(["问题1"]);
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCount(1);
      // Some hosts reuse the same element and change its text only after URL commit.
      await page.evaluate(() => history.pushState({}, "", "four"));
      await page.waitForTimeout(400);
      await page.locator("#one user-query,#one [data-user-message-bubble]").evaluate((n) => {
        n.textContent = "新的提问";
      });
      await expect.poll(() => titles(f)).toEqual(["新的提问"]);
      // Reused message elements can even have identical text across chats.
      const prompt = page.locator("#one user-query,#one [data-user-message-bubble]");
      await prompt.evaluate((n) => n.setAttribute("data-message-id", "original"));
      await page.waitForTimeout(400);
      await page.evaluate(() => history.pushState({}, "", "five"));
      await page.waitForTimeout(400);
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCount(0);
      await prompt.evaluate((n) => n.setAttribute("data-message-id", "replacement"));
      await expect.poll(() => titles(f)).toEqual(["新的提问"]);
      await expect(f.locator("nav")).toBeVisible();
      // During a transition, both the old and new view may be mounted at once.
      await page.evaluate(
        (html) => {
          history.pushState({}, "", "six");
          document.querySelector("main").insertAdjacentHTML("beforeend", html);
        },
        `<section id="six">${pair(6)}</section>`,
      );
      await page.waitForTimeout(400);
      await page.locator("#one").evaluate((n) => {
        n.style.display = "none";
      });
      await expect.poll(() => titles(f)).toEqual(["问题6"]);
      await expect(f.locator("nav")).toBeVisible();
      // Some routers paint the incoming transcript before committing the URL.
      await page.evaluate((html) => {
        const link = document.createElement("a");
        link.href = "seven";
        link.id = "seventh";
        link.textContent = "切到下一段";
        link.style.cssText = "position:fixed;top:8px;right:40px";
        link.onclick = (e) => {
          e.preventDefault();
          document.querySelector("main").innerHTML = html;
          setTimeout(() => history.pushState({}, "", "seven"), 500);
        };
        document.body.append(link);
      }, pair(7));
      await page.locator("#seventh").click();
      await expect(page).toHaveURL(`${site}seven`);
      await expect.poll(() => titles(f)).toEqual(["问题7"]);
      // Unlike a programmatic route change above, this is a real page click.
      await expect(f.locator("nav")).toBeHidden();
      await f.locator("#toggle").click();
      await expect(f.locator("nav")).toBeVisible();
      await expect.poll(() => titles(f)).toEqual(["问题7"]);
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCount(1);
    } finally {
      await context.close();
    }
  });
}

test("a cancelled sidebar navigation cannot leave updates suspended", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<a href="cancel" onclick="return false">切换</a><main><user-query>保留</user-query><model-response>回答</model-response></main>',
      }),
    );
    await page.goto(`${sites[1]}current`);
    await expect.poll(() => titles(f)).toEqual(["保留"]);
    await page.locator("a").click();
    await page
      .locator("main")
      .evaluate((n) => n.insertAdjacentHTML("beforeend", "<user-query>新增</user-query>"));
    await expect.poll(() => titles(f), { timeout: 8000 }).toEqual(["保留", "新增"]);
    await expect(page).toHaveURL(`${sites[1]}current`);
  } finally {
    await context.close();
  }
});

test("the menu uses three bars and the eye controls all status text while navigation stays available", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, f, context } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main data-start-turn="1" data-total-turns="1"><div data-turn="user">测试</div></main>',
      }),
    );
    await page.goto(`${sites[0]}eye`);
    const toggle = f.locator("#toggle");
    await expect(toggle).toHaveAttribute("data-icon", "menu");
    const path = await toggle.locator("path").getAttribute("d");
    expect(path.match(/M/g)).toHaveLength(3);
    await toggle.click();
    await expect(toggle.locator("path")).toHaveAttribute("d", path);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(f.locator("#side path")).not.toHaveAttribute("d", path);
    await f.locator("#load").click();
    await expect(f.locator("output")).toBeVisible();
    const eye = f.locator("#statusToggle");
    await expect(eye).toHaveAttribute("aria-controls", /notice/u);
    await eye.click();
    for (const selector of ["#sync", "#count", "output"])
      await expect(f.locator(selector)).toBeHidden();
    for (const selector of ["#load", "#top", "#bottom"])
      await expect(f.locator(selector)).toBeVisible();
    await toggle.click();
    await expect(f.locator("#where")).toBeHidden();
    await page.reload();
    await toggle.click();
    await expect(eye).toHaveAccessibleName("显示底部信息");
    await expect(f.locator("#count")).toBeHidden();
    await eye.click();
    await expect(f.locator("#count")).toBeVisible();
    await expect(f.locator("#sync")).toBeVisible();
  } finally {
    await context.close();
  }
});
