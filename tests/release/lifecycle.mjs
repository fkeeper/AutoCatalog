// Exercise a fresh extraction. Replace only the host name and user path in a
// disposable copy, so even a failed test cannot replace a personal registration.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect } from "@playwright/test";
import { fixture, launch, rename, sites } from "../integration/pages.mjs";

const name = `com.autocatalog.test_${randomBytes(6).toString("hex")}`;
const dir = resolve(".cache", name);
const pkg = join(dir, "package");
const host = join(dir, "NativeHost");
const infoPath = join(pkg, "sharing", "release.json");
const installer = join(pkg, "sharing", "Setup.ps1");
const worker = join(pkg, "extension", "worker.js");
const source = resolve(process.argv[2], "windows-x64");
const text = (path) => readFile(path, "utf8");
const prod = "com.autocatalog.local";
await mkdir(dir);
await cp(source, pkg, { recursive: true });
const meta = JSON.parse(await text(infoPath));
expect(meta.owner).toBe(prod);
meta.owner = name;
const script = (await text(installer))
  .replace(prod, name)
  .replace(/^\$base = .*$/m, "$base = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)");
expect(script).toContain("$base = Split-Path");
expect(script).not.toContain(prod);
await writeFile(installer, script);
const workerSource = await text(worker);
expect(workerSource).toContain(prod);
await writeFile(worker, workerSource.replace(prod, name));
await writeFile(infoPath, JSON.stringify(meta));
const faulty = join(pkg, "sharing", "Fault.ps1");
const injected = script.replace(
  "Set-Registration $key $install }",
  'Set-Registration $key $install; throw "SIMULATED" }',
);
expect(injected).not.toBe(script);
await writeFile(faulty, injected);
const ps = (command) =>
  execFileSync("pwsh", ["-NoProfile", "-Command", command], { encoding: "utf8" }).trim();
