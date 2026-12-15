// Exercise the same repeat click on both public samples. Read the target
// geometry from the host page, independently of the panel's numbering.
export async function shareActions(page, frame, targets) {
  const entries = frame.locator(".row:not(.child) .entry");
  const count = await targets.count();
  if (count < 16 || count !== (await entries.count())) return { passed: false, count };
  const hits = [];
  for (const turn of [14, 16, 16, 14]) {
    const entry = entries.nth(turn - 1);
    await entry.click();
    await page.waitForTimeout(1600);
    const geometry = await targets.nth(turn - 1).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = el.getBoundingClientRect();
      const rect = box.height ? box : range.getBoundingClientRect();
      const visible =
        rect.bottom > 0 &&
        rect.top < innerHeight &&
        rect.height > 0 &&
        !el.querySelector("[data-transcript-spacer]");
      return { visible, top: Math.round(rect.top) };
    });
    const active = (await entry.getAttribute("aria-current")) === "location";
    hits.push({ turn, ...geometry, active });
  }
  // A real primary click on plain transcript text only. Never click links,
  // controls, media, or a region that could submit something.
  const point = await page.evaluate(() => {
    for (let y = 120; y < innerHeight - 100; y += 12) {
      for (let x = innerWidth * 0.36; x < innerWidth * 0.65; x += 20) {
        const n = document.elementFromPoint(x, y);
        if (
          !n?.matches("p,li,strong,em") ||
          !n.closest("main,share-turn-viewer,[data-conversation-transcript]")
        )
          continue;
        if (
          n.closest(
            "a,button,form,[role=button],[role=link],[onclick],[tabindex]:not([tabindex='-1']),[contenteditable],nav,aside",
          ) ||
          getComputedStyle(n).cursor === "pointer"
        )
          continue;
        return { x, y };
      }
    }
  });
  let collapsed = false;
  if (point) {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(400);
    collapsed = await frame.locator("nav").isHidden();
    if (collapsed) {
      await frame.locator("#toggle").click();
      await frame.locator("nav").waitFor({ state: "visible", timeout: 2500 });
    }
  }
  return {
    hits,
    clicked: !!point,
    collapsed,
    passed:
      hits.every((h) => h.visible && h.active) &&
      collapsed &&
      (await frame.locator("nav").isVisible()),
  };
}
