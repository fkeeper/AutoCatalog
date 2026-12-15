# 浏览器横杠导航 · 开发验证

当前目标为 Chrome、Edge 中的 ChatGPT 与 Gemini 网页。只体验目录时可直接加载项目的 `dist\extension`，步骤见[使用说明](../README.md)。本次在打包前调整浏览器界面与保存方式，不对个人浏览器或 Windows 做永久登记。

## 附件、会话切换和面板

从项目根目录执行以下命令。浏览器使用临时配置和合成对话，测试不会向真实平台发消息。

```powershell
node --run build
node --run test:browser -- messages.spec.mjs attachments.spec.mjs embedded.spec.mjs switch.spec.mjs virtual.spec.mjs toolbar.spec.mjs
```

- 分别验证 ChatGPT 和 Gemini 的文件、图片、多个附件、文字与附件混发，检查目录标题和对应的回答摘录。头像、草稿、回答内生成的附件不应产生新轮次。
- 核对网页先更新地址、先更新正文、前进后退、相同提问复用节点和取消导航。切换后应只看到当前对话的提问和标记。
- 点三横杠打开和收起目录。点眼睛隐藏信息，重载后仍应保持隐藏，刷新、停止和跳转入口应可用。
- 用扩展面板的消息通道复现首次点击落在外框的情况。普通刷新、按住 Shift 续扫分别只能触发一次，外框上的点击不能触发收藏或改名。

有授权的 Gemini 分享样本时可继续执行下列命令。检查程序仅输出统计和定位结果。先在开发构建上验证，复核原加载目录时再加 `--package`。

```powershell
'https://share.gemini.google/<分享标识>' | node tests/browser/public-gemini.mjs chrome --details
```

检查程序分别读取网页中的提问数量、回答小节数量和目录中的条目数量。若网页没有 `data-total-turns` 数字，检查底部是否为「已收录 N 轮」、轮数提示是否解释总数未知，以及插件是否避免误报完整。合成场景还覆盖已知缺口、缺口补齐和取消操作。

## 长会话复测

在 Windows 的项目根目录可用 PowerShell 复核指定的公开分享页。将示例中的占位符替换成要测试的分享标识。此命令仅限已将新版解压到原加载路径的环境。测试开发构建时去掉 `--package`。

```powershell
'https://chatgpt.com/share/<分享标识>' | node tests/browser/first-turn.mjs --package --early --refresh
```

在项目根目录运行 `node --run test:browser -- embedded.spec.mjs incremental.spec.mjs lagging-window.spec.mjs scan-scale.spec.mjs share-reflow.spec.mjs share-motion.spec.mjs rebuild.spec.mjs`。这些测试只用本地合成页面。分别覆盖页面提问列表与当前会话的匹配、补入早期消息、超时续扫、慢速替换、300 轮目录、跳转后重排、网页反复滚回页尾，以及手动重建目录后的轮次、收藏与草稿。合成页面的计时起点在页面数据准备好之后。

定位与收录提示可用下列命令单独回归。

```powershell
node --run test:browser -- jump.spec.mjs repeated-jumps.spec.mjs delayed.spec.mjs long-turns.spec.mjs share-reflow.spec.mjs share-motion.spec.mjs gemini-share.spec.mjs failure.spec.mjs
```

