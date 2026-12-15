import type { MessageNode } from "./chatgpt";
import type { Platform } from "./common";

// Compare variants only within a single turn. Two separate turns can have
// exactly the same text and must still keep their own identities.
interface Version {
  container: HTMLElement;
  prompt: MessageNode;
  messages: MessageNode[];
}

function priority(el: HTMLElement) {
  const selected =
    '[data-active="true"],[aria-selected="true"],[aria-current="true"],[data-state="active"]';
  const inactive =
    '[data-active="false"],[aria-selected="false"],[aria-current="false"],[data-state="inactive"]';
  const marker = el.closest(`${selected},${inactive}`);
  if (marker) return marker.matches(selected) ? 1 : -1;
  let box = el;
  while (box.parentElement && getComputedStyle(box).display === "contents") box = box.parentElement;
  return box.checkVisibility({ opacityProperty: true }) ? 0 : -1;
}

export function currentVersions(messages: MessageNode[], platform: Platform) {
  const versions = new Map<string | Element, Version>();
  let group: MessageNode[] = [];
  const groups = [group];
  for (const message of messages) {
    if (!message.question) {
      group.push(message);
      continue;
    }
    const el = message.el;
    const container =
      platform === "gemini"
        ? el.closest<HTMLElement>("share-turn-viewer,.conversation-container,[data-turn-id]")
        : el.closest<HTMLElement>(
            "[data-turn-key],[data-turn-id],[data-testid^=conversation-turn-]",
          );
    if (!container) {
      group = [message];
      groups.push(group);
      continue;
    }
    const { turnKey, turnId } = container.dataset;
    // An older hidden sibling may have received the key during pairing.
    // The visible prompt must still identify the same outer turn.
    if (platform === "chatgpt" && turnKey?.trim() && !message.slot)
      message.slot = `key:${turnKey.trim()}`;
    const key = turnKey ? `key:${turnKey}` : turnId ? `turn:${turnId}` : container;
    const prior = versions.get(key);
    // Consecutive prompts inside one wrapper share the following answer.
    // A complete pair needs a common ID or a distinct selection state.
    const sharesAnswer =
      prior?.container === container && group === prior.messages && group.length === 1;
    const preference = prior ? priority(prior.prompt.el) - priority(el) : 0;
    if (prior && (sharesAnswer || typeof key === "string" || preference !== 0)) {
      if (preference > 0) {
        group = sharesAnswer ? prior.messages : [];
        continue;
      }
      // With no explicit selection the newly appended variant wins. Keep
      // its outer slot, but never reuse the previous response or message ID.
      if (prior.prompt.slot && !message.slot) message.slot = prior.prompt.slot;
      group = prior.messages;
      group.length = 0;
      group.push(message);
    } else {
      group = [message];
      groups.push(group);
    }
    versions.set(key, { container, prompt: message, messages: group });
  }
  return groups.flat();
}
