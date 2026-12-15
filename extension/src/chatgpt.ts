import { hasUpload, leadingUpload, standaloneUpload, userUploads } from "./attachments";

// Keep presentation-based markers scoped to the signed-in conversation view.
const turn = ':is(article,[data-testid^="conversation-turn-"],[data-turn-id],[data-turn])';
const body = ':is(main,[role="main"],#thread,[role="log"],[data-conversation-transcript])';
const bubble =
  '[data-user-message-bubble],.user-message-bubble-color,.user-message-bubble,[data-testid="user-message"]';
const markdown = '.markdown,.agent-turn,[data-testid="assistant-message"]';
const label = ':is(h4,h5,h6,.sr-only,[role="heading"])';
const skipped =
  'pre,code,button,form,[role="textbox"],[data-cot],[data-assistant-reasoning-summary]';

export type MessageNode = {
  el: HTMLElement;
  question: boolean;
  label?: HTMLElement;
  slot?: string;
};

// Some signed-in transcripts have one key per question/response pair and
// no author or Markdown attributes. Never infer a reply across a row boundary.
function pairTurns(rows: MessageNode[], reject: string) {
  const marker = "[data-turn-key]";
  const keyed = document.querySelectorAll<HTMLElement>(marker);
  if (!keyed.length) return rows;
  const paired: MessageNode[] = [];
  const skip = new Set<MessageNode>();
  const additions = new Map<MessageNode, HTMLElement>();
  for (const anchor of keyed) {
    if (anchor.closest(reject)) continue;
    let row = anchor;
    // The key can also be on the question half of a two-column wrapper.
    for (let i = 0; i < 3; i++) {
      const parent: HTMLElement | null = row.parentElement;
      if (
        !parent ||
        parent.matches(body) ||
        parent.querySelectorAll(marker).length !== 1 ||
        parent.querySelectorAll(bubble).length > 1 ||
        parent.querySelector("form,[contenteditable=true]")
      )
        break;
      row = parent;
    }
    const group = rows.filter((r) => row.contains(r.el));
    let prompt =
      group.find((r) => r.question && (r.el.matches(bubble) || r.el.querySelector(bubble))) ??
      group.find((r) => r.question);
    if (!prompt) {
      const el = leadingUpload(anchor);
      if (el) {
        prompt = { el, question: true };
        const after = rows.findIndex(
          (r) => (el.compareDocumentPosition(r.el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        );
        rows.splice(after < 0 ? rows.length : after, 0, prompt);
        group.unshift(prompt);
      }
    }
    if (!prompt) continue;
    // A standalone upload button may be a direct sibling of the response.
    // In that layout the generic attachment grouper selected the whole row.
    if (prompt.el === anchor && !anchor.matches(bubble) && !anchor.querySelector(bubble)) {
      const upload = anchor.querySelector<HTMLElement>(`${userUploads},${standaloneUpload}`);
      if (upload && upload.parentElement === anchor) prompt.el = upload;
      else if (
        upload?.parentElement?.matches("button") &&
        upload.parentElement.parentElement === anchor
      )
        prompt.el = upload.parentElement;
    }
    const key = anchor.dataset.turnKey?.trim();
    // Select between cached versions only after filtering hidden messages.
    if (key) prompt.slot = `key:${key}`;
    if (group.some((r) => !r.question)) continue;
    const source = prompt.el.querySelector<HTMLElement>(bubble) ?? prompt.el;
    let reply: HTMLElement | undefined;
    let best = 0;
    for (
      let branch: HTMLElement | null = source;
      branch && branch !== row;
      branch = branch.parentElement
    ) {
      for (let el = branch.nextElementSibling; el; el = el.nextElementSibling) {
        if (
          !(el instanceof HTMLElement) ||
          el.closest(reject) ||
          el.matches(".sr-only,[role=toolbar],script,style") ||
          el.matches(bubble) ||
          el.querySelector(bubble) ||
          !el.textContent.trim()
        )
          continue;
        // Prompt controls can contain paragraphs too. Compare all branches
        // up to the pair boundary before accepting a prose candidate.
        const prose = "p,h1,h2,h3,h4,ol,ul,li,blockquote,table,[role=heading]";
        const nodes = el.matches(prose) ? [el] : [...el.querySelectorAll(prose)];
        const score = nodes.filter(
          (n) =>
            !n.closest(reject) &&
            n.textContent.trim() &&
            (!n.querySelector("button") ||
              n.querySelector("button")?.textContent.trim() !== n.textContent.trim()),
        ).length;
        if (
          score > best ||
          (!best && branch.parentElement === row && !el.querySelector("button,[role=button]"))
        ) {
          reply = el;
          best = score;
        }
      }
    }
    if (reply) {
      additions.set(prompt, reply);
      for (const r of group) if (reply.contains(r.el)) skip.add(r);
    }
  }
  for (const r of rows) {
    if (skip.has(r)) continue;
    paired.push(r);
    const el = additions.get(r);
    if (el) paired.push({ el, question: false });
  }
  return paired;
}

// A turn can have several nested wrappers. Only the outermost marker is a candidate.
// When a stable author node exists, continue using that node for saved annotations.
export function chatMessages(question: string, answer: string, excluded: string, live: boolean) {
  const scope = `:is(${body},${turn})`;
  if (live) {
    question += `,${scope} :is(${bubble}),${scope} :is([data-message-role=user],[data-turn=user],[data-user-message-copy])`;
    answer += `,${scope} :is(${markdown}),${scope} :is([data-message-role=assistant],[data-turn=assistant],[data-assistant-markdown-root])`;
    // The role label belongs to a response unit, not the table of contents.
    answer += `,${scope} [data-content-search-unit-key]:has([data-conversation-role=assistant]):not(:has([data-user-message-bubble]))`;
  }
  const markers = `${question},${answer}`;
  const candidates = live
    ? `${markers},${turn},${body} :is(${userUploads},${standaloneUpload})`
    : markers;
  const rows: MessageNode[] = [];
  const reject = `${excluded},${skipped},#composer,[data-testid*=composer]`;
  for (const node of document.querySelectorAll<HTMLElement>(candidates)) {
    // Files and images can be the only children of an upload button. They
    // are not messages inside an existing turn, answer or draft composer.
    if (
      live &&
      node.matches(standaloneUpload) &&
      !node.matches(`${turn},${markers},${userUploads}`)
    ) {
      if (
        node.closest(
          `${excluded},pre,code,form,[role=textbox],#composer,[data-testid*=composer],[data-cot],[data-assistant-reasoning-summary]`,
        ) ||
        node.parentElement?.closest(
          `${markers},${turn},${userUploads},${standaloneUpload},[data-turn-key]`,
        )
      )
        continue;
      const card = node.closest<HTMLElement>("button") ?? node;
      const group = card.parentElement;
      const el =
        group && !group.matches(body) && !group.querySelector(`${answer},${turn}`) ? group : card;
      if (
        el.querySelector(question) ||
        el.nextElementSibling?.matches(bubble) ||
        rows.at(-1)?.el === el
      )
        continue;
      rows.push({ el, question: true });
      continue;
    }
    if (node.closest(reject) || node.parentElement?.closest(markers)) continue;
    if (node.matches(markers)) {
      const ask = node.matches(question);
      const author = node.hasAttribute("data-message-author-role")
        ? node
        : node.querySelector<HTMLElement>(
            `[data-message-author-role="${ask ? "user" : "assistant"}"]`,
          );
      const el = author && !author.closest(reject) ? author : node;
      const prior = rows.at(-1);
      // Some views render the bubble and a second copy as siblings.
      // The same wording in two different turns must remain two entries.
      if (live && ask && prior?.question) {
        const group = el.closest(turn);
        if (
          group &&
          group === prior.el.closest(turn) &&
          (el.matches("[data-user-message-copy]") ||
            prior.el.matches("[data-user-message-copy]") ||
            (el.dataset.messageId && el.dataset.messageId === prior.el.dataset.messageId)) &&
          el.textContent.trim() === prior.el.textContent.trim()
        )
          continue;
      }
      rows.push({ el, question: ask });
      continue;
    }
    // Accessibility labels are useful when the site drops author attributes.
    // Never pair arbitrary alternating paragraphs or treat a heading as a prompt.
    if (node.querySelector(`${markers},${turn}`)) continue;
    if (node.matches(userUploads) && node.parentElement?.closest(`${turn},${userUploads}`))
      continue;
    if (node.matches(userUploads) && node.nextElementSibling?.matches(bubble)) continue;
    const heading = node.querySelector<HTMLElement>(label);
    const text = heading?.textContent
      .trim()
      .replace(/[:：]$/u, "")
      .trim();
    if (heading && text && /^(?:you said|你说|您说|你説|你說|您說)$/iu.test(text)) {
      rows.push({ el: node, question: true, label: heading });
    } else if (heading && text && /^(?:chatgpt said|chatgpt 说|chatgpt 說|chatgpt)$/iu.test(text)) {
      rows.push({ el: node, question: false, label: heading });
    } else {
      const prompt = node.querySelector<HTMLElement>(".whitespace-pre-wrap");
      if (prompt && !prompt.closest(reject)) rows.push({ el: prompt, question: true });
      else if (hasUpload(node)) rows.push({ el: node, question: true });
    }
  }
  return live ? pairTurns(rows, reject) : rows;
}
