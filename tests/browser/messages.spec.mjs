import { expect, test } from "@playwright/test";
import { launch, openPanel, sites, titles } from "../integration/pages.mjs";

test("Gemini keeps visible aria-hidden query lines and classifies image previews", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, f } = await open(
    info.project.name,
    sites[1],
    `
    <user-query><user-query-file-preview><button><img alt=""></button></user-query-file-preview>
      <div class="query-text"><h5 class="cdk-visually-hidden">我说</h5><p aria-hidden="true" class="query-text-line">这张图</p><p class="query-text-line" aria-hidden="true">怎么理解？</p></div></user-query>
    <model-response><p>答复</p></model-response>
    <user-query><user-query-file-preview><button aria-label="查看图片"><img alt="图像"></button></user-query-file-preview><user-query-file-preview><button><img alt="预览"></button></user-query-file-preview><div class="query-text"><span class="cdk-visually-hidden">你说</span></div></user-query>
    <model-response><p>两张图片</p></model-response>
    <user-query><user-query-file-preview><button aria-label="打开文件 课件.docx"><span class="file-name">课件.docx</span></button></user-query-file-preview><div class="query-text"><h5>你说</h5></div></user-query>
    <model-response><p>文件答复</p></model-response>
    <user-query><div class="query-text"><span class="cdk-visually-hidden">You said</span><span aria-hidden="true">继续</span></div></user-query>
    <model-response><p>下一步</p></model-response>
    <user-query><user-query-file-preview><button aria-label="预览图片"></button></user-query-file-preview></user-query>
    <model-response><p>只有预览按钮</p></model-response>
    <user-query><user-query-file-preview><file-preview data-file-name="示意图.png"></file-preview></user-query-file-preview></user-query>
    <model-response><p>只有文件名</p></model-response>
  `,
  );
  try {
    await expect
      .poll(() => titles(f))
      .toEqual([
        "这张图 怎么理解？",
        "2 张图片",
        "文件 · 课件.docx",
        "继续",
        "1 张图片",
        "1 张图片",
      ]);
  } finally {
    await context.close();
  }
});

