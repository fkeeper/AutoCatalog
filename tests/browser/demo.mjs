import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { markup, sites } from "./markup.mjs";

// Use a fresh profile. Fulfill all page requests locally, even if a URL is mistyped.
const channel = process.argv[2] ?? "chrome";
if (!["chrome", "msedge"].includes(channel)) throw new Error("请选择 chrome 或 msedge");
const check = process.argv.includes("--check");
const context = await chromium.launchPersistentContext("", {
  channel,
  headless: check,
  serviceWorkers: "block",
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--enable-unsafe-extension-debugging"],
});
try {
  const cdp = await context.browser().newBrowserCDPSession();
  await cdp.send("Extensions.loadUnpacked", { path: resolve("dist/extension") });
  await context.route(/^https?:/, (route) => {
    const host = new URL(route.request().url()).hostname;
    if (!sites.includes(host)) return route.abort();
    const links = sites
      .map(
        (h, i) =>
          `<a href="https://${h}${["/c/demo", "/app/demo"][i]}">${["ChatGPT", "Gemini"][i]}</a>`,
      )
      .join(" · ");
    const body = markup(host).replace(
      "<main",
      `<title>AutoCatalog 合成演示</title>
   <style>body{font:16px/1.7 system-ui;color:#183836;background:#f6f8f8;margin:32px 354px 96px 6vw}
   main> * {padding:24px;margin-top:16px;border-radius:16px;background:white}
   main> :nth-child(odd){font-size:22px;background:#daeeec;min-height:64px!important}
   a{color:#006356}</style><strong>本地合成演示 · ${host}</strong><p>所有示例均由本机生成，请勿输入账号或密码。</p><nav>${links}</nav><main`,
    );
    return route.fulfill({ contentType: "text/html; charset=utf-8", body });
  });
  const page = context.pages()[0];
  await page.goto("https://chatgpt.com/c/demo");
  const entries = page.frameLocator('iframe[title="AutoCatalog"]').locator(".entry");
  await expect(entries).toHaveCount(6);
  if (check) {
    await page.getByRole("link", { name: "Gemini" }).click();
    await expect(entries).toHaveCount(6);
  } else await new Promise((done) => context.once("close", done));
} finally {
  await context.close();
}
