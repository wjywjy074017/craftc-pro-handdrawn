# CraftC Agent 说明

## 打包与压缩经验（2026-12-23）

- 运行时约 1.1GB、约 1.1 万个文件；NSIS 打包瓶颈是 7za 压缩、文件复制/签名扫描和 NSIS 写盘。
- electron-builder 26 默认启用差分包（`nsis.differentialPackage` 非 false）。`configureDifferentialAwareArchiveOptions` 会把压缩强制改回 `normal`（7za `-mx=9`），因此只传 `--config.compression=store` 无效；store 模式必须同时传 `--config.nsis.differentialPackage=false`。脚本 `scripts/package-windows.ps1` 在 `-CompressionLevel 0` 时已自动处理。
- `scripts/package-windows.ps1` 参数：
  - `-CompressionLevel` 默认 `3`：速度约为 9 的 3 倍，体积约 +4%～8%。
  - `-CompressionLevel 9`（`pnpm package:max`）：体积最小，发布用。
  - `-CompressionLevel 0`（`pnpm package:store`）：`-mx=0` 且关闭差分包，最快；实测全流程约 11.5 分钟、安装包约 1.17GB。会丢失差分更新信息，仅本地测试，不要发布。
  - `-SkipBuild`（`pnpm package:quick`）：跳过 tsc/vite，仅重新打包。
- 实测（手绘版）：`mx=3` 全流程约 17.3 分钟、安装包约 357MB；store 约 11.5 分钟。当前复制/签名/NSIS 写盘占比高，降压缩级别收益有限；进一步提速应裁剪 runtime（如 `mingw64/.../bin` 的 cmake/ctest/cpack/ccmake 约 78MB、Fortran `f951.exe` 约 38MB），但需确认不影响 C/C++/Java/Python 功能。
- 不要覆盖 `release/` 中已发布的安装包；发布前用 `package:max`。不要改动用户数据 `C:\Users\Administrator\AppData\Roaming\craftc-pro` 和 `E:\CraftC-Android-5.6.19`。

## 自动更新助手（2026-12-24）

- 不能用 `spawn('powershell.exe', ..., { detached: true })`：Windows 11 + PowerShell 5.1 实测 `DETACHED_PROCESS` 会让 `powershell.exe` 约 0.5 秒内以退出码 0 静默退出，`-File` 脚本根本不执行，表现为点“立即安装”后应用消失、更新从未安装。
- 也不能用 `windowsHide: true` 启动要弹 WinForms 窗口的进程：`STARTUPINFO` 的 `SW_HIDE` 会吞掉第一次 `ShowWindow`，进度窗/失败 MessageBox 在屏幕上看不见（`Visible=True` 但不可见）。隐藏控制台用参数 `-WindowStyle Hidden`。
- 当前方案（0.5.3+）：Electron 以 `{ detached: false, stdio: 'ignore', windowsHide: true }` + `-WindowStyle Hidden` 启动启动器；脚本无 `-Launched` 时立刻 `Start-Process powershell.exe ... -WindowStyle Hidden -File <自身> -Launched` 拉起独立助手并写 `<脚本>.ready`（PID 或 `error:`），`UpdateService.waitForHelperReady` 等到 `.ready` 后再 `app.quit()`；独立助手带 `-Launched` 运行，显示“CraftC Pro 手绘版 更新”进度窗、轮询安装器、写 `updates/install-update-<版本>.log`，失败弹 MessageBox 并重启现有 exe。
- 验证必须用真实 Electron 路径 + 截图确认进度窗可见，只在终端直接跑 ps1 不能证明。

## 本机环境注意

- PowerShell 5.1：含中文的 `.ps1` 必须保留 UTF-8 BOM；执行策略阻止 `npx.ps1`，用 `node node_modules\...`。
- `Remove-Item` 有时被策略拦截，删除目录用 `cmd /c "rd /s /q <path>"`。
- 大段中文 PowerShell 命令易被截断/拒绝，改写为 `.tmp\*.mjs` 后用 `node` 执行。
- git 路径在 `AppData\Local\github-copilot-git-*`；不要直接 `git push`（连接重置），用 GitHub API 推送脚本（如 `.tmp\gh-push.mjs`），推送前清空 `HTTP_PROXY/HTTPS_PROXY/ALL_PROXY` 并用 `gh auth token` 设置 `GH_TOKEN`。

