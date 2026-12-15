import { object } from "./common";

// The worker serializes read-modify-write operations from different tabs.
let queue = Promise.resolve<unknown>(undefined);
export function profileRequest(scope: string, operation: string, payload: unknown) {
  const work = queue.then(() => execute(scope, operation, payload));
  queue = work.catch(() => undefined);
  return work;
}
async function execute(scope: string, operation: string, p: unknown) {
  if (!object(p)) throw new Error("Invalid payload");
  const storage = chrome.storage.local;
  const key = `catalog:${scope}`;
  const pref = `${key.slice(0, key.lastIndexOf(":"))}:folded`;
  const state = (await storage.get(key))[key];
  const record = object(state) ? state : {};
  const marks = object(record.marks) ? record.marks : {};
  if (operation === "readRecords") {
    const offset = Number(p.offset);
    return {
      ok: true,
      data: {
        provider: "profile",
        annotations: Object.values(marks).slice(offset, offset + 32),
        position: record.position,
        folded: (await storage.get(pref))[pref],
      },
    };
  }
  if (operation === "savePreferences") {
    await storage.set({ [pref]: p.folded });
  } else {
    if (operation === "savePosition") record.position = { id: p.id, offset: 0 };
    else if (operation === "setAnnotation" && typeof p.id === "string") {
      const prev = marks[p.id];
      if ((object(prev) ? prev.revision : 0) !== p.revision)
        return { ok: false, error: { code: "REVISION_CONFLICT" } };
      marks[p.id] = {
        id: p.id,
        revision: Number(p.revision) + 1,
        alias: p.alias,
        favorite: p.favorite,
      };
      record.marks = marks;
    } else throw new Error("Invalid operation");
    await storage.set({ [key]: record });
  }
  return { ok: true, data: { saved: true } };
}
