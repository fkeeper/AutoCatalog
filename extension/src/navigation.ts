import type { Snapshot } from "./adapters";
import { toItems } from "./catalog";
import { settings } from "./common";

// A history entry can change before the app replaces the old transcript.
// Match the old nodes as well as their contents. A new chat may start
// with exactly the same words as the previous one.
export function previousView(view: Snapshot) {
  const old = new WeakMap<
    HTMLElement,
    { title: string; slot: string | undefined; id: string | undefined }
  >();
  for (const item of toItems(view.turns)) {
    if (item.parent) continue;
    const node = view.targets.get(item.id);
    if (node)
      old.set(node, {
        title: item.title,
        slot: view.slots.get(node),
        id: view.stable.has(item.id) ? item.id : undefined,
      });
  }
  return (next: Snapshot) => {
    for (const item of toItems(next.turns)) {
      if (item.parent) continue;
      const node = next.targets.get(item.id);
      if (!node) continue;
      const before = old.get(node);
      if (!before || before.title !== item.title || before.slot !== next.slots.get(node)) continue;
      if (before.id && next.stable.has(item.id) && before.id !== item.id) continue;
      // An animation can keep one stale row beside all of the new ones.
      // Don't let that row enter the new conversation's virtual history.
      return true;
    }
    return false;
  };
}

// Listen in the extension world without overriding the site's History API.
// The fallback polls only the path, never the conversation DOM.
export function watchNavigation(
  route: RegExp | undefined,
  change: () => void,
  schedule: () => void,
  interrupt: () => void,
) {
  // The sidebar may paint the incoming chat before pushState. Hold the
  // current snapshot through that gap without intercepting the link.
  let source = "";
  let timer = 0;
  document.addEventListener(
    "click",
    (event) => {
      if (
        !event.isTrusted ||
        event.button ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.metaKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.hasAttribute("download") ||
        (link.target && link.target !== "_self") ||
        link.origin !== location.origin ||
        link.pathname === location.pathname ||
        !route?.test(link.pathname)
      )
        return;
      source = location.pathname;
      interrupt();
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        source = "";
        schedule();
      }, settings.history.waitMs);
    },
    true,
  );
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", change);
  window.addEventListener("popstate", change);
  window.addEventListener("pageshow", () => {
    change();
    schedule();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      change();
      schedule();
    }
  });
  window.setInterval(() => {
    if (!document.hidden) change();
  }, settings.catalog.positionMs);
  // Cached chat views can be swapped solely through a CSS display change.
  // Ignore scrolling transforms and the extension's own iframe layout.
  const visibility = /(?:^|;)\s*(?:display|visibility|content-visibility)\s*:[^;]*/giu;
  const visibleStyle = (style: string | null) => style?.match(visibility)?.join("") ?? "";
  new MutationObserver((changes) => {
    if (
      changes.some(
        ({ target, oldValue }) =>
          target instanceof HTMLElement &&
          target.tagName !== "IFRAME" &&
          visibleStyle(oldValue) !== visibleStyle(target.getAttribute("style")),
      )
    )
      schedule();
  }).observe(document.documentElement, {
    subtree: true,
    attributes: true,
    attributeFilter: ["style"],
    attributeOldValue: true,
  });
  return () => {
    if (!source) return false;
    if (source === location.pathname) return true;
    source = "";
    clearTimeout(timer);
    return false;
  };
}