1. 模拟用户点击提问、回答和小节。先确认目标进入视口，再放大或缩小前面的回答。禁用浏览器滚动锚定的样例中，滚动位置应保持不变。若整页缩短到原位置之外，允许浏览器把位置限制在新页尾。
2. 在仅显示前后两轮的窗口中使用多条同名提问。检查目标首次出现后定位停止，较早的回答变高时仍高亮原轮，再点一次应进入同一轮。模拟消息迟迟未显示、切换目标和手动滚动，确认旧定位不会把正文拉回原处。再替换同一会话内的滚动区域，检查插件能否按原轮次标记完成尚未命中的跳转，并在首次命中后停止。
3. 让全部展开的目录突然增加 28 个小节。高亮条目原本可见时应仍可点击。手动把目录滚到别处后，新小节出现不能拉回目录。
4. 运行 [连续点击回归](../tests/browser/repeated-jumps.spec.mjs)。在只挂载两轮的 14 轮普通会话中点圆形箭头，扫描完成后依次点 5、12、2、14、5、10、9。首次点击后让第一条回答增高，第 14 轮命中后再缩短。每次核对实际正文中独立设置的轮号、视口、唯一高亮和全部小节顺序。再测试持续增高、快速改点和消息标识暂时交换。模拟网页分别保留上一轮或下一轮，图片和文字可放在不同元素内。
5. 对使用 `display: contents` 的外层和提问气泡，确保所有 8 轮都挂在页面上，依次点 7、2、6、3、8、1。逐次核对显示文字在视口内，不能只检查外层元素或高亮。
6. 运行 [编辑、定位与收起回归](../tests/browser/branch-actions.spec.mjs)。在 ChatGPT 和 Gemini 合成页面上交替选择新旧提问，核对本轮回答摘录、小节和相邻重复提问。完成扫描后改写前一轮并切换分支，检查旧分支和旧提示消失。模拟 ChatGPT 只有少数轮次显示、页面自带提问列表落后、缺少消息标识等情况。
7. 在短问答、带内部滚动条和 `display: contents` 布局中执行第 14 → 16 → 16 → 14 轮，逐次读正文坐标和目录的当前位置。另测只有滚到底部才出现的末两轮。点网页按钮时必须同时执行原操作和收起目录，输入框保留焦点与草稿，重新展开后保留搜索和已展开的回答。滚动及改名不触发收起。
8. 要用原加载目录验证 0.1.17，先确认该目录已更新，再在项目根目录运行以下命令。只会影响此 PowerShell 进程下启动的测试，并使用独立的浏览器临时配置。

```powershell
$env:AUTOCATALOG_TEST_PACKAGE = '1'
try {
    node --run test:browser -- branch-actions.spec.mjs repeated-jumps.spec.mjs --workers=2
} finally {
    Remove-Item Env:AUTOCATALOG_TEST_PACKAGE
}
```

### 编辑后的长会话定位

[压力测试](../tests/browser/edited-positions.mjs)使用本地合成页面。页面仅显示两轮，默认保留当前轮和下一轮，`--previous` 改为保留当前轮和上一轮。完成 38 轮扫描后，从第 14 轮跳到第 16 轮，替换刚选中的提问。共执行 48 次点击，每次改变四轮回答高度。检查提问气泡可见、目录高亮、轮数和新标题。测试只在浏览器临时配置中运行。添加 `--package` 可检查原加载目录的扩展。

```powershell
node tests/browser/edited-positions.mjs chrome
node tests/browser/edited-positions.mjs msedge --previous
node tests/browser/edited-positions.mjs chrome --previous --package
node tests/browser/edited-positions.mjs msedge --package
```

0.1.17 的四组压力测试各命中 48/48 次。每次都核对实际提问气泡、当前高亮和总轮数，编辑后再核对第 16 轮的新标题。结果只代表这些合成页面。

### 公开分享页检查

真实分享页检查由 [first-turn.mjs](../tests/browser/first-turn.mjs) 单独执行，仅接受从标准输入传入的一条指定 ChatGPT 公开分享链接。使用独立临时 Chrome 配置，不登录、不发送消息。默认加载 `dist/extension`，页面稳定后逐轮点击。加上 `--package` 使用本机原加载路径 `artifacts/AutoCatalog-0.1.0/extension`，加上 `--early` 会在提问列表出现时先点第 10 轮，等正文稳定后核对位置。该模式需要至少 10 轮并且网页提供可核对的提问列表。加上 `--refresh` 会在页面稳定后点击一次圆形箭头，验证刷新耗时、轮数和滚动位置，再逐轮跳转。

两个公开分享页检查脚本都支持 `--actions`。仅用于已获授权且至少有 16 轮的样本。独立读取页面的提问节点，按第 14 → 16 → 16 → 14 轮连续跳转。确认正文位置和高亮后，点击没有链接或控件的正文区域，检查面板能自动收起和再次展开。仅输出轮次、位置和通过情况。公开页面不验证编辑发送。

