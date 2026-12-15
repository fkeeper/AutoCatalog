import type { Item } from "./common";
export type DisplayItem = Item & { alias?: string | null; favorite?: boolean };
export function filterItems(items: DisplayItem[], query: string, favorites: boolean) {
  const needle = query.trim().toLowerCase();
  const keep = new Set<string>();
  for (const item of items) {
    if (favorites && !item.favorite) continue;
    if (!item.title.toLowerCase().includes(needle) && !item.alias?.toLowerCase().includes(needle))
      continue;
    keep.add(item.id);
    if (item.parent) keep.add(item.parent);
  }
  return items.filter((t) => keep.has(t.id));
}
export function markdown(items: DisplayItem[], complete: boolean) {
  const lines = ["# 会话目录", "", complete ? "已确认完整" : "完整性未确认", ""];
  for (const item of items) {
    const title = (item.alias || item.title)
      .replace(/\s+/gu, " ")
      .replace(/[\\`*_{}[\]()#+.!<>|~-]/gu, "\\$&");
    lines.push(`${item.parent ? "  " : ""}- ${title}`);
  }
  return `${lines.join("\n")}\n`;
}
