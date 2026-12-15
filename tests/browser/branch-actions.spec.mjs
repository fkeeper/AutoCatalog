import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, openPanel, sites } from "../integration/pages.mjs";

const built =
  process.env.AUTOCATALOG_TEST_PACKAGE === "1"
    ? resolve("artifacts/AutoCatalog-0.1.0/extension")
    : undefined;
function question(site, n, text, version = "orig") {
  const id = `data-message-id="q${n}-${version}"`;
  return site === sites[0]
    ? `<div data-user-message-bubble ${id}>${text}</div>`
    : `<user-query ${id}><span class="query-text">${text}</span></user-query>`;
}
function row(site, n, text = `问题${n}`, version = "orig") {
  const tag = site === sites[0] ? "div" : "model-response";
  const wrapper =
    site === sites[0] ? `data-turn-key="t${n}-${version}"` : `class="conversation-container"`;
  return `<section ${wrapper} data-probe="${n}">${question(site, n, text, version)}<${tag} class="markdown" data-message-id="r${n}-${version}"><h2>小节${n}-${version}</h2><p>答复${n}-${version}</p></${tag}></section>`;
}
async function start(channel, site, number = 18, style = "") {
  const session = await launch(channel, built);
  const { context, page, f } = session;
  try {
    const html = Array.from({ length: number }, (_, i) => row(site, i + 1)).join("");
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<!doctype html><style>body,h2,p{margin:0}user-query,model-response{display:block}main{height:600px;overflow:auto;overflow-anchor:none}section{height:820px}#outside{position:fixed;top:15px;right:150px}textarea{position:fixed;top:55px;right:160px}${style}</style><main>${html}</main><button id="outside">正文操作</button><textarea>现有草稿</textarea>`,
      }),
    );
    await page.goto(`${site}branch-actions`);
    const entries = f.locator(".row:not(.child) .entry");
    await expect(entries).toHaveCount(number);
    await openPanel(f);
    return { ...session, main: page.locator("main"), entries };
  } catch (e) {
    await context.close();
    throw e;
  }
}
async function scanAndWait(f) {
  const button = f.locator("#load");
  await button.click();
  await expect(button).toHaveAccessibleName("取消加载");
  await expect(button).toHaveAccessibleName("刷新并加载完整目录", { timeout: 22500 });
}

test("a fully rendered chat without message IDs drops a replaced row after scanning", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const site = sites[0];
  const { context, main, f, entries, page } = await start(
    info.project.name,
    site,
    6,
    "section{height:380px}",
  );
  try {
    await main.evaluate((m) => {
      for (const n of m.querySelectorAll("[data-message-id],[data-turn-key]")) {
        n.removeAttribute("data-turn-key");
        n.removeAttribute("data-message-id");
      }
    });
    await page.waitForTimeout(350);
    await scanAndWait(f);
    await page.waitForTimeout(300);
    await main.evaluate((m) => {
      const original = m.querySelector('[data-probe="4"]');
      const fresh = original.cloneNode(true);
      fresh.firstElementChild.textContent = "重新提问";
      fresh.querySelector("h2").textContent = "新版小节";
      original.replaceWith(fresh);
    });
    await expect
      .poll(() => entries.evaluateAll((rows) => rows.map((r) => r.title)), { timeout: 1700 })
      .toEqual(["问题1", "问题2", "问题3", "重新提问", "问题5", "问题6"]);
    await expect(f.locator(".child .entry").nth(3)).toHaveText("新版小节");
    await main.evaluate((m) => {
      const spacer = document.createElement("div");
      spacer.style.height = "1520px";
      m.replaceChildren(spacer, ...Array.from(m.querySelectorAll("section")).slice(-2));
      m.scrollTop = m.scrollHeight;
    });
    await page.waitForTimeout(350);
    await expect(entries).toHaveCount(6);
    await expect(entries.nth(3)).toHaveAttribute("title", "重新提问");
  } finally {
    await context.close();
  }
});

