import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdtempDisposable, readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect } from "@playwright/test";
import { fixture, launch, rename, sites } from "../integration/pages.mjs";

const name = `com.autocatalog.test_${randomBytes(6).toString("hex")}`;
const path = resolve(".cache", `extension-${name}`);
await using profiles = await mkdtempDisposable(resolve(".cache", "isolated-profiles-"));
await cp("dist/extension", path, { recursive: true });
const file = resolve(path, "worker.js");
const worker = await readFile(file, "utf8");
expect(worker).toContain("com.autocatalog.local");
await writeFile(file, worker.replace("com.autocatalog.local", name));
const browsers = [],
  registered = [],
  unexpected = [];
function register(args, option = []) {
  execFileSync("pwsh", [...args, ...option]);
}
async function visit(b, site, account = "test", conversation = "case") {
  b.account = account;
  await b.page.goto(site + conversation);
  await expect(b.f.locator("#sync")).toHaveText("本机记录已连接", { timeout: 12000 });
}
async function setMark(b, index, enabled, alias) {
  const star = b.f.locator(".star").nth(index);
  await star.click();
  await expect(star).toHaveText(enabled ? "★" : "☆");
  await rename(b.f, index, alias);
  await expect(b.f.locator(".entry").nth(index)).toContainText(
    alias || (index === 72 ? "问题25" : "步骤25"),
  );
}
async function assertMark(b, enabled, alias) {
  for (const index of [72, 73]) {
    await expect(b.f.locator(".star").nth(index)).toHaveText(enabled ? "★" : "☆");
    await expect(b.f.locator(".entry").nth(index)).toContainText(
      enabled ? alias + index : index === 72 ? "问题25" : "步骤25",
    );
  }
}
async function position(b, turn, save) {
  const entry = b.f.locator(".entry").nth((turn - 1) * 3);
  if (save) await entry.click();
  await expect(entry).toHaveClass(/active/);
  await expect(b.page.locator(`[data-message-id="q${turn}"]`)).toBeInViewport();
  if (save) await b.page.waitForTimeout(1550);
}
async function start(channel, previous) {
  const b = await launch(channel, path, resolve(profiles.path, channel));
  browsers.push(b);
  if (previous) expect(b.id).toBe(previous.id);
  else {
    const args = ["-NoProfile", "-File", "tests/native/registration.ps1", channel, b.id, name];
    register(args, registered.length ? ["-ReuseTestHost"] : []);
    registered.push(args);
  }
  await b.context.route(/^https?:/, (route) => {
    const site = sites.find((s) => route.request().url().startsWith(s));
    if (!site || route.request().resourceType() !== "document") {
      unexpected.push(route.request().resourceType());
      return route.abort();
    }
    return route.fulfill({
      contentType: "text/html;charset=utf-8",
      body: fixture(site, 1, 55, 55, b.account),
    });
  });
  return b;
}
try {
  let chrome = await start("chrome");
  let edge = await start("msedge");
  for (const site of sites) {
    await visit(chrome, site);
    await expect(chrome.f.locator("nav")).toBeHidden();
    await chrome.f.locator("#toggle").click();
    const alias = "PRIVATE_LABEL";
    for (const index of [72, 73]) await setMark(chrome, index, true, alias + index);
    await position(chrome, 10, true);
    await visit(edge, site);
    if (await edge.f.locator("nav").isHidden()) await edge.f.locator("#toggle").click();
    await assertMark(edge, true, alias);
    await position(edge, 30, true);
    await chrome.f.locator("#toggle").click();
    await expect(chrome.f.locator("nav")).toBeHidden();
    await chrome.page.waitForTimeout(900);
    await Promise.all([chrome.context.close(), edge.context.close()]);
    chrome = await start("chrome", chrome);
    edge = await start("msedge", edge);
    await visit(chrome, site);
    await expect(chrome.f.locator("nav")).toBeHidden();
    await chrome.f.locator("#toggle").click();
    await position(chrome, 10, false);
    await visit(edge, site);
    await expect(edge.f.locator("nav")).toBeVisible();
    await position(edge, 30, false);
    await assertMark(edge, true, alias);
    // Same questions and titles must not link to a different platform, conversation or account.
    for (const args of [
      [site, "other"],
      [site, "test", "other"],
      [sites.find((s) => s !== site)],
    ]) {
      await visit(edge, ...args);
      await assertMark(edge, false);
      if (await edge.f.locator("nav").isHidden()) await edge.f.locator("#toggle").click();
      await edge.f.locator("#search").fill(alias);
      await expect(edge.f.locator(".entry")).toHaveCount(0);
      edge.page.once("dialog", (d) => d.accept());
      const pending = edge.page.waitForEvent("download", { timeout: 6000 });
      await edge.f.locator("#export").click();
      const md = await readFile(await (await pending).path(), "utf8");
      expect(md).not.toContain(alias);
      expect(md).not.toContain("BODY_MARKER");
    }
    await visit(edge, site);
    await position(edge, 30, false);
    if (site === sites[0] && process.argv.includes("--legacy-desktop")) {
      const desktop = resolve(
        "windows/AutoCatalog.Desktop/bin/Debug/net10.0-windows/AutoCatalog.Desktop.exe",
      );
      const probe = (mode) =>
        execFileSync(desktop, ["--shared-probe", name, mode], {
          timeout: 45000,
          windowsHide: true,
        });
      probe("forward");
      await visit(edge, site);
      await assertMark(edge, true, "FROM_WIN_A");
      for (const index of [72, 73]) await rename(edge.f, index, `EDGE_LABEL${index}`);
      probe("reverse");
      await visit(chrome, site);
      await assertMark(chrome, true, "FROM_WIN_B");
      await position(chrome, 10, false);
      // Edge still has the pre-desktop revision. Reject the stale click and
      // reload both marks before the explicit retry below.
      await edge.f.locator(".star").nth(72).click();
      await expect(edge.f.locator("output")).toContainText("已在其他窗口更新");
      await assertMark(edge, true, "FROM_WIN_B");
      process.stdout.write(
        "WPF shared round and heading, both browser directions and reading restore passed\n",
      );
    }
    if (!process.argv.includes("--legacy-desktop")) {
      for (const index of [72, 73]) await rename(edge.f, index, `EDGE_LABEL${index}`);
      await chrome.f.locator(".star").nth(72).click();
      await expect(chrome.f.locator("output")).toContainText("已在其他窗口更新");
      await assertMark(chrome, true, "EDGE_LABEL");
    }
    for (const index of [72, 73]) await setMark(edge, index, false, "");
    await visit(chrome, site);
    await assertMark(chrome, false);
    await position(chrome, 10, false);
    process.stdout.write(
      `${new URL(site).hostname} both directions, 10/30 restore and isolation passed\n`,
    );
  }
  const dir = resolve(".cache", name);
  for (const file of (await readdir(dir)).filter((f) => f.startsWith("records.db"))) {
    const data = await readFile(resolve(dir, file));
    for (const text of [
      "PRIVATE_LABEL",
      "EDGE_LABEL",
      "FROM_WIN",
      "BODY_MARKER",
      "问题25",
      "步骤25",
    ])
      for (const encoding of ["utf8", "utf16le"])
        expect(data.includes(Buffer.from(text, encoding))).toBe(false);
  }
  expect(unexpected).toEqual([]);
  // Remove the test registration while connected, then verify failure and recovery.
  const args = registered.at(-1);
  // Both vendors can resolve this host. Remove both test registrations.
  while (registered.length) {
    register(registered.at(-1), ["-Unregister"]);
    registered.pop();
  }
  await edge.f.locator(".star").first().click();
  await expect(edge.f.locator("output")).toContainText("暂不可用");
  await expect(edge.f.locator(".star").first()).toHaveText("☆");
  await expect(edge.page.locator("textarea")).toHaveValue("草稿");
  register(args, ["-ReuseTestHost"]);
  registered.push(args);
  await visit(edge, sites[1]);
  await expect(edge.f.locator(".star").first()).toHaveText("☆");
  process.stdout.write("Storage inspection, disconnect and reconnect passed\n");
} finally {
  try {
    await Promise.all(browsers.map((b) => b.context.close()));
  } finally {
    const failures = [];
    for (const args of registered.reverse()) {
      try {
        register(args, ["-Unregister"]);
      } catch (e) {
        failures.push(e);
      }
    }
    if (failures.length) {
      process.stderr.write(`Temporary registration cleanup failures: ${failures.length}\n`);
      process.exitCode = 1;
    }
  }
}
