import { expect, test } from "@playwright/test";
import { launch, sites, titles } from "../integration/pages.mjs";

test("attachment-only turns are navigable, mixed uploads stay single, and assistant or draft images stay out", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `
      <aside><img alt="Uploaded image"></aside>
      <main>
      <article data-testid="conversation-turn-1"><button data-file-id="f1"><span>实验报告.pdf</span><small>PDF</small></button></article>
      <article data-turn="assistant"><p>文件答复</p><img alt="Generated image"></article>
      <section data-turn-id="t2"><button><img alt="已上传的图片"></button></section>
      <div class="agent-turn"><div data-thinking>思考</div></div>
      <div class="markdown"><p>图片答复</p></div>
      <div data-user-message-attachments><button data-attachment-id="f2" data-file-name="表格.xlsx"></button></div>
      <div class="markdown"><p>表格答复</p></div>
      <article data-turn-id="t4"><img alt="Uploaded image"><div data-user-message-bubble>看看图片</div><div data-user-message-copy>看看图片</div></article>
      <div class="markdown"><img alt="Uploaded image"><p>混合答复</p></div>
      <article data-message-author-role="user"><img alt="photo.png"><img alt="photo2.png"></article>
      <article data-turn="assistant"><p>多图答复</p></article>
      <div><button><img alt="Uploaded image"></button></div>
      <div class="markdown"><p>单图答复</p></div>
      <div data-user-message-attachments><button data-file-name="代码.py"></button></div><div data-user-message-bubble>程序报错</div>
      <div class="markdown"><p>程序答复</p></div>
      <div id="composer"><form><article><button data-file-id="pending">草稿.pdf</button></article></form></div>
      <article hidden><img alt="Uploaded image"></article><article><img alt="avatar"></article></main>`,
      }),
    );
    await page.goto(`${sites[0]}media`);
    await expect(f.locator(".tick")).toHaveCount(7);
    const names = await titles(f);
    expect(names[0]).toContain("实验报告.pdf");
    expect(names[1]).toContain("图片");
    expect(names[2]).toContain("表格.xlsx");
    expect(names[3]).toBe("看看图片");
    expect(names[4]).toMatch(/2.*图|图.*2/);
    expect(names[5]).toContain("图片");
    expect(names[6]).toBe("程序报错");
    await f.locator("#toggle").click();
    for (const [i, text] of [
      "文件答复",
      "图片答复",
      "表格答复",
      "混合答复",
      "多图答复",
      "单图答复",
      "程序答复",
    ].entries()) {
      await f.locator(".fold").nth(i).click();
      await expect(f.locator(".answer-detail").nth(i)).toContainText(text);
    }
  } finally {
    await context.close();
  }
});

test("reflow and a new render ID preserve one row, genuine repeats and updated answers", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, page, f } = await launch(info.project.name);
  try {
    await context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: '<main style="height:440px;overflow:auto;overflow-anchor:none"><div id="pad"></div><div id="rows"></div><div style="height:2600px"></div></main>',
      }),
    );
    await page.goto(`${sites[0]}reflow`);
    const windowAt = async (offset, slot, stable = false) =>
      page.locator("main").evaluate(
        (main, { offset, slot, stable }) => {
          document.getElementById("pad").style.height = `${offset}px`;
          document.getElementById("rows").innerHTML = [1, 2, 3]
            .map(
              (i) => `<section style="height:400px" ${i === 1 ? 'data-turn-id="p1"' : ""}>
       <div data-user-message-bubble ${stable && i === 1 ? 'data-message-id="hydrated"' : ""}>${i === 1 ? "唯一提问" : "同一句"}</div>
       <div class="markdown"><p>第${i}条答复</p></div></section>`,
            )
            .join("");
          main.scrollTop = slot;
        },
        { offset, slot, stable },
      );
    await windowAt(120, 80);
    await expect(f.locator(".tick")).toHaveCount(3);
    await f.locator("#toggle").click();
    await f.locator(".fold").nth(1).click();
    await expect(f.locator(".answer-detail")).toContainText("第2条答复");
    await windowAt(0, 0, true);
    await page.waitForTimeout(350);
    await expect.poll(() => titles(f)).toEqual(["唯一提问", "同一句", "同一句"]);
    await expect(f.locator(".answer-detail")).toContainText("第2条答复");
    await windowAt(100, 75, false);
    await page.waitForTimeout(350);
    await expect.poll(() => titles(f)).toEqual(["唯一提问", "同一句", "同一句"]);
    await page
      .locator(".markdown")
      .nth(1)
      .evaluate((el) => (el.innerHTML = "<p>更新后的答复</p>"));
    await expect(f.locator(".answer-detail")).toContainText("更新后的答复");
    await page.locator("main").evaluate((main) => {
      main.dataset.branchId = "new";
      document.getElementById("rows").innerHTML = "<div data-user-message-bubble>同一句</div>";
    });
    await expect.poll(() => titles(f)).toEqual(["同一句"]);
    await f.locator("#toggle").click();
    await f.locator(".fold").first().click();
    await expect(f.locator(".answer-detail")).toContainText("暂未显示回答");
  } finally {
    await context.close();
  }
});
