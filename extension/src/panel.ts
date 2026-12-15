import { preview } from "./catalog";
import { object } from "./common";
import { icon } from "./icons";
import { type DisplayItem, filterItems, markdown } from "./presentation";
import { createRail } from "./rail";

const element = (id: string) => document.getElementById(id) as HTMLElement;
const list = document.querySelector("nav") as HTMLElement;
const status = document.querySelector("output") as HTMLElement;
const search = element("search") as HTMLInputElement;
const dialog = document.querySelector("dialog") as HTMLDialogElement;
const alias = element("alias") as HTMLInputElement;
const opened = new Set<string>();
// Search results can reveal a section without changing the reader's outline.
const matchesOpen = new Set<string>();
let lastFilter = "";
function expandedRows() {
  return search.value.trim() || favorites ? matchesOpen : opened;
}
const details = new Map<string, HTMLElement>();
let channel: MessagePort;
let items: DisplayItem[] = [];
let active = "";
let selected = false;
let complete = false;
icon(element("toggle"), "menu", "展开目录", "展开目录 (Alt+Shift+O)");
element("toggle").setAttribute("aria-expanded", "false");
icon(element("foldAll"), "expand", "全部展开");
icon(element("export"), "export", "导出目录");
icon(element("top"), "top", "回到顶部");
icon(element("bottom"), "bottom", "回到底部");
icon(element("more"), "menu", "展开目录");
icon(element("favorites"), "star", "只看收藏");
icon(dialog.querySelector('[value="cancel"]') as HTMLButtonElement, "cancel", "取消");
icon(dialog.querySelector('[value="save"]') as HTMLButtonElement, "confirm", "保存");
let favorites = false;
// A browser-local display preference. Hiding the labels never stops a scan.
const info = element("statusToggle");
function showInfo(hidden: boolean) {
  document.body.classList.toggle("hide-info", hidden);
  info.setAttribute("aria-expanded", String(!hidden));
  icon(info, hidden ? "eyeOff" : "eye", hidden ? "显示底部信息" : "隐藏底部信息");
}
showInfo(false);
let infoChanged = false;
info.onclick = () => {
  infoChanged = true;
  const hideInfo = !document.body.classList.contains("hide-info");
  showInfo(hideInfo);
  void chrome.storage.local.set({ hideInfo }).catch(() => {});
};
void chrome.storage.local
  .get("hideInfo")
  .then((state) => {
    if (!infoChanged) showInfo(state.hideInfo === true);
  })
  .catch(() => {});
