import { expect, it, vi } from "vitest";
import { profileRequest } from "../../extension/src/profile";

it("isolates local browser data and rejects concurrent stale changes", async () => {
  const store = {};
  const local = {
    get: async (k) => ({ [k]: structuredClone(store[k]) }),
    set: async (values) => Object.assign(store, structuredClone(values)),
  };
  vi.stubGlobal("chrome", { storage: { local } });
  try {
    const key = "chatgpt:user:chat";
    const read = (scope = key, offset = 0) =>
      profileRequest(scope, "readRecords", { offset }).then((r) => r.data);
    const write = (n) =>
      profileRequest(key, "setAnnotation", {
        id: String(n),
        revision: 0,
        alias: "name",
        favorite: true,
      });
    const writes = await Promise.all([write(0), write(0)]);
    expect(writes.map((r) => r.ok)).toEqual([true, false]);
    await Promise.all(Array.from({ length: 32 }, (_, i) => write(i + 1)));
    expect((await read()).annotations).toHaveLength(32);
    expect((await read(key, 32)).annotations).toHaveLength(1);
    await profileRequest(key, "savePreferences", { folded: true });
    await profileRequest(key, "savePosition", { id: "ref", offset: 0 });
    expect((await read()).position.id).toBe("ref");
    for (const other of ["chatgpt:user:other", "chatgpt:other:chat", "gemini:user:chat"]) {
      const state = await read(other);
      expect(state.position).toBeUndefined();
      expect(state.annotations).toHaveLength(0);
      expect(!!state.folded).toBe(other === "chatgpt:user:other");
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
