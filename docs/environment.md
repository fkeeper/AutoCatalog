# AutoCatalog 第 4 阶段 · 开发环境与复现

本页保留初始化时的验收条件。当前开发版能生成目录，演示和自测入口见[第 6 阶段记录](stage6.md)。

适用范围为 Windows x64 个人开发机。0.1.0 标记当前工程骨架，产品首版目标为 v1.0。扩展不生成目录，通信宿主和 WPF 程序仅验证启动和退出。此阶段不注册宿主、不附着用户应用、不建业务数据库。

## 工具链

| 工具 | 本机复现版本 | 约束位置 |
| --- | --- | --- |
| Git | 2.56.1 | main 分支、.gitignore、.gitattributes |
| Node.js x64 | 24.24.0 | .node-version、package.json |
| pnpm | 11.25.0 | package.json、pnpm-workspace.yaml、pnpm-lock.yaml |
| .NET SDK x64 | 10.0.103 | global.json 固定 SDK，四个项目分别使用 packages.lock.json |
| PowerShell | 7.7.0 | 在项目根目录使用 pwsh 运行以下命令 |
| 浏览器 | 本机 Chrome、Edge | Playwright 使用 chrome、msedge 通道和独立临时配置 |

网页端使用 TypeScript 7.0.2、esbuild 0.28.2、Biome 2.6.11、Vitest 5.1.2、Playwright Test 1.66.0。Windows 测试项目使用 Microsoft.NET.Test.Sdk 18.13.0、xUnit 2.9.3 和 Visual Studio 测试适配器 3.1.5。锁文件约束直接与间接依赖。浏览器版本随本机更新。

## 从源文件复现

在项目根目录打开 PowerShell 7。首次还原需要访问 npm 和 NuGet。以下命令逐条运行，任一步返回非零退出码时先检查报错。

第 5 阶段起，还原依赖后可直接运行 `node --run check` 完成下面的网页与 Windows 检查。该命令不会自动修复文件。步骤说明与评审清单见[编码与评审规范](coding-standards.md)。

### 检查环境并还原依赖

```powershell
git --version
node --version
pnpm.cmd --version
pwsh -NoProfile -File .\scripts\dotnet.ps1 --version
pnpm.cmd install --frozen-lockfile
pwsh -NoProfile -File .\scripts\dotnet.ps1 restore AutoCatalog.slnx --locked-mode
```

本机 PATH 中的 x86 dotnet 排在 x64 之前，脚本调用 ProgramW6432 下的 x64 dotnet。用独立的 pwsh 进程运行脚本，进程退出后系统 PATH 不变。pnpm 的包存储和 .NET 的包缓存位于忽略目录 .cache 下。

### 网页构建与验证

```powershell
node --run lint
node --run build
node --run test
node --run test:browser
```

- 构建先执行严格类型检查，再输出 `dist/extension/manifest.json` 和 `dist/extension/content.js`。如需手动查看，在独立浏览器配置的扩展管理页启用开发者模式，选择“加载已解压的扩展程序”，指向 `dist/extension`。
- Vitest 仅从 `tests/unit` 发现用例，核对 MV3 版本、包版本、脚本入口、两个 HTTPS 匹配规则和权限。内容脚本为空，不操作页面。
- Playwright 使用两个本机浏览器的临时配置，通过浏览器级连接加载扩展。每个浏览器访问两个目标域名和一个对照域名的合成页面，页面请求由测试程序本地响应，检查页面正文未被改动。扩展调试仅用于临时测试配置，不启动个人配置、不需要登录账号。
- 如需写回格式和自动修复，执行 `node --run format` 并复查改动。日常只读校验用 `node --run lint`。

### Windows 构建与验证

```powershell
pwsh -NoProfile -File .\scripts\dotnet.ps1 build AutoCatalog.slnx --no-restore /m:1 --disable-build-servers
pwsh -NoProfile -File .\scripts\dotnet.ps1 format AutoCatalog.slnx --no-restore --verify-no-changes
pwsh -NoProfile -File .\scripts\dotnet.ps1 test AutoCatalog.slnx --no-build /m:1
pwsh -NoProfile -File .\scripts\smoke.ps1
```

- 使用 Debug 默认配置。单进程构建减少对跨进程通信的依赖。编译警告按错误处理。需要写回 .NET 格式时去掉 `--verify-no-changes`。
- xUnit 验证 x64 测试进程可加载记录库，记录库没有可执行入口。
- 启动检查逐个运行 NativeHost 与 Desktop，要求各自 10 秒内以 0 退出。WPF 初始化后立即关闭，不弹出窗口。此检查只适用于当前空骨架。
- 若格式检查报命名管道拒绝访问，或 VSTest 无法连接测试宿主，需在允许本机进程间通信的开发环境重新执行。超时不能计作测试通过。

## Git 边界

文本默认按 LF 管理，CMD 文件使用 CRLF。提交前检查 `git status --short`。源文件、项目配置、开发文档和锁文件应纳入版本控制。构建产物、包缓存、测试结果、数据库、私钥、环境变量文件和编辑器个人状态已加入忽略规则。当前没有创建远程仓库。

## 2026-12-14 验收记录

| 任务 | 已执行检查 | 结果 |
| --- | --- | --- |
| T01 | 核对工具链、Git 分支及忽略规则 | x64 SDK 10.0.103、Node.js 24.24.0 和 pnpm 11.25.0 命中目标版本。构建目录、数据库、日志和本机密钥样例未进入 Git 候选文件 |
| T02 | 冻结还原、严格类型检查、构建、浏览器加载 | Chrome 与 Edge 均加载同一份未打包扩展。两个 Playwright 用例通过，每端验证 4 个合成页面 |
| T03 | 锁定还原、构建、独立启动 | 3 个工程项目和 1 个测试项目构建成功，0 警告、0 错误。两个入口分别以 0 退出 |
| T04 | 格式与静态检查、失败验证、恢复后复测、干净目录复现 | Biome 和 .NET 格式检查通过。Vitest 与 xUnit 各 1 个测试通过，浏览器用例单独计数 |

**失败验证。** 临时将 MV3 预期改为 2、x64 预期改为 x86。Vitest 和 xUnit 均准确报告断言不匹配并返回退出码 1。恢复正确断言后重建并通过。原先的路径筛选会同时匹配缓存里的测试副本，现已限定发现目录，保留缓存副本时也只运行主工程的单个 Vitest 用例。

**复现范围。** 从 36 个未被 Git 忽略的项目文件建立空白副本，未复制依赖或构建目录。按以上命令重新安装、还原、检查和构建。核对时全部 36 个文件及两份扩展产物的 SHA-256 在主工程与副本中一致。未比较 Windows 二进制文件的逐字节一致性。核对后清理两份临时副本，再补写本记录与计划进度。

**测试边界。** 本次仅验证工具链和工程空壳。没有读取真实会话、验证目录功能、连接 ChatGPT 窗口或测试本机跨端共享。上述工作留在已确认的[开发计划](development-plan.md)后续阶段。
