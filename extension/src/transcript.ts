import { object } from "./common";

export type PageQuestion = { id: string; text: string };
type Index = { questions: PageQuestion[]; positions: Map<string, number> };

// Only inspect a transcript explicitly embedded as inert JSON. Never execute
// inline code, fetch other routes or retain the parsed answers and metadata.
function extract(value: unknown, conversation: string): Index | undefined {
  if (!object(value)) return;
  let messages: unknown[];
  if (conversation) {
    const record = value.conversation;
    if (!object(record) || record.id !== conversation || !Array.isArray(record.messages)) return;
    messages = record.messages;
  } else {
    // A share row wraps one public message alongside rendering information.
    const rows = Object.values(value).filter(
      (v): v is unknown[] =>
        Array.isArray(v) && v.some((r) => object(r) && typeof r.key === "string"),
    );
    if (rows.length !== 1 || !rows[0]) return;
    messages = rows[0].map((r) =>
      object(r) ? Object.values(r).find((m) => object(m) && typeof m.role === "string") : undefined,
    );
  }
  const questions: PageQuestion[] = [];
  const positions = new Map<string, number>();
  for (const m of messages) {
    if (!object(m)) return;
    if (m.role === "assistant") continue;
    if (m.role !== "user" || typeof m.id !== "string" || !m.id || positions.has(m.id)) return;
    // Shared attachment-only rows keep their own DOM label or placeholder.
    // Their IDs still establish the positions of the surrounding questions.
    const text = conversation ? m.content : (m.text ?? "");
    if (typeof text !== "string" || (conversation && !text.trim())) return;
    positions.set(m.id, questions.length);
    questions.push({ id: m.id, text: text.trim() });
  }
  return questions.length ? { questions, positions } : undefined;
}

const cache = new WeakMap<
  Node,
  { scope: string; index: Index | undefined; observer: MutationObserver }
>();
const selector = 'script[type="application/json"][id$="-conversation-transcript"]';
// The cached list may include turns inferred from a previously visible tail.
export function forgetTranscript() {
  const node = document.querySelector(selector)?.firstChild;
  if (!node) return;
  cache.get(node)?.observer.disconnect();
  cache.delete(node);
}
function read(scope: string, conversation: string) {
  const script = document.querySelector(selector);
  const node = script?.firstChild;
  if (!script || !node || node !== script.lastChild || node.nodeType !== Node.TEXT_NODE) return;
  const known = cache.get(node);
  if (known) return known.scope === scope ? known.index : undefined;
  let index: Index | undefined;
  try {
    index = extract(JSON.parse(node.textContent ?? ""), conversation);
  } catch {
    // A partial or changed payload is not evidence of a complete transcript.
  }
  // Hydration can replace the text node or change its data in place.
  // Avoid copying or comparing multi-megabyte JSON on every DOM mutation.
  const observer = new MutationObserver(() => {
    cache.delete(node);
    observer.disconnect();
  });
  observer.observe(node, { characterData: true });
  cache.set(node, { scope, index, observer });
  return index;
}

export function pageQuestions(scope: string, conversation: string, visible: PageQuestion[]) {
  if (!visible.length || (!conversation && !location.pathname.startsWith("/share/"))) return;
  const index = read(scope, conversation);
  if (!index || (!conversation && visible.length !== index.questions.length)) return;
  // A share must have one DOM anchor per question in order. For a virtual
  // window, require a conversation ID and consecutive matching keys and text.
  const start = index.positions.get(visible[0]?.id ?? "");
  if (start === undefined) return;
  const extra = new Map<string, PageQuestion>();
  for (const [i, item] of visible.entries()) {
    const row = index.questions[start + i];
    if (row) {
      if (item.id !== row.id || (item.text && row.text && item.text !== row.text)) return;
      continue;
    }
    // Only extend a verified tail, never infer a missing middle or an edit.
    if (
      !conversation ||
      !item.id ||
      !item.text ||
      index.positions.has(item.id) ||
      extra.has(item.id)
    )
      return;
    extra.set(item.id, item);
  }
  for (const item of extra.values()) {
    index.positions.set(item.id, index.questions.length);
    index.questions.push(item);
  }
  return index.questions;
}
