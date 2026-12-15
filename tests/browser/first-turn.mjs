import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { shareActions } from "../integration/share-actions.mjs";

const report = (line) => process.stdout.write(`${line}\n`);

// Observe post-layout frames rather than inferring a stable jump from the
// final screenshot. Only aggregate time and geometry leave this page.
function watchJump(index) {
  const selector = "[data-conversation-transcript] [data-message-role=user]";
  let node = document.querySelectorAll(selector)[index];
  const samples = [];
  const ticks = new MessageChannel();
  const snap = getComputedStyle(document.documentElement).scrollSnapType;
  let snapChanges = 0;
  let frame;
  function record() {
    if (getComputedStyle(document.documentElement).scrollSnapType !== snap) snapChanges++;
    if (!node?.isConnected) node = document.querySelectorAll(selector)[index];
    const rect = node?.getBoundingClientRect();
    const visible = !!rect && rect.bottom > 0 && rect.top < innerHeight;
    const ready = visible && !node.querySelector("[data-transcript-spacer]");
    const bottom = scrollY + innerHeight >= document.scrollingElement.scrollHeight - 2;
    samples.push({ at: Date.now(), visible, ready, bottom, top: Math.round(rect?.top ?? 0) });
  }
  function schedule() {
    ticks.port2.postMessage(0);
    frame = requestAnimationFrame(schedule);
  }
  ticks.port1.onmessage = record;
  document.addEventListener("scroll", record, { passive: true });
  schedule();
  return (start) => {
    document.removeEventListener("scroll", record);
    cancelAnimationFrame(frame);
    ticks.port1.close();
    ticks.port2.close();
    record();
    let anchorMs = -1,
      textMs = -1,
      departures = 0,
      returnsToEnd = 0;
    let previous;
    let readyTop;
    let maxDriftPx = 0;
    let readySamples = 0;
    for (const sample of samples) {
      if (sample.at < start) continue;
      if (sample.visible && anchorMs < 0) anchorMs = sample.at - start;
      if (sample.ready) {
        if (textMs < 0) textMs = sample.at - start;
        readyTop ??= sample.top;
        maxDriftPx = Math.max(maxDriftPx, Math.abs(sample.top - readyTop));
        readySamples++;
      }
      if (previous?.visible && !sample.visible) departures++;
      if (anchorMs >= 0 && previous && !previous.bottom && sample.bottom) returnsToEnd++;
      previous = sample;
    }
    return { anchorMs, textMs, departures, returnsToEnd, readySamples, maxDriftPx, snapChanges };
  };
}