for (const source of ["stale", "updated"]) {
  test(`edit at the end of a partially mounted index keeps the verified prefix (${source})`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const site = sites[0];
    const { context, page, f } = await launch(info.project.name, built);
    try {
      const original = Array.from({ length: 18 }, (_, i) => ({
        role: "user",
        id: `t${i + 1}-orig`,
        content: `问题${i + 1}`,
      }));
      const json = (messages) => JSON.stringify({ conversation: { id: "index-edit", messages } });
      const first = `<div style="height:11480px"></div>${row(site, 15)}`;
      await context.route(/^https?:/, (r) =>
        r.fulfill({
          contentType: "text/html;charset=utf-8",
          body: `<style>main{height:600px;overflow:auto;overflow-anchor:none}section{height:820px}</style><main>${first}${row(site, 16)}<div style="height:1640px"></div></main><script type="application/json" id="active-conversation-transcript">${json(original)}</script>`,
        }),
      );
      await page.goto(`${site}index-edit`);
      const entries = f.locator(".row:not(.child) .entry");
      const titles = () => entries.evaluateAll((rows) => rows.map((r) => r.title));
      await expect(entries).toHaveCount(18);
      await openPanel(f);
      const main = page.locator("main");
      await main.evaluate((m) => {
        m.scrollTop = 12100;
      });
      await page.waitForTimeout(370);
      const next = [...original.slice(0, 15), { role: "user", id: "t16-new", content: "改写末轮" }];
      await main.evaluate(
        (m, { html, data }) => {
          if (data) document.querySelector("script").textContent = data;
          m.innerHTML = html;
          m.scrollTop = m.scrollHeight;
        },
        {
          html: first + row(site, 16, "改写末轮", "new"),
          data: source === "updated" ? json(next) : "",
        },
      );
      const expected = next.map((q) => q.content);
      await expect.poll(titles, { timeout: 1800 }).toEqual(expected);
      await entries.nth(15).click();
      await expect(page.locator('[data-message-id="q16-new"]')).toBeInViewport();
      // Returning to the common prefix must not resurrect the old suffix.
      await main.evaluate(
        (m, html) => {
          m.innerHTML = html;
          m.scrollTop = 0;
        },
        `${row(site, 1)}${row(site, 2)}<div style="height:11480px"></div>`,
      );
      await page.waitForTimeout(350);
      await expect.poll(titles, { timeout: 1400 }).toEqual(expected);
    } finally {
      await context.close();
    }
  });
}

