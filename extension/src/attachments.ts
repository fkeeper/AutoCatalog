// Only inspect in-page upload labels. Never read src/href, fetch an image,
// or open a file. Generic images are meaningful only in a known user turn.
const file =
  '[data-file-id],[data-file-name],[data-attachment-id],[data-testid="file-chip"],[data-testid="file-thumbnail"],[data-testid="attachment"],[data-testid^="attachment-"],[data-testid^="file-attachment"],[data-attachment],file-preview,.file-preview,[data-test-id="file-preview"],user-query-file-preview';
const uploadImage =
  'img[alt*="uploaded" i],img[alt*="上传"],img[alt*="上傳"],img[alt*="用户图片"],[data-testid="image-attachment"],[data-user-message-image],image-preview,[data-test-id="image-preview"]';
const hidden =
  "aside,nav,[hidden],[aria-hidden=true],form,textarea,[contenteditable=true],[role=textbox],#composer,[data-testid*=composer],[data-thinking],[data-cot],pre,code";
export const userUploads =
  "[data-user-message-attachments],[data-user-message-attachment],[data-user-message-files]";
export const standaloneUpload = `${uploadImage},${file}`;
const controls = "button,[role=button],a[download],.file-name,[data-testid=file-name]";
const fileAction =
  /^(?:(?:查看|打开|预览|下載|下载)\s*(?:文件|附件)|(?:open|view|preview|download) (?:file|attachment))$/iu;
const imageAction =
  /(?:查看|打开|预览)\s*(?:图片|图像)|(?:图片|图像)预览|(?:open|view|preview) image|image preview/iu;
const imageName = /\.(?:png|jpe?g|webp|avif|bmp|heic|gif|tiff?)$/iu;
const ignoreImage = /avatar|头像|頭像|emoji|generated image|生成的图/iu;
const ignoreUpload = `${hidden},[role=toolbar],[data-conversation-role=assistant],[data-message-author-role=assistant],[data-message-role=assistant],[data-turn=assistant],[data-assistant-markdown-root],.markdown,.agent-turn,model-response,response-container,message-content`;

// Some file cards expose the name only as a title or a separate line of
// text. Never use a URL as a filename or inspect the downloaded content.
function controlName(node: HTMLElement) {
  const candidates = [
    node.querySelector(".file-name,[data-file-name],.truncate,span")?.textContent,
    node.title,
    node.getAttribute("aria-label"),
    node.textContent,
  ];
  for (const value of candidates) {
    if (!value || value.length > 256) continue;
    const name = value
      .trim()
      .replace(
        /^(?:(?:打开|查看|预览|下載|下载)\s*(?:文件|附件)|(?:open|view|preview|download)(?:\s+file)?(?=[\s:：]))[:：]?\s*/iu,
        "",
      )
      .trim();
    if (
      !/[\\/]/u.test(name) &&
      /^.{1,148}\.(?:pdf|docx?|xlsx?|pptx?|csv|tsv|txt|md|rtf|json|xml|ya?ml|html?|py|js|ts|java|cpp|c|h|zip|rar|7z|tar|gz|mp3|wav|mp4|mov|ipynb|log)$/iu.test(
        name,
      )
    )
      return name;
  }
  return "";
}
function previewImage(node: HTMLElement) {
  if (node.matches(uploadImage) || node.tagName === "IMG") return true;
  if (imageAction.test(node.getAttribute("aria-label") ?? "")) return true;
  if (node.matches(file)) {
    const inner = node.querySelector<HTMLElement>("[data-file-name],.file-name");
    const name =
      node.dataset.fileName || inner?.dataset.fileName || inner?.textContent || node.title;
    if (name) return imageName.test(name.trim());
    const control = node.querySelector("button[aria-label],[role=button][aria-label]");
    return imageAction.test(control?.getAttribute("aria-label") ?? "");
  }
  return false;
}
function usable(node: HTMLElement) {
  if (node.closest(ignoreUpload)) return false;
  if (previewImage(node))
    return (
      !ignoreImage.test(node.getAttribute("alt") ?? "") &&
      !node.closest("[data-testid*=avatar],.avatar")
    );
  return (
    node.matches(file) ||
    fileAction.test(node.getAttribute("aria-label") ?? "") ||
    !!controlName(node)
  );
}