在首批回答小节出现后测试第 6 轮，可选以下一种模式。两种模式都要求至少 6 轮且有可识别的回答小节。比较 `clickSections` 和稳定后的 `sections`，可判断本次点击是否发生在加载期间。

- `--during` 在目录内直接调用按钮的 `click()`，避开鼠标自动化等待页面稳定的时间。
- `--pointer-during` 对同一按钮发送鼠标点击，跳过等待按钮位置稳定的步骤，核对实际收到点击事件的按钮及浏览器的 `isTrusted` 标记。

主页面载入耗时包含网络等待和网站脚本。`sinceNavigationMs` 是从本次导航到观测时刻的时间，`afterFirstTickMs` 只反映目录横杠出现后等待提问列表的时间。提前点击模式会按浏览器渲染帧采样。`anchorMs` 和 `textMs` 分别从按钮收到点击起计算，记录目标首次进入视口、目标不再显示占位符的耗时。`departures` 和 `returnsToEnd` 分别统计目标进入视口后离开、页面又回到底部的次数。目标不再显示占位符且仍在视口内时，`readySamples` 统计采样次数，`maxDriftPx` 记录提问顶部相对首次有效采样位置的最大偏移。程序只输出计数、位置、时间和状态，不输出对话正文。

从 0.1.15 开始，提前点击模式允许网页自身重排导致目标离开视口。要求首次命中、加载期间不添加滚动吸附规则、排版稳定后原项仍高亮。自动化脚本会再点击同一项，`retryVisible` 和 `retryActive` 应同时为 1。最后仍要逐轮检查目标并核对首轮位置。

## 早期横杠导航验证记录

| 范围 | 结果 |
| --- | --- |
| 工程检查 | `node --run check` 通过。Vitest 9 项，xUnit 18 项，Playwright 20 项，共 47 项。另通过类型、格式、构建和本机通信组件启动检查 |
| 横杠专项 | Chrome、Edge 分别在两个平台的 300 轮合成页通过。覆盖摘录更新、排除思考内容和代码、收藏、展开与筛选、左右切换、窄窗口末轮定位、刷新恢复及会话隔离。验证透明区域不会拦截正文点击 |
| 首次悬停 | Chrome 冷启动时曾出现首个指针事件只到达外层网页。为内嵌面板补充鼠标事件处理后，在窗口变宽时仍有误关闭。最后移除尺寸变化触发的离开判定，连续 20 次冷启动复测通过，另重跑四组横杠专项用例及静态检查 |
| 本机共享 | `node tests/native/shared.mjs` 在临时配置下通过。两个平台分别验证 Chrome 与 Edge 双向读写、过期写入拒绝、阅读位置独立恢复、跨账号隔离及断线重连。测试登记已撤销 |
| Gemini 指定公开样本 | 两种浏览器均出现预览卡，展开后 51 轮、227 个小节逐轮匹配，四处跳转和折叠恢复通过 |
| ChatGPT 指定公开样本 | 两种浏览器均验证了预览、展开目录、16 轮提问、首中末轮和末尾小节跳转。Edge 一次核对为 232 个小节。Chrome 出现加载中计数不一致，补全后两次网页与目录分别同为 206、212 个小节。另一次导航超时。小节总数未达到稳定条件，仍保留完整性提示 |

ChatGPT 的 Chrome 最终复测也匹配 16 轮、232 个小节，9 处待显示提问补全后清零，返回原小节通过。公开页只验证用户指定的两条样本，未保存正文或截图。没有登录、发送消息或检查个人会话。网页的真实账号标识、实时生成和重新生成仍需另行验证。共享测试使用合成标识，不能据此认定所有登录页都能自动持久化。

## 范围与限制

- 只有确认账号、会话及条目标识时才能持久化。预览短摘录不写入本机记录。浏览器本地记录与共享库不会自动迁移，详情见[配置说明](configuration.md)。
- 桌面应用不进入本次交付。现有桌面实验代码停用，保留[桌面接口](../windows/AutoCatalog.Records/IDesktopConversation.cs)。
- 后续安装、宿主登记及卸载验证见[第九阶段交付记录](stage9.md)。
