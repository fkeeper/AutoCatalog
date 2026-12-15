import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

for (const channel of ["chrome", "msedge"]) {
  const name = `com.autocatalog.test_${randomBytes(6).toString("hex")}`;
  const path = resolve(".cache", `extension-${name}`);
  await cp("dist/extension", path, { recursive: true });
  // Only the test host name changes. The loaded panel and content scripts are the build outputs.
  const worker = resolve(path, "worker.js");
  const source = await readFile(worker, "utf8");
  expect(source).toContain("com.autocatalog.local");
  await writeFile(worker, source.replace("com.autocatalog.local", name));
  await writeFile(resolve(path, "probe.html"), "<!doctype html><title>AutoCatalog test</title>");
  const context = await chromium.launchPersistentContext("", {
    channel,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    const protocol = await context.browser().newBrowserCDPSession();
    const { id } = await protocol.send("Extensions.loadUnpacked", { path });
    const args = ["-NoProfile", "-File", "tests/native/registration.ps1", channel, id, name];
    execFileSync("pwsh", args);
    try {
      const page = context.pages()[0];
      await page.goto(`chrome-extension://${id}/probe.html`);
      const replies = await page.evaluate(
        ({ host, channelName }) =>
          new Promise((resolve, reject) => {
            const port = chrome.runtime.connectNative(host);
            const data = [];
            const request = {
              version: 1,
              requestId: "r1",
              epoch: 1,
              operation: "hello",
              scope: {},
              payload: {},
            };
            const timer = setTimeout(() => reject(new Error("Handshake timeout")), 8000);
            port.onMessage.addListener((message) => {
              data.push(message);
              const scope = {
                platform: "chatgpt",
                account: "a".repeat(64),
                conversation: "b".repeat(64),
                endpoint: channelName,
              };
              if (data.length === 1)
                port.postMessage({
                  ...request,
                  scope,
                  operation: "setAnnotation",
                  payload: {
                    id: "c".repeat(64),
                    favorite: true,
                    revision: 0,
                    alias: "synthetic test",
                  },
                });
              if (data.length === 2)
                port.postMessage({
                  ...request,
                  scope: { ...scope, endpoint: channelName === "edge" ? "chrome" : "edge" },
                  operation: "readRecords",
                  payload: { offset: 0 },
                });
              if (data.length === 3) port.postMessage({ ...request, version: 99 });
            });
            port.onDisconnect.addListener(() => {
              clearTimeout(timer);
              const reason = chrome.runtime.lastError?.message;
              if (data.length !== 4)
                reject(new Error(`Only ${data.length} replies before disconnect: ${reason}`));
              else resolve(data);
            });
            port.postMessage(request);
          }),
        { host: name, channelName: channel === "chrome" ? "chrome" : "edge" },
      );
      expect(replies[0]).toMatchObject({ ok: true, requestId: "r1", version: 1, epoch: 1 });
      expect(replies[1]?.data?.saved).toBe(true);
      expect(replies[2]?.data?.annotations?.[0]?.alias).toBe("synthetic test");
      expect(replies[3]?.ok).toBe(false);
      await context.route("https://**/*", (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: '<main data-account-id="fixture"><div data-message-id="q" data-message-author-role="user">示例问题</div><div data-message-id="a" data-message-author-role="assistant"><h2>示例标题</h2></div></main>',
        }),
      );
      await page.goto("https://chatgpt.com/c/example");
      const panel = page.frameLocator('iframe[title="AutoCatalog"]');
      await expect(panel.locator("#sync")).toHaveText("本机记录已连接", { timeout: 10000 });
      await panel.locator("#toggle").click();
      await panel.locator(".star").last().click();
      await expect(panel.locator("output")).toContainText("已保存到本机");
      await page.reload();
      await expect(panel.locator(".star").last()).toHaveText("★");
      await page.locator("main").evaluate((el) => {
        el.dataset.accountId = "another";
      });
      await expect(panel.locator(".star").last()).toHaveText("☆");
      await expect(panel.locator("#sync")).toHaveText("本机记录已连接");
      await expect(panel.locator(".star").last()).toHaveText("☆");
      process.stdout.write(
        `${channel} handshake, rejection, disconnect, read/write, panel reload and isolation passed\n`,
      );
    } finally {
      execFileSync("pwsh", [...args, "-Unregister"]);
    }
  } finally {
    await context.close();
  }
}
