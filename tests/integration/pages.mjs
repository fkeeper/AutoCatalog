import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

export const sites = ["https://chatgpt.com/c/", "https://gemini.google.com/app/"];
export function messages(site, first, last, tag = "") {
  const [ask, answer] =
    site === sites[0]
      ? ["div data-message-author-role=user", "div data-message-author-role=assistant"]
      : ["user-query", "model-response"];
  const node = (type, id, text) =>
    `<${type} data-message-id="${id}" style="display:block;min-height:180px">${text}</${type.split(" ")[0]}>`;
  let html = "";
  for (let i = first; i <= last; i++) {
    html +=
      node(ask, `q${i}`, `${tag}问题${i}`) +
      node(answer, `r${i}`, `<h2>步骤${i}</h2><p>BODY_MARKER</p><h3>样例${i}</h3>`);
  }
  return html;
}
export function fixture(site, first, last, total, account = "") {
  return `<!doctype html><meta charset="utf-8"><style>body{margin:0}h2,h3{margin:0}main{padding-bottom:95vh}</style><textarea>草稿</textarea><main data-start-turn="${first}" data-total-turns="${total}" data-account-id="${account}">${messages(site, first, last)}</main>`;
}
export async function launch(channel, path = resolve("dist/extension"), profile = "") {
  const context = await chromium.launchPersistentContext(profile, {
    channel,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path });
    const page = context.pages()[0];
    return { context, id, page, f: page.frameLocator('iframe[title="AutoCatalog"]') };
  } catch (e) {
    await context.close();
    throw e;
  }
}
export async function openPanel(f) {
  await f.locator("#toggle").click();
  await expect(f.locator("nav")).toBeVisible();
  // The host and extension frame render in separate processes. Wait for
  // the expanded frame's hit area before immediately clicking its actions.
  await expect.poll(() => f.locator("body").evaluate(() => innerWidth)).toBeGreaterThan(48);
  await f.locator("body").evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );
}
export async function rename(f, index, text) {
  await f.locator(".rename").nth(index).click();
  await f.locator("#alias").fill(text);
  await f.getByRole("button", { name: "保存", exact: true }).click();
  if (text) await expect(f.locator(".entry").nth(index)).toContainText(text);
}
export async function range(page, site, first, last, total, tag = "") {
  return page.locator("main").evaluate(
    (main, args) => {
      main.dataset.startTurn = String(args.first);
      main.dataset.totalTurns = String(args.total);
      main.innerHTML = args.html;
      return Date.now();
    },
    { first, total, html: messages(site, first, last, tag) },
  );
}
export function labels(first, last, tag = "") {
  const titles = [];
  for (let i = first; i <= last; i++) titles.push(`${tag}问题${i}`, `步骤${i}`, `样例${i}`);
  return titles;
}
export const titles = (f) => f.locator(".entry").evaluateAll((nodes) => nodes.map((n) => n.title));
