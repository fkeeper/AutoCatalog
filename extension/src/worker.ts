import { object, settings } from "./common";
import { profileRequest } from "./profile";

const sites = new Map([
  ["https://chatgpt.com", "chatgpt"],
  ["https://gemini.google.com", "gemini"],
]);
const version = settings.transport.version;
const unavailable = { ok: false, error: { code: "STORE_UNAVAILABLE" } };

async function instanceId() {
  const { instance } = await chrome.storage.local.get("instance");
  if (typeof instance === "string" && /^[a-f0-9]{32}$/.test(instance)) return instance;
  const id = crypto.randomUUID().replaceAll("-", "");
  await chrome.storage.local.set({ instance: id });
  return id;
}
let profile: Promise<string> | undefined;
function validPayload(op: string, p: Record<string, unknown>) {
  const digest = typeof p.id === "string" && /^[a-f0-9]{64}$/.test(p.id);
  const fields = Object.keys(p).sort().join(",");
  switch (op) {
    case "readRecords":
      return fields === "offset" && Number.isSafeInteger(p.offset);
    case "savePosition":
      return fields === "id,offset" && digest && typeof p.offset === "number";
    case "savePreferences":
      return fields === "folded" && typeof p.folded === "boolean";
    case "setAnnotation":
      return (
        fields === "alias,favorite,id,revision" &&
        digest &&
        typeof p.favorite === "boolean" &&
        Number.isSafeInteger(p.revision) &&
        (p.alias === null || (typeof p.alias === "string" && p.alias.length <= 512))
      );
    default:
      return false;
  }
}
async function exchange(origin: string, value: unknown) {
  const platform = sites.get(origin);
  if (
    !platform ||
    !object(value) ||
    typeof value.operation !== "string" ||
    !object(value.payload) ||
    !validPayload(value.operation, value.payload) ||
    typeof value.account !== "string" ||
    typeof value.conversation !== "string" ||
    ![value.account, value.conversation].every((s) => /^[0-9a-f]{64}$/.test(s)) ||
    !Number.isSafeInteger(value.epoch)
  )
    return unavailable;
  const local = () =>
    profileRequest(
      [platform, value.account, value.conversation].join(":"),
      String(value.operation),
      value.payload,
    );
  // Pick a store only on initial read. Failed shared writes must not be reported as local successes.
  if (value.provider === "profile") return local();
  const choose = value.operation === "readRecords" && !value.provider;
  profile ??= instanceId();
  const endpoint = `${navigator.userAgent.includes("Edg/") ? "edge" : "chrome"}-${await profile}`;
  const scope = { platform, endpoint, account: value.account, conversation: value.conversation };
  let port: NativePort;
  try {
    port = chrome.runtime.connectNative("com.autocatalog.local");
  } catch {
    return choose ? local() : unavailable;
  }
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const epoch = value.epoch;
    let ready = false;
    const finish = (result: unknown) => {
      clearTimeout(timer);
      port.disconnect();
      resolve(result);
    };
    const timer = setTimeout(() => finish(unavailable), settings.history.waitMs);
    port.onDisconnect.addListener(() => {
      const missing = chrome.runtime.lastError;
      clearTimeout(timer);
      resolve(choose && missing && !ready ? local() : unavailable);
    });
    port.onMessage.addListener((reply) => {
      if (
        !object(reply) ||
        reply.requestId !== (ready ? id : "hello") ||
        reply.version !== version ||
        reply.epoch !== epoch
      )
        return finish(unavailable);
      if (ready || reply.ok !== true) return finish(reply);
      ready = true;
      port.postMessage({
        version,
        epoch,
        operation: value.operation,
        requestId: id,
        scope,
        payload: value.payload,
      });
    });
    port.postMessage({
      version,
      epoch,
      requestId: "hello",
      operation: "hello",
      scope: {},
      payload: {},
    });
  });
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.frameId !== 0 || !sender.tab || !sender.url) return;
  void exchange(new URL(sender.url).origin, message).then(reply, () => reply(unavailable));
  return true;
});
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-panel" && tab?.id !== undefined)
    void chrome.tabs.sendMessage(tab.id, { toggle: true }).catch(() => undefined);
});