// Explicit diagnostic for one share URL. The temporary profile and all
// automation are owned by this process. Never print URLs or DOM text.
async function probe(page, allowed) {
  const frame = page.frameLocator('iframe[title="AutoCatalog"]');
  const rows = frame.locator(".row:not(.child) .entry");
  const load = frame.locator("#load");
  const check = () => {
    if (!allowed()) throw new Error("scope");
  };
  const wait = async (ms) => {
    await page.waitForTimeout(ms);
    check();
  };
  const visible = (index) =>
    page.evaluate((i) => {
      const items = document.querySelectorAll(
        "[data-conversation-transcript] [data-message-role=user], [data-message-author-role=user]",
      );
      const node = items[i];
      if (!node || node.querySelector("[data-transcript-spacer]")) return 0;
      const rect = node.getBoundingClientRect();
      return Number(rect.bottom > 0 && rect.top < innerHeight);
    }, index);
  async function sample(stage) {
    check();
    const geometry = await page.evaluate(() => {
      const items = document.querySelectorAll(
        "[data-conversation-transcript] [data-message-role=user], [data-message-author-role=user]",
      );
      const first = items[0];
      if (!first) return { mounted: 0 };
      let area = first.parentElement;
      while (
        area &&
        (!/auto|scroll/.test(getComputedStyle(area).overflowY) ||
          area.clientHeight >= area.scrollHeight)
      )
        area = area.parentElement;
      area ??= document.scrollingElement;
      const y = area === document.scrollingElement ? 0 : area.getBoundingClientRect().top;
      const rect = first.getBoundingClientRect();
      return {
        mounted: items.length,
        keyed: document.querySelectorAll("[data-turn-key]").length,
        scroll: Math.round(area.scrollTop),
        height: area.scrollHeight,
        screen: area.clientHeight,
        first: Math.round(rect.top - y),
        inView: Number(rect.bottom > y && rect.top < y + area.clientHeight),
        placeholder: Number(!!first.querySelector("[data-transcript-spacer]")),
      };
    });
    const stats = {
      stage,
      ...geometry,
      entries: await rows.count(),
      sections: await frame.locator(".row.child .entry").count(),
      pending: await rows.filter({ hasText: "待加载" }).count(),
      firstActive: await rows.first().evaluate((n) => Number(n.classList.contains("active"))),
    };
    report(JSON.stringify(stats));
    return stats;
  }
  await frame.locator(".tick").first().waitFor({ state: "visible", timeout: 60000 });
  const started = Date.now();
  const count = frame.locator("#count");
  const indexed = await count
    .filter({ hasText: "已读取页面提问" })
    .waitFor({ state: "attached", timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  report(
    JSON.stringify({
      indexed: Number(indexed),
      afterFirstTickMs: Date.now() - started,
      sinceNavigationMs: await page.evaluate(() => Math.round(performance.now())),
    }),
  );
  // Start early on the tenth question, or select the sixth as soon as
  // headings start rendering. The default waits for the layout to settle.
  const pointerDuring = process.argv.includes("--pointer-during");
  const during = pointerDuring || process.argv.includes("--during");
  const early = during || process.argv.includes("--early");
  const index = during ? 5 : 9;
  let movement;
  let pressedAt;
  if (early) {
    check();
    if (!indexed || (await rows.count()) <= index) throw new Error("index");
    if (await frame.locator("nav").isHidden()) await frame.locator("#toggle").click();
    movement = await page.evaluateHandle(watchJump, index);
    const stamp = await frame.locator("nav").evaluateHandle((nav, i) => {
      let stats;
      nav.addEventListener(
        "click",
        (event) => {
          stats = {
            time: Date.now(),
            trusted: Number(event.isTrusted),
            intended: Number(event.target === nav.querySelectorAll(".row:not(.child) .entry")[i]),
            clickSections: nav.querySelectorAll(".row.child").length,
          };
        },
        { capture: true, once: true },
      );
      return () => stats;
    }, index);
    if (during) {
      // Fire the extension's own navigation action when the first headings
      // appear. Playwright's pointer stability checks can outlast hydration.
      await frame.locator(".row.child").first().waitFor({ state: "attached", timeout: 120000 });
      check();
      if (pointerDuring) {
        // Avoid waiting for an unchanging box while the parent is hydrating.
        // A hit on anything except the requested button fails the probe.
        await rows.nth(index).click({ force: true, timeout: 30000 });
      } else
        await frame.locator("nav").evaluate((nav, i) => {
          nav.querySelectorAll(".row:not(.child) .entry")[i].click();
        }, index);
    } else {
      await sample("early");
      check();
      await rows.nth(index).click({ timeout: 120000 });
    }
    const click = await stamp.evaluate((read) => read());
    await stamp.dispose();
    if (!click?.intended || (pointerDuring && !click.trusted)) throw new Error("click");
    const { time, ...status } = click;
    pressedAt = time;
    report(JSON.stringify(status));
  }
  // ChatGPT can replace the initial transcript when hydration completes.
  let previous = "",
    quiet = 0;
  for (let step = 0; step < 60 && quiet < 5; step++) {
    await wait(2000);
    const signature = await page
      .evaluate(() => {
        const headings = document.querySelectorAll(
          "[data-assistant-markdown-root] :is(h2,h3),[data-message-author-role=assistant] :is(h2,h3)",
        ).length;
        return headings ? `${headings}/${document.scrollingElement.scrollHeight}` : "";
      })
      .catch(() => "");
    quiet = signature && signature === previous ? quiet + 1 : 0;
    previous = signature;
  }
  report(
    JSON.stringify({
      stable: Number(quiet === 5),
      sinceNavigationMs: await page.evaluate(() => Math.round(performance.now())),
    }),
  );
  if (early) {
    const stayed = await visible(index);
    const active = await rows.nth(index).evaluate((n) => Number(n.classList.contains("active")));
    const stats = await movement.evaluate((finish, start) => finish(start), pressedAt);
    await movement.dispose();
    report(JSON.stringify({ earlyJumpVisible: stayed, earlyActive: active, ...stats }));
    // Host layout can move an already reached slot. The extension keeps the
    // same item selected and lets the reader decide when to measure it again.
    if (!active || quiet < 5 || stats.anchorMs < 0 || stats.snapChanges) process.exitCode = 1;
    check();
    await rows.nth(index).click();
    await wait(1700);
    const retryVisible = await visible(index);
    const retryActive = await rows
      .nth(index)
      .evaluate((n) => Number(n.classList.contains("active")));
    report(JSON.stringify({ retryVisible, retryActive }));
    if (!retryVisible || !retryActive) process.exitCode = 1;
  }
  if (await frame.locator("nav").isHidden()) await frame.locator("#toggle").click();
  await rows.first().waitFor({ state: "visible" });
  const before = await sample("initial");
  if (indexed && process.argv.includes("--refresh")) {
    check();
    const started = Date.now();
    await frame.getByRole("button", { name: "刷新并加载完整目录" }).click();
    await frame.locator("output").filter({ hasText: "已刷新目录" }).waitFor();
    const refreshMs = Date.now() - started;
    await wait(500);
    const after = await sample("refreshed");
    const samePosition = Number(Math.abs(before.scroll - after.scroll) < 4);
    report(JSON.stringify({ refreshMs, samePosition }));
    if (!samePosition || after.entries !== before.entries || after.pending) process.exitCode = 1;
  } else if (
    !indexed &&
    !(await count.textContent())?.includes("已完整") &&
    (await load.isVisible())
  ) {
    check();
    const started = Date.now();
    await load.click();
    await frame.getByRole("button", { name: "刷新并加载完整目录" }).waitFor({ timeout: 195000 });
    report(JSON.stringify({ scanMs: Date.now() - started }));
    await wait(1500);
  } else
    report(
      JSON.stringify({
        autoIndex: Number((await count.textContent())?.includes("已读取页面提问")),
      }),
    );
  const scanned = await sample("scanned");
  // Inspect only availability. Never copy a sample or a conversation title
  // out of the browser, even if a navigation assertion fails.
  if (scanned.entries && indexed) {
    const fold = frame.locator(".fold").first();
    await fold.click();
    await wait(350);
    const preview = await frame
      .locator(".answer-detail")
      .evaluate((box) =>
        Number(
          box.querySelector("button")?.getAttribute("aria-label") === "查看回答" &&
            !box.firstElementChild?.textContent?.includes("暂无文字摘录"),
        ),
      );
    report(JSON.stringify({ firstAnswerPreview: preview }));
    await fold.click();
  }
  // Compare each entry against the independently enumerated user elements.
  // No message, attribute value, screenshot or identifier leaves the page.
  const hits = [];
  let tenthActive = 0;
  for (let i = scanned.entries - 1; i >= 0; i--) {
    check();
    await rows.nth(i).click();
    await wait(1700);
    const ok = await visible(i);
    hits[i] = ok;
    if (i === 9) {
      tenthActive = await rows.nth(i).evaluate((n) => Number(n.classList.contains("active")));
      report(
        JSON.stringify({
          tenthVisible: ok,
          tenthActive,
        }),
      );
    }
  }
  report(JSON.stringify({ hits }));
  check();
  if (process.argv.includes("--actions")) {
    const targets = page.locator(
      "[data-conversation-transcript] [data-message-role=user], [data-message-author-role=user]",
    );
    const actions = await shareActions(page, frame, targets);
    report(JSON.stringify({ actions }));
    if (!actions.passed) process.exitCode = 1;
    check();
  }
  await rows.first().click();
  await wait(2000);
  await sample("jump");
  await wait(5000);
  const jump = await sample("settled");
  check();
  await frame.locator("#top").click();
  await wait(3500);
  const top = await sample("top");
  report(
    JSON.stringify({
      extra: top.entries - scanned.entries,
      firstVisible: jump.inView,
      atTop: Number(top.scroll <= 2),
    }),
  );
  if (
    !hits.every(Boolean) ||
    !scanned.entries ||
    (scanned.entries >= 10 && !tenthActive) ||
    scanned.mounted !== scanned.entries ||
    scanned.pending ||
    !jump.inView ||
    !jump.firstActive ||
    top.scroll > 2
  )
    process.exitCode = 1;
}
let input = "";
for await (const chunk of process.stdin) input += chunk;
const link = input.trim();
if (!/^https:\/\/chatgpt\.com\/share\/[a-f0-9-]{36}$/.test(link)) process.exit(2);
let context;
let phase = "launch";
try {
  context = await chromium.launchPersistentContext("", {
    channel: "chrome",
    headless: false,
    viewport: null,
    args: [
      "--enable-unsafe-extension-debugging",
      "--window-size=1180,850",
      "--no-first-run",
      "--disable-sync",
    ],
    ignoreDefaultArgs: ["--disable-extensions"],
    acceptDownloads: false,
  });
  const cdp = await context.browser().newBrowserCDPSession();
  phase = "extension";
  await cdp.send("Extensions.loadUnpacked", {
    path: resolve(
      process.argv.includes("--package")
        ? "artifacts/AutoCatalog-0.1.0/extension"
        : "dist/extension",
    ),
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(15000);
  phase = "navigate";
  const response = await page.goto(link, { waitUntil: "domcontentloaded", timeout: 45000 });
  report(JSON.stringify({ http: response?.status(), version: context.browser().version() }));
  phase = "inspect";
  await probe(page, () => page.url().split(/[?#]/)[0] === link);
} catch (e) {
  report(
    JSON.stringify({ phase, error: e.name, line: e.stack?.match(/first-turn\.mjs:(\d+)/)?.[1] }),
  );
  process.exitCode = 1;
} finally {
  await context?.close();
}
