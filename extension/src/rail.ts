import { icon } from "./icons";
import type { DisplayItem } from "./presentation";

const el = (id: string) => document.getElementById(id) as HTMLElement;
const ticks = el("ticks"),
  peek = el("peek"),
  side = el("side"),
  body = document.body;
type Send = (message: object) => void;

export function createRail(
  send: Send,
  expand: (id: string) => void,
  requestHistory: (resume: boolean) => void,
) {
  let turns: DisplayItem[] = [];
  const headings = new Map<string, string>();
  const index = new Map<string, number>();
  let hovered = -1,
    current = 0,
    shown = -1,
    showTimer = 0,
    hideTimer = 0;
  let right: boolean | undefined;
  let answersOnly = false;
  const mini = () => body.classList.contains("mini");
  function layout() {
    if (right === undefined) return;
    const rect = peek.getBoundingClientRect();
    send({
      layout: true,
      mini: mini(),
      right,
      top: rect.top - 8,
      bottom: peek.hidden ? 0 : rect.bottom + 12,
    });
  }
  function place() {
    if (peek.hidden) return;
    const tick = ticks.children[shown];
    if (!tick) return;
    const y = tick.getBoundingClientRect().top + 10;
    peek.style.top = `${Math.max(6, Math.min(innerHeight - peek.offsetHeight - 10, y - peek.offsetHeight / 2))}px`;
    layout();
  }
  function setSide(value: boolean) {
    right = value;
    body.classList.toggle("right", right);
    icon(side, "move", right ? "移到左侧" : "移到右侧");
    layout();
  }
  side.onclick = () => {
    setSide(!right);
    void chrome.storage.local.set({ railRight: right }).catch(() => {});
  };
  const savedSide = chrome.storage.local
    .get("railRight")
    .then((state) => state.railRight === true)
    .catch(() => false);

  // Only update the small neighborhood of the cursor on long transcripts.
  let last = -1;
  function paint() {
    const focus = hovered < 0 ? current : hovered;
    for (const center of [last, focus]) {
      for (let i = center - 3; i <= center + 3; i++) {
        const tick = ticks.children[i] as HTMLElement | undefined;
        if (!tick) continue;
        const distance = Math.abs(focus - i);
        tick.classList.toggle("hot", distance === 0);
        tick.style.setProperty("--w", `${[32, 24, 18, 13][distance] ?? 10}px`);
      }
    }
    last = focus;
    el("where").textContent = `${current + 1} / ${turns.length}`;
  }
  function reveal() {
    const t = ticks.children[current] as HTMLElement | undefined;
    if (!t || !mini() || hovered >= 0) return;
    const y = t.getBoundingClientRect().top - ticks.getBoundingClientRect().top;
    if (y < 0 || y + t.offsetHeight > ticks.clientHeight)
      ticks.scrollTop += y - ticks.clientHeight / 2;
  }
  function active(id: string) {
    const next = index.get(id) ?? 0;
    ticks.children[current]?.removeAttribute("aria-current");
    current = next;
    ticks.children[current]?.setAttribute("aria-current", "true");
    paint();
    reveal();
  }
  function hide() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hovered = -1;
    if (shown >= 0) send({ preview: "" });
    shown = -1;
    peek.hidden = true;
    paint();
    layout();
  }
  function leave() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, 200);
  }
  function card(item: DisplayItem) {
    el("pq").textContent = item.alias || item.title;
    el("pq").title = item.title;
    el("save").setAttribute("aria-pressed", String(!!item.favorite));
    el("save").title = item.favorite ? "取消收藏本轮" : "收藏本轮";
    el("heading").textContent = headings.get(item.id) ?? "";
    el("number").textContent = answersOnly ? "回答预览" : `第 ${shown + 1} 轮`;
    place();
  }
  function hover(i: number) {
    if (!mini()) return;
    hovered = i;
    paint();
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    showTimer = window.setTimeout(
      () => {
        const item = turns[i];
        if (!item) return;
        shown = i;
        peek.hidden = false;
        el("excerpt").textContent = headings.has(item.id) ? "" : "点击查看本轮问答";
        card(item);
        send({ preview: item.id });
      },
      shown < 0 ? 130 : 45,
    );
  }
  function jump(i: number) {
    const item = turns[i];
    hide();
    if (item) send({ jump: item.id });
  }
  function makeTick(i: number) {
    const t = document.createElement("button");
    t.className = "tick";
    t.onclick = () => jump(i);
    t.onmouseenter = () => hover(i);
    t.onfocus = () => {
      if (t.matches(":focus-visible")) hover(i);
    };
    t.onkeydown = (e) => {
      const next = (
        { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: turns.length - 1 } as Record<
          string,
          number
        >
      )[e.key];
      if (next === undefined) return;
      e.preventDefault();
      (ticks.children[Math.max(0, Math.min(turns.length - 1, next))] as HTMLElement)?.focus();
    };
    return t;
  }
  function render(items: DisplayItem[], id: string, answers = false) {
    answersOnly = answers;
    const old = turns[shown];
    turns = items.filter((t) => !t.parent);
    if (old && old.id !== turns[shown]?.id) hide();
    index.clear();
    headings.clear();
    while (ticks.children.length > turns.length) ticks.lastElementChild?.remove();
    turns.forEach((item, i) => {
      index.set(item.id, i);
      if (!ticks.children[i]) ticks.append(makeTick(i));
      const t = ticks.children[i];
      if (!t) return;
      t.setAttribute(
        "aria-label",
        answersOnly ? item.alias || item.title : `第 ${i + 1} 轮 ${item.alias || item.title}`,
      );
      t.classList.toggle("marked", !!item.favorite);
    });
    for (const item of items)
      if (item.parent) {
        index.set(item.id, index.get(item.parent) ?? 0);
        if (!headings.has(item.parent)) headings.set(item.parent, item.alias || item.title);
      }
    active(id);
    const selected = turns[shown];
    if (selected) card(selected);
  }
  ticks.onmouseleave = leave;
  peek.onmouseenter = () => clearTimeout(hideTimer);
  peek.onmouseleave = leave;
  function recheck() {
    const t = ticks.querySelector(".tick:hover");
    if (t && t === ticks.children[hovered]) return;
    if (t) hover(Array.prototype.indexOf.call(ticks.children, t));
    else if (hovered >= 0 && !peek.matches(":hover")) hide();
  }
  ticks.onscroll = recheck;
  window.addEventListener("resize", () => {
    // Opening a card resizes the frame. This is not a pointer exit, and
    // :hover may still belong to the outer document on the first paint.
    place();
    reveal();
  });
  el("save").onclick = () => {
    const item = turns[shown];
    if (item) send({ id: item.id, favorite: !item.favorite });
  };
  el("more").onclick = () => {
    const item = turns[shown];
    if (item) expand(item.id);
  };
  el("pq").onclick = el("snippet").onclick = () => jump(shown);
  return {
    pointer(type: string, x: number, y: number, shiftKey: boolean) {
      // The first click after resizing the iframe can land on its outer
      // surface. Only forward reading and navigation controls. Never infer
      // edits, exports or favorites from a click on the surrounding frame.
      if (!mini()) {
        if (type === "click") {
          const target = document.elementFromPoint(x, y);
          if (!(target instanceof HTMLButtonElement) || target.disabled) return;
          if (target === el("load")) requestHistory(shiftKey);
          else if (target.matches(".entry,.answer-link,.fold,#foldAll,#top,#bottom"))
            target.click();
        }
        return;
      }
      if (type === "pointerleave") {
        if (!ticks.matches(":hover") && !peek.matches(":hover")) leave();
        return;
      }
      const target = document.elementFromPoint(x, y);
      if (type === "click" && target === el("toggle")) {
        el("toggle").click();
        return;
      }
      if (!target?.classList.contains("tick")) return;
      const i = Array.prototype.indexOf.call(ticks.children, target);
      if (i < 0) return;
      if (type === "click") jump(i);
      else hover(i);
    },
    // Storage may resolve before the host supplies its message port.
    attach() {
      void savedSide.then((saved) => setSide(right ?? saved));
    },
    render,
    active,
    hide,
    reveal,
    sample(id: string, text: string) {
      if (turns[shown]?.id !== id) return;
      el("excerpt").textContent = text || "点击查看本轮问答";
      place();
    },
    notice(text: string) {
      if (shown >= 0 && text) el("number").textContent = text;
    },
  };
}
