import { type Item, settings, type Turn } from "./common";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export function preview(value: string) {
  let remaining = settings.catalog.previewLength;
  for (const part of segmenter.segment(value)) {
    if (remaining-- === 0) return `${value.slice(0, part.index)}…`;
  }
  return value;
}
// Each component has its UTF-16 length prefixed, also used by the Windows reader.
function part(text: string) {
  return `${text.length}:${text}`;
}
export function questionId(turn: Turn) {
  return part(turn.id) + part(turn.question);
}
export function toItems(turns: Turn[]): Item[] {
  const items: Item[] = [];
  for (const t of turns) {
    const id = questionId(t);
    items.push({ id, title: t.question });
    for (const [i, title] of t.headings.entries()) {
      items.push({ id: id + part(t.revision) + part(title) + i, parent: id, title });
    }
  }
  return items;
}
export class Catalog {
  private rows = new Map<number, Turn>();
  private total: number | undefined;
  private generation = 0;
  get epoch() {
    return this.generation;
  }
  get turns() {
    return [...this.rows.entries()].sort(([a], [b]) => a - b).map(([, t]) => t);
  }
  get complete() {
    return this.total !== undefined && this.total === this.rows.size;
  }
  // Missing a total alone is different from a known hole in a numbered list.
  get totalUnknownWithoutGaps() {
    if (this.total !== undefined || !this.rows.size) return false;
    for (const position of this.rows.keys()) if (position > this.rows.size) return false;
    return true;
  }
  reset() {
    this.rows.clear();
    this.total = undefined;
    return ++this.generation;
  }
  locate(id: string) {
    return toItems(this.turns).find((item) => item.id === id);
  }
  merge(epoch: number, start: number, turns: Turn[], total?: number) {
    if (epoch !== this.epoch) return false;
    // Never combine inconsistent windows. Keep the last usable snapshot.
    const size = total ?? this.total;
    const positions = new Map([...this.rows].map(([pos, t]) => [t.id, pos]));
    if (
      !Number.isSafeInteger(start) ||
      start < 1 ||
      (size !== undefined &&
        (!Number.isSafeInteger(size) ||
          size < 0 ||
          start + turns.length - 1 > size ||
          [...this.rows.keys()].some((pos) => pos > size)))
    ) {
      this.total = undefined;
      return false;
    }
    for (const [i, t] of turns.entries()) {
      const pos = start + i;
      const old = this.rows.get(pos);
      if (!t.id || (old && old.id !== t.id) || (positions.get(t.id) ?? pos) !== pos) {
        this.total = undefined;
        return false;
      }
      positions.set(t.id, pos);
    }
    for (const [i, t] of turns.entries()) this.rows.set(start + i, t);
    this.total = size;
    return true;
  }
}
