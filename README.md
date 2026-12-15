# AutoCatalog · AI 会话目录

[下载最新版本](https://github.com/fkeeper/AutoCatalog/releases/latest) · [安装步骤](#从交付包安装) · [反馈问题](https://github.com/fkeeper/AutoCatalog/issues) · [GPL-3.0-only](LICENSE)

在一段长对话里，点击侧边目录就能回到之前的提问或回答小节。目录按当前会话中已识别的消息更新。你可以搜索、收藏、改名，也可以导出 Markdown 目录。

**点一下网页正文，目录就会收回成横杠。** 这次点击仍能操作网页。再点三横杠可继续使用原来的搜索条件和展开状态。滚动正文、点击目录内部或正在改名时，都不会触发自动收起。

在 ChatGPT 或 Gemini 中编辑提问并重新发送后，目录跟随网页当前显示的版本更新。切回旧版本时也会重新读取。不同轮次的相同提问会分别保留。

打开 ChatGPT 后，看到「已读取页面提问」就可以直接点目录跳转。插件从当前页面核对提问列表，无需滚动收集提问。回答摘录和小节随网页显示更新，普通会话里也可点底部的圆形箭头补扫回答小节。

在 ChatGPT 普通会话和分享页中，点击目录后，插件**首次找到目标就停止滚动**。目标还未显示时，插件会先跳到附近。网站继续加载可能使正文移位，等排版稳定后再点一次高亮项即可。主动滚动正文或改点另一项会结束上一次定位。

**有多条同名提问时按编号选择。** 展开目录后，当前项左侧有一条实色竖线。鼠标移到另一条提问上只改变底色。ChatGPT 普通会话分段显示时，插件按轮次核对目标，结合页面刚显示的提问和回答重新判断位置。连续点选时以最后一次为准。

Gemini 底部的**「已收录 N 轮」**显示插件实际识别到的提问数。将鼠标悬停在轮数上可查看总数未知的原因。只有网页提供总轮数且目录逐轮核对无缺口时，才会显示「已完整」。

**目录和正文对不上时，点面板底部的圆形箭头。** 这一个按钮同时负责刷新和加载完整目录。每次普通点击都会从头读取当前会话，清除旧的跳转位置。无需刷新网页。若提示超时且有续扫进度，按住 Shift 点同一个按钮可以接着扫描。

**0.1.17 个人本机版 · Windows x64**。一份扩展支持 Chrome 和 Edge。单独使用插件无需安装 .NET 或桌面程序。需要共享收藏与别名时，使用带本机通信组件的完整版。

## 从交付包安装

**升级已加载的扩展** 时，保留原路径和扩展 ID。用新版 `extension` 中的文件覆盖原目录，在扩展管理页点击环形箭头，再刷新会话页。点击工具栏里的 AutoCatalog 可直接展开目录或查看连接状态。

1. 在 [GitHub Releases](https://github.com/fkeeper/AutoCatalog/releases/latest) 下载以 `-extension.zip` 结尾的插件包，或以 `-windows-x64.zip` 结尾的完整版。只需下载一个。解压到固定目录，保留其中的 `extension` 文件夹。
2. Chrome 打开 `chrome://extensions`，Edge 打开 `edge://extensions`。启用开发者模式，点击「加载已解压的扩展程序」，选择解压出的 `extension` 子目录。两边分别加载。若已加载开发版，先导出重要目录并停用旧版，避免出现两个面板。
3. 只用插件可直接刷新 ChatGPT、Gemini 会话页。若需要自动共享，确认两边的扩展 ID 都是 `akdggojgakhlpkeelahaamaibinohmep`，安装好 PowerShell 7.2+ x64 与 .NET 10 Runtime x64 后，双击完整版的 `sharing\Install.cmd` 一次。刷新两边的会话页，展开目录检查是否显示「本机记录已连接」。
4. 仅在账号、会话与条目标识稳定时才能持久化。浏览器独立记录、共享库和开发版记录不会自动迁移。建议开始收藏前先选好保存方式。详见[配置说明](docs/configuration.md)和[交付与回退步骤](docs/stage9.md)。

| 使用方式 | 适合做什么 | 当前限制 |
| --- | --- | --- |
| Chrome、Edge 本地演示 | 体验 ChatGPT 和 Gemini 两套示例 | 仅合成内容，记录随会话结束而失效 |
| 在 Chrome、Edge 加载开发扩展 | 查看两个平台的官方网页和公开分享页 | 已验证指定公开样本，登录后实时生成仍待验证。仅加载扩展无法启用本机共享 |
| Windows 本机通信组件（可选） | 同一电脑上 Chrome 和 Edge 共享收藏与标题 | 需使用固定 ID 的交付版。运行 `sharing\Uninstall.cmd` 可撤销登记，保留共享记录 |

[配置和数据保存](docs/configuration.md) · [常见问题及限制](docs/troubleshooting.md) · [变更记录](CHANGELOG.md) · [浏览器改版记录](docs/browser-update.md)

## 从源码运行开发版

在项目根目录打开 PowerShell 7。每条命令运行成功后再执行下一条。首次还原依赖需要联网。以下版本与项目锁文件及本机验证环境一致。

### 1. 构建网页扩展

准备 Node.js x64 24.24.0、pnpm 11.25.0，以及要体验的 Chrome 或 Edge。仅运行网页演示可以跳过 .NET 相关步骤。

```powershell
node --version
pnpm.cmd --version
pnpm.cmd install --frozen-lockfile
node --run build
```

确认 `dist\extension` 内有 `manifest.json`、`content.js`、`worker.js`、`popup.html`、`popup.js` 和 `panel.html`、`panel.js`、`panel.css`。

### 2. 打开本地演示

任选一条命令。演示会打开临时浏览器配置，页面内容由本机提供。地址栏会显示站点域名，请勿在演示窗口输入账号或密码。关闭演示窗口结束进程。

```powershell
node tests/browser/demo.mjs chrome
node tests/browser/demo.mjs msedge
```

试着在同名小节之间跳转。

1. 默认显示 3 条横杠。悬停查看预览，点「展开目录」查看 3 轮提问。点「全部展开」显示 3 个小节。点击第一轮「如何准备数据？」下的「步骤」，再点第三轮「如何验证？」下的「步骤」，正文应分别定位到对应回答。
2. 在第三轮的「步骤」旁点 `✎`，改成「验证流程」，点 `☆` 收藏这个小节。
3. 搜索「验证流程」，再点搜索框右侧的星形图标。目录会保留该小节及所属提问，方便区分同名小节。清空搜索并再次点击星形图标即可退出筛选。
4. 点击页面上方的 Gemini 链接，检查切换后仍有 3 轮、3 个小节。演示中的改名和收藏只在当前会话有效。

两个参数 `chrome`、`msedge` 分别选择浏览器。加上 `--check` 会在无头模式下自动核对两个示例各有 6 个目录项，成功后退出。以下命令需要本机分别装有对应浏览器。

```powershell
node tests/browser/demo.mjs chrome --check
node tests/browser/demo.mjs msedge --check
```

### 3. 加载开发版（仅开发调试）

1. Chrome 打开 `chrome://extensions`，Edge 打开 `edge://extensions`。两边需分别加载。
2. 启用「开发者模式」，选择「加载已解压的扩展程序」，选中含有 `manifest.json` 的 **`dist\extension`** 目录。
3. 打开或刷新 [ChatGPT](https://chatgpt.com/) 或 [Gemini](https://gemini.google.com/) 的会话页。识别到消息后，页面侧边出现一列横杠。Gemini 分享短链要先跳转到官方页面。
4. 查看面板底部状态。若显示「仅本次会话」，重要标题请在刷新网页或切换会话前导出。当前构建不会自动登记日常使用的本机通信宿主。

保留加载时选择的目录。重新构建后，在扩展管理页重新加载 AutoCatalog，再刷新会话页。暂停使用时可在同一管理页关闭扩展。

## 使用目录

每条横杠对应一轮提问。鼠标靠近时横杠逐渐变长，悬停会显示提问、回答短摘录和首个可用小节。点击横杠或卡片正文直接跳转。卡片右上角的书签可收藏整轮。长会话可在横杠列内滚动。

点击横杠上方或预览右下角的三横杠图标打开完整面板。鼠标悬停在图标上可查看用途。顶部从左到右依次是切换左右位置、抽屉式全部展开或折叠、导出目录、收起面板。按 Esc 收起，方向键可切换已聚焦的横杠。

[浅色界面示例](docs/panel-light.png) · [深色界面示例](docs/panel-dark.png) · [隐藏底部信息](docs/panel-compact.png)

| 目标 | 操作和结果 |
| --- | --- |
| 切换会话 | 在同一标签页切换聊天时，扩展自动重建目录。网页还在替换内容时，目录可能暂时隐藏。切换后无需刷新整个网页 |
| 隐藏底部信息 | 点左下角的眼睛图标可隐藏轮数、扫描提示、保存和连接状态。再点一次恢复。当前浏览器会记住选择。圆形箭头、停止和上下跳转仍可用 |
| 查看长标题和回答 | 默认预览前 30 个字符，悬停查看原始提问。点 ▸ 展开回答摘录和可用小节。Gemini 的提问和摘录会略过网页附带的说话人标签。ChatGPT 分段会话会在标签页内存里保留已读到的短摘录，点「查看回答」或「重新定位」回到原文 |
| 文件与图片 | 在 ChatGPT 和 Gemini 中，只有附件的提问按页面可识别的信息显示文件名、文件数或图片数。附件和文字同发时优先显示文字。不打开附件。导出目录可能包含文件名 |
| 浏览和收起 | 每轮默认折叠，点 ▸ 单独展开。面板顶部「全部展开」和「全部折叠」作用于当前列表，清空搜索可恢复原来的展开状态。点标题跳转。用 ↑ / ↓ 前往首尾，三横杠图标可收起或打开面板 |
| 搜索和标记 | 搜索提问、小节标题或别名。整轮与单个小节可分别收藏。点 `★` 取消收藏，改名时留空保存即可恢复原标题。改名不会修改原聊天 |
| 查看更早的内容 | 点击底部圆形箭头。ChatGPT 分段显示的会话会自动滚动扫描，完成后尝试恢复原位置。扫描中点原位置的停止方块，或主动滚动正文可中断。中断后只保留本次已收录的轮次。「已扫描全页」表示从页首到页尾连续扫描，网站未提供总轮数。只有核对总数后才显示「已完整」 |
| 导出目录 | 点击顶部向外的箭头，确认下载。默认文件名为 `AutoCatalog.md`。文件包含全部已收录的提问和标题，优先使用别名，即使正在筛选也会导出全部。文件为明文，请在分享前检查 |

默认建议快捷键为 `Alt+Shift+O`。快捷键无效、目录不全或跳转回弹时，见[故障排查](docs/troubleshooting.md)。

## 可选的本机通信组件

仅在需要构建共享组件或执行完整开发验证时准备 .NET SDK x64 10.0.103。

```powershell
pwsh -NoProfile -File .\scripts\dotnet.ps1 restore AutoCatalog.slnx --locked-mode
pwsh -NoProfile -File .\scripts\dotnet.ps1 build AutoCatalog.slnx --no-restore /m:1 --disable-build-servers
node tests/native/shared.mjs
```

最后一条命令要求先完成扩展构建，并在两个独立临时配置中验证共享。它会临时登记随机命名的测试宿主，完成后撤销。未启用个人浏览器的日常共享。

本次默认构建不含桌面应用。未来桌面接入点为 [IDesktopConversation](windows/AutoCatalog.Records/IDesktopConversation.cs)，保留现有实验代码供后续参考。

## 开发验证

完成两套依赖还原并安装两个浏览器后，在根目录执行 `node --run check`。它检查格式、类型与构建，运行单元测试、浏览器合成回归和本机通信组件启动检查。共享读写、性能及公开页实测单独执行，参见[浏览器改版记录](docs/browser-update.md)。测试用的临时登记不会启用日常共享。

更多资料见[需求清单](docs/requirements.md)、[方案设计](docs/architecture.md)、[开发计划](docs/development-plan.md)和[第八阶段复现记录](docs/stage8.md)。

## 许可证

Copyright © 2026 fkeeper。AutoCatalog 采用 [GNU GPL 第 3 版](LICENSE)（GPL-3.0-only）。本机组件所用第三方依赖的许可证见 [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)。