const keys = String.raw`'Google\Chrome','Microsoft\Edge' | ForEach-Object { $key="HKCU:\Software\$_\NativeMessagingHosts\HOSTNAME"; if(Test-Path -LiteralPath $key){(Get-Item -LiteralPath $key).GetValue('')} }`;
function registered(count) {
  const values = ps(keys.replace("HOSTNAME", name)).split(/\r?\n/).filter(Boolean);
  expect(values).toEqual(Array(count).fill(join(host, "host.json")));
}
function setup(action = "Install", file = installer, expected = "") {
  const r = spawnSync("pwsh", ["-NoProfile", "-File", file, "-Action", action], {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
  if (expected) {
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(expected);
  } else if (r.status !== 0) throw Error(r.stderr || String(r.error));
}
// Use the launchers as shipped, with the test copy's isolated PowerShell entry.
function launcher(action) {
  execFileSync("pwsh", ["-NoProfile", "-Command", `'x' | & .\\${action}.cmd; exit $LASTEXITCODE`], {
    cwd: join(pkg, "sharing"),
    windowsHide: true,
    timeout: 30000,
  });
}
const apps = [];
async function open(channel, path) {
  const b = await launch(channel, path);
  apps.push(b);
  expect(b.id).toBe(meta.id);
  return b;
}
async function visit(b, site, account) {
  await b.context.unrouteAll({ behavior: "wait" });
  await b.context.route(/^https?:/, (r) =>
    r.fulfill({ contentType: "text/html;charset=utf-8", body: fixture(site, 1, 30, 30, account) }),
  );
  await b.page.goto(`${site}case`);
  const ticks = b.f.locator(".tick");
  await expect(ticks).toHaveCount(30);
  if (account) await expect(b.f.locator("#sync")).toHaveText("本机记录已连接", { timeout: 10000 });
  return ticks;
}
async function close() {
  await Promise.all(apps.splice(0).map((b) => b.context.close()));
}
function handshake(version) {
  const message = Buffer.from(
    JSON.stringify({
      version,
      epoch: 1,
      requestId: "verify",
      operation: "hello",
      scope: {},
      payload: {},
    }),
  );
  const size = Buffer.alloc(4);
  size.writeUInt32LE(message.length);
  const reply = execFileSync(
    join(host, "AutoCatalog.NativeHost.exe"),
    [`chrome-extension://${meta.id}/`],
    { input: Buffer.concat([size, message]), windowsHide: true },
  );
  expect(reply.readUInt32LE()).toEqual(reply.length - 4);
  return JSON.parse(reply.subarray(4).toString());
}
registered(0);
try {
  // Load unmodified delivery bytes on both supported sites before isolating the bridge.
  for (const channel of ["chrome", "msedge"]) {
    const b = await open(channel, join(source, "extension"));
    for (const site of sites) {
      const ticks = await visit(b, site, "");
      await ticks.nth(4).hover();
      await expect(b.f.locator("#peek")).toContainText("问题5");
      await b.f.locator("#more").click();
      await expect(b.f.locator("nav")).toBeVisible();
      await b.f.locator(".entry").nth(12).click();
      await expect(b.page.locator("[data-message-id=q5]")).toBeInViewport();
    }
    await close();
  }
  process.stdout.write("Unmodified ZIP: identity and four web scenarios passed\n");
  setup("Install", faulty, "SIMULATED");
  registered(0);
  expect(await readdir(host)).toEqual([]);
  launcher("Install");
  registered(2);
  expect(handshake(meta.protocol).ok).toBe(true);
  expect(handshake(2).ok).toBe(false);
  process.stdout.write("First-install rollback, registration and protocol passed\n");
  const ext = join(pkg, "extension");
  const chrome = await open("chrome", ext);
  for (const site of sites) {
    const ticks = await visit(chrome, site, "synthetic");
    await ticks.nth(4).hover();
    await chrome.f.locator("#save").click();
    await expect(ticks.nth(4)).toHaveClass(/marked/);
    await chrome.f.locator("#more").click();
    await rename(chrome.f, 12, "来自Chrome");
    await chrome.f.locator(".star").nth(13).click();
    await expect(chrome.f.locator(".star").nth(13)).toHaveText("★");
  }
  await close();
  const db = join(host, "records.db");
  const data = await readFile(db);
  expect(data.length).toBeGreaterThan(0);
  const keep = join(host, "unrelated.txt");
  await writeFile(keep, "untouched");
  const old = join(host, "release.json");
  // Simulate a previous installation marker with the same database schema.
  await writeFile(old, JSON.stringify({ ...meta, version: "0.0.9" }));
  setup("Install", faulty, "SIMULATED");
  expect(JSON.parse(await text(old)).version).toBe("0.0.9");
  registered(2);
  const broken = structuredClone(meta);
  broken.hashes["AutoCatalog.NativeHost.dll"] = "0".repeat(64);
  await writeFile(infoPath, JSON.stringify(broken));
  setup("Install", installer, "AutoCatalog.NativeHost.dll");
  await writeFile(infoPath, JSON.stringify(meta));
  setup();
  expect(JSON.parse(await text(old)).version).toBe(meta.version);
  registered(2);
  expect((await readFile(db)).equals(data)).toBe(true);
  const edge = await open("msedge", ext);
  for (const site of sites) {
    const ticks = await visit(edge, site, "synthetic");
    await expect(ticks.nth(4)).toHaveClass(/marked/);
    await edge.f.locator("#toggle").click();
    await expect(edge.f.locator(".entry").nth(12)).toContainText("来自Chrome");
    await expect(edge.f.locator(".star").nth(13)).toHaveText("★");
    await rename(edge.f, 12, "来自Edge");
    await edge.f.locator(".star").nth(13).click();
    await expect(edge.f.locator(".star").nth(13)).toHaveText("☆");
  }
  await close();
  const reopened = await open("chrome", ext);
  for (const site of sites) {
    await visit(reopened, site, "synthetic");
    await expect(reopened.f.locator(".entry").nth(12)).toContainText("来自Edge");
    await expect(reopened.f.locator(".star").nth(13)).toHaveText("☆");
  }
  await close();
  process.stdout.write("Upgrade simulation, bad checksum, restored data and shared marks passed\n");
  const saved = await readFile(db);
  launcher("Uninstall");
  registered(0);
  expect((await readFile(db)).equals(saved)).toBe(true);
  expect(await text(keep)).toBe("untouched");
  expect((await readdir(host)).filter((n) => !n.startsWith("records.db"))).toEqual([
    "unrelated.txt",
  ]);
  process.stdout.write("Uninstall preserved data and unrelated file\n");
} finally {
  await close();
  setup("Uninstall");
  registered(0);
}