for (const sameKey of [false, true]) {
  test(`edited window drops only the abandoned suffix, same key=${sameKey}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const site = sites[0];
    const { context, entries, main, page, f } = await start(info.project.name, site);
    try {
      const titles = () => entries.evaluateAll((rows) => rows.map((r) => r.title));
      const prefix = Array.from({ length: 15 }, (_, i) => `问题${i + 1}`);
      await scanAndWait(f);
      await expect(f.locator("#count")).toContainText("18 轮 · 已扫描全页");
      await page.waitForTimeout(380);
      await main.evaluate((m, html) => {
        m.innerHTML = `<div style="height:11480px"></div>${html}<div style="height:1640px"></div>`;
        m.scrollTop = 12000;
      }, row(site, 15) + row(site, 16));
      await page.waitForTimeout(350);
      await expect(entries).toHaveCount(18);
      const replacement = row(site, 16, "修改后的第16轮", "branch");
      await main.evaluate(
        (m, html) => {
          m.lastElementChild.remove();
          m.querySelector('[data-probe="16"]').outerHTML = html;
          m.scrollTop = m.scrollHeight;
        },
        sameKey ? replacement.replace("t16-branch", "t16-orig") : replacement,
      );
      await expect.poll(titles, { timeout: 2300 }).toEqual([...prefix, "修改后的第16轮"]);
      await expect(f.locator(".child .entry")).toHaveCount(16);
      await entries.nth(15).click();
      await expect(page.locator('[data-message-id="q16-branch"]')).toBeInViewport();
      await expect(entries.nth(15)).toHaveAttribute("aria-current", "location");
      await main.evaluate((m, html) => {
        m.innerHTML = `<div style="height:10660px"></div>${html}<div style="height:820px"></div>`;
        m.scrollTop = 10880;
      }, row(site, 14) + row(site, 15));
      await page.waitForTimeout(400);
      await expect.poll(titles).toEqual([...prefix, "修改后的第16轮"]);
    } finally {
      await context.close();
    }
  });
}

test("a changed key between retained neighbours replaces exactly one question", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const site = sites[0];
  const { context, main, entries, f, page } = await start(info.project.name, site, 6);
  try {
    await scanAndWait(f);
    await page.waitForTimeout(340);
    await main.evaluate(
      (m, html) => {
        m.querySelector('[data-probe="3"]').outerHTML = html;
      },
      row(site, 3, "新的第三轮", "new"),
    );
    const titles = () => entries.evaluateAll((rows) => rows.map((r) => r.title));
    await expect
      .poll(titles, { timeout: 1600 })
      .toEqual(["问题1", "问题2", "新的第三轮", "问题4", "问题5", "问题6"]);
    await expect(f.locator(".child .entry").nth(2)).toHaveText("小节3-new");
  } finally {
    await context.close();
  }
});

test("a short final window appears only at the bottom, after the old estimate reached 14 instead of 16", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const site = sites[0];
  const { context, main, entries, page, f } = await start(
    info.project.name,
    site,
    16,
    "section{height:1000px}section:nth-child(n+15){height:240px}",
  );
  try {
    await scanAndWait(f);
    await expect(f.locator("#count")).toContainText("16 轮 · 已扫描全页");
    await page.waitForTimeout(340);
    await page.mouse.move(500, 300);
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(30);
    await main.evaluate(
      (m, html) => {
        const render = () => {
          const bottom = m.scrollTop >= m.scrollHeight - m.clientHeight - 1;
          if (m.dataset.end === String(bottom)) return;
          m.dataset.end = String(bottom);
          if (bottom) {
            m.innerHTML = `<div style="height:14900px"></div>${html.tail}`;
            for (const r of m.querySelectorAll("section")) r.style.height = "240px";
          } else {
            m.innerHTML = `<div style="height:12900px"></div>${html.middle}<div style="height:480px"></div>`;
          }
        };
        m.scrollTop = 13750;
        m.addEventListener("scroll", render);
        render();
      },
      { middle: row(site, 13) + row(site, 14), tail: row(site, 15) + row(site, 16) },
    );
    await expect(page.locator('[data-probe="14"]')).toBeInViewport();
    await page.waitForTimeout(350);
    await expect(page.locator('[data-probe="16"]')).toHaveCount(0);
    await expect(page.locator('[data-message-id="q14-orig"]')).toBeInViewport();
    await expect(entries).toHaveCount(16);
    const choice = entries.nth(15);
    for (let i = 0; i < 2; i++) {
      await choice.click();
      await expect(page.locator('[data-message-id="q16-orig"]')).toBeInViewport({ timeout: 2500 });
      await expect(choice).toHaveAttribute("aria-current", "location");
      await expect(f.locator("output")).toBeEmpty();
    }
  } finally {
    await context.close();
  }
});

for (const site of sites) {
  test(`cached versions of the same turn keep only the selected question and response ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { context, page, f, entries } = await start(info.project.name, site, 4);
    try {
      const turn = page.locator('[data-probe="2"]').first();
      await turn.evaluate(
        (el, html) => {
          el.dataset.turnId = "shared";
          el.dataset.active = "false";
          el.insertAdjacentHTML("afterend", html);
          const fresh = el.nextElementSibling;
          fresh.dataset.turnId = "shared";
          if (el.dataset.turnKey) fresh.dataset.turnKey = el.dataset.turnKey;
          fresh.dataset.active = "true";
        },
        row(site, 2, "新版本", "edit"),
      );
      const titles = () => entries.evaluateAll((rows) => rows.map((r) => r.title));
      await expect.poll(titles, { timeout: 1600 }).toEqual(["问题1", "新版本", "问题3", "问题4"]);
      await expect(f.locator(".child .entry")).toHaveText([
        "小节1-orig",
        "小节2-edit",
        "小节3-orig",
        "小节4-orig",
      ]);
      await entries.nth(1).click();
      await expect(page.locator('[data-message-id="q2-edit"]')).toBeInViewport();
      const fold = f.locator(".fold").nth(1);
      await fold.click();
      await expect(f.locator(".answer-detail")).toContainText("答复2-edit");
      await fold.click();
      await turn.evaluate((n) => {
        n.dataset.active = "true";
        n.nextElementSibling.dataset.active = "false";
      });
      await expect.poll(titles).toEqual(["问题1", "问题2", "问题3", "问题4"]);
      await expect(f.locator(".child .entry")).toHaveText([
        "小节1-orig",
        "小节2-orig",
        "小节3-orig",
        "小节4-orig",
      ]);
      await fold.click();
      await expect(f.locator(".answer-detail")).toContainText("答复2-orig");
    } finally {
      await context.close();
    }
  });
  test(`complete question and response variants share only a selected container ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { context, page, entries, f } = await start(info.project.name, site, 3);
    try {
      const turn = page.locator('[data-probe="2"]');
      await turn.evaluate(
        (n, html) => {
          n.removeAttribute("data-turn-key");
          n.dataset.testid = "conversation-turn-2";
          const original = document.createElement("div");
          original.dataset.state = "inactive";
          original.append(...n.childNodes);
          const next = document.createElement("div");
          next.innerHTML = html;
          next.replaceChildren(...next.firstElementChild.childNodes);
          next.dataset.state = "active";
          n.append(original, next);
        },
        row(site, 2, "已修改", "branch"),
      );
      const titles = () => entries.evaluateAll((rs) => rs.map((r) => r.title));
      await expect.poll(titles).toEqual(["问题1", "已修改", "问题3"]);
      await f.locator(".fold").nth(1).click();
      await expect(f.locator(".answer-detail")).toContainText("答复2-branch");
      await expect(f.locator(".child .entry").nth(1)).toHaveText("小节2-branch");
      await turn.evaluate((n) => {
        n.firstElementChild.dataset.state = "active";
        n.lastElementChild.dataset.state = "inactive";
      });
      await expect.poll(titles).toEqual(["问题1", "问题2", "问题3"]);
      await f.locator(".fold").nth(1).click();
      await expect(f.locator(".answer-detail")).toContainText("答复2-orig");
      await expect(f.locator(".child .entry").nth(1)).toHaveText("小节2-orig");
      // Without evidence of a shared version these are separate pairs.
      await turn.evaluate((n) => {
        for (const child of n.children) child.removeAttribute("data-state");
      });
      await expect.poll(titles).toEqual(["问题1", "问题2", "已修改", "问题3"]);
    } finally {
      await context.close();
    }
  });
  test(`newly submitted prompt inside the same wrapper replaces its prior sibling without labels ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { context, page, entries } = await start(info.project.name, site, 3);
    try {
      await page
        .locator('[data-probe="2"] .markdown')
        .evaluate(
          (r, html) => r.insertAdjacentHTML("beforebegin", html),
          question(site, 2, "问题3", "new"),
        );
      await expect
        .poll(() => entries.evaluateAll((rows) => rows.map((r) => r.title)), { timeout: 1800 })
        .toEqual(["问题1", "问题3", "问题3"]);
      await entries.nth(1).click();
      await expect(page.locator('[data-message-id="q2-new"]')).toBeInViewport();
    } finally {
      await context.close();
    }
  });
  for (const layout of ["short", "nested", "contents"]) {
    test(`clicking 16 from 14 reaches the actual question, including a repeat click (${layout}) ${site}`, async ({
      browserName,
    }, info) => {
      expect(browserName).toBe("chromium");
      const style =
        layout === "short"
          ? "section{height:86px}h2{font-size:17px}main:after{content:'';display:block;height:700px}"
          : layout === "contents"
            ? "user-query,[data-user-message-bubble]{display:contents}"
            : "";
      const { context, page, main, f, entries } = await start(info.project.name, site, 18, style);
      try {
        await main.evaluate((m, nested) => {
          const old = m.querySelector('[data-probe="14"]');
          if (nested) {
            for (const turn of m.children) {
              const box = document.createElement("div");
              box.style.cssText = "height:124px;overflow:auto";
              const prompt = turn.firstElementChild;
              turn.prepend(box);
              box.append(prompt);
              box.insertAdjacentHTML("beforeend", '<div style="height:230px"></div>');
            }
          }
          m.scrollTop = old.offsetTop;
        }, layout === "nested");
        await page.waitForTimeout(230);
        const chosen = entries.nth(15);
        for (let pass = 0; pass < 2; pass++) {
          await chosen.click();
          await page.waitForTimeout(630);
          const position = await main.evaluate((m) => {
            const rows = [...m.querySelectorAll("[data-probe]")];
            const top = m.getBoundingClientRect().top;
            const ys = rows.map((r) => Math.round(r.getBoundingClientRect().top - top));
            return { first: ys.findIndex((y) => y >= -1) + 1, target: ys[15] };
          });
          expect(position, `clicked #16, pass ${pass}`).toEqual({
            first: 16,
            target: expect.any(Number),
          });
          expect(position.target).toBeLessThan(300);
          await expect(chosen).toHaveAttribute("aria-current", "location", { timeout: 1300 });
          await expect(f.locator("output")).toBeEmpty();
        }
        await entries.nth(13).click();
        await page.waitForTimeout(600);
        await expect(page.locator('[data-probe="14"]')).toBeInViewport();
        await expect(entries.nth(13)).toHaveAttribute("aria-current", "location");
      } finally {
        await context.close();
      }
    });
  }
  test(`only the current prompt in a turn survives edit, branch switching and refresh ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(40000);
    const { context, page, f, entries } = await start(info.project.name, site, 5);
    try {
      const turn = page.locator('[data-probe="3"]');
      const titles = () => entries.evaluateAll((rows) => rows.map((r) => r.title));
      const active = ["问题1", "问题2", "修改之后", "问题4", "问题5"];
      await turn.evaluate(
        (n, html) => {
          n.firstElementChild.setAttribute("data-active", "false");
          n.querySelector(".markdown").insertAdjacentHTML("beforebegin", html);
          n.children[1].setAttribute("data-active", "true");
        },
        question(site, 3, "修改之后", "new"),
      );
      await expect.poll(titles, { timeout: 1600 }).toEqual(active);
      await expect(f.locator(".tick")).toHaveCount(5);
      await scanAndWait(f);
      await expect.poll(titles).toEqual(active);
      await turn.evaluate((n) => {
        n.children[0].setAttribute("data-active", "true");
        n.children[1].setAttribute("data-active", "false");
      });
      await expect
        .poll(titles, { timeout: 1500 })
        .toEqual(["问题1", "问题2", "问题3", "问题4", "问题5"]);
      await turn.evaluate((n) => {
        n.children[0].style.display = "none";
        for (const child of n.children) child.removeAttribute("data-active");
      });
      await expect.poll(titles).toEqual(active);
      await turn.evaluate((n) => {
        n.children[0].style.display = "";
        n.children[1].style.display = "none";
      });
      await expect
        .poll(titles, { timeout: 1500 })
        .toEqual(["问题1", "问题2", "问题3", "问题4", "问题5"]);
    } finally {
      await context.close();
    }
  });

  test(`an edit with a new turn ID replaces the old branch after a completed scan ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    test.setTimeout(40000);
    const { context, page, f, entries, main } = await start(info.project.name, site, 7);
    try {
      const titles = () => entries.evaluateAll((rows) => rows.map((r) => r.title));
      await main.evaluate((m) => {
        m.scrollTop = m.scrollHeight;
      });
      await scanAndWait(f);
      await page.waitForTimeout(500);
      await entries.nth(4).click();
      await expect(page.locator('[data-message-id="q5-orig"]')).toBeInViewport();
      await expect(entries.nth(4)).toHaveAttribute("aria-current", "location");
      await main.evaluate(
        (m, html) => {
          const prev = m.querySelector('[data-probe="5"]');
          while (prev.nextElementSibling) prev.nextElementSibling.remove();
          prev.outerHTML = html;
        },
        row(site, 5, "继续", "edit"),
      );
      await expect
        .poll(titles, { timeout: 2200 })
        .toEqual(["问题1", "问题2", "问题3", "问题4", "继续"]);
      await expect(f.locator(".child .entry")).toHaveText([
        "小节1-orig",
        "小节2-orig",
        "小节3-orig",
        "小节4-orig",
        "小节5-edit",
      ]);
      await expect(page.locator('[data-message-id="q5-edit"]')).toBeInViewport();
      await expect(f.locator("output")).toBeEmpty({ timeout: 1300 });
      await expect(f.locator('[aria-current="location"]').first()).toBeVisible({ timeout: 1500 });
      await main.evaluate(
        (m, html) => m.insertAdjacentHTML("beforeend", html),
        row(site, 6, "继续", "next"),
      );
      await expect.poll(titles).toEqual(["问题1", "问题2", "问题3", "问题4", "继续", "继续"]);
      await entries.nth(4).click();
      await expect(page.locator('[data-message-id="q5-edit"]')).toBeInViewport();
      await entries.nth(5).click();
      await expect(page.locator('[data-message-id="q6-next"]')).toBeInViewport();
    } finally {
      await context.close();
    }
  });

  test(`outside click collapses without eating the page action or clearing the panel ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const { context, page, f, entries } = await start(info.project.name, site);
    try {
      const outside = page.locator("#outside");
      await outside.evaluate((b) =>
        b.addEventListener("click", (e) => {
          b.dataset.count = String(Number(b.dataset.count ?? 0) + 1);
          e.stopPropagation();
        }),
      );
      await f.locator("#search").fill("问题16");
      await expect(entries).toHaveCount(1);
      await entries.first().click();
      await expect(f.locator("nav")).toBeVisible();
      await page.mouse.move(440, 240);
      await page.mouse.wheel(0, 180);
      await page.waitForTimeout(150);
      await expect(f.locator("nav")).toBeVisible();
      await outside.click();
      await expect(outside).toHaveAttribute("data-count", "1");
      await expect(f.locator("#toggle")).toHaveAttribute("aria-expanded", "false", {
        timeout: 1300,
      });
      await expect(f.locator("nav")).toBeHidden();
      await expect(page.locator('iframe[title="AutoCatalog"]')).toHaveCSS("width", "48px");
      await openPanel(f);
      await expect(f.locator("#search")).toHaveValue("问题16");
      await f.locator(".fold").first().click();
      await f.locator(".rename").first().click();
      await page.locator("textarea").click();
      await expect(f.locator("dialog")).toBeVisible();
      await f.locator("dialog [value=cancel]").click();
      await page.locator("textarea").click();
      await expect(page.locator("textarea")).toBeFocused();
      await expect(page.locator("textarea")).toHaveValue("现有草稿");
      await expect(f.locator("nav")).toBeHidden();
      await openPanel(f);
      await expect(f.locator(".fold").first()).toHaveAttribute("aria-expanded", "true");
    } finally {
      await context.close();
    }
  });
}
