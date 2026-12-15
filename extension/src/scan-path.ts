// Keep only adjacency witnessed in settled windows of this scan. A new
// leading batch replaces the starting key, not the already measured suffix.
export class ScanPath {
  private links = new Map<string, string>();
  private first: string | undefined;
  private last: string | undefined;
  prefix: string[] = [];

  record(keys: string[], head: boolean, end: boolean) {
    const first = keys[0],
      last = keys.at(-1);
    if (!first || !last || new Set(keys).size !== keys.length) return false;
    if (head) this.first = first;
    if (end) {
      this.last = last;
      this.links.delete(last);
    }
    for (let i = 1; i < keys.length; i++) {
      const a = keys[i - 1],
        b = keys[i];
      if (a && b) this.links.set(a, b);
    }
    const order = new Set<string>();
    for (let key = this.first; key && !order.has(key); key = this.links.get(key)) order.add(key);
    this.prefix = [...order];
    return true;
  }

  get hasTail() {
    return this.last !== undefined;
  }
  covers(count: number) {
    return (
      !!this.last &&
      this.prefix.length === count &&
      this.prefix.at(-1) === this.last &&
      !this.links.has(this.last)
    );
  }
}
