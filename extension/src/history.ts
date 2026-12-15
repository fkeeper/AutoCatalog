import type { Snapshot } from "./adapters";
import { excerpt, messageRect, scroller } from "./adapters";
import { replacedBranch } from "./branch";
import { questionId, toItems } from "./catalog";
import type { Turn } from "./common";
import { renderedRange } from "./jump";
import { ScanPath } from "./scan-path";

interface Entry {
  provisional?: boolean;
  turn: Turn;
  y: number;
  slot: string;
  mounted: boolean;
  stable: boolean;
  sample: string;
  positions: Map<string, number>;
}

function slotFor(node: HTMLElement) {
  // Prefer a turn identity over the index of a recycled viewport cell.
  const turnId = node.closest<HTMLElement>("[data-turn-id]")?.dataset.turnId;
  if (turnId) return `turn:${turnId}`;
  const messageId = node.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
  if (messageId) return `message:${messageId}`;
  const wrapper = node.closest<HTMLElement>(
    "[data-item-index],[data-index],[data-testid^=conversation-turn-]",
  );
  if (!wrapper) return "";
  return wrapper.dataset.itemIndex || wrapper.dataset.index || wrapper.dataset.testid || "";
}

// The platform uses both forms of turn identity. Indices and test IDs can
// belong to a recycled display cell, so they do not qualify.
function hasTurnIdentity(slot: string) {
  return slot.startsWith("key:") || slot.startsWith("turn:");
}

function branchKey(slot: string) {
  return hasTurnIdentity(slot) || slot.startsWith("message:") ? slot : "";
}

// A window of a virtual transcript contains no reliable total or starting number.
// Keep short previews in this tab only. No DOM trees or full responses survive unmount.
export class LiveHistory {
  private rows: Entry[] = [];
  private markedTurns = new Map<string, Turn>();
  private previousY = 0;
  private previousHeight = 0;
  private rolling = false;
  private visited = new Set<string>();
  private successors = new Map<Entry, Entry>();
  private lastWindow: string[] = [];
  private continuous = false;
  path = new ScanPath();
  // A newly rendered top may arrive in the last frame of the time budget.
  // Retain its display order without treating it as a verified scan link.
  private provisionalHead: string[] = [];
  scanned = false;
  stalled = false;
  resumeY = 0;
  area: Element | undefined;

