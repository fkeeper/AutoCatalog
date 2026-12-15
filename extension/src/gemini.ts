import { attachmentTitle } from "./attachments";
import type { MessageNode } from "./chatgpt";

const turn = "share-turn-viewer,.conversation-container";
const preview = "user-query-file-preview";

// A file can sit next to the query or be the only user element in a turn.
// Keep just one anchor and never infer a question from an assistant preview.
export function geminiMessages(question: string, answer: string, excluded: string) {
  const markers = `${question},${answer}`;
  const rows: MessageNode[] = [];
  const seen = new Set<Element>();
  const candidates = `${markers},:is(${turn}) ${preview}`;
  for (const el of document.querySelectorAll<HTMLElement>(candidates)) {
    if (el.closest(`${excluded},form,[role=textbox]`) || el.parentElement?.closest(markers))
      continue;
    if (el.matches(preview)) {
      const group = el.closest(turn);
      if (!group || group.querySelector(question) || seen.has(group)) continue;
      seen.add(group);
    }
    rows.push({ el, question: el.matches(question) || el.matches(preview) });
  }
  return rows;
}

// Speaker labels occur as accessibility headings, ordinary spans and
// prefixes. Require a boundary so that e.g. “我说的是…” remains intact.
const user = /^(?:you\s+said|(?:我|你|您)\s*[说說](?:过|過)?)(?:\s*[:：]\s*|\s*\n\s*|$)/iu;
const assistant = /^(?:gemini\s*(?:said|[说說](?:过|過)?))(?:\s*[:：]\s*|\s*\n\s*|$)/iu;
export const hiddenLabels =
  ".cdk-visually-hidden,.visually-hidden,.sr-only,[data-conversation-role]";
export function geminiReplyText(text: string) {
  return text.trim().replace(assistant, "").trim();
}
export function geminiQuestion(el: HTMLElement, index: number) {
  const root = el.querySelector(".query-text") ?? el;
  // Gemini gives visible query lines aria-hidden when a separate copy
  // exists for screen readers. Prefer the rendered lines over either label.
  const skip = `${hiddenLabels},[hidden],button,mat-icon,file-preview,user-query-file-preview,image-preview,.file-preview,.file-name,[data-file-id],[data-file-name],[data-attachment-id]`;
  const hasLines = !!root.querySelector(".query-text-line");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || parent.closest(skip)) continue;
    const line = parent.closest(".query-text-line");
    if (hasLines && !line) continue;
    if (
      parent.closest("[aria-hidden=true]") &&
      !parent.checkVisibility({ visibilityProperty: true })
    )
      continue;
    const raw = n.textContent?.trim() ?? "";
    const text = parts.length || line ? raw : raw.replace(user, "").trim();
    if (text) parts.push(text);
  }
  const typed = parts.join(" ");
  if (typed && root !== el) return typed;
  const group = el.closest(turn);
  const siblings =
    group && group.querySelectorAll("user-query").length <= 1
      ? Array.from(group.querySelectorAll<HTMLElement>(preview)).filter(
          (n) => n !== el && !el.contains(n) && n.closest(turn) === group,
        )
      : [];
  const attachment = attachmentTitle(el, siblings);
  if (attachment && (!typed || typed === attachment.replace(/^文件 · /u, ""))) return attachment;
  return typed || `附件提问 ${index}`;
}
