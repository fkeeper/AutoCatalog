import type { Snapshot } from "./adapters";
import { object } from "./common";
export type Mark = { favorite: boolean; alias: string | null; revision: number };
export const emptyMark: Mark = { favorite: false, alias: null, revision: 0 };

export async function digest(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
export class LocalRecords {
  private keys = new Map<string, string>();
  private hashes = new Map<string, string>();
  private scope: { account: string; conversation: string } | undefined;
  private connected = false;
  provider: "profile" | "shared" | undefined;
  private loading = false;
  readonly marks = new Map<string, Mark>();
  constructor(private epoch: number) {}
  get ready() {
    return this.connected;
  }
  async send(operation: string, payload: object) {
    if (!this.scope) return;
    try {
      const response = await chrome.runtime.sendMessage({
        ...this.scope,
        provider: this.provider,
        epoch: this.epoch,
        operation,
        payload,
      });
      if (object(response) && response.ok === true && object(response.data)) return response.data;
      if (object(response) && object(response.error) && response.error.code === "REVISION_CONFLICT")
        throw new Error("REVISION_CONFLICT");
    } catch (error) {
      if (error instanceof Error && error.message === "REVISION_CONFLICT") throw error;
    }
    return;
  }
  async load(s: Snapshot) {
    if (this.loading || !s.account || !s.conversation || !s.stable.size) return;
    this.loading = true;
    try {
      this.scope = { account: await digest(s.account), conversation: await digest(s.conversation) };
      await Promise.all(
        [...s.stable].map(async (id) => {
          if (this.keys.has(id)) return;
          const hash = await digest(id);
          this.keys.set(id, hash);
          this.hashes.set(hash, id);
        }),
      );
      let offset = 0;
      let position: string | undefined;
      let missingPosition = false;
      let folded: boolean | undefined;
      const saved = new Map<string, Mark>();
      for (;;) {
        const page = await this.send("readRecords", { offset });
        if (!page || !Array.isArray(page.annotations)) {
          this.connected = false;
          return;
        }
        if (object(page.position) && typeof page.position.id === "string") {
          position = this.hashes.get(page.position.id);
          missingPosition = !position || !s.stable.has(position);
        }
        this.provider = page.provider === "profile" ? "profile" : "shared";
        folded =
          page.hasPreference !== false && typeof page.folded === "boolean"
            ? page.folded
            : undefined;
        for (const a of page.annotations) {
          const key = this.hashes.get(a.id);
          if (key) saved.set(key, { favorite: a.favorite, alias: a.alias, revision: a.revision });
        }
        if (page.annotations.length < 32) break;
        offset += page.annotations.length;
      }
      this.connected = true;
      for (const [id, mark] of saved) this.marks.set(id, mark);
      return { position, folded, missingPosition };
    } finally {
      this.loading = false;
    }
  }
  async change(id: string, patch: Partial<Mark>) {
    const mark = { ...(this.marks.get(id) ?? emptyMark), ...patch };
    const key = this.keys.get(id);
    if (!key || !this.connected) {
      this.marks.set(id, mark);
      return false;
    }
    const updated = await this.send("setAnnotation", { id: key, ...mark });
    if (!updated?.saved) throw new Error("STORE_UNAVAILABLE");
    this.marks.set(id, { ...mark, revision: mark.revision + 1 });
    return true;
  }
  savePosition(id: string) {
    const key = this.keys.get(id);
    if (this.ready && key) void this.send("savePosition", { id: key, offset: 0 });
  }
}