  clear() {
    this.markedTurns.clear();
    this.successors.clear();
    this.beginWalk();
    this.rows = [];
    this.area = undefined;
    this.previousY = this.previousHeight = 0;
    this.resumeY = 0;
    this.rolling = false;
  }
  // Keep the identity of annotated, remounted rows only. No old row order,
  // answer excerpts, scroll positions or walk checkpoints enter the new scan.
  restart(marks: ReadonlyMap<string, unknown>) {
    const area = this.area;
    const retained = new Map(this.markedTurns);
    for (const row of this.rows) {
      if (!row.slot.startsWith("key:")) continue;
      if ([...row.positions.keys()].some((id) => marks.has(id))) retained.set(row.slot, row.turn);
      else retained.delete(row.slot);
    }
    this.clear();
    this.area = area;
    this.markedTurns = retained;
  }
  get active() {
    return this.rows.length > 0;
  }
  get turns() {
    return this.rows.map((r) => r.turn);
  }
  get samples() {
    return this.rows.filter((r) => r.sample).length;
  }
  get keyed() {
    return this.rows.some((row) => row.slot.startsWith("key:"));
  }
  anchor(id: string) {
    const row = this.rows.find((r) => r.positions.has(id));
    return row?.slot.startsWith("key:") ? row.positions.keys().next().value : undefined;
  }
  // A new scroll container can recreate the index while a jump is pending.
  // Check the exact turn key and original prompt, never a recycled row object.
  trackQuestion(id: string) {
    const row = this.rows.find(
      (r) => hasTurnIdentity(r.slot) && r.positions.keys().next().value === id,
    );
    if (!row) return;
    const {
      slot,
      turn: { question },
    } = row;
    return () => {
      const current = this.rows.find((r) => r.slot === slot && r.mounted);
      return current?.turn.question === question
        ? current.positions.keys().next().value
        : undefined;
    };
  }
  // Use slot keys, not temporary DOM IDs or wording, to find the next gap.
  get frontier() {
    const key = this.path.prefix.at(-1);
    return key ? this.rows.find((row) => row.slot === key)?.y : undefined;
  }
  get connected() {
    return (
      this.path.covers(this.rows.length) &&
      this.path.prefix.every((key, i) => this.rows[i]?.slot === key)
    );
  }
  private orderPrefix() {
    const prefix = this.provisionalHead.length ? this.provisionalHead : this.path.prefix;
    if (!prefix.length || prefix.every((key, i) => this.rows[i]?.slot === key)) return false;
    const order = new Map(prefix.map((key, i) => [key, i]));
    this.rows.sort(
      (a, b) => (order.get(a.slot) ?? prefix.length) - (order.get(b.slot) ?? prefix.length),
    );
    return true;
  }
  recordWindow(keys: string[], head: boolean, end: boolean) {
    if (head) this.provisionalHead = [];
    return this.path.record(keys, head, end) && this.orderPrefix();
  }
  beginWalk() {
    this.path = new ScanPath();
    this.stalled = false;
    this.provisionalHead = [];
    this.scanned = false;
    this.visited.clear();
    this.lastWindow = [];
    this.continuous = true;
  }
  // Only count windows sampled by the walk. The DOM can also refresh
  // transiently while the host measures or recycles a row.
  observeWindow(view: Snapshot | undefined, top: number) {
    const ids = view?.targets.size ? view.turns.map((t) => t.id) : [];
    if (
      !ids.length ||
      view?.pending.size ||
      view?.answersOnly ||
      (!this.lastWindow.length ? top > 2 : !ids.some((id) => this.lastWindow.includes(id)))
    ) {
      this.continuous = false;
    }
    for (const id of ids) this.visited.add(id);
    this.lastWindow = ids;
  }
  private orderVisited() {
    const ids = [...this.visited];
    if (ids.every((id, i) => this.rows[i]?.turn.id === id)) return false;
    const order = new Map(ids.map((id, i) => [id, i]));
    const tail = order.size;
    this.rows.sort((a, b) => (order.get(a.turn.id) ?? tail) - (order.get(b.turn.id) ?? tail));
    return true;
  }
  // Only use adjacency observed in a single rendered window. At the real
  // top an old pixel coordinate cannot outrank the first visible turn.
  private placeHead(first: Entry) {
    const chain = new Set<Entry>();
    for (let row: Entry | undefined = first; row && !chain.has(row); row = this.successors.get(row))
      chain.add(row);
    this.rows = [...chain, ...this.rows.filter((row) => !chain.has(row))];
  }
  finishWalk() {
    this.scanned =
      this.continuous &&
      this.active &&
      this.rows.length === this.visited.size &&
      this.rows.every((row) => this.visited.has(row.turn.id));
    if (this.scanned) this.orderVisited();
  }
  // Search by the order of confirmed rows, never by the wording of a prompt.
  direction(id: string, view: Snapshot) {
    const wanted = this.rows.findIndex((row) => row.positions.has(id));
    const target = this.rows[wanted];
    if (!target || !view.targets.size) return;
    // A continuous scan can also prove order on pages that expose only
    // message IDs. An unverified list sorted by pixel position cannot.
    if (!target.slot.startsWith("key:") && !this.scanned) return;
    const first = this.rows.findIndex((row) => row.mounted);
    let last = this.rows.length - 1;
    while (last >= 0 && !this.rows[last]?.mounted) last--;
    if (first < 0 || (first <= wanted && wanted <= last)) return;
    return wanted < first ? -1 : 1;
  }
  sample(id: string) {
    return this.rows.find((row) => row.positions.has(id))?.sample ?? "";
  }
  position(id: string) {
    for (const r of this.rows) {
      const y = r.positions.get(id);
      if (y !== undefined) return y;
    }
    return;
  }

