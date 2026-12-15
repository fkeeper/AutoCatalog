import { excerpt, messageRect, type Snapshot, scan, scopeOf, scroller, site } from "./adapters";
import { Catalog, toItems } from "./catalog";
import { Diagnostics, object, settings } from "./common";
import { LiveHistory } from "./history";
import { JumpTarget, landingOffset, landingTop, renderedRange, targetOffset } from "./jump";
import { previousView, watchNavigation } from "./navigation";
import { LocalRecords, type Mark } from "./records";

const diagnostics = new Diagnostics();
let records = new LocalRecords(0);
let generation = 0;
let motion = 0;
let readingTimer = 0;
let manualToken = -1;
interface ReadingPoint {
  token: number;
  id: string;
  shareId?: string;
  shareY?: number;
  answer: boolean;
  offset: number;
  area: Element;
}
let reading: ReadingPoint | undefined;
let jump: JumpTarget | undefined;
let watched: WeakRef<HTMLElement> | undefined;
const visibility = new IntersectionObserver(() => checkJump());
const layoutObserver = new ResizeObserver(() => checkReading());
function releaseReading() {
  if (jump?.notice && jump.notice === lastNotice) notify("");
  visibility.disconnect();
  watched = undefined;
  jump = undefined;
  reading = undefined;
  layoutObserver.disconnect();
  clearTimeout(readingTimer);
  manualToken = -1;
  return ++motion;
}
let lastProgress = "";
let positionTimer = 0;
let touched = false;
let initial = true;
let pendingPosition = false;
const catalog = new Catalog();
const live = new LiveHistory();
let snapshot: Snapshot | undefined;
let frame: HTMLIFrameElement | undefined;
let channel: MessagePort | undefined;
let scheduled = false;
let loading = false;
let canceled = false;
let readerMoved = false;
let lastIdentity = "";
let path = location.pathname;
let waitingForView: ReturnType<typeof previousView> | undefined;
let previousPath = "";
let reopen = false;
let expanded = false;
let sequence = "";
let lastPaint = "";
let lastLoadingPaint = -Infinity;
let paintTimer = 0;
let structureNotice: HTMLElement | undefined;
let opening: ((ok: boolean) => void) | undefined;
function warnStructureChanged(
  text = "AutoCatalog 无法识别消息结构，目录已暂停。页面恢复后会自动重试。",
) {
  const message = document.createElement("div");
  message.setAttribute("role", "status");
  message.textContent = text;
  message.style.cssText =
    "position:fixed;top:12vh;right:16px;z-index:2147483646;max-width:min(300px,85vw);background:#19383b;color:white;border-radius:10px;padding:12px;pointer-events:none;font:14px/1.6 sans-serif";
  structureNotice?.remove();
  structureNotice = message;
  document.body.append(message);
  window.setTimeout(() => {
    message.remove();
    if (structureNotice === message) structureNotice = undefined;
  }, 8000);
}
let lastNotice = "";
function notify(text: string) {
  lastNotice = text;
  channel?.postMessage({ notice: text });
}
function countOnly() {
  return (
    site?.platform === "gemini" && snapshot?.total === undefined && catalog.totalUnknownWithoutGaps
  );
}
function show() {
  // Avoid rebuilding a long panel for each small change during a scan.
  // The first loading state and final state are always published immediately.
  clearTimeout(paintTimer);
  if (!loading || !live.keyed) lastLoadingPaint = -Infinity;
  else {
    const due = lastLoadingPaint + settings.catalog.updateMs * 3 - performance.now();
    if (due > 0) {
      paintTimer = window.setTimeout(show, Math.ceil(due));
      return;
    }
  }
  const dark =
    document.documentElement.classList.contains("dark") ||
    document.documentElement.dataset.theme === "dark" ||
    document.body.classList.contains("dark-theme");
  const paint = JSON.stringify([
    sequence,
    dark,
    loading,
    catalog.complete,
    live.scanned,
    !!snapshot?.embedded,
  ]);
  if (!channel || lastPaint === paint) return;
  if (loading && live.keyed) lastLoadingPaint = performance.now();
  lastPaint = paint;
  channel.postMessage({
    items: toItems(catalog.turns).map((item) => ({ ...item, ...records.marks.get(item.id) })),
    answersOnly: snapshot?.answersOnly,
    embedded: !!snapshot?.embedded,
    resumable: !!live.resumeY,
    ready: records.ready,
    provider: records.provider,
    // Do not advertise readiness until the loader has restored the reading anchor.
    complete: catalog.complete && !loading,
    countOnly: countOnly(),
    scanned: live.scanned && !loading,
    loading,
    dark,
  });
}
let previewId = "";
let lastExcerpt = "";
// Request short excerpts only for rows the reader explicitly opens.
const details = new Map<string, string>();
function updateDetails() {
  if (!snapshot || !channel) return;
  for (const [id, previous] of details) {
    const root = snapshot.answers.get(id);
    const available = !!root?.isConnected;
    const cached = live.sample(id);
    const remote =
      (!snapshot.targets.get(id)?.isConnected || (!available && !!cached)) &&
      live.position(id) !== undefined;
    const text =
      excerpt(root) ||
      cached ||
      (remote
        ? "扫描时未读到这轮回答，可重新定位后查看。"
        : available
          ? "暂无文字摘录，可查看原回答。"
          : "网页暂未显示回答。");
    const sig = JSON.stringify([available, remote, text]);
    if (sig === previous) continue;
    details.set(id, sig);
    channel.postMessage({ detail: id, text, remote, available });
  }
}
function updatePreview() {
  updateDetails();
  if (!previewId || !snapshot) return;
  const text =
    excerpt(snapshot.answers.get(previewId)) ||
    live.sample(previewId) ||
    (!snapshot.targets.has(previewId) && live.position(previewId) !== undefined
      ? "点击定位，等页面重新显示这一轮回答。"
      : "");
  if (lastExcerpt !== text) {
    lastExcerpt = text;
    channel?.postMessage({ sample: previewId, text });
  }
}
// Clip the frame to the actual controls so transparent space never intercepts the chat.
function layout(f: HTMLIFrameElement, data: Record<string, unknown>) {
  const right = data.right === true;
  f.style.left = right ? "auto" : "8px";
  f.style.right = right ? "8px" : "auto";
  // A newly attached cross-origin frame should have a real 48px hit area
  // before its first interaction, without depending on a composited clip.
  const compact = data.mini && !data.bottom;
  f.style.width = compact
    ? "48px"
    : data.mini
      ? "min(462px,calc(100vw - 16px))"
      : "min(344px,calc(100vw - 16px))";
  f.style.boxShadow = data.mini ? "none" : "0 8px 38px #10263724";
  f.style.borderRadius = data.mini ? "0" : "16px";
  if (!data.mini || compact) {
    f.style.clipPath = "none";
    return;
  }
  const x = right ? "100%" : "0",
    bar = right ? "calc(100% - 48px)" : "48px",
    edge = right ? "0" : "100%";
  const y = Number(data.top) || 0,
    b = Number(data.bottom) || 0;
  const extra = b > y ? `,${bar} ${y}px,${edge} ${y}px,${edge} ${b}px,${bar} ${b}px` : "";
  f.style.clipPath = `polygon(${x} 0,${bar} 0${extra},${bar} 100%,${x} 100%)`;
}
function mount() {
  const f = document.createElement("iframe");
  f.title = "AutoCatalog";
  f.style.cssText =
    "position:fixed;top:max(12vh,calc(50vh - 310px));height:min(620px,76vh);border:0;z-index:2147483646;color-scheme:normal;background:transparent;box-shadow:0 8px 38px #10263724;border-radius:16px;";
  // Limit style overrides to our own panel, even if the host hides embedded media.
  f.style.setProperty("display", "block", "important");
  // Keep the provisional frame out of view until its saved side is known.
  f.style.setProperty("visibility", "hidden", "important");
  f.style.setProperty("opacity", "1", "important");
  layout(f, { mini: true });
  const panelUrl = chrome.runtime.getURL("panel.html");
  f.src = panelUrl;
  // During the first compositor frame Chromium can hit the iframe element
  // instead of its document. Only forward real pointer events on this frame.
  function relay(e: MouseEvent) {
    if (!e.isTrusted || e.target !== f || frame !== f) return;
    const bounds = f.getBoundingClientRect();
    channel?.postMessage({
      railPointer: e.type,
      x: e.clientX - bounds.left,
      y: e.clientY - bounds.top,
      shiftKey: e.shiftKey,
    });
  }
  f.addEventListener("pointerover", relay);
  f.addEventListener("click", relay);
  f.addEventListener("pointerleave", relay);
  f.onload = () => {
    if (f !== frame || f.src !== panelUrl) return;
    channel?.close();
    const { port1, port2 } = new MessageChannel();
    channel = port1;
    lastPaint = "";
    port1.onmessage = ({ data }) => {
      if (!object(data) || frame !== f) return;
      if (data.layout === true) {
        expanded = data.mini === false;
        layout(f, data);
        f.style.setProperty("visibility", "visible", "important");
        if (data.mini === false && opening) {
          const box = f.getBoundingClientRect();
          opening(box.width > 48 && box.height > 0 && box.left < innerWidth && box.right > 0);
        }
        return;
      }
      if (typeof data.preview === "string") {
        previewId = data.preview;
        lastExcerpt = "";
        updatePreview();
        return;
      }
      if (Array.isArray(data.details)) {
        details.clear();
        for (const id of data.details) if (typeof id === "string") details.set(id, "");
        updateDetails();
        return;
      }
      if (!snapshot?.root.isConnected || snapshot.identity !== scopeOf(snapshot.root).identity)
        return;
      if (data.edge === "top" || data.edge === "bottom") {
        releaseReading();
        if (loading) {
          readerMoved = true;
          canceled = true;
        }
        touched = true;
        const first = snapshot.targets.values().next().value;
        const area = live.area ?? (first ? scroller(first) : undefined);
        if (area) {
          if (data.edge === "top" && first && !loading) leaveShareTail(first, area);
          area.scrollTo({ top: data.edge === "top" ? 0 : area.scrollHeight, behavior: "smooth" });
        }
      }
      if (typeof data.id === "string" && catalog.locate(data.id)) {
        if (typeof data.favorite === "boolean")
          void changeMark(data.id, { favorite: data.favorite });
        if (data.alias === null || typeof data.alias === "string")
          void changeMark(data.id, { alias: data.alias });
      }
      if (typeof data.collapse === "boolean" && records.ready)
        void records.send("savePreferences", { folded: data.collapse });
      if (typeof data.collapse === "boolean") initial = false;
      if (typeof data.jump === "string") {
        touched = true;
        navigate(data.jump, data.answer === true);
      }
      if (data.history === true) void loadHistory(data.resume === true);
    };
    f.contentWindow?.postMessage("attach", new URL(panelUrl).origin, [port2]);
    show();
    if (opening || reopen) channel.postMessage({ folded: false });
    reopen = false;
    progress();
    if (
      snapshot?.pending.size &&
      site?.platform === "chatgpt" &&
      location.pathname.startsWith("/share/")
    )
      notify("请先在会话正文向上滚动一次，再跳转或加载待显示的提问。");
    void readMarks();
  };
  frame = f;
  document.body.append(f);
}
function detach() {
  opening?.(false);
  releaseReading();
  previewId = lastExcerpt = "";
  details.clear();
  records = new LocalRecords(++generation);
  lastProgress = "";
  touched = false;
  initial = true;
  pendingPosition = false;
  clearTimeout(positionTimer);
  clearTimeout(paintTimer);
  canceled = true;
  loading = false;
  channel?.close();
  channel = undefined;
  frame?.remove();
  frame = undefined;
  expanded = false;
  snapshot = undefined;
  live.clear();
  catalog.reset();
  sequence = "";
}
function routeChanged() {
  if (path === location.pathname) return;
  if (snapshot) {
    previousPath = path;
    waitingForView =
      snapshot.conversation || path.startsWith("/share/") ? previousView(snapshot) : undefined;
    reopen = expanded;
    detach();
  }
  path = location.pathname;
  if (path === previousPath) waitingForView = undefined;
  schedule();
}
function refresh(rebuild = false) {
  if (routePending()) return;
  routeChanged();
  const next = scan(rebuild);
  if (next && waitingForView?.(next)) return;
  if (next) waitingForView = undefined;
  if (rebuild) {
    // Never discard a usable catalog for an empty frame during hydration.
    if (
      !next?.targets.size ||
      next.identity !== lastIdentity ||
      next.root !== snapshot?.root ||
      (next.answersOnly && !snapshot.answersOnly)
    ) {
      notify("网页正在更新，已保留原目录。等提问出现后再刷新。");
      return false;
    }
    releaseReading();
    clearTimeout(positionTimer);
    touched = true;
    live.restart(records.marks);
    catalog.reset();
    sequence = lastPaint = lastProgress = lastExcerpt = "";
  }
  // In a long answer there may be no prompt on screen, or only spacers.
  // Keep this tab's index only while its root and conversation still match.
  if (
    (!next || next.answersOnly) &&
    snapshot &&
    live.active &&
    snapshot.root.isConnected &&
    scopeOf(snapshot.root).identity === snapshot.identity &&
    (!next || next.root === snapshot.root) &&
    live.area?.isConnected &&
    live.area.scrollHeight > live.area.clientHeight
  ) {
    snapshot.targets.clear();
    snapshot.answers.clear();
    updatePreview();
    checkJump();
    return;
  }
  if (!next) {
    // A normal empty conversation has no remaining message nodes.
    if (frame && snapshot?.targets.values().next().value?.isConnected) warnStructureChanged();
    if (frame) detach();
    return;
  }
  structureNotice?.remove();
  structureNotice = undefined;
  if (next.identity !== lastIdentity || snapshot?.root !== next.root) {
    detach();
    lastIdentity = next.identity;
  }
  const numbered = !next.answersOnly && next.root.hasAttribute("data-start-turn");
  const windowed =
    site?.platform === "chatgpt" && next.conversation && !numbered && !next.answersOnly;
  if (!windowed) live.clear();
  const turns = windowed ? live.merge(next, loading) : next.turns;
  snapshot = next;
  updatePreview();
  const sig = JSON.stringify([turns, next.start, next.total, next.answersOnly]);
  if (sequence !== sig) {
    if (!numbered) catalog.reset();
    if (!catalog.merge(catalog.epoch, next.start, turns, next.total)) {
      catalog.reset();
      catalog.merge(catalog.epoch, next.start, turns);
    }
    sequence = sig;
    if (channel) void readMarks();
    // Editing a selected prompt retires the old target. A virtualized row
    // still has a catalog entry, and a remounted turn may have a new ID.
    if (
      jump &&
      !loading &&
      next.conversation &&
      (!jump.seeking || site?.platform === "gemini") &&
      !next.targets.has(jump.id) &&
      !catalog.locate(jump.id)
    ) {
      if (jump.resolve(next)) progress(jump.id);
      else {
        releaseReading();
        clearTimeout(positionTimer);
        progress();
      }
    }
  }
  if (!frame?.isConnected) mount();
  show();
  checkJump();
  checkReading();
  return true;
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    refresh();
  }, settings.catalog.updateMs);
}
// A freshly opened share can follow the bottom even after scrollTo. On an
// explicit upward jump, notify the transcript of the scroll direction first.
// No input is sent while reading the index or on other pages.
function leaveShareTail(target: HTMLElement, area: Element) {
  if (
    site?.platform !== "chatgpt" ||
    !location.pathname.startsWith("/share/") ||
    area.scrollTop < 1 ||
    area.scrollTop + area.clientHeight < area.scrollHeight - 2 ||
    messageRect(target).top >= viewportStart(area)
  )
    return;
  target.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: -area.clientHeight,
      bubbles: true,
      composed: true,
      cancelable: true,
    }),
  );
}
// Visibility and hydration can change the hint and highlight, never scroll.
function checkJump() {
  if (!jump || !snapshot || loading || jump.seeking) return;
  const before = jump.id;
  const node = jump.resolve(snapshot);
  if (before !== jump.id) progress(jump.id);
  if (node !== watched?.deref()) {
    visibility.disconnect();
    watched = node ? new WeakRef(node) : undefined;
    if (node) visibility.observe(node);
  }
  const notice = jump.hint(node, viewportStart(jump.area));
  if (notice !== jump.notice) {
    if (notice || lastNotice === jump.notice) notify(notice);
    jump.notice = notice;
  }
}
function land(point: JumpTarget, target: HTMLElement) {
  if (point !== jump || !snapshot) return;
  const { area } = point;
  point.seeking = false;
  const top = landingTop(target, area, viewportStart(area), snapshot);
  if (Math.abs(top - area.scrollTop) >= 1) area.scrollTo({ top, behavior: "instant" });
  notify("");
  point.notice = "";
  progress(point.id);
  checkJump();
}
function navigate(id: string, answer = false) {
  if (loading) {
    notify("请先取消加载，或等目录加载结束再跳转。");
    return;
  }
  // The public transcript already has an anchor for each indexed question.
  // Avoid walking a large, still-rendering document on the click path.
  const token = releaseReading();
  // Capture the exact outer key before refreshing a possibly recycled window.
  const track = live.trackQuestion(id);
  const cached = snapshot?.targets.get(id);
  const share = site?.platform === "chatgpt" && location.pathname.startsWith("/share/");
  if (!share || !cached?.isConnected || !snapshot?.root.contains(cached) || answer) refresh();
  if (!snapshot || token !== motion) return;
  const current = track ? track() : id;
  if (current) id = current;
  const target = current
    ? ((answer ? snapshot.answers.get(id) : undefined) ?? snapshot.targets.get(id))
    : undefined;
  if (!target?.isConnected || !catalog.locate(id)) {
    const y = live.position(id);
    if (y !== undefined && live.area) {
      jump = new JumpTarget(id, live.area, answer, snapshot, track ?? live.trackQuestion(id));
      jump.seeking = true;
      jump.notice = "正在定位之前的消息…";
      notify(jump.notice);
      progress(id);
      void followTurn(id, live.area, answer);
      return;
    }
    notify("原位置尚未加载或已变化，请重新定位。");
    return;
  }
  const area = scroller(target);
  jump = new JumpTarget(id, area, answer, snapshot, track ?? live.trackQuestion(id));
  if (site?.platform === "chatgpt") {
    leaveShareTail(target, area);
    land(jump, target);
    return;
  }
  notify("");
  jump.seeking = true;
  progress(id);
  animateGemini(jump, target, landingOffset(target, area, snapshot), token);
}
function animateGemini(point: JumpTarget, target: HTMLElement, offset: number, token: number) {
  const { area, id } = point;
  const start = area.scrollTop;
  const top = () => (area === document.scrollingElement ? 0 : area.getBoundingClientRect().top);
  const move = (position: number) => {
    const options = { top: position, behavior: "instant" as const };
    if (area === document.scrollingElement) window.scrollTo(options);
    else area.scrollTo(options);
  };
  const time = performance.now();
  // Late Markdown layout and scroll anchoring can both undo a completed jump.
  // Recheck the same node for a bounded period. Any user input invalidates the token.
  function verify(attempt: number) {
    if (token !== motion || !snapshot || loading) return;
    const node = point.resolve(snapshot);
    if (!node?.isConnected) {
      point.seeking = false;
      point.notice = "目标已变化，请重新定位。";
      notify(point.notice);
      return;
    }
    const y = top();
    const rect = messageRect(node);
    if (attempt === 0) point.seeking = false;
    if (rect.bottom <= y + 48 || rect.top >= y + area.clientHeight - 48) {
      if (attempt === 0) {
        notify("目标尚未进入可见范围，请先在正文向上滚动一次再重试。");
        return;
      }
      move(area.scrollTop + rect.top - y - offset);
    } else progress(id);
    if (attempt > 0) window.setTimeout(() => verify(attempt - 1), 180);
  }
  function tick(now: number) {
    if (token !== motion || loading) return;
    if (!target?.isConnected) {
      verify(3);
      return;
    }
    const t = matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 1
      : Math.min(1, Math.max(0, (now - time) / 320));
    const delta = area.scrollTop - start + messageRect(target).top - top() - offset;
    move(start + delta * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(tick);
    else verify(6);
  }
  requestAnimationFrame(tick);
}
function delay(ms: number) {
  return new Promise<void>((done) => window.setTimeout(done, ms));
}
function viewportStart(area: Element) {
  return area === document.scrollingElement ? 0 : area.getBoundingClientRect().top;
}
// Observe the measured rows and the spacer above them. Normal layout
// changes do not necessarily generate a scroll event or DOM mutation.
function pinReading(point: ReadingPoint, node: HTMLElement) {
  if (point.token !== motion) return;
  reading = point;
  layoutObserver.disconnect();
  layoutObserver.observe(point.area);
  let row: Element | null = node.closest("[data-turn-key]") ?? node;
  while (row && row !== point.area && row !== document.body) {
    layoutObserver.observe(row);
    if (row.previousElementSibling) layoutObserver.observe(row.previousElementSibling);
    row = row.parentElement;
  }
}
// Only a manual scroll can bind a share reading point. A directory click
// clears the observer and retains a separate passive JumpTarget instead.
function checkShareReading(point: ReadingPoint, view: Snapshot) {
  const { area, shareId, offset } = point;
  if (!area.isConnected || !view.root.isConnected || scopeOf(view.root).identity !== view.identity)
    return;
  let node = point.answer ? view.answers.get(point.id) : view.targets.get(point.id);
  let changed = false;
  if (!node?.isConnected || (shareId && node.id !== shareId)) {
    if (!shareId || !view.embedded) return;
    const match = [...view.targets].find(
      ([, el]) => el.isConnected && el.id === shareId && el.matches("[data-message-role=user]"),
    );
    if (!match) return;
    [point.id, node] = match;
    pinReading(point, node);
    changed = true;
  }
  const bounds = messageRect(node);
  const shareY = area.scrollTop + bounds.top - viewportStart(area);
  if (!changed && point.shareY !== undefined && Math.abs(point.shareY - shareY) < 4) return;
  point.shareY = shareY;
  const desired = shareY - offset;
  const clamped = Math.max(0, Math.min(area.scrollHeight - area.clientHeight, desired));
  if (Math.abs(clamped - area.scrollTop) >= 4) {
    area.scrollTo({ top: clamped, behavior: "instant" });
    changed = true;
  }
  if (changed) progress(point.id);
}
function checkReading() {
  const point = reading;
  if (!point || !snapshot || loading || point.token !== motion) return;
  if (point.shareId || point.shareY !== undefined) return checkShareReading(point, snapshot);
  if (live.area !== point.area) return;
  const { id, area, answer, offset } = point;
  if (!live.anchor(id) || scopeOf(snapshot.root).identity !== snapshot.identity) return;
  const node = (answer ? snapshot.answers.get(id) : undefined) ?? snapshot.targets.get(id);
  if (node?.isConnected) {
    const desired = area.scrollTop + messageRect(node).top - viewportStart(area) - offset;
    const clamped = Math.max(0, Math.min(area.scrollHeight - area.clientHeight, desired));
    if (Math.abs(clamped - area.scrollTop) < 4) return;
  }
  void followTurn(id, area, answer, offset);
}
// Allow free scrolling, then bind subsequent layout corrections to the
// newly selected reading point. Never pull back to the previous jump.
function captureReading(token: number) {
  if (token !== motion || (!live.keyed && !(snapshot?.embedded && !snapshot.conversation))) return;
  clearTimeout(readingTimer);
  readingTimer = window.setTimeout(() => {
    if (token !== motion) return;
    if (loading) {
      captureReading(token);
      return;
    }
    refresh();
    const first = snapshot?.targets.values().next().value;
    const shared = snapshot?.embedded && !snapshot.conversation;
    const area = live.area ?? (shared && first ? scroller(first) : undefined);
    if (token !== motion || !area || !snapshot) return;
    const start = viewportStart(area);
    const line = area.clientHeight * 0.32;
    let best: ReadingPoint | undefined;
    let distance = Infinity;
    for (const [id, node] of snapshot.targets) {
      const rect = messageRect(node);
      const offset = rect.top - start;
      if (!node.isConnected || !rect.height || offset >= area.clientHeight) continue;
      const score = Math.abs(offset - line) + (rect.bottom <= start ? area.clientHeight : 0);
      const shareId = shared && node.matches("[data-message-role=user]") ? node.id : "";
      if (score < distance && (shareId || live.anchor(id))) {
        distance = score;
        best = { id, area, offset, token, answer: false };
        if (shareId) best.shareId = shareId;
      }
    }
    const node = best && snapshot.targets.get(best.id);
    if (best && node) {
      manualToken = -1;
      pinReading(best, node);
      progress(best.id);
    }
  }, settings.catalog.updateMs * 2);
}
// A saved pixel is only a first guess. A jump ends at its first match.
// A manual reading point or scan restoration also retains its old offset.
async function followTurn(
  requestedId: string,
  area: Element,
  answer: boolean,
  restoreOffset?: number,
  restoreAtEnd = false,
) {
  const point = restoreOffset === undefined ? jump : undefined;
  if (!point && restoreOffset === undefined) return;
  let id = requestedId;
  const token = point ? motion : releaseReading();
  const original = area.scrollTop;
  // An accurate estimate should already be the final landing. Use the same
  // padding before and after mounting, leaving a saved reading offset intact.
  let offset = restoreOffset ?? targetOffset(area, !answer && !catalog.locate(id)?.parent);
  let measuredTop: number | undefined;
  const tick = settings.catalog.updateMs;
  const budget = settings.history.waitMs;
  const until = Date.now() + budget;
  let lower = 0,
    upper = Infinity;
  let height = area.scrollHeight;
  let lastMove = 0;
  let triedHead = false,
    triedTail = false;
  const move = (top: number) => {
    area.scrollTo({ top, behavior: "instant" });
    lastMove = Date.now();
  };
  if (restoreAtEnd) move(area.scrollHeight);
  else if (!snapshot?.targets.get(id)?.isConnected) move((live.position(id) ?? original) - offset);
  while (Date.now() < until && token === motion && !loading) {
    await delay(tick);
    if (token !== motion || loading || (!point && !area.isConnected)) return;
    if (point && Date.now() > until) break;
    // A recycled element may stay connected while its turn key changes.
    refresh();
    if (token !== motion || !snapshot || loading) return;
    if (point) {
      const match = point.resolve(snapshot);
      if (match?.isConnected) {
        point.area = scroller(match);
        land(point, match);
        return;
      }
      id = point.id;
      // Wait for the correct row in a replacement container. Pixel bounds
      // measured in the old one are no longer evidence for another move.
      if (live.area !== area || !area.isConnected) continue;
    } else if (live.area !== area) return;
    const delta = area.scrollHeight - height;
    // Small resizes are common while Markdown is hydrating. They must not
    // wipe out the search interval or become a series of tiny scrolls.
    if (delta && (!point || Math.abs(delta) >= area.clientHeight)) {
      height = area.scrollHeight;
      lower = 0;
      upper = Infinity;
    }
    const node = (answer ? snapshot.answers.get(id) : undefined) ?? snapshot.targets.get(id);
    if (!point && node?.isConnected) {
      const top = area === document.scrollingElement ? 0 : area.getBoundingClientRect().top;
      const rect = messageRect(node);
      measuredTop = area.scrollTop + rect.top - top;
      const limit = Math.max(0, height - area.clientHeight);
      const desired = Math.max(0, Math.min(limit, area.scrollTop + rect.top - top - offset));
      if (Math.abs(desired - area.scrollTop) > 3) {
        move(desired);
      } else {
        progress(id);
        pinReading({ token, id, area, answer, offset }, node);
        return;
      }
      lower = 0;
      upper = Infinity;
      continue;
    }
    if (Date.now() - lastMove < tick * 2) continue;
    // Some windows only render the current and preceding turns. Centering
    // this question crosses into the previous one and unmounts the target.
    if (measuredTop !== undefined && offset > 0 && area.scrollTop < measuredTop) {
      offset = 0;
      move(Math.ceil(measuredTop));
      measuredTop = undefined;
      continue;
    }
    const direction = live.direction(id, snapshot);
    if (!direction) continue;
    const range = point && renderedRange(snapshot, area, viewportStart(area));
    if (point && !range) continue;
    if (direction < 0) upper = Math.min(upper, area.scrollTop + Math.min(0, range?.top ?? 0));
    else lower = Math.max(lower, area.scrollTop + (range?.bottom ?? 0));
    const limit = Math.max(0, area.scrollHeight - area.clientHeight);
    const end = Math.min(upper, limit);
    if (end - lower > 2) {
      const shifted = area.scrollTop + delta;
      move(!point && shifted > lower && shifted < end ? shifted : (lower + end) / 2);
    } else if (
      point &&
      direction > 0 &&
      !triedTail &&
      end === limit &&
      area.scrollTop < limit - 1
    ) {
      // The final turns can be shorter than one viewport. Their top cannot
      // become scrollTop, but reaching the real end can still mount them.
      triedTail = true;
      move(limit);
    } else if (point && direction < 0 && !triedHead && lower === 0 && area.scrollTop > 1) {
      triedHead = true;
      move(0);
    }
  }
  if (token !== motion || loading) return;
  if (point) {
    point.seeking = false;
    checkJump();
  } else if (area.isConnected) move(original);
}
// Wait for a repaint, but never block on a background tab's paused frame loop.
function nextPaint(ms: number) {
  return new Promise<void>((done) => {
    const frameId = requestAnimationFrame(() => {
      clearTimeout(timer);
      done();
    });
    const timer = window.setTimeout(() => {
      cancelAnimationFrame(frameId);
      done();
    }, ms);
  });
}

// Observe the new keys on two successive frames. If scrolling leaves the old
// pair visible, allow the page to replace it before asking for another move.
async function settleWindow(
  area: Element,
  top: number,
  end: number,
  stopped: () => boolean,
  priorKeys: string[],
) {
  const tick = settings.catalog.updateMs;
  const start = Date.now();
  let quiet = start;
  let previous = "";
  const atHead = top === 0;
  let fast = !atHead && priorKeys.length > 0;
  const cadence = Math.max(1, Math.ceil(tick / 3));
  while (!stopped() && Date.now() < end) {
    if (fast) await nextPaint(cadence);
    else await delay(atHead ? tick : cadence);
    if (stopped()) return;
    refresh();
    if (stopped() || !snapshot) return;
    const now = Date.now();
    const keys = windowKeys();
    const signature = JSON.stringify([
      area.scrollHeight,
      area.scrollTop,
      keys,
      snapshot.turns.map((t) => [t.id, t.headings.length]),
      snapshot.answers.size,
    ]);
    const same = previous === signature;
    if (previous && previous !== signature) quiet = now;
    previous = signature;
    const atEnd = area.scrollTop + area.clientHeight >= area.scrollHeight - 2;
    const waiting =
      !snapshot.targets.size ||
      snapshot.turns.some((t) => {
        const id = toItems([t])[0]?.id;
        return (
          id &&
          !t.headings.length &&
          !live.sample(id) &&
          !snapshot?.answers.get(id)?.textContent.trim()
        );
      });
    const unchanged = priorKeys.length > 0 && keys.every((k) => priorKeys.includes(k));
    fast = !atHead && !atEnd && !waiting && !unchanged && keys.some((k) => priorKeys.includes(k));
    if (fast && same) return true;
    const minimum = atHead ? tick * 10 : atEnd ? tick * 4 : unchanged ? tick * 3 : cadence * 2;
    if (now - quiet >= minimum && (!waiting || now - start >= tick * 16)) return true;
    if (now - start >= settings.history.waitMs) return false;
  }
  return false;
}
// Advance by measured turns instead of repeatedly visiting a tall reply.
// Move just inside the last mounted row, so the next window shares its key.
// Some layouts keep only the previous and current row. In that case probe
// the end of the current row. The walker verifies the overlap in both cases.
function nextWindow(area: Element, view: Snapshot | undefined) {
  const y = area.scrollTop;
  const fallback = y + Math.max(1, Math.floor(area.clientHeight * (live.keyed ? 0.6 : 0.82)));
  if (!view?.slots.size || !view.targets.size) return fallback;
  const range = renderedRange(view, area, viewportStart(area));
  if (!range) return fallback;
  const distance = range.lastTop > 8 ? range.lastTop : range.bottom;
  if (distance <= 8) return fallback;
  return y + distance + 2;
}
function windowKeys() {
  if (
    !snapshot?.targets.size ||
    snapshot.pending.size ||
    snapshot.answersOnly ||
    snapshot.slots.size !== snapshot.turns.length
  )
    return [];
  return [...snapshot.slots.values()];
}

// Resume at the last verified overlap. When a new batch appears at the top,
// scan only until the prefix reaches the already verified tail.
async function walkKeyed(area: Element, deadline: number, stopped: () => boolean) {
  const { budgetMs, maxStalls } = settings.history;
  const hardLimit = deadline + 2 * budgetMs;
  const resuming = !!live.resumeY;
  live.resumeY = 0;
  let y = 0,
    prior = -1,
    retries = 0,
    stalls = 0;
  let previous: string[] = [];
  let headCheck = live.path.hasTail;
  let seek: { key: string; lower: number; upper: number } | undefined;
  let best = 0;
  while (!stopped() && Date.now() < deadline) {
    const limit = Math.max(0, area.scrollHeight - area.clientHeight);
    const top = Math.max(0, Math.min(y, limit));
    area.scrollTo({ top, behavior: "instant" });
    const settled = await settleWindow(area, top, deadline, stopped, previous);
    if (stopped()) return;
    if (!settled) break;
    const atHead = top === 0;
    const actual = area.scrollTop;
    const keys = windowKeys();
    if ((atHead && actual > 2) || !keys.length) {
      if (++stalls >= maxStalls) break;
      continue;
    }
    const atEnd = actual + area.clientHeight >= area.scrollHeight - 2;
    // A height change during a timeout can put the saved coordinate many
    // screens away. A key in the verified prefix is before the checkpoint.
    // Never count a probe at the wrong position as a new scan window.
    if (seek && !keys.includes(seek.key)) {
      if (keys.some((key) => live.path.prefix.includes(key))) seek.lower = actual;
      else seek.upper = actual;
      const upper = Math.min(seek.upper, area.scrollHeight - area.clientHeight);
      if (upper - seek.lower < 3) break;
      y = (seek.lower + upper) / 2;
      continue;
    }
    seek = undefined;
    // Only accept jumps with overlap. Shrink a step if a spacer collapsed.
    if (previous.length && !keys.some((key) => previous.includes(key))) {
      if (++retries > maxStalls || Math.abs(top - prior) < 4) break;
      y = (top + prior) / 2;
      continue;
    }
    retries = 0;
    if (live.recordWindow(keys, atHead, atEnd)) refresh();
    if (stopped()) return;
    const prefix = live.path.prefix;
    if (prefix.length > best) {
      best = prefix.length;
      deadline = Math.min(hardLimit, Date.now() + budgetMs);
      stalls = 0;
    }
    if (live.path.hasTail && (headCheck || (atHead && atEnd)) && live.connected) {
      live.scanned = true;
      return;
    }
    if (atEnd && !headCheck) {
      notify("正在核对最早一轮…");
      headCheck = true;
      previous = [];
      y = 0;
      continue;
    }
    // A tail that cannot be connected is not evidence of completeness.
    // Never start another trip from the beginning.
    if (atEnd || (headCheck && live.path.covers(prefix.length))) return;
    const frontier = prefix.at(-1);
    if (atHead && frontier && !keys.includes(frontier) && (headCheck || resuming)) {
      seek = { key: frontier, lower: 0, upper: Infinity };
      y = Math.max(1, (live.frontier ?? 0) + 2);
      previous = [];
      notify("正在定位上次已核对的位置…");
      continue;
    }
    if (headCheck) notify(`正在补齐缺口 · 已核对 ${prefix.length} 轮`);
    else
      notify(
        `正在扫描 ${Math.round((100 * (actual + area.clientHeight)) / area.scrollHeight)}% · 已收录 ${catalog.turns.length} 轮`,
      );
    if (actual === prior && ++stalls >= maxStalls) break;
    prior = actual;
    previous = keys;
    y = nextWindow(area, snapshot);
  }
  if (!stopped()) {
    live.resumeY = Math.max(1, live.frontier ?? y);
    live.stalled = Date.now() < deadline;
  }
}

// Pages without keys cannot reuse adjacency across remounts. Keep their
// conservative overlapping viewport walk separate from keyed transcripts.
async function walkTranscript(area: Element, deadline: number, stopped: () => boolean) {
  if (live.keyed) return walkKeyed(area, deadline, stopped);
  let y = Math.max(0, live.resumeY - area.clientHeight);
  if (!y) live.beginWalk();
  live.resumeY = 0;
  let settled = 0;
  let lastHeight = area.scrollHeight;
  let stalls = 0;
  const tick = settings.catalog.updateMs;
  while (!stopped() && Date.now() < deadline) {
    const limit = Math.max(0, area.scrollHeight - area.clientHeight);
    const top = Math.min(y, limit);
    area.scrollTo({ top, behavior: "instant" });
    await delay(top === 0 || top === limit ? tick * 4 : tick * 1.5);
    if (stopped()) return;
    refresh();
    if (stopped()) return;
    const height = area.scrollHeight;
    const pct = Math.min(
      100,
      Math.round(((area.scrollTop + area.clientHeight) * 100) / Math.max(1, height)),
    );
    notify(`正在扫描 ${pct}% · 已收录 ${catalog.turns.length} 轮`);
    if (
      top === 0 &&
      (height > lastHeight + 1 || area.scrollTop > 2) &&
      stalls++ < settings.history.maxStalls
    ) {
      lastHeight = height;
      live.beginWalk();
      continue;
    }
    live.observeWindow(snapshot, area.scrollTop);
    const unchanged = height === lastHeight;
    lastHeight = height;
    if (unchanged && area.scrollTop + area.clientHeight >= height - 2 && top >= limit - 2) {
      if (++settled >= 2) {
        if (snapshot?.total === undefined && !snapshot?.pending.size) {
          live.finishWalk();
          refresh();
        }
        return;
      }
    } else settled = 0;
    y = nextWindow(area, snapshot);
  }
  if (!stopped()) live.resumeY = y;
}
async function loadHistory(resume: boolean) {
  if (loading) {
    canceled = true;
    return;
  }
  if (!snapshot) return;
  if (!(resume && live.resumeY) && !refresh(true)) return;
  // A complete DOM or verified share index needs no scrolling. The same
  // button remains available for future in-place page changes.
  if (catalog.complete || (snapshot.embedded && !snapshot.conversation)) {
    progress();
    notify(`已刷新目录，共 ${catalog.turns.length} 轮。`);
    return;
  }
  const first = snapshot.targets.values().next().value;
  const area = live.area ?? (first ? scroller(first) : undefined);
  if (!area) return;
  const rolling = live.active || snapshot.answersOnly;
  const oldY = area.scrollTop;
  const oldHeight = area.scrollHeight;
  const viewportTop = area === document.scrollingElement ? 0 : area.getBoundingClientRect().top;
  const anchors = [...snapshot.targets.entries()];
  // A long paragraph can fill the entire viewport. Its preceding heading
  // still identifies a virtual turn. Static pages can use the following row.
  const reference =
    anchors.find(([, n]) => {
      const rect = messageRect(n);
      return rect.bottom >= viewportTop && rect.top < viewportTop + area.clientHeight;
    }) ??
    (live.keyed
      ? anchors.filter(([, n]) => messageRect(n).top < viewportTop).at(-1)
      : anchors.find(([, n]) => messageRect(n).bottom >= viewportTop));
  const offset = reference ? messageRect(reference[1]).top : 0;
  const owner = frame;
  releaseReading();
  loading = true;
  canceled = false;
  readerMoved = false;
  if (rolling && !live.resumeY) live.beginWalk();
  show();
  let stalls = 0;
  const { budgetMs, maxStalls, waitMs } = settings.history;
  const deadline = Date.now() + budgetMs;
  const interrupt = () => {
    canceled = true;
  };
  window.addEventListener("wheel", interrupt, { passive: true });
  try {
    if (rolling) {
      await walkTranscript(area, deadline, () => canceled || frame !== owner);
      return;
    }
    // A shared transcript may have holes in the middle. Going to the top alone
    // cannot materialize these slots. Only visit them on explicit request.
    if (
      snapshot.pending.size &&
      site?.platform === "chatgpt" &&
      location.pathname.startsWith("/share/")
    ) {
      const slots = [...snapshot.pending];
      for (const [index, slot] of slots.entries()) {
        if (canceled || frame !== owner || Date.now() >= deadline || stalls >= maxStalls) break;
        if (!slot.isConnected || !snapshot?.pending.has(slot)) continue;
        notify(`正在加载提问 ${index + 1} / ${slots.length}`);
        slot.scrollIntoView({ block: "center", behavior: "instant" });
        const end = Math.min(deadline, Date.now() + waitMs);
        while (!canceled && frame === owner && snapshot?.pending.has(slot) && Date.now() < end)
          await new Promise((resolve) => setTimeout(resolve, settings.catalog.updateMs));
        stalls = snapshot?.pending.has(slot) ? stalls + 1 : 0;
      }
      return;
    }
    while (
      !catalog.complete &&
      !canceled &&
      frame === owner &&
      stalls < maxStalls &&
      Date.now() < deadline
    ) {
      const previous = sequence;
      area.scrollTo({ top: 0, behavior: "instant" });
      const end = Math.min(deadline, Date.now() + waitMs);
      while (!canceled && frame === owner && previous === sequence && Date.now() < end)
        await new Promise((resolve) => setTimeout(resolve, settings.catalog.updateMs));
      stalls = previous === sequence ? stalls + 1 : 0;
    }
  } finally {
    window.removeEventListener("wheel", interrupt);
    if (frame === owner) {
      loading = false;
      const reachedHead = area.scrollTop <= 2;
      const node =
        reference &&
        (snapshot?.targets.get(reference[0]) ??
          (!rolling && reference[1].isConnected ? reference[1] : undefined));
      // Explicit cancellation restores the anchor. Never override a reader's scroll.
      if (!readerMoved) {
        if (!canceled && reference && live.anchor(reference[0])) {
          // A prepend changes the absolute coordinates of the entire old tail.
          void followTurn(
            reference[0],
            area,
            false,
            offset - viewportTop,
            oldY + area.clientHeight >= oldHeight - 2,
          );
        } else if (node?.isConnected)
          area.scrollBy({ top: messageRect(node).top - offset, behavior: "instant" });
        else
          area.scrollTo({
            top: oldY + (rolling ? Math.max(0, area.scrollHeight - oldHeight) : 0),
            behavior: "instant",
          });
      }
      show();
      if (catalog.complete) notify(`已刷新目录，共 ${catalog.turns.length} 轮。`);
      else if (countOnly()) {
        const count = catalog.turns.length;
        if (canceled) notify(`已取消加载，已保留 ${count} 轮。`);
        else if (!reachedHead) notify(`未能到达页首，已保留 ${count} 轮，可重试。`);
        else if (Date.now() >= deadline) notify(`加载超时，已保留 ${count} 轮，可重试。`);
        else notify(`未发现更早的提问，已收录 ${count} 轮。`);
      } else
        notify(
          snapshot?.pending.size
            ? `仍有 ${snapshot.pending.size} 条提问待加载。请先在正文上滚，再重试。`
            : live.scanned
              ? `已从页首扫描到页尾，${live.samples} 条回答摘录。网站未提供总轮数。`
              : rolling
                ? `${canceled ? "已取消" : live.resumeY ? (live.stalled ? "未接上相邻轮次" : "扫描超时") : "已扫描页面"}，保留 ${catalog.turns.length} 轮，完整性未确认。${live.resumeY ? "按住 Shift 点击刷新可继续。" : ""}`
                : "已保留可用目录，完整性未确认。可重试。",
        );
      if (pendingPosition && !touched) void readMarks();
    }
  }
}
// Version switchers may only toggle CSS visibility on existing messages.
// Ignore layout-only style updates, especially our own frame's clipping.
new MutationObserver((changes) => {
  if (
    changes.some((change) => {
      if (change.attributeName !== "style") return true;
      if (change.target === frame || !(change.target instanceof Element)) return false;
      const visibleStyle = /(?:^|;)\s*(?:display|visibility|opacity|content-visibility)\s*:/i;
      return (
        visibleStyle.test(change.oldValue ?? "") ||
        visibleStyle.test(change.target.getAttribute("style") ?? "")
      );
    })
  )
    schedule();
}).observe(document.documentElement, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [
    "style",
    "aria-current",
    "aria-selected",
    "data-active",
    "data-state",
    "class",
    "hidden",
    "inert",
    "aria-hidden",
    "message-id",
    "data-message-author-role",
    "data-message-role",
    "data-turn",
    "data-user-message-copy",
    "data-user-message-bubble",
    "data-user-message-attachments",
    "data-user-message-attachment",
    "data-user-message-files",
    "data-user-message-image",
    "data-test-id",
    "aria-label",
    "title",
    "data-file-id",
    "data-file-name",
    "data-attachment-id",
    "alt",
    "data-testid",
    "data-turn-id",
    "data-turn-key",
    "data-content-search-unit-key",
    "data-conversation-role",
    "data-assistant-markdown-root",
    "data-theme",
    "data-account-id",
    "data-branch-id",
    "data-start-turn",
    "data-total-turns",
    "data-message-id",
  ],
});
const routePending = watchNavigation(site?.route, routeChanged, schedule, () => {
  releaseReading();
  clearTimeout(positionTimer);
  if (loading) {
    readerMoved = true;
    canceled = true;
  }
});
refresh();

