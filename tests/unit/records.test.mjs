import { expect, it, vi } from "vitest";
import { digest, LocalRecords } from "../../extension/src/records";

it("keeps the missing position separate and recovers once the item arrives", async () => {
  const records = new LocalRecords(6);
  const snapshot = { account: "a", conversation: "c", stable: new Set(["other"]) };
  const id = await digest("original");
  const sendMessage = vi.fn(async () => ({
    ok: true,
    data: { annotations: [], position: { id, offset: 0 } },
  }));
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
  try {
    expect(await records.load(snapshot)).toMatchObject({ missingPosition: true });
    snapshot.stable.add("original");
    expect(await records.load(snapshot)).toMatchObject({
      position: "original",
      missingPosition: false,
    });
    expect(sendMessage.mock.calls[0][0].account).toBe(await digest("a"));
  } finally {
    vi.unstubAllGlobals();
  }
});
