import { mkdir, writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { fixture, labels, launch, range, sites, titles } from "./pages.mjs";

await mkdir(".cache", { recursive: true });
const results = [];
for (const channel of ["chrome", "msedge"]) {
  // Release verification can exercise an unpacked ZIP instead of the dev build.
  const { context, page, f } = await launch(channel, process.argv[2]);
  try {
    await context.route(/^https?:/, (route) =>
      route.fulfill({ contentType: "text/html;charset=utf-8", body: fixture(sites[0], 1, 0, 0) }),
    );
    for (const site of sites) {
      await page.goto(`${site}start`);
      const result = {
        channel,
        version: context.browser().version(),
        site,
        small: [],
        large: [],
        stream: [],
        switches: 0,
      };
      const entries = f.locator(".entry");
      // The page and the extension frame use the same wall clock. Time from DOM publication
      // until the first row is actionable and the full set has appeared.
      for (const size of [100, 300]) {
        for (let n = 0; n < 3; n++) {
          if (n || size === 300) await page.goto(`${site}sample${size}-${n}`);
          const start = await range(page, site, 1, size, size);
          await entries.nth(size * 3 - 1).waitFor({ state: "attached", timeout: 10000 });
          await f.locator(".tick").first().click({ trial: true });
          const elapsed = Date.now() - start;
          (size === 100 ? result.small : result.large).push(elapsed);
          expect(await titles(f)).toEqual(labels(1, size));
        }
      }
      for (let i = 1; i <= 10; i++) {
        const start = await page.evaluate((i) => {
          const h = document.createElement("h3");
          h.textContent = `新增${i}`;
          document.querySelector("main").lastElementChild.append(h);
          return Date.now();
        }, i);
        await entries.nth(899 + i).waitFor({ state: "attached" });
        result.stream.push(Date.now() - start);
        expect(await entries.nth(899 + i).getAttribute("title")).toBe(`新增${i}`);
      }
      for (let i = 0; i < 30; i++) {
        const id = `会话${i}号`;
        await page.evaluate((n) => history.pushState(null, "", `switch${n}`), i);
        await range(page, site, 1, 3, 3, id);
        await f
          .locator(".entry")
          .filter({ hasText: `${id}问题1` })
          .waitFor({ state: "attached" });
        expect(await titles(f)).toEqual(labels(1, 3, id));
        result.switches++;
      }
      results.push(result);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      await writeFile(".cache/web-timing.json", JSON.stringify(results));
      if (
        result.small.some((x) => x > 2000) ||
        result.large.some((x) => x > 5000) ||
        result.stream.some((x) => x > 1000)
      )
        process.exitCode = 1;
    }
  } finally {
    await context.close();
  }
}
