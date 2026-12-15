import { resolve } from "node:path";
import { chromium } from "@playwright/test";

// Explicit opt-in only. Never save links, page contents, trace files or account data.
let input = "";
for await (const chunk of process.stdin) input += chunk;
const link = input.trim();
if (!/^https:\/\/chatgpt\.com\/share\/[a-f0-9-]{36}$/.test(link)) {
  process.stderr.write("Expected one public ChatGPT share link on stdin.\n");
  process.exit(2);
}
const channels = ["chrome", "msedge"].filter((c) => !process.argv[2] || process.argv.includes(c));
if (!channels.length) process.exit(2);
async function inspect(channel) {
  const report = { channel };
  let context;
  try {
    context = await chromium.launchPersistentContext("", {
      channel,
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"],
      acceptDownloads: false,
    });
    report.version = context.browser().version();
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send("Extensions.loadUnpacked", { path: resolve("dist/extension") });
    const page = context.pages()[0];
    page.setDefaultTimeout(15000);
    const result = await page.goto(link, { waitUntil: "domcontentloaded", timeout: 30000 });
    report.http = result?.status();
    if (page.url().split(/[?#]/)[0] !== link) {
      report.redirect = true;
      return report;
    }
    await page
      .locator('iframe[title="AutoCatalog"]')
      .waitFor({ state: "visible", timeout: 10000 })
      .catch(() => undefined);
    const frame = page.frameLocator('iframe[title="AutoCatalog"]');
    await frame.locator(".tick").first().hover({ timeout: 15000 });
    await frame.locator("#peek").waitFor({ state: "visible" });
    report.preview = true;
    await frame.locator("#more").click();
    await frame
      .locator(".entry")
      .first()
      .waitFor({ state: "visible", timeout: 3000 })
      .catch(() => undefined);
    if (page.url().split(/[?#]/)[0] !== link) {
      report.redirect = true;
      return report;
    }
    const user =
      '[data-message-author-role="user"],[data-conversation-transcript] [data-message-role="user"]';
    const assistant =
      '[data-message-author-role="assistant"],[data-conversation-transcript] [data-message-role="assistant"]';
    const headings =
      ':is([data-message-author-role="assistant"],[data-assistant-markdown-root]) :is(h1,h2,h3,h4,h5,h6,[role=heading])';
    // A public transcript arrives before the site's deferred Markdown renderer.
    // Stable counts are a sampling point only, never evidence of history completeness.
    let previous = -1,
      steady = 0;
    const start = Date.now();
    while (Date.now() - start < 90000 && steady < 5) {
      await page.waitForTimeout(1500);
      if (page.url().split(/[?#]/)[0] !== link) {
        report.redirect = true;
        return report;
      }
      // A full reload during hydration invalidates the prior document.
      const amount = await page
        .locator(headings)
        .count()
        .catch((error) => {
          if (!/destroyed|navigat/i.test(error.message)) throw error;
          report.reloaded = true;
          return 0;
        });
      steady = amount > 0 && amount === previous ? steady + 1 : 0;
      previous = amount;
    }
    report.settled = steady >= 5;
    const details = await page.evaluate(
      ({ user, assistant, headings }) => {
        const all = (s) =>
          Array.from(document.querySelectorAll(s)).filter(
            (n) => n.getClientRects().length && !n.closest("aside,nav,[aria-hidden=true],pre,code"),
          );
        return {
          questions: all(user).length,
          spacers: document.querySelectorAll("[data-transcript-spacer]").length,
          answers: all(assistant).length,
          sections: all(headings).filter((n) => n.closest(assistant) && n.textContent.trim())
            .length,
          turns: all('[data-testid^="conversation-turn-"]').length,
          articles: all("article").length,
          challenge: !!document.querySelector(
            "#challenge-running,#challenge-form,iframe[src*='challenges.cloudflare.com']",
          ),
          errorPage: /not found|unable to load|could not load|无法加载|没有找到/i.test(
            document.body.textContent.slice(0, 120),
          ),
          panels: all('iframe[title="AutoCatalog"]').length,
        };
      },
      { user, assistant, headings },
    );
    Object.assign(report, details);
    if (!details.panels) return report;
    // A page reload during hydration may replace the expanded frame.
    if (await frame.locator("nav").isHidden()) {
      report.reopened = true;
      await frame.locator("#toggle").click();
    }
    await frame.locator("nav").waitFor({ state: "visible" });
    const rows = frame.locator(".row:not(.child) .entry");
    const children = frame.locator(".row.child .entry");
    report.parents = await rows.count();
    report.children = await children.count();
    if (!report.parents) return report;
    report.matched = report.parents === report.questions && report.children === report.sections;
    process.stdout.write(`${JSON.stringify(report)}\n`);
    report.jumps = [];
    const targets = page.locator(user).filter({ visible: true });
    if (process.argv.includes("--wheel")) {
      const before = await page.evaluate(() => window.scrollY);
      await page.mouse.move(400, 350);
      await page.mouse.wheel(0, -1400);
      await page.waitForTimeout(1200);
      report.scrolled = (await page.evaluate(() => window.scrollY)) < before;
    }
    for (const i of [...new Set([report.parents - 1, Math.floor(report.parents / 2), 0])]) {
      const entry = rows.nth(i);
      const target = targets.nth(i);
      // Long responses can relayout the panel as more titles arrive.
      await entry.scrollIntoViewIfNeeded({ timeout: 30000 });
      await entry.click({ timeout: 30000 });
      await page.waitForTimeout(2400);
      const visible = await target.evaluate((n) => {
        const r = n.getBoundingClientRect();
        const x = Math.max(1, Math.min(innerWidth - 1, r.left + Math.min(30, r.width / 2)));
        const y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
        return r.bottom > 0 && r.top < innerHeight && n.contains(document.elementFromPoint(x, y));
      });
      report.jumps.push({
        turn: i + 1,
        visible,
        top: await target.evaluate((n) => Math.round(n.getBoundingClientRect().top)),
        placeholder: (await target.locator("[data-transcript-spacer]").count()) > 0,
        highlight: await entry.evaluate((b) => b.classList.contains("active")),
      });
    }
    if (report.children) {
      await frame.locator("#foldAll").click();
      const child = children.last();
      await child.click();
      await page.waitForTimeout(2200);
      report.lastSectionVisible = await page.evaluate(
        ({ assistant, headings }) => {
          const last = Array.from(document.querySelectorAll(headings))
            .filter(
              (n) =>
                n.closest(assistant) &&
                !n.closest("pre,code,[aria-hidden=true]") &&
                n.getClientRects().length &&
                n.textContent.trim(),
            )
            .at(-1);
          const rect = last?.getBoundingClientRect();
          return !!rect && rect.bottom > 0 && rect.top < innerHeight;
        },
        { assistant, headings },
      );
      report.sectionActive = await child.evaluate((b) => b.classList.contains("active"));
    }
    await frame.locator("#toggle").click();
    report.folded = await frame.locator("nav").isHidden();
    await frame.locator("#toggle").click();
    report.restored = await frame.locator("nav").isVisible();
    report.claimsFull = (await frame.locator("#count").textContent())?.includes("已完整");
    report.pending = await rows.filter({ hasText: "待加载" }).count();
    if (report.pending && process.argv.includes("--fill")) {
      await frame.locator("#load").click();
      await frame
        .locator("output")
        .filter({ hasText: /正在加载|已保留|仍有/ })
        .waitFor();
      await frame.getByRole("button", { name: "刷新并加载完整目录" }).waitFor({ timeout: 75000 });
      report.remaining = await rows.filter({ hasText: "待加载" }).count();
      report.afterFill = await children.count();
      report.siteSections = await page.locator(headings).count();
      report.claimsFull = (await frame.locator("#count").textContent())?.includes("已完整");
      // A page without headings can still exercise all answer controls.
      if (report.siteSections)
        report.returnsToSection = await page
          .locator(headings)
          .last()
          .evaluate((n) => {
            const rect = n.getBoundingClientRect();
            return rect.top < innerHeight && rect.bottom > 0;
          });
    }
    if (process.argv.includes("--details")) {
      report.afterParents = await rows.count();
      report.afterQuestions = await targets.count();
      report.duplicateExcess = Math.max(0, report.afterParents - report.afterQuestions);
      report.mountedUploadTurns = await targets.evaluateAll(
        (nodes) =>
          nodes.filter((node) =>
            node.querySelector(
              "img,[data-file-id],[data-file-name],[data-attachment-id],[data-user-message-attachments]",
            ),
          ).length,
      );
      // Exercise the actual expand buttons. Keep only aggregate results.
      const folds = frame.locator(".fold");
      for (let i = 0; i < report.afterParents; i++) {
        const fold = folds.nth(i);
        if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
        await fold.click();
      }
      await page.waitForTimeout(800);
      report.detailCount = await frame.locator(".answer-detail").count();
      report.withExcerpt = await frame
        .locator(".answer-detail > div")
        .evaluateAll(
          (nodes) =>
            nodes.filter(
              (n) =>
                n.textContent.trim() &&
                !/^(正在读取回答|暂无文字摘录|网页暂未显示回答|扫描时未读到)/.test(n.textContent),
            ).length,
        );
      report.liveAnswers = await frame
        .locator(".answer-detail button")
        .filter({ hasText: "查看回答" })
        .count();
    }
    return report;
  } catch (error) {
    report.error = error.message?.match(/net::ERR_[A-Z_]+/)?.[0] ?? error.name;
    report.line = error.stack?.match(/public-chat\.mjs:(\d+)/)?.[1];
    report.crashed = /crash/i.test(error.message);
    report.reloaded = /destroyed|navigat/i.test(error.message);
    report.detached = /not attached|detached/i.test(error.message);
    report.obstructed = /intercepts pointer|outside of the viewport/i.test(error.message);
    report.hidden = /not visible/i.test(error.message);
    return report;
  } finally {
    await context?.close();
  }
}
await Promise.all(
  channels.map(async (channel) => {
    const report = await inspect(channel);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    if (
      !report.matched ||
      !report.parents ||
      report.error ||
      (process.argv.includes("--details") &&
        (report.afterQuestions !== report.afterParents ||
          report.detailCount !== report.afterParents ||
          !report.withExcerpt)) ||
      !report.restored ||
      !report.folded ||
      report.remaining > 0 ||
      report.returnsToSection === false ||
      !report.jumps?.every((j) => j.visible && !j.placeholder && j.highlight) ||
      (report.children && (!report.lastSectionVisible || !report.sectionActive))
    )
      process.exitCode = 1;
  }),
);