const entries = new Map<string, HTMLButtonElement>();
function requestHistory(resume: boolean) {
  status.textContent = element("load").dataset.icon === "stop" ? "正在取消…" : "正在刷新目录…";
  channel.postMessage({ history: true, resume });
}
const rail = createRail(
  (message) => channel?.postMessage(message),
  (id) => {
    search.value = "";
    favorites = false;
    element("favorites").setAttribute("aria-pressed", "false");
    render();
    toggle(false);
    entries.get(id)?.scrollIntoView({ block: "center" });
  },
  requestHistory,
);
function dismiss(remember = true) {
  if (dialog.open) return;
  if (!document.body.classList.contains("mini")) toggle(true, remember);
  else rail.hide();
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") dismiss();
});
function button(label: string, name: string, action: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.className = name;
  b.onclick = action;
  return b;
}
function edit(item: DisplayItem) {
  alias.value = item.alias ?? "";
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue === "save")
      channel.postMessage({ id: item.id, alias: alias.value.trim() || null });
  };
  dialog.showModal();
}
function highlight() {
  for (const b of entries.values()) {
    if (!b.classList.contains("active")) continue;
    b.classList.remove("active");
    b.removeAttribute("aria-current");
  }
  const parent = items.find((i) => i.id === active)?.parent;
  const current = entries.get(active);
  const visible = current?.parentElement?.hidden
    ? entries.get(parent ?? "")
    : (current ?? entries.get(parent ?? ""));
  visible?.classList.add("active");
  visible?.setAttribute("aria-current", "location");
}
function requestDetails() {
  channel.postMessage({
    details: document.body.classList.contains("mini") ? [] : [...details.keys()],
  });
}
function addDetail(id: string) {
  const box = document.createElement("div");
  box.className = "answer-detail";
  const label = document.createElement("div");
  label.textContent = "正在读取回答…";
  const go = button("", "answer-link", () => channel.postMessage({ jump: id, answer: true }));
  icon(go, "jump", "查看回答");
  box.append(label, go);
  list.append(box);
  details.set(id, box);
}
// Streaming answers may add headings between pointerdown and click.
// Defer replacing the pressed button until its native click has fired.
let pressed = false;
let pendingList = false;
// Adding sections above an open answer can push the selected item out of
// reach. Preserve its position only if the reader can still see it.
function renderUpdate() {
  const button = selected ? entries.get(active) : undefined;
  if (!button?.offsetHeight) return render();
  const before = button.getBoundingClientRect();
  const viewport = list.getBoundingClientRect();
  render();
  if (before.bottom <= viewport.top || before.top >= viewport.bottom) return;
  const updated = entries.get(active);
  if (updated?.offsetHeight) list.scrollTop += updated.getBoundingClientRect().top - before.top;
}
list.addEventListener("pointerdown", (event) => {
  if (event.target instanceof Element && event.target.closest(".entry,.answer-link"))
    pressed = true;
});
function finishPress() {
  if (!pressed) return;
  pressed = false;
  if (pendingList) {
    pendingList = false;
    renderUpdate();
  }
}
window.addEventListener("pointerup", () => {
  if (pressed) window.setTimeout(finishPress, 0);
});
window.addEventListener("pointercancel", finishPress);
window.addEventListener("blur", finishPress);
document.documentElement.addEventListener("pointerleave", finishPress);
function render() {
  const scroll = list.scrollTop;
  const filtered = filterItems(items, search.value, favorites);
  entries.clear();
  details.clear();
  list.replaceChildren();
  const filter = JSON.stringify([search.value.trim(), favorites]);
  const expandedSet = expandedRows();
  if (filter !== lastFilter) {
    matchesOpen.clear();
    for (const item of filtered) if (item.parent) matchesOpen.add(item.parent);
    lastFilter = filter;
  }
  const parents = filtered.filter((item) => !item.parent);
  const all = parents.length > 0 && parents.every((item) => expandedSet.has(item.id));
  const bulk = element("foldAll") as HTMLButtonElement;
  bulk.disabled = !parents.length;
  icon(bulk, all ? "collapse" : "expand", all ? "全部折叠" : "全部展开");
  bulk.onclick = () => {
    for (const item of parents) {
      if (all) expandedSet.delete(item.id);
      else expandedSet.add(item.id);
    }
    render();
  };
  const numbers = new Map(items.filter((i) => !i.parent).map((i, k) => [i.id, k + 1]));
  for (const item of filtered) {
    const row = document.createElement("div");
    row.hidden = !!item.parent && !expandedSet.has(item.parent);
    row.className = item.parent ? "row child" : "row";
    if (!item.parent) {
      const expanded = expandedSet.has(item.id);
      const fold = button(expanded ? "▾" : "▸", "fold", () => {
        if (expanded) expandedSet.delete(item.id);
        else expandedSet.add(item.id);
        render();
      });
      fold.title = expanded ? "收起本轮" : "展开回答和小节";
      fold.setAttribute("aria-expanded", String(expanded));
      fold.setAttribute("aria-label", fold.title);
      row.append(fold);
    }
    const title = item.alias || item.title;
    const entry = button(
      (item.parent ? "" : `${String(numbers.get(item.id)).padStart(2, "0")}  `) + preview(title),
      "entry",
      () => channel.postMessage({ jump: item.id }),
    );
    entry.title = item.title;
    entries.set(item.id, entry);
    const star = button(item.favorite ? "★" : "☆", "star", () =>
      channel.postMessage({ id: item.id, favorite: !item.favorite }),
    );
    star.title = item.favorite ? "取消收藏" : "收藏";
    star.setAttribute("aria-label", "收藏");
    star.setAttribute("aria-pressed", String(!!item.favorite));
    const rename = button("", "rename", () => edit(item));
    icon(rename, "edit", "改名或恢复原标题");
    row.append(entry, rename, star);
    list.append(row);
    if (!item.parent && expandedSet.has(item.id)) addDetail(item.id);
  }
  requestDetails();
  if (!filtered.length) list.textContent = favorites ? "没有匹配的收藏" : "没有匹配的目录项";
  list.scrollTop = scroll;
  highlight();
}
function toggle(fold?: boolean, remember = true) {
  const collapsed = document.body.classList.toggle(
    "mini",
    fold ?? !document.body.classList.contains("mini"),
  );
  icon(
    element("toggle"),
    "menu",
    collapsed ? "展开目录" : "收起目录",
    collapsed ? "展开目录 (Alt+Shift+O)" : "收起目录 (Esc)",
  );
  element("toggle").setAttribute("aria-expanded", String(!collapsed));
  rail.hide();
  rail.reveal();
  requestDetails();
  if (remember) channel.postMessage({ collapse: collapsed });
}
function exportAll() {
  if (!window.confirm("导出的文件含提问和标题。是否导出全部已收录目录？")) return;
  try {
    const url = URL.createObjectURL(
      new Blob([markdown(items, complete)], { type: "text/markdown;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "AutoCatalog.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status.textContent = "已请求下载，请在浏览器中查看结果。";
  } catch {
    status.textContent = "无法导出，请检查下载设置。";
  }
}
window.addEventListener("message", (event) => {
  if (channel || event.source !== parent || event.data !== "attach" || !event.ports[0]) return;
  channel = event.ports[0];
  rail.attach();
  channel.onmessage = ({ data }) => {
    if (!object(data)) return;
    if (typeof data.detail === "string" && typeof data.text === "string") {
      const box = details.get(data.detail);
      if (!box?.firstElementChild || !box.lastElementChild) return;
      box.firstElementChild.textContent = data.text;
      icon(
        box.lastElementChild,
        data.remote ? "locate" : "jump",
        data.remote ? "重新定位" : data.available ? "查看回答" : "查看提问",
      );
      return;
    }
    if (typeof data.notice === "string") {
      rail.notice(data.notice);
      status.textContent = data.notice;
      return;
    }
    if (
      typeof data.railPointer === "string" &&
      typeof data.x === "number" &&
      typeof data.y === "number"
    ) {
      rail.pointer(data.railPointer, data.x, data.y, data.shiftKey === true);
      return;
    }
    if (data.toggle === true) toggle();
    if (data.dismiss === true) dismiss(data.temporary !== true);
    if (typeof data.sample === "string" && typeof data.text === "string")
      rail.sample(data.sample, data.text);
    if (typeof data.folded === "boolean") toggle(data.folded, false);
    if (typeof data.active === "string") {
      selected = data.selected === true;
      if (active !== data.active) {
        active = data.active;
        rail.active(active);
        highlight();
      }
    }
    if (!Array.isArray(data.items)) return;
    // Focus and connection status updates must not detach a button during a click.
    const next: DisplayItem[] = data.items;
    const changed =
      next.length !== items.length ||
      next.some((row, i) => {
        const previous = items[i];
        return (
          !previous ||
          row.id !== previous.id ||
          row.title !== previous.title ||
          row.favorite !== previous.favorite ||
          row.alias !== previous.alias
        );
      });
    items = data.items;
    complete = data.complete === true;
    const count = items.filter((x) => !x.parent).length;
    const label = element("count");
    label.textContent = data.answersOnly
      ? `${count} 条回答 · 暂未识别提问`
      : data.countOnly
        ? `已收录 ${count} 轮`
        : `${count} 轮 · ${complete ? "已完整" : data.scanned ? "已扫描全页" : data.embedded ? "已读取页面提问" : "未确认完整"}`;
    if (data.countOnly)
      label.title = "未获取到 Gemini 的会话总轮数。这里显示当前已收录的提问数量。";
    else label.removeAttribute("title");
    element("sync").textContent = data.ready
      ? data.provider === "profile"
        ? "已保存至当前浏览器 · 未跨端共享"
        : "本机记录已连接"
      : "仅本次会话 · 尚未连接本机记录";
    document.body.classList.toggle("dark", !!data.dark);
    const load = element("load");
    if (data.loading) icon(load, "stop", "取消加载");
    else
      icon(
        load,
        "refresh",
        "刷新并加载完整目录",
        data.resumable ? "从头刷新目录，按住 Shift 点击可续扫" : "刷新并加载完整目录",
      );
    if (changed) {
      rail.render(items, active, data.answersOnly === true);
      if (pressed) pendingList = true;
      else renderUpdate();
    }
  };
  element("toggle").onclick = () => toggle();
  element("load").onclick = (event) => requestHistory(event.shiftKey);
  search.oninput = render;
  element("favorites").onclick = () => {
    favorites = !favorites;
    element("favorites").title = favorites ? "显示全部" : "只看收藏";
    element("favorites").setAttribute("aria-pressed", String(favorites));
    render();
  };
  element("top").onclick = () => channel.postMessage({ edge: "top" });
  element("bottom").onclick = () => channel.postMessage({ edge: "bottom" });
  element("export").onclick = exportAll;
});
