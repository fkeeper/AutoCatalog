import { attachmentTitle, bubbleText, leadingUpload } from "./attachments";
import { toItems } from "./catalog";
import { chatMessages, type MessageNode } from "./chatgpt";
import type { Platform, Turn } from "./common";
import { geminiMessages, geminiQuestion, geminiReplyText, hiddenLabels } from "./gemini";
import { forgetTranscript, type PageQuestion, pageQuestions } from "./transcript";
import { currentVersions } from "./versions";

interface Adapter {
  platform: Platform;
  route: RegExp;
  question: string;
  answer: string;
}
// Additional role attributes are meaningful only inside the conversation.
function chatMarker(role: "user" | "assistant", body: string) {
  return [
    `[data-message-author-role="${role}"]`,
    `:is(main,[role="main"],[data-conversation-transcript]) [data-message-role="${role}"]`,
    `:is(main,[role="main"]) :is([data-turn="${role}"],[${body}])`,
  ].join(",");
}
const sites: Record<string, Adapter> = {
  "chatgpt.com": {
    platform: "chatgpt",
    route: /\/c\/([^/?#]+)/,
    question: chatMarker("user", "data-user-message-copy"),
    answer: chatMarker("assistant", "data-assistant-markdown-root"),
  },
  "gemini.google.com": {
    platform: "gemini",
    route: /\/app\/([^/?#]+)/,
    question: "user-query",
    answer: "model-response,share-turn-viewer response-container",
  },
};
export const site = sites[location.hostname];
const ephemeral = new WeakMap<Element, string>();
// Shared transcripts may turn an offscreen question back into a spacer.
// Keep only the text actually rendered for this same slot and conversation.
let rendered = new WeakMap<
  Element,
  { identity: string; index: number; slot: string; text: string }
>();
function messageSlot(el: HTMLElement) {
  return (
    el.dataset.messageId ||
    el.getAttribute("message-id") ||
    el.closest<HTMLElement>("[data-turn-key]")?.dataset.turnKey ||
    el.id
  );
}
function questionText(
  el: HTMLElement,
  identity: string,
  index: number,
  pending: Set<HTMLElement>,
  label?: HTMLElement,
) {
  if (site?.platform === "gemini") return geminiQuestion(el, index);
  if (site?.platform === "chatgpt") {
    let text =
      bubbleText(el.querySelector("[data-user-message-copy]")) ||
      bubbleText(
        el.matches("[data-user-message-bubble],[data-user-message-copy]")
          ? el
          : el.querySelector("[data-user-message-bubble]"),
      ) ||
      el.querySelector<HTMLElement>(".whitespace-pre-wrap")?.textContent.trim() ||
      attachmentTitle(el);
    if (!text && !el.textContent.trim()) {
      const pair = el.closest<HTMLElement>("[data-turn-key]");
      const upload = pair && leadingUpload(pair);
      if (upload && upload !== el) text = attachmentTitle(upload);
    }
    if (text) {
      rendered.set(el, { identity, index, slot: messageSlot(el), text });
      return text;
    }
    if (el.querySelector("[data-transcript-spacer]")) {
      const old = rendered.get(el);
      if (old?.identity === identity && old.index === index && old.slot === messageSlot(el))
        return old.text;
      pending.add(el);
      return `提问 ${index}（待加载）`;
    }
    if (el.matches("[data-conversation-transcript] [data-message-role=user]"))
      return `附件提问 ${index}`;
  }
  const q = el.querySelector<HTMLElement>(".whitespace-pre-wrap,.query-text") ?? el;
  if (label && q === el)
    return (
      el.textContent.trim().slice(label.textContent.trim().length).trim() || `附件提问 ${index}`
    );
  return q.textContent.trim() || `附件提问 ${index}`;
}
function key(node: HTMLElement, temporary = false) {
  const stable = node.dataset.messageId || node.getAttribute("message-id");
  if (stable && !temporary) {
    // A placeholder can acquire a durable message ID after hydration.
    ephemeral.delete(node);
    return stable;
  }
  let id = ephemeral.get(node);
  if (!id) {
    id = crypto.randomUUID();
    ephemeral.set(node, id);
  }
  return id;
}
export interface Snapshot {
  embedded: PageQuestion[] | undefined;
  slots: Map<HTMLElement, string>;
  answersOnly: boolean;
  root: HTMLElement;
  turns: Turn[];
  targets: Map<string, HTMLElement>;
  answers: Map<string, HTMLElement>;
  start: number;
  total: number | undefined;
  identity: string;
  account: string;
  conversation: string;
  stable: Set<string>;
  pending: Set<HTMLElement>;
}
function numberField(value: string | undefined) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
export function scopeOf(root: HTMLElement) {
  const account =
    root.closest<HTMLElement>("[data-account-id]")?.dataset.accountId ??
    document.querySelector<HTMLElement>("header [data-account-id]")?.dataset.accountId ??
    "";
  return { account, identity: JSON.stringify([location.pathname, account, root.dataset.branchId]) };
}
function visibleMessage(node: HTMLElement) {
  // display:contents has no box of its own. Respect any hidden ancestor,
  // including a cached conversation that the host keeps mounted.
  let box = node;
  while (box.parentElement && getComputedStyle(box).display === "contents") box = box.parentElement;
  return box.checkVisibility({ visibilityProperty: true });
}
export function scan(rebuild = false): Snapshot | undefined {
  if (!site) return;
  if (rebuild && site.platform === "chatgpt") {
    rendered = new WeakMap();
    forgetTranscript();
  }
  const conversation = site.route.exec(location.pathname)?.[1] ?? "";
  const excluded =
    "aside,nav,textarea,[contenteditable=true],[hidden],[inert],[aria-hidden=true],[data-thinking],.thoughts-container";
  const live = site.platform === "chatgpt" && !!conversation;
  const candidates: MessageNode[] =
    site.platform === "chatgpt"
      ? chatMessages(site.question, site.answer, excluded, live)
      : geminiMessages(site.question, site.answer, excluded);
  const messages = currentVersions(
    candidates.filter(({ el }) => visibleMessage(el)),
    site.platform,
  );
  const prompt = messages.find((row) => row.question);
  const answersOnly = live && !prompt;
  const first = (prompt ?? (answersOnly ? messages[0] : undefined))?.el;
  if (!first) return;
  const root = first.closest<HTMLElement>('main,[role="main"],chat-window') ?? document.body;
  const { account, identity } = scopeOf(root);
  const start = numberField(root.dataset.startTurn) ?? 1;
  const turns: Turn[] = [];
  const refs: HTMLElement[][] = [];
  // The final question can replace a spacer after all anchors are checked.
  // Keep the association by object until the item's title-dependent ID exists.
  const replyNodes = new Map<Turn, HTMLElement>();
  const stable = new Set<string>();
  const slots = new Map<HTMLElement, string>();
  const pending = new Set<HTMLElement>();
  let current: Turn | undefined;
  let sharedTurn: Element | null = null;
  // A recycled message ID must not invalidate other rows or share their records.
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { el, question } of messages) {
    if (!question || !root.contains(el)) continue;
    const id = key(el);
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  for (const [messageIndex, { el, question, label, slot }] of messages.entries()) {
    if (!root.contains(el)) continue;
    if (slot) slots.set(el, slot);
    else if (live && question) {
      const unit = el.closest<HTMLElement>("[data-content-search-unit-key]")?.dataset
        .contentSearchUnitKey;
      if (unit) slots.set(el, `key:unit:${unit}`);
    }
    if (question || answersOnly) {
      sharedTurn =
        site.platform === "gemini" ? el.closest("share-turn-viewer,.conversation-container") : null;
      current = {
        id: key(el, answersOnly || repeated.has(key(el))),
        question: answersOnly
          ? `回答 ${turns.length + 1}`
          : questionText(el, identity, start + turns.length, pending, label),
        revision: "",
        headings: [],
      };
      turns.push(current);
      refs.push([el]);
    }
    if (!question && current) {
      // A shared Gemini turn can render its question and answer at different times.
      // Never attach an orphan response to the previous question.
      if (
        site.platform === "gemini" &&
        el.closest("share-turn-viewer,.conversation-container") !== sharedTurn
      )
        continue;
      const scope =
        site.platform === "chatgpt" &&
        (el.matches("[data-conversation-transcript] [data-message-role=assistant]") ||
          el.querySelector("[data-assistant-markdown-root]"))
          ? "[data-assistant-markdown-root] "
          : site.platform === "gemini" &&
              (sharedTurn?.matches("share-turn-viewer") || el.querySelector("message-content"))
            ? "message-content "
            : "";
      const headings = Array.from(
        el.querySelectorAll<HTMLElement>(`${scope}:is(h1,h2,h3,h4,h5,h6,[role=heading])`),
      ).filter(
        (h) =>
          h !== label &&
          !h.matches(".sr-only,[data-conversation-role]") &&
          (site.platform !== "gemini" ||
            (!h.closest(hiddenLabels) && geminiReplyText(h.textContent))) &&
          !h.closest(
            "pre,code,code-block,sources-carousel-inline,source-footnote,nav,[hidden],[aria-hidden=true],[data-thinking],[data-cot],[data-assistant-reasoning-summary],.thoughts-container",
          ) &&
          h.textContent.trim(),
      );
      const root = scope.trim() ? el.querySelector<HTMLElement>(scope.trim()) : el;
      // A status or reasoning-only block can precede the visible reply.
      // Leave the question open for the following answer in that case.
      if (
        live &&
        !answersOnly &&
        !headings.length &&
        messages[messageIndex + 1]?.question === false &&
        !excerpt(root ?? undefined)
      )
        continue;
      if (root) replyNodes.set(current, root);
      current.revision = key(el);
      current.headings = headings.map((h) =>
        site.platform === "gemini" ? geminiReplyText(h.textContent) : h.textContent.trim(),
      );
      refs[turns.length - 1]?.push(...headings);
      current = undefined;
    }
  }
  if (!turns.length || new Set(turns.map((t) => t.id)).size !== turns.length) return;
  const embedded =
    site.platform === "chatgpt" &&
    !answersOnly &&
    !root.hasAttribute("data-start-turn") &&
    !root.dataset.branchId
      ? pageQuestions(
          identity,
          conversation,
          turns.map((turn, i) => {
            const node = refs[i]?.[0];
            const slot = node && slots.get(node);
            const id = conversation ? slot?.slice(4) : node?.id;
            return { id: id ?? "", text: node && pending.has(node) ? "" : turn.question };
          }),
        )
      : undefined;
  if (embedded && !conversation) {
    for (const [i, turn] of turns.entries()) {
      const node = refs[i]?.[0];
      const question = embedded[i];
      if (node && question?.text && pending.delete(node)) turn.question = question.text;
    }
  }
  const targets = new Map<string, HTMLElement>();
  const answers = new Map<string, HTMLElement>();
  for (const [i, t] of turns.entries()) {
    const nodes = refs[i];
    const reply = replyNodes.get(t);
    for (const [j, item] of toItems([t]).entries()) {
      const node = nodes?.[j];
      if (!node) continue;
      if (!item.parent && reply) answers.set(item.id, reply);
      targets.set(item.id, node);
      if (
        !ephemeral.has(nodes[0] ?? node) &&
        (!item.parent || node.closest("[data-message-id],[message-id]"))
      )
        stable.add(item.id);
    }
  }
  return {
    embedded: pending.size ? undefined : embedded,
    slots,
    answersOnly,
    root,
    turns,
    targets,
    answers,
    pending,
    stable,
    start,
    total: answersOnly ? undefined : numberField(root.dataset.totalTurns),
    identity,
    account,
    conversation,
  };
}
// display:contents has no layout box. Its all-zero rectangle is not a
// position in the transcript. A DOM Range measures its rendered descendants
// without modifying the reader's selection or adding anything to the page.
export function messageRect(node: Element) {
  const rect = node.getBoundingClientRect();
  if (rect.height || getComputedStyle(node).display !== "contents") return rect;
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
}
export function scroller(first: HTMLElement) {
  // A long prompt, code example or attachment can have its own scrollbar.
  // Resolve the transcript outside that turn, not the nested text viewport.
  const turn = first.closest(
    "[data-turn-key],[data-turn-id],[data-testid^=conversation-turn-],.conversation-container,share-turn-viewer",
  );
  const message =
    turn ??
    first.closest("[data-message-author-role],[data-message-role],user-query,model-response");
  for (let n = (message ?? first).parentElement; n; n = n.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight)
      return n;
  }
  return document.scrollingElement ?? document.documentElement;
}
// Only read a short, visible excerpt. Never include code or reasoning.
export function excerpt(root?: HTMLElement) {
  if (!root?.isConnected) return "";
  const skip =
    "[hidden],[aria-hidden=true],script,style,pre,code,code-block,textarea,button,nav,aside,[data-thinking],[data-cot],[data-assistant-reasoning-summary],.thoughts-container,sources-carousel-inline,source-footnote,h1,h2,h3,h4,h5,h6,[role=heading]";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let result = "";
  for (let node = walker.nextNode(); node && result.length < 120; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      !parent ||
      parent.closest(skip) ||
      (site?.platform === "gemini" && parent.closest(hiddenLabels)) ||
      !node.textContent?.trim() ||
      !parent.checkVisibility({ visibilityProperty: true })
    )
      continue;
    const text =
      site?.platform === "gemini" && !result
        ? geminiReplyText(node.textContent)
        : node.textContent.trim();
    if (text) result += `${text.replace(/\s+/g, " ")} `;
  }
  return result.trim().slice(0, 120);
}
