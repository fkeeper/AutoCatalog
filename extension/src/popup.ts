import { object } from "./common";

const output = document.querySelector("output") as HTMLOutputElement;
const retry = document.querySelector("button") as HTMLButtonElement;
const disconnected =
  "未连接到网页。请在 ChatGPT 或 Gemini 会话页刷新一次，再检查扩展的站点访问权限。";

// Only request a status and count. The popup never receives chat text or the tab URL.
async function openCatalog() {
  retry.disabled = true;
  output.textContent = "正在连接当前页面…";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const result =
      tab?.id === undefined
        ? undefined
        : await chrome.tabs.sendMessage(tab.id, { openCatalog: true });
    if (!object(result)) output.textContent = disconnected;
    else if (result.state === "opened" && typeof result.count === "number")
      output.textContent = result.answersOnly
        ? `已展开 ${result.count} 条回答，可跳转到回答和小节。识别到提问后将自动切换到问答目录。`
        : `已展开目录，共 ${result.count} 轮。按 Esc 收起，悬停横杠可预览。`;
    else if (result.state === "empty")
      output.textContent =
        "已连接，未识别到提问或回答。若正文已经显示，可能是当前页面结构暂不兼容。";
    else
      output.textContent =
        "已连接网页，目录面板未能显示。请刷新会话页，若仍失败，请查看扩展管理页的错误。";
  } catch {
    output.textContent = disconnected;
  } finally {
    retry.disabled = false;
  }
}
retry.onclick = openCatalog;
void openCatalog();