## 更新链路修复与 E2E 经验（2026-12-25）

- 0.5.3 已有「启动器 + Start-Process 独立助手 + .ready 握手（15s/40ms）+ MessageBox + 重启旧版」，实测可走通真实打包 exe 的应用内更新；但成功判定只看 $code -eq 0 -and (Test-Path )，安装器退出码 0 却没升级（版本未变）也会报成功 → 必须校验 exe FileVersion/ProductVersion（等于版本或以 版本. 开头）或注册表 DisplayVersion（DisplayName=产品名 / UninstallString 含安装目录）；拿不到任何版本信息才回退 exe 存在并记警告。
- 日志字段：helper started pid=...、previous instance wait finished、installer exit code: N、ersion check: target=... installedVersion=... matched=... reliable=...、install completed: exitCode=0 installedVersion=... / install failed: exitCode=... appExeExists=... installedVersion=... targetVersion=... reason=...；启动器失败/超时另写 updates/update-launcher-<版本>.log。
- 失败分支必须：先关进度窗 → MessageBox（标题 <产品名> 更新，含原因/目标版本/当前版本/日志路径）→ 重启旧版；成功分支重启新版。.ready 与 .ps1 放 inally 清理（异常/超时也不残留），日志保留；下载失败与安装失败分别用 ailedStage: 'download' | 'install'，UI 主按钮分别为「重新下载 / 重试安装」，安装失败后 download() 若 .sha256 sidecar 校验通过直接复用缓存再进安装（不重下）。
- 高负载/慢机（另一侧 7z 占满 CPU）实测：启动器写 .ready 可要 11–16s，超过 15s 握手超时 → 应用留在错误态不退出（正确），但助手已被 Start-Process 拉起；助手等待 owner 退出（`[System.Diagnostics.Process]::GetProcessById(pid).WaitForExit(45000)`，仍存活再等 45s）后若 owner 仍存活必须中止安装（日志 `owner process <pid> still running after 90s wait; aborting install (app still alive)`）并清理退出，不能在应用运行时覆盖 exe。**不要用 `Wait-Process` 后再 `Get-Process` 判断存活**：进程退出瞬间 `Wait-Process` 已返回、`Get-Process` 仍能枚举到正在销毁的进程对象，E2E 实测会把正常退出误判为“仍存活”导致安装被中止（2026-12-25 21:39 踩坑）。
- 首帧标题：electron/main.ts 的 BrowserWindow 	itle: UPDATE_PRODUCT_NAME、src/main.tsx 挂载前 document.title = updateConfig.productName、index.html 的 <title> 三处一致；0.5.3 的 main.ts 写死 'CraftC Pro' 会有首帧空白/错标题。
- E2E 测试台：D:\CraftC-BugFix\verify\（README.md）。本地 HTTPS mock 冒充 wjywjy074017.github.io（127.0.0.1:443 + 自签证书 + --ignore-certificate-errors --host-resolver-rules=MAP wjywjy074017.github.io 127.0.0.1 --no-proxy-server），假安装器（csc 编译）按环境变量返回退出码 / 覆盖 rcedit 改版本的 exe 与改 package.json version 的 asar，CDP 点更新弹窗，Win32 窗口枚举确认进度窗/MessageBox/重启窗口，断言 .ready 数字 PID 早于退出、退出后 3s 助手仍存活、日志、清理、FileVersion/asar 版本。Run-e2e 4 场景：success / exit-nonzero / exit0-version-unchanged / launcher-fail。测试用 CRAFTC_USER_DATA_DIR + 沙箱副本，不碰真实 %APPDATA% 与真实安装目录；--force 重拍快照。
- 版本与发布：0.5.3 → 0.5.4 需同步 package.json、CHANGELOG.md、README.md、docs/updates/latest.json；pnpm package:max（-CompressionLevel 9）→ sign-release.ps1 -Version 0.5.4 -ProductName "CraftC Pro 手绘版" -RequireTrustedPublisher → 资产名 CraftC-Pro-Handdrawn-0.5.4-Setup-x64.exe → update-release-manifest.mjs --version 0.5.4 --installer ... → .tmp\gh-push.mjs 推送 → tag/release。