async function readMarks() {
  if (!snapshot?.account || !snapshot.conversation || !snapshot.stable.size) return;
  const owner = records;
  const started = performance.now();
  const result = await owner.load(snapshot);
  if (owner !== records || !channel) return;
  if (!owner.ready && site && snapshot?.account && snapshot?.stable.size)
    diagnostics.record(
      site.platform,
      navigator.userAgent.includes("Edg/") ? "edge" : "chrome",
      "records",
      "STORE_UNAVAILABLE",
      Math.round(performance.now() - started),
      snapshot.turns.length,
    );
  if (result && (initial || pendingPosition) && !touched) {
    if (initial && typeof result.folded === "boolean")
      channel.postMessage({ folded: result.folded });
    initial = false;
    pendingPosition = result.missingPosition || loading;
    if (result.missingPosition) notify("上次位置尚未加载或已变化，可尝试加载完整目录。");
    else if (!loading && result.position) {
      notify("");
      navigate(result.position);
    }
  }
  lastPaint = "";
  show();
}
async function changeMark(id: string, patch: Partial<Mark>) {
  const owner = records;
  try {
    const saved = await owner.change(id, patch);
    if (owner !== records) return;
    lastPaint = "";
    show();
    notify(
      saved
        ? owner.provider === "profile"
          ? "已保存到当前浏览器。"
          : "已保存到本机。"
        : "仅在本次会话中生效，尚未保存到本机。",
    );
  } catch (error) {
    if (owner !== records) return;
    notify(
      error instanceof Error && error.message === "REVISION_CONFLICT"
        ? "标题或收藏已在其他窗口更新，请重新核对。"
        : "本机记录暂不可用，请重试。",
    );
    void readMarks();
  }
}
function visibleEntry(view: Snapshot) {
  const targets = [...view.targets];
  const first = targets[0]?.[1];
  if (!first) return;
  const area = scroller(first);
  const top = area === document.scrollingElement ? 0 : area.getBoundingClientRect().top;
  const height = area.clientHeight;
  let current: string | undefined;
  for (const [id, node] of targets) {
    const rect = messageRect(node);
    if (rect.bottom <= top || rect.top >= top + height) continue;
    if (current === undefined || rect.top <= top + height * 0.35) current = id;
  }
  return current;
}
function progress(explicit?: string) {
  if (!snapshot || !channel || loading) return;
  // An explicit click already identifies the item. Measuring every heading
  // here would force layout while the page is still building its answers.
  const id = explicit ?? jump?.id ?? visibleEntry(snapshot);
  if (!id) return;
  channel.postMessage({ active: id, selected: id === jump?.id });
  if (lastProgress === id || !touched) return;
  lastProgress = id;
  clearTimeout(positionTimer);
  positionTimer = window.setTimeout(() => {
    if (!loading) records.savePosition(id);
  }, settings.catalog.positionMs);
}
let scrollFrame = 0;
document.addEventListener(
  "scrollend",
  () => {
    if (!loading && live.keyed && live.area && live.area.scrollTop <= 2) {
      refresh();
      progress();
    }
  },
  true,
);
document.addEventListener(
  "scroll",
  () => {
    if (manualToken === motion) captureReading(manualToken);
    if (!scrollFrame)
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        checkJump();
        progress();
      });
  },
  true,
);
for (const event of ["wheel", "touchstart", "touchmove", "keydown", "pointerdown"]) {
  window.addEventListener(
    event,
    (input) => {
      if (!input.isTrusted) return;
      const scrolling =
        event === "wheel" ||
        event === "touchmove" ||
        (input instanceof KeyboardEvent &&
          ["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "].includes(input.key) &&
          !(
            input.target instanceof Element &&
            input.target.closest("input,textarea,[contenteditable=true]")
          ));
      if (scrolling) {
        manualToken = releaseReading();
        captureReading(manualToken);
      } else if (!jump || jump.seeking) releaseReading();
      touched = true;
      if (loading) {
        readerMoved = true;
        canceled = true;
      }
    },
    { passive: true },
  );
}
window.addEventListener("focus", () => {
  if (snapshot) void readMarks();
});
// The panel has its own document. Let a real page click complete normally,
// even when the site stops propagation or focuses its composer.
window.addEventListener(
  "click",
  (event) => {
    if (
      !event.isTrusted ||
      event.button ||
      !event.detail ||
      !expanded ||
      !frame ||
      event.composedPath().includes(frame)
    )
      return;
    initial = false;
    channel?.postMessage({ dismiss: true, temporary: true });
  },
  { capture: true, passive: true },
);
// A message sent to an iframe is not proof it loaded. Wait for its expanded layout.
function requestOpen(reply: (value: unknown) => void) {
  refresh();
  if (!frame) {
    reply({ state: "empty" });
    return;
  }
  initial = false;
  opening?.(false);
  const timer = window.setTimeout(() => opening?.(false), 2000);
  opening = (ok) => {
    clearTimeout(timer);
    opening = undefined;
    reply(
      ok
        ? {
            state: "opened",
            count: catalog.turns.length,
            answersOnly: snapshot?.answersOnly,
          }
        : { state: "unavailable" },
    );
  };
  channel?.postMessage({ folded: false });
}
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!object(msg)) return;
  if (msg.openCatalog === true) {
    requestOpen(reply);
    return true;
  }
  if (msg.toggle === true) {
    if (channel) channel.postMessage({ toggle: true });
    else
      requestOpen((result) => {
        if (object(result) && result.state === "empty")
          warnStructureChanged("AutoCatalog 暂时无法识别对话，请等提问出现后再试。");
      });
  }
  return;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.defaultPrevented) channel?.postMessage({ dismiss: true });
});