  // Some builds expose no per-message identifiers. Once an uninterrupted
  // scan has established the order, a *unique consecutive block* of the same
  // questions and answer excerpts survives even a large shift in layout.
  // A repeated phrase, a lone prompt or a partially loaded reply cannot prove it.
  private unmarkedWindow(s: Snapshot) {
    const size = s.turns.length;
    if (!this.scanned || s.slots.size || size < 2 || size >= this.rows.length) return;
    const block: { question: string; sample: string }[] = [];
    for (const turn of s.turns) {
      const id = questionId(turn);
      const node = s.targets.get(id);
      if (!node || s.stable.has(id) || slotFor(node)) return;
      const sample = excerpt(s.answers.get(id));
      if (!sample) return;
      block.push({ question: turn.question, sample });
    }
    let match: Entry[] | undefined;
    for (let i = 0; i <= this.rows.length - size; i++) {
      if (
        !block.every(({ question, sample }, j) => {
          const row = this.rows[i + j];
          return (
            row &&
            !row.slot &&
            !row.stable &&
            row.turn.question === question &&
            row.sample === sample
          );
        })
      )
        continue;
      if (match) return;
      match = this.rows.slice(i, i + size);
    }
    return match;
  }

  // The page may already have the question list while the DOM only mounts
  // two rows. Estimated coordinates are hints for followTurn, never proof.
  private seed(s: Snapshot, area: Element) {
    const list = s.embedded;
    const known = new Map(this.rows.map((row) => [row.slot, row]));
    if (!list || !this.rows.every((row) => row.slot.startsWith("key:"))) {
      this.rows = this.rows.filter((row) => !row.provisional);
      return;
    }
    const bySlot = new Map(list.map((item) => [`key:${item.id}`, item]));
    if (
      this.rows.some((row) => !row.provisional && bySlot.get(row.slot)?.text !== row.turn.question)
    ) {
      s.embedded = undefined;
      this.rows = this.rows.filter((row) => !row.provisional);
      return;
    }
    this.rows = list.map(({ id, text }, i) => {
      const slot = `key:${id}`;
      const row = known.get(slot);
      if (row && row.turn.question === text) return row;
      const marked = this.markedTurns.get(slot);
      const idForSlot = marked?.question === text ? marked.id : crypto.randomUUID();
      const turn = { id: idForSlot, question: text, revision: "", headings: [] };
      const y = (i * area.scrollHeight) / list.length;
      const positions = new Map(toItems([turn]).map((item) => [item.id, y]));
      return {
        slot,
        turn,
        y,
        positions,
        provisional: true,
        mounted: false,
        stable: false,
        sample: "",
      };
    });
  }
  private reconcileEdit(s: Snapshot, area: Element, viewport: number) {
    if (!this.rows.length || s.pending.size || s.answersOnly) return;
    const range = renderedRange(s, area, viewport);
    if (!range) return;
    const start = area.scrollTop + range.top;
    const head = start >= -2 && start < area.clientHeight / 2;
    const reachesEnd = area.scrollTop + range.bottom >= area.scrollHeight - 2;
    const visible = [];
    for (const turn of s.turns) {
      const node = s.targets.get(questionId(turn));
      if (!node) return;
      const key = branchKey(s.slots.get(node) ?? slotFor(node));
      if (!key) {
        // With no stable identifiers, trust DOM order only when both
        // snapshots cover the transcript. A spacer is not evidence of an edit.
        return (
          head &&
          reachesEnd &&
          !s.slots.size &&
          this.rows.every((r) => r.mounted && !r.provisional && !branchKey(r.slot))
        );
      }
      visible.push({ key, question: turn.question });
    }
    const tail = reachesEnd || area.scrollTop + area.clientHeight >= area.scrollHeight - 2;
    const prior = this.rows.map((r) => ({ key: branchKey(r.slot), question: r.turn.question }));
    const cut = replacedBranch(prior, visible, head, tail);
    if (!cut) return;
    // A first glimpse of a disjoint window cannot delete a remembered one.
    if (!this.scanned && !this.rows.slice(cut.from, cut.to).some((r) => r.mounted)) return;
    this.rows.splice(cut.from, cut.to - cut.from);
    // A list embedded before the edit may disappear or lag behind the DOM.
    // Keep the prefix confirmed by the common neighbour. Its unmounted
    // positions remain hints and never count as a completed scan.
    for (const row of this.rows.slice(0, cut.from)) row.provisional = false;
    this.rolling = true;
    this.successors.clear();
    this.beginWalk();
    this.resumeY = 0;
  }
  merge(s: Snapshot, loading: boolean) {
    const first = s.targets.values().next().value;
    if (!first) return s.turns;
    const area = scroller(first);
    if (this.area !== area) this.clear();
    this.area = area;
    const y = area.scrollTop;
    const viewport = area === document.scrollingElement ? 0 : area.getBoundingClientRect().top;
    const at = (el: HTMLElement) => y + messageRect(el).top - viewport;
    const delta = area.scrollHeight - this.previousHeight;
    // Only retain vanished rows if there is evidence of scrolling. In-place
    // edits and branch replacement must still replace a static transcript.
    if (loading || (this.active && Math.abs(y - this.previousY) > 2)) this.rolling = true;
    if (!this.rolling && !s.slots.size) this.rows = [];
    this.previousY = y;
    this.previousHeight = area.scrollHeight;
    const useRenderedOrder =
      !loading &&
      (this.rolling || this.rows.some((r) => r.provisional)) &&
      this.reconcileEdit(s, area, viewport);
    if (s.embedded || this.rows.some((r) => r.provisional)) this.seed(s, area);
    const byId = new Map(this.rows.map((row) => [row.turn.id, row]));
    const bySlot = new Map(this.rows.map((row) => [row.slot, row]));
    const unmarked = this.unmarkedWindow(s);
    for (const row of this.rows) row.mounted = false;
    const now: Entry[] = [];
    let shift: number | undefined;
    // Rebuild these in DOM order. A reused node's new ID can equal the next
    // node's old ID, so never rewrite the source lookup while reading it.
    const targets = new Map<string, HTMLElement>();
    const answers = new Map<string, HTMLElement>();
    for (const turn of s.turns) {
      const items = toItems([turn]);
      const parent = items[0];
      if (!parent) continue;
      const node = s.targets.get(parent.id);
      if (!node) continue;
      const top = at(node);
      const slot = s.slots.get(node) ?? slotFor(node);
      let stable = s.stable.has(parent.id);
      const answer = s.answers.get(parent.id);
      const sample = excerpt(answer);
      const keyed = slot.startsWith("key:");
      const identified = hasTurnIdentity(slot);
      let old = identified ? bySlot.get(slot) : (unmarked?.[now.length] ?? byId.get(turn.id));
      // A recycled bubble can briefly carry another turn's message ID.
      // Keep the verified outer key, including when both prompts say the same
      // thing. Never transfer a bookmark or an active selection to its neighbour.
      const owner = byId.get(turn.id);
      if (identified && owner && owner.slot !== slot) {
        stable = false;
        for (const item of items) s.stable.delete(item.id);
        turn.id = crypto.randomUUID();
      }
      const marked = this.markedTurns.get(slot);
      if (marked && (!old || old.provisional) && marked.question === turn.question) {
        if (!stable) turn.id = marked.id;
        if (
          turn.revision &&
          !s.stable.has(items[1]?.id ?? "") &&
          marked.headings.length === turn.headings.length &&
          marked.headings.every((text, i) => text === turn.headings[i])
        )
          turn.revision = marked.revision;
      }
      // A virtual list can also overwrite the contents of the same DOM node.
      // Its WeakMap token then identifies the reused view, not the message.
      if (
        old &&
        (old.mounted ||
          (!identified &&
            !unmarked &&
            !stable &&
            Math.abs(old.y - top) >= 24 &&
            (old.turn.question !== turn.question ||
              (slot && old.slot ? slot !== old.slot : Math.abs(delta) < 24))))
      ) {
        old = undefined;
        turn.id = crypto.randomUUID();
      }
      // Layout changes shift many rows at once. Account for signed height
      // changes and the displacement of the preceding matched question.
      if (!old && !identified) {
        const candidates = this.rows.filter(
          (row) =>
            !row.mounted &&
            !hasTurnIdentity(row.slot) &&
            row.turn.question === turn.question &&
            !(stable && row.stable && row.turn.id !== turn.id),
        );
        const distance = (row: Entry) => Math.abs(row.y - top);
        const aligned = (row: Entry) => Math.abs(row.y + (shift ?? delta) - top);
        old =
          candidates.find((row) => slot && slot === row.slot) ??
          candidates.find((row) => distance(row) < 24) ??
          candidates.find(
            (row) => aligned(row) < 24 && (!sample || !row.sample || sample === row.sample),
          );
        if (!old && sample) {
          const matches = candidates.filter(
            (row) =>
              row.sample === sample &&
              Math.min(distance(row), aligned(row)) < area.clientHeight * 0.8,
          );
          if (matches.length === 1) old = matches[0];
        }
      }
      if (old) shift = top - old.y;
      const row: Entry = old ?? {
        turn,
        y: top,
        slot,
        stable,
        mounted: true,
        positions: new Map(),
        sample: "",
      };
      if (!old) this.rows.push(row);
      if (old && old.turn.question === turn.question) {
        // Reuse session IDs only for the same remounted items. Stable IDs
        // from the site always win over temporary ones.
        if (!stable) turn.id = old.turn.id;
        if (
          turn.revision &&
          !s.stable.has(items[1]?.id ?? "") &&
          old.turn.headings.length === turn.headings.length &&
          old.turn.headings.every((text, i) => text === turn.headings[i])
        )
          turn.revision = old.turn.revision;
        if (
          (!turn.revision && old.turn.revision && !s.answers.has(parent.id)) ||
          (keyed && !sample && !turn.headings.length && !stable && old.turn.revision)
        ) {
          turn.revision = old.turn.revision;
          turn.headings = old.turn.headings;
        }
      }
      // Preserve a preview through spacer replacement, never across an edit.
      if (old && old.turn.question !== turn.question) row.sample = "";
      if (sample) row.sample = sample;
      else if (
        answer &&
        !(keyed && !answer.textContent.trim()) &&
        !answer.querySelector("[data-transcript-spacer]") &&
        (answer.textContent.trim() || old?.turn.revision !== turn.revision)
      )
        row.sample = "";
      row.turn = turn;
      row.provisional = false;
      row.stable = stable || !!old?.stable;
      row.slot = slot || row.slot;
      row.y = top;
      row.mounted = true;
      const positions = new Map<string, number>();
      for (const [index, item] of toItems([turn]).entries()) {
        const raw = items[index]?.id;
        const el = raw ? s.targets.get(raw) : undefined;
        if (el && raw) {
          targets.set(item.id, el);
          const answer = s.answers.get(raw);
          if (answer) answers.set(item.id, answer);
        }
        positions.set(
          item.id,
          el === node ? top : el ? at(el) : (row.positions.get(item.id) ?? top),
        );
      }
      row.positions = positions;
      now.push(row);
    }
    s.targets = targets;
    s.answers = answers;
    if (this.rows.length !== byId.size || now.some((row) => !byId.has(row.turn.id)))
      this.scanned = false;
    if (!this.rolling) this.successors.clear();
    if (s.slots.size) {
      for (const [i, row] of now.entries()) {
        const next = now[i + 1];
        if (next && row.slot.startsWith("key:") && next.slot.startsWith("key:"))
          this.successors.set(row, next);
      }
    }
    if (s.embedded) return this.turns;
    if (
      s.slots.size &&
      y <= 2 &&
      now[0] &&
      now[0].y >= -2 &&
      !s.pending.size &&
      now.every((row) => row.slot.startsWith("key:")) &&
      !this.path.prefix.includes(now[0].slot)
    ) {
      this.provisionalHead = now.map((row) => row.slot);
      this.scanned = false;
    }
    if (!this.rolling || useRenderedOrder || now.length === this.rows.length) this.rows = now;
    else if (
      now[0]?.slot.startsWith("key:") &&
      y <= 2 &&
      now[0].y >= -2 &&
      now[0].y < area.clientHeight
    ) {
      this.placeHead(now[0]);
    } else if (s.slots.size && now.length) {
      // A measured window is ordered by the DOM. Insert new neighbours
      // beside known keys without re-sorting old rows by stale coordinates.
      const overlap = now.find((row) => bySlot.has(row.slot));
      if (overlap) {
        const moving = new Set(now);
        const before = this.rows
          .slice(0, this.rows.indexOf(overlap))
          .filter((row) => !moving.has(row)).length;
        this.rows = this.rows.filter((row) => !moving.has(row));
        this.rows.splice(before, 0, ...now);
      } else if (y <= 2 || (now[0]?.y ?? 0) < (this.rows[0]?.y ?? 0)) {
        this.rows = [...now, ...this.rows.slice(0, -now.length)];
      }
    } else if (!this.scanned) this.rows.sort((a, b) => a.y - b.y);
    // A late prepend at the real top takes precedence. Elsewhere keep the
    // verified prefix through restoration, cancellation and timeouts.
    if (s.slots.size && y > 2) this.orderPrefix();
    return this.turns;
  }
}
