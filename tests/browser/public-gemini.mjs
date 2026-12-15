import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { shareActions } from "../integration/share-actions.mjs";

// Only visit a share selected by the user. Keep URLs and text out of test results.
let input = "";
for await (const chunk of process.stdin) input += chunk;
const link = input.trim();
if (!/^https:\/\/(?:share\.gemini\.google\/|gemini\.google\.com\/share\/)[\w-]+$/.test(link)) {
  process.stderr.write("Expected one public Gemini link on stdin.\n");
  process.exit(2);
}
const turn = "share-viewer share-turn-viewer";
const sections = "response-container message-content :is(h1,h2,h3,h4,h5,h6,[role=heading])";
const query = "user-query";
async function check(channel) {
  const result = { channel };
  let context;
  try {
    context = await chromium.launchPersistentContext("", {
      channel,
      headless: true,
      acceptDownloads: false,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"],
    });
    result.version = context.browser().version();
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send("Extensions.loadUnpacked", {
      path: resolve(
        process.argv.includes("--package")
          ? "artifacts/AutoCatalog-0.1.0/extension"
          : "dist/extension",
      ),
    });
    const page = context.pages()[0];
    // Record only aggregate network failures, never request URLs or page text.
    const failures = {};
    page.on("requestfailed", (request) => {
      const key = request.resourceType();
      failures[key] = (failures[key] ?? 0) + 1;
    });
    page.setDefaultTimeout(15000);
    const response = await page.goto(link, { waitUntil: "domcontentloaded", timeout: 40000 });
    result.http = response?.status();
    const url = new URL(page.url());
    if (url.origin !== "https://gemini.google.com" || !/^\/share\/[\w-]+\/?$/.test(url.pathname)) {
      result.redirectedOutsideShare = true;
      return result;
    }
    const turns = page.locator(turn);
    const start = Date.now();
    try {
      await turns.first().waitFor({ state: "attached", timeout: 60000 });
    } finally {
      result.firstTurnWaitMs = Date.now() - start;
      result.failedRequests = { ...failures };
      result.viewers = await page.locator("share-viewer").count();
    }
    const panel = page.frameLocator('iframe[title="AutoCatalog"]');
    await panel.locator(".tick").first().hover({ timeout: 60000 });
    await panel.locator("#peek").waitFor({ state: "visible" });
    result.preview = true;
    await panel.locator("#more").click();
    const rows = panel.locator(".row:not(.child) .entry");
    const children = panel.locator(".child .entry");
    await rows.first().waitFor();
    // Sample the site's structure independently of the extension's directory.
    let previous = "",
      stable = 0;
    let counts = [];
    for (let i = 0; i < 18 && stable < 3; i++) {
      await page.waitForTimeout(1000);
      counts = await turns.evaluateAll(
        (nodes, selector) => nodes.map((n) => n.querySelectorAll(selector).length),
        sections,
      );
      const signature = counts.join(",");
      stable = signature === previous && counts.some(Boolean) ? stable + 1 : 0;
      previous = signature;
    }
    result.settled = stable === 3;
    result.turns = counts.length;
    result.questions = await turns.locator(query).count();
    result.answers = await turns.locator("response-container message-content").count();
    result.sections = counts.reduce((a, b) => a + b, 0);
    result.parents = await rows.count();
    result.children = await children.count();
    if (process.argv.includes("--details")) {
      // Only aggregate labels; never copy actual text out of the page or panel.
      result.pageRoles = await turns.evaluateAll(
        (nodes) =>
          nodes.filter((n) =>
            n.querySelector(
              ".cdk-visually-hidden,.sr-only,[data-conversation-role],.visually-hidden",
            ),
          ).length,
      );
      result.panelRoles = await panel
        .locator(".entry")
        .evaluateAll(
          (nodes) =>
            nodes.filter((n) =>
              /^(?:我说|你说|您说|Gemini\s*说|You said|Gemini said)(?:\s|[：:]|$)/iu.test(
                n.title.trim(),
              ),
            ).length,
        );
    }
    const grouped = await panel.locator(".row").evaluateAll((nodes) => {
      const sizes = [];
      for (const n of nodes) {
        if (!n.classList.contains("child")) sizes.push(0);
        else sizes[sizes.length - 1]++;
      }
      return sizes;
    });
    result.groupsMatch = JSON.stringify(counts) === JSON.stringify(grouped);
    if (!result.groupsMatch || !result.parents || !result.children) return result;
    const targets = turns.locator(query);
    if (process.argv.includes("--actions"))
      result.actions = await shareActions(page, panel, targets);
    async function jump(entry, target) {
      await entry.click();
      await page.waitForTimeout(1600);
      const geometry = await target.evaluate((n) => {
        const rect = n.getBoundingClientRect();
        const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
        const x = Math.min(innerWidth - 1, Math.max(0, rect.left + Math.min(rect.width / 2, 80)));
        return {
          inView: rect.bottom > 0 && rect.top < innerHeight && rect.height > 0,
          uncovered: n.contains(document.elementFromPoint(x, y)),
        };
      });
      return { ...geometry, active: await entry.evaluate((n) => n.classList.contains("active")) };
    }
    result.jumps = [];
    for (const i of new Set([counts.length - 1, Math.floor(counts.length / 2), 0])) {
      result.jumps.push({ turn: i + 1, ...(await jump(rows.nth(i), targets.nth(i))) });
    }
    await panel.locator("#foldAll").click();
    result.jumps.push({
      lastSection: true,
      ...(await jump(children.last(), turns.locator(sections).last())),
    });
    await panel.locator("#toggle").click();
    const folded = await panel.locator("nav").isHidden();
    await panel.locator("#toggle").click();
    result.toggle = folded && (await panel.locator("nav").isVisible());
    const countLabel = panel.locator("#count");
    await countLabel.hover();
    result.claimsFull = (await countLabel.textContent())?.includes("已完整");
    result.indexedCount = (await countLabel.textContent()) === `已收录 ${result.parents} 轮`;
    result.explainsTotal = /未获取.*总轮数/.test((await countLabel.getAttribute("title")) ?? "");
    result.totalProvided = await turns.first().evaluate((el) => {
      const root = el.closest("main,[role=main],chat-window") ?? document.body;
      return Number(root.dataset.totalTurns) > 0;
    });
    if (process.argv.includes("--details")) {
      result.mountedUploadTurns = await targets.evaluateAll(
        (nodes) =>
          nodes.filter((n) =>
            n.querySelector(
              "img,[data-file-id],file-preview,user-query-file-preview,image-preview",
            ),
          ).length,
      );
      result.uploadWithoutText = await targets.evaluateAll(
        (nodes) =>
          nodes.filter((n) => {
            if (
              !n.querySelector(
                "img,[data-file-id],file-preview,user-query-file-preview,image-preview",
              )
            )
              return false;
            const q = n.querySelector(".query-text")?.cloneNode(true);
            q?.querySelectorAll(".cdk-visually-hidden,.sr-only,.visually-hidden,button").forEach(
              (el) => {
                el.remove();
              },
            );
            return !q?.textContent.trim();
          }).length,
      );
      result.attachmentLabels = await rows.evaluateAll(
        (nodes) => nodes.filter((n) => /^(?:文件 · |\d+ (?:张图片|个文件))/.test(n.title)).length,
      );
      const hasUserText = await targets.evaluateAll((nodes) =>
        nodes.map((n) =>
          Array.from(n.querySelectorAll(".query-text-line")).some(
            (line) => !!line.textContent.trim(),
          ),
        ),
      );
      const mediaLabels = await rows.evaluateAll((nodes) =>
        nodes.map((n) => /^(?:文件 · |\d+ (?:张图片|个文件)|附件提问 )/.test(n.title)),
      );
      result.textReplacedByAttachment = hasUserText.filter(
        (typed, i) => typed && mediaLabels[i],
      ).length;
      result.fallbackTitles = await rows.evaluateAll(
        (nodes) => nodes.filter((n) => /^附件提问 /.test(n.title)).length,
      );
      result.emptyEntries = await rows.evaluateAll(
        (nodes) => nodes.filter((n) => !n.title.trim()).length,
      );
      const folds = panel.locator(".fold");
      for (let i = 0; i < result.parents; i++) {
        const fold = folds.nth(i);
        if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
        await fold.click();
      }
      await page.waitForTimeout(800);
      result.detailCount = await panel.locator(".answer-detail").count();
      result.excerptRoles = await panel
        .locator(".answer-detail > div")
        .evaluateAll(
          (nodes) =>
            nodes.filter((n) =>
              /^(?:Gemini\s*说|Gemini said)(?:\s|[：:]|$)/iu.test(n.textContent.trim()),
            ).length,
        );
      result.withExcerpt = await panel
        .locator(".answer-detail > div")
        .evaluateAll(
          (nodes) =>
            nodes.filter(
              (n) =>
                n.textContent.trim() &&
                !/^(正在读取回答|暂无文字摘录|网页暂未显示回答|扫描时未读到)/.test(n.textContent),
            ).length,
        );
    }
    result.passed =
      (!process.argv.includes("--actions") || result.actions?.passed === true) &&
      (!process.argv.includes("--details") ||
        (result.detailCount === result.parents &&
          result.withExcerpt > 0 &&
          !result.panelRoles &&
          !result.emptyEntries &&
          !result.textReplacedByAttachment &&
          !result.excerptRoles)) &&
      result.settled &&
      (result.totalProvided ||
        (result.indexedCount && result.explainsTotal && !result.claimsFull)) &&
      result.questions === result.parents &&
      result.answers === result.turns &&
      result.toggle &&
      result.jumps.every((j) => j.inView && j.uncovered && j.active);
  } catch (e) {
    result.error = e.message?.match(/net::ERR_[A-Z_]+/)?.[0] ?? e.name;
    result.line = e.stack?.match(/public-gemini\.mjs:(\d+)/)?.[1];
  } finally {
    await context?.close();
  }
  return result;
}
const channels = ["chrome", "msedge"];
const selected = process.argv[2];
if (selected && !channels.includes(selected)) process.exit(2);
for (const channel of selected ? [selected] : channels) {
  const report = await check(channel);
  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (!report.passed) process.exitCode = 1;
}