// In unlabelled pairs only the leading part can represent an upload.
// Never promote an image/file from a later response or its toolbar.
export function leadingUpload(anchor: HTMLElement) {
  const first = anchor.querySelector<HTMLElement>(
    ":scope > :not(.sr-only,script,style,[hidden],[aria-hidden=true])",
  );
  if (!first || first.matches("p,pre,code,blockquote,table")) return;
  const marked = anchor.querySelector<HTMLElement>(
    `${userUploads},[data-content-search-unit-key]:has([data-conversation-role=user])`,
  );
  const group = marked ?? first;
  if (group.closest(ignoreUpload)) return;
  if (group.matches(`${standaloneUpload},img,${controls}`) && usable(group)) return group;
  for (const item of group.querySelectorAll<HTMLElement>(`${standaloneUpload},img,${controls}`)) {
    if (!usable(item) || item.closest("p,blockquote,table")) continue;
    return group;
  }
  return;
}

export function hasUpload(el: HTMLElement) {
  if (
    Array.from(el.querySelectorAll(`${file},${uploadImage},${userUploads}`)).some(
      (n) => !n.closest(ignoreUpload),
    )
  )
    return true;
  // Without a sender attribute a plain picture in prose is ambiguous.
  // Limit this fallback to dedicated attachment controls in message rows.
  if (el.querySelector("p,pre,h1,h2,h3,ul,ol,blockquote,table")) return false;
  return Array.from(el.querySelectorAll<HTMLElement>("button,[role=button],a[download]")).some(
    (n) => usable(n) || Array.from(n.querySelectorAll("img")).some(usable),
  );
}

// Keep typed words separate from a file card's name, type and buttons.
// This also handles a bubble containing a card with no text of its own.
export function bubbleText(node?: HTMLElement | null) {
  if (!node) return "";
  const cards = `${file},${uploadImage},${userUploads},button,[role=button]`;
  if (!node.querySelector(cards)) return node.textContent.trim();
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest(cards)) continue;
    if (n.textContent?.trim()) parts.push(n.textContent.trim());
  }
  return parts.join(" ");
}

function nameFor(node: HTMLElement) {
  const filename =
    node.dataset.fileName || node.querySelector<HTMLElement>("[data-file-name]")?.dataset.fileName;
  const label =
    filename ||
    node.querySelector(".file-name,[data-test-id=file-name]")?.textContent ||
    node.querySelector("[title]")?.getAttribute("title") ||
    node.title ||
    node.querySelector("span")?.textContent ||
    node.textContent.trim() ||
    node.getAttribute("aria-label") ||
    "";
  if (/^(?:https?:|blob:|data:|file:)/iu.test(label.trim())) return "";
  const clean = label.trim().split(/[\\/]/).at(-1)?.trim() ?? "";
  return clean.length &&
    clean.length <= 160 &&
    !fileAction.test(clean) &&
    !/^(?:file|attachment|附件|文件)$/iu.test(clean)
    ? clean
    : "";
}

export function attachmentTitle(el: HTMLElement, others: HTMLElement[] = []) {
  const files: string[] = [];
  let images = 0;
  const selector = `${file},${uploadImage},img,${controls}`;
  const parts = [el, ...others].flatMap((root) => {
    const list = Array.from(root.querySelectorAll<HTMLElement>(selector));
    if (root.matches(selector)) list.unshift(root);
    return list;
  });
  const counted = new Set<HTMLElement>();
  for (const part of parts) {
    if (counted.has(part) || !usable(part)) continue;
    let parent = part.parentElement;
    while (parent && !counted.has(parent)) parent = parent.parentElement;
    if (parent && counted.has(parent)) continue;
    counted.add(part);
    const name = controlName(part);
    if (previewImage(part)) images++;
    else if (
      !name &&
      part.matches("user-query-file-preview,.file-preview") &&
      part.querySelector("img") &&
      !part.querySelector(".file-name,[data-file-name]")
    )
      images += part.querySelectorAll("img").length;
    else files.push(part.dataset.fileName ? nameFor(part) : name || nameFor(part));
  }
  const labels = [];
  if (files.length)
    labels.push(files.length === 1 && files[0] ? `文件 · ${files[0]}` : `${files.length} 个文件`);
  if (images) labels.push(`${images} 张图片`);
  return labels.join("、");
}
