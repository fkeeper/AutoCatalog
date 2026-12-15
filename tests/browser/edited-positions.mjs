import { resolve } from "node:path";
import { launch, openPanel, sites } from "../integration/pages.mjs";

// Manual stress run. The test never requests a real conversation.
// Set --previous for hosts that mount the current and preceding turns.
const report = (...values) => process.stdout.write(`${values.join(" ")}\n`);
const channel = process.argv[2] ?? "chrome";
if (!["chrome", "msedge"].includes(channel)) throw new Error("Choose chrome or msedge");
const packaged = process.argv.includes("--package");
const previous = process.argv.includes("--previous");
const length = 38;
const clicks = 48;
const padding = 34;
const { context, page, f } = await launch(
  channel,
  packaged ? resolve("artifacts/AutoCatalog-0.1.0/extension") : undefined,
);
try {
  await context.route(/^https?:/, (r) =>
    r.fulfill({
      contentType: "text/html;charset=utf-8",
      body: `<!doctype html><style>body,h2,p{margin:0}main{height:612px;overflow:auto;overflow-anchor:none}section{box-sizing:border-box}</style><main><div id="before"></div><div id="rows"></div><div id="tail"></div></main>`,
    }),
  );
  await page.goto(`${sites[0]}synthetic-geometry-mix`);
  const main = page.locator("main");
  await main.evaluate(
    (m, { length, previous, padding }) => {
      // Vary four answers before every click, including changes outside the current window.
      const sizes = Array.from({ length }, (_, i) => 812 + ((i * 1741 + 107) % 3390));
      const sum = (n) => sizes.slice(0, n).reduce((a, b) => a + b, 0);
      let signature = "",
        edited = false;
      const render = () => {
        const current = sizes.findIndex((_, i) => sum(i + 1) > m.scrollTop);
        const start = Math.max(0, Math.min(length - 2, current - Number(previous)));
        const key = `${start}-${edited}-${sizes.join(",")}`;
        if (signature === key) return;
        signature = key;
        document.querySelector("#before").style.height = `${sum(start)}px`;
        document.querySelector("#tail").style.height = `${sum(length) - sum(start + 2)}px`;
        document.querySelector("#rows").innerHTML = [start, start + 1]
          .map((i) => {
            const p = i % 2 === 0 ? padding : 8;
            return `<section data-test-probe="${i + 1}" style="padding-top:${p}px;height:${sizes[i]}px"><div data-content-search-unit-key="u${i}" style="height:42px"><span data-user-message-bubble>${i === 15 && edited ? "edited16" : i % 3 === 1 ? "again" : `Q${i + 1}`}</span></div><div class="markdown" style="height:${sizes[i] - p - 42}px"><h2>段${i + 1}</h2><p>答${i + 1}</p></div></section>`;
          })
          .join("");
      };
      m.addEventListener("scroll", () => {
        m.dataset.moves = String(Number(m.dataset.moves ?? 0) + 1);
        render();
      });
      m.addEventListener("edit", () => {
        edited = true;
        render();
      });
      m.addEventListener("reshape", ({ detail: i }) => {
        sizes[0] = 800 + ((i * 11387) % 22867);
        sizes[8] = 760 + ((i * 8343) % 18867);
        sizes[17] = 890 + ((i * 4717) % 32867);
        sizes[28] = 910 + ((i * 2545) % 6048);
        render();
      });
      render();
      m.scrollTop = m.scrollHeight;
      render();
    },
    { length, previous, padding },
  );
  await openPanel(f);
  const t0 = Date.now();
  await f.locator("#load").click();
  await f
    .locator("#count")
    .filter({ hasText: `${length} 轮 · 已扫描全页` })
    .waitFor({ timeout: 40000 });
  report("SCAN", JSON.stringify({ channel, packaged, previous, length, ms: Date.now() - t0 }));
  const rows = f.locator(".row:not(.child) .entry");
  let misses = 0;
  const stats = [];
  // A fixed sequence keeps the two layouts directly comparable.
  const sequence = [
    14, 16, 16, 14, 16, 38, 16, 1, 16, 5, 12, 2, 38, 10, 9, 28, 35, 3, 32, 1, 2, 37, 24, 11, 5, 33,
    16, 8, 23,
  ];
  for (let i = 0; i < clicks; i++) {
    const n = sequence[i] ?? ((i * 31 + Math.floor(i / 2) * 13) % length) + 1;
    await main.evaluate(
      (m, index) => m.dispatchEvent(new CustomEvent("reshape", { detail: index })),
      i * 5 + 1,
    );
    await page.waitForTimeout(160);
    const moves = await main.evaluate((m) => Number(m.dataset.moves ?? 0));
    const entry = rows.nth(n - 1);
    const start = Date.now();
    await entry.click({ timeout: 3000 });
    // A highlighted row alone cannot prove the host scrolled to that turn.
    const sample = () =>
      main.evaluate((m, wanted) => {
        const q = m.querySelector(`[data-test-probe="${wanted}"] [data-user-message-bubble]`);
        const rect = q?.getBoundingClientRect();
        return {
          ok: !!rect && rect.top >= -2 && rect.bottom <= m.clientHeight,
          window: [...m.querySelectorAll("[data-test-probe]")].map((n) =>
            Number(n.dataset.testProbe),
          ),
          y: m.scrollTop,
          h: m.scrollHeight,
          qTop: rect?.top,
          moves: Number(m.dataset.moves ?? 0),
        };
      }, n);
    let s = await sample();
    while (!s.ok && Date.now() - start < 5400) {
      await page.waitForTimeout(70);
      s = await sample();
    }
    const ms = Date.now() - start;
    await page.waitForTimeout(240);
    s = await sample();
    const active = (await entry.getAttribute("aria-current")) === "location";
    const count = await rows.count();
    stats.push({ ms, moves: s.moves - moves });
    if (!s.ok || !active || count !== length) {
      misses++;
      report("MISS", JSON.stringify({ n, i, s, active, count, ms }));
    }
    // Edit the selected sixteenth prompt, then navigate away and back repeatedly.
    if (i === 1) {
      await main.evaluate((m) => m.dispatchEvent(new Event("edit")));
      await page.waitForTimeout(470);
    }
    if (i >= 1) {
      const matches = (await rows.nth(15).getAttribute("title")) === "edited16";
      if (!matches) {
        misses++;
        report("STALE", JSON.stringify({ i, n }));
      }
    }
    if ((i + 1) % 12 === 0) report("PROGRESS", JSON.stringify({ completed: i + 1, misses }));
    if (misses >= 3) break;
  }
  const times = stats.map((o) => o.ms).sort((a, b) => a - b);
  report(
    "RESULT",
    JSON.stringify({
      channel,
      packaged,
      previous,
      padding,
      tests: stats.length,
      misses,
      median: times[Math.floor(times.length / 2)],
      max: Math.max(...times),
      moves: Math.max(...stats.map((o) => o.moves)),
    }),
  );
  if (misses || stats.length !== clicks) process.exitCode = 1;
} catch (error) {
  report("SYNTHETIC_ERROR", error.name, error.message.slice(0, 300));
  process.exitCode = 1;
} finally {
  await context.close();
}
