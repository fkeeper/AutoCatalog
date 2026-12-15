import { sample } from "../samples.mjs";
export const sites = ["chatgpt.com", "gemini.google.com"];
export function markup(host) {
  const turns = sample.turns
    .map((turn) => {
      const labels =
        host === sites[0]
          ? ["div data-message-author-role=user", "div data-message-author-role=assistant"]
          : ["user-query", "model-response"];
      return labels
        .map((tag, j) => {
          const text =
            j === 0
              ? turn.question
              : turn.headings.map((h) => `<h2>${h}</h2>`).join("") + sample.edges.code.source;
          return `<${tag} data-message-id="${j ? turn.revision : turn.id}" style="min-height:300px;display:block">${text}</${tag.split(" ")[0]}>`;
        })
        .join("");
    })
    .join("");
  return `<!doctype html><html lang="zh"><meta charset="UTF-8"><main data-total-turns="3" data-start-turn="1">${turns}</main></html>`;
}
