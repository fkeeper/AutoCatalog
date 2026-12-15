import { readFileSync } from "node:fs";
export const sample = JSON.parse(
  readFileSync(new URL("./fixtures/conversations.json", import.meta.url), "utf8"),
);
export function makeTurns(size) {
  return Array.from({ length: size }, (_, index) => {
    const n = index + 1;
    return { id: `u${n}`, question: `问题 ${n}`, revision: `a${n}`, headings: ["步骤", "样例"] };
  });
}
