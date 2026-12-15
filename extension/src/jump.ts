import { messageRect, type Snapshot } from "./adapters";
import { questionId } from "./catalog";

function rowBounds(node: HTMLElement) {
  return messageRect(
    node.closest("[data-turn-key]") ??
      node.closest("[data-turn-id],[data-content-search-unit-key]") ??
      node,
  );
}

// The outer key may cover only a 40px question, while its answer occupies
// many screens. Measure both ends of the mounted conversation window. Old
// rows frozen outside the viewport must never justify another scroll.
export function renderedRange(view: Snapshot, area: Element, start: number) {
  const head = view.turns[0];
  const tail = view.turns.at(-1);
  if (!head || !tail) return;
  const first = view.targets.get(questionId(head));
  const lastId = questionId(tail);
  const last = view.targets.get(lastId);
  if (!first?.isConnected || !last?.isConnected) return;
  const top = rowBounds(first).top - start;
  const reply = view.answers.get(lastId);
  let bottom = rowBounds(last).bottom - start;
  if (reply?.isConnected) {
    bottom = Math.max(bottom, messageRect(reply).bottom - start);
    // Media can follow the text in a sibling element. Only count their
    // common container when it cannot include another mounted question.
    let box = last.parentElement;
    while (box && box !== area && box !== view.root && !box.contains(first)) {
      if (box.contains(reply)) {
        bottom = Math.max(bottom, messageRect(box).bottom - start);
        break;
      }
      box = box.parentElement;
    }
  }
  if (bottom <= 0 || top >= area.clientHeight || bottom <= top) return;
  return { top, bottom, lastTop: messageRect(last).top - start };
}

// A click keeps only the identity to highlight. Hydration may change a
// temporary item ID or replace a share slot. Never match repeated prompt text.
export class JumpTarget {
  id: string;
  area: Element;
  private readonly answer: boolean;
  private readonly slot: WeakRef<HTMLElement> | undefined;
  private readonly slotId: string | undefined;
  private readonly mountedId: (() => string | undefined) | undefined;
  seeking = false;
  notice = "";
  constructor(
    id: string,
    area: Element,
    answer: boolean,
    view: Snapshot,
    mountedId?: () => string | undefined,
  ) {
    this.id = id;
    this.area = area;
    this.answer = answer;
    this.mountedId = mountedId;
    const node = view.targets.get(id);
    if (!view.conversation && node?.matches("[data-message-role=user]")) {
      this.slot = new WeakRef(node);
      this.slotId = node.id;
    }
  }
  resolve(view: Snapshot) {
    // Even a connected bubble can have been recycled for another turn.
    if (this.mountedId) {
      const verified = this.mountedId();
      if (!verified) return;
      this.id = verified;
    }
    let node = view.targets.get(this.id);
    if (this.slot && (!node?.isConnected || node.id !== this.slotId)) {
      const old = this.slot.deref();
      const current = this.slotId ? document.getElementById(this.slotId) : old;
      if (!current?.isConnected || !current.matches("[data-message-role=user]")) return;
      const match = [...view.targets].find(([, el]) => el === current);
      if (!match) return;
      [this.id, node] = match;
    }
    return (this.answer ? view.answers.get(this.id) : undefined) ?? node;
  }

  // This path is passive even if the site scrolls itself or replaces the row.
  hint(node: HTMLElement | undefined, start: number) {
    if (!node?.isConnected) return "这轮尚未显示，加载后可再点高亮项。";
    const rect = messageRect(node);
    if (rect.bottom <= start || rect.top >= start + this.area.clientHeight)
      return "页面位置已变化，加载后可再点高亮项。";
    if (node.querySelector("[data-transcript-spacer]")) return "正在等待网页显示这轮提问…";
    return "";
  }
}

// Leave headroom for the site's toolbar without putting two shorter turns
// above the requested question. Keep the reading offset for answer sections.
export function targetOffset(area: Element, question: boolean) {
  const reading = area.clientHeight * 0.32;
  if (!question) return reading;
  const padding = Number.parseFloat(getComputedStyle(area).scrollPaddingTop) || 0;
  return Math.min(reading, Math.max(padding, Math.min(72, area.clientHeight * 0.12)));
}

export function landingOffset(node: HTMLElement, area: Element, view: Snapshot) {
  const question =
    !!view.conversation && view.turns.some((t) => view.targets.get(questionId(t)) === node);
  return targetOffset(area, question);
}

// Windows containing only the current and previous row drop the requested
// row if we scroll above its start. Use its measured top in this case.
export function landingTop(node: HTMLElement, area: Element, start: number, view: Snapshot) {
  const y = messageRect(node).top - start;
  const tail = view.conversation && view.turns.at(-1);
  const last = tail && view.targets.get(questionId(tail));
  const offset = landingOffset(node, area, view);
  // Both rows can precede the viewport line when the target is the
  // previous item. Centering it would then unmount it on the next frame.
  if (last && (view.turns.length === 1 || rowBounds(last).top <= start)) {
    const top = rowBounds(node).top - start;
    return Math.ceil(area.scrollTop + Math.max(top, y - offset));
  }
  return area.scrollTop + y - offset;
}