async function open(channel, site, html) {
  const session = await launch(channel);
  try {
    await session.context.route(/^https?:/, (r) =>
      r.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<!doctype html><main>${html}</main>`,
      }),
    );
    await session.page.goto(`${site}only-files`);
    return session;
  } catch (e) {
    await session.context.close();
    throw e;
  }
}

test("ChatGPT groups standalone upload controls in the user half of a key, never in a reply or draft", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { page, context, f } = await open(
    info.project.name,
    sites[0],
    `
    <div data-turn-key="k1"><div><button aria-label="打开文件 报告.pdf"><span>报告.pdf</span><span>PDF</span></button></div><div><p>答复一</p></div></div>
    <div data-turn-key="k2"><div><button><img alt="图片"></button><button><img alt="photo.jpg"></button></div><div><p>答复二</p><img alt="插图"></div></div>
    <div data-turn-key="k3"><div data-user-message-attachments><button data-testid="attachment"><span>附件.csv</span></button></div><div class="markdown"><p>答复三</p></div></div>
    <div data-turn-key="k4"><div><button><img alt="preview"></button><div data-user-message-bubble>混合</div></div><div><p>答复四</p><button data-file-name="回答生成.xlsx"></button></div></div>
    <div data-turn-key="k5"><div data-content-search-unit-key="u"><span data-conversation-role="user">你说：</span><div><button data-testid="file-thumbnail" title="资料.zip"></button></div></div><div class="markdown"><p>答复五</p></div></div>
    <div data-turn-key="k6"><div><button aria-label="查看图片"><img alt=""></button></div><div><p>答复六</p></div></div>
    <form><button title="草稿.pdf"></button><img alt="图片"></form>
    <div class="markdown"><button data-file-name="生成.pdf"></button></div>
    <div data-turn-key="k7"><div><img alt="avatar"></div><div class="markdown"><img alt="图片"></div></div>
  `,
  );
  try {
    await expect
      .poll(() => titles(f))
      .toEqual([
        "文件 · 报告.pdf",
        "2 张图片",
        "文件 · 附件.csv",
        "混合",
        "文件 · 资料.zip",
        "1 张图片",
      ]);
    await openPanel(f);
    await f.locator("#foldAll").click();
    for (const [i, text] of ["一", "二", "三", "四", "五", "六"].entries())
      await expect(f.locator(".answer-detail").nth(i)).toContainText(`答复${text}`);
    await f.locator(".entry").nth(1).click();
    await expect(page.locator("[data-turn-key=k2] button").first()).toBeInViewport();
  } finally {
    await context.close();
  }
});

test("ChatGPT keeps sent previews beside an empty bubble and outside key wrappers", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, f } = await open(
    info.project.name,
    sites[0],
    `
    <div data-turn-key="a"><div><button aria-label="查看附件 教案.pdf"></button><div data-user-message-bubble></div></div><div><p>教案答复</p></div></div>
    <article data-turn-id="b"><div role="button"><div class="truncate">课表.xlsx</div><div>文件</div></div></article><div class="markdown"><p>表格答复</p></div>
    <article data-testid="conversation-turn-c"><button><img alt=""></button></article><div class="markdown"><p>图片答复</p></div>
    <div data-message-author-role="user"><button data-file-name="open-source.xyz"></button><span data-transcript-spacer></span></div>
    <div data-message-author-role="assistant"><p>占位答复</p></div>
    <article data-message-author-role="user"><div data-user-message-bubble><button data-testid="file-chip"><span>openNotes.pdf</span><span>PDF</span></button></div></article>
    <div data-turn="assistant"><p>文件答复</p></div>
    <div data-user-message-files><button aria-label="查看文件"></button></div><div class="markdown"><p>无名文件</p></div>
    <div data-user-message-attachments><button aria-label="预览图片"></button></div><div class="markdown"><p>图片按钮</p></div>
    <article><p>普通文章</p><button><img alt="封面"></button></article>
    <article><button><img alt="avatar"></button></article>
    <aside><button title="菜单.pdf"></button></aside>
  `,
  );
  try {
    await expect
      .poll(() => titles(f))
      .toEqual([
        "文件 · 教案.pdf",
        "文件 · 课表.xlsx",
        "1 张图片",
        "文件 · open-source.xyz",
        "文件 · openNotes.pdf",
        "1 个文件",
        "1 张图片",
      ]);
    await openPanel(f);
    await f.locator("#foldAll").click();
    await expect(f.locator(".answer-detail > div")).toHaveText([
      "教案答复",
      "表格答复",
      "图片答复",
      "占位答复",
      "文件答复",
      "无名文件",
      "图片按钮",
    ]);
  } finally {
    await context.close();
  }
});

test("Gemini groups file-only user previews in their respective turns", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  const { context, f } = await open(
    info.project.name,
    sites[1],
    `
    <div class="conversation-container"><user-query-file-preview><file-preview data-file-name="练习题.tex"></file-preview></user-query-file-preview><user-query><div class="query-text"><h5 class="cdk-visually-hidden">我说</h5></div></user-query><model-response>文档</model-response></div>
    <div class="conversation-container"><user-query-file-preview><button aria-label="查看图片"><img alt="" aria-hidden="true"></button></user-query-file-preview><model-response>看图</model-response></div>
    <div class="conversation-container"><user-query-file-preview><button><img alt="图片"></button></user-query-file-preview><user-query><p class="query-text-line">这个如何？</p></user-query><model-response>有正文</model-response></div>
    <div class="conversation-container"><model-response><user-query-file-preview data-file-name="生成.txt"></user-query-file-preview></model-response></div>
    <form><user-query-file-preview><img alt="图片"></user-query-file-preview></form>`,
  );
  try {
    await expect.poll(() => titles(f)).toEqual(["文件 · 练习题.tex", "1 张图片", "这个如何？"]);
    await openPanel(f);
    await f.locator("#foldAll").click();
    await expect(f.locator(".answer-detail > div")).toHaveText(["文档", "看图", "有正文"]);
  } finally {
    await context.close();
  }
});

for (const site of [sites[1], "https://gemini.google.com/share/"])
  test(`Gemini ignores role labels, keeps spoken text and indexes uploads on ${site}`, async ({
    browserName,
  }, info) => {
    expect(browserName).toBe("chromium");
    const share = site.includes("share");
    const response = share ? "response-container" : "model-response";
    const pair = (q, a) =>
      `<share-turn-viewer><user-query><h5 class="cdk-visually-hidden">我说：</h5>${q}</user-query><${response}><h2>Gemini 说：</h2><message-content>${a}</message-content></${response}></share-turn-viewer>`;
    const { context, f } = await open(
      info.project.name,
      site,
      [
        pair(
          '<div class="query-text"><span class="cdk-visually-hidden">你说</span><p>我说的是目录</p></div>',
          '<span class="visually-hidden">Gemini 说</span><p>保留这段话</p><h2>真正的小节</h2>',
        ),
        pair(
          '<user-query-file-preview><file-preview><span class="file-name">课程.pdf</span><span>PDF</span></file-preview></user-query-file-preview><div class="query-text"></div>',
          "<h3>Gemini 说</h3><p>文件答复</p>",
        ),
        pair(
          '<div class="query-images"><img alt="image"><img alt="照片"></div>',
          "<p>Gemini said: 图片答复</p>",
        ),
        pair(
          '<image-preview><img alt=""></image-preview><div class="query-text">You said: 说明图片</div>',
          "<h2>Gemini 说法的区别</h2><p>解释</p>",
        ),
        pair("<span>我说</span><div>继续</div>", "<p>继续回答</p>"),
        pair('<file-preview aria-label="file"></file-preview>', "<p>无文件名</p>"),
      ].join(""),
    );
    try {
      await expect
        .poll(() => titles(f))
        .toEqual([
          "我说的是目录",
          "真正的小节",
          "文件 · 课程.pdf",
          "2 张图片",
          "说明图片",
          "Gemini 说法的区别",
          "继续",
          "1 个文件",
        ]);
      await f.locator(".tick").first().hover();
      await expect(f.locator("#excerpt")).toHaveText("保留这段话");
      await f.locator("#more").click();
      await f.locator("#foldAll").click();
      await expect(f.locator(".answer-detail > div")).toHaveText([
        "保留这段话",
        "文件答复",
        "图片答复",
        "解释",
        "继续回答",
        "无文件名",
      ]);
      await f.locator("#search").fill("Gemini 说：");
      await expect(f.locator(".entry")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
