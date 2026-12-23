# CraftC Pro 手绘版

CraftC Pro 手绘版是基于 CraftC Pro 打造的“手绘玫瑰”主题版本，纯本地执行的 Windows 多语言 IDE，原生支持 C、C++、Java 和 Python。

## 已实现

- Electron + React + TypeScript 桌面架构
- Monaco Editor 多语言编辑、语法高亮和基础代码片段
- Monaco 接入 clangd、Pyright 与 Eclipse JDT LS
- LSP 语义诊断、补全、悬浮提示和定义跳转
- Xterm.js 终端与 ANSI 原始输出
- Windows ConPTY 字符级交互终端
- Python 持久 REPL
- 编译诊断回填 Monaco 错误标记
- AI 流式输出、请求取消与跨语言工程生成
- AI 兼容接口和模型可配置
- AI 接口、模型与 Key 一键连接测试
- AI Token 用量与 DeepSeek 前缀缓存命中统计
- 本地 AI 响应缓存统计、Token 节省提示和一键清理
- AI 一键纠错和新手快捷操作
- Python 全动作 AI 支持（问答、生成、解释、注释、审查、修复），支持 turtle 绘图与运行时报错一键修复
- AI 连续问答、上下文追问和新对话
- 360px 起的触控/窄屏响应式布局
- 跟随系统、白天、黑夜三档主题，覆盖编辑器、终端和 AI 面板
- 统一 `LanguageEngine.compile()` / `run()` 接口
- 内置 MinGW-w64 GCC/G++ 16.2.0
- 内置精简 OpenJDK 17.0.20.1（含 `javac`）
- 内置 CPython 3.12.10（含标准库 turtle 与 tkinter）
- 内置 LSP：clangd 23.1.0、Pyright 1.1.414、JDT LS 1.64.0
- 内置 JDT LS 专用 Temurin JRE 25
- 根据活动 Tab 后缀自动路由运行引擎
- C/C++ 多源文件自动链接，Java 依赖源码自动发现
- Windows UTF-8 代码页、严格 UTF-8 解码和 GB18030 回退
- 多级工程树、新建、重命名、删除、原子保存和内容哈希跳过
- 自定义工程项 Modal，避免 Electron 原生 prompt 兼容问题
- DeepSeek 多语言 Prompt、AI 安全存储与本地响应缓存
- 带语言标记代码块校验、括号/缩进检查、强制快照、Diff 确认和原子应用


## 软件更新与国内网络

- 设置中打开“软件更新”可手动检查新版本，启动后也会自动检查一次。
- 更新清单优先从 GitHub Pages 获取：<https://wjywjy074017.github.io/craftc-pro-handdrawn/updates/latest.json>
- 下载安装包时会自动在多个国内 GitHub 镜像间切换，并在安装前校验 SHA-256。
- 更新说明与下载页：<https://wjywjy074017.github.io/craftc-pro-handdrawn/>
- 源码仓库：<https://github.com/wjywjy074017/craftc-pro-handdrawn>

## 开发

```powershell
pnpm install
pnpm dev
```

## 构建

```powershell
pnpm build
pnpm package
```

`pnpm package` 会默认使用国内 Electron 镜像并生成 NSIS 安装包。

打包速度：内置运行时约 1.1GB，原先 7za 使用 `-mx=9` 单线程压缩非常耗时。`package-windows.ps1` 的 `-CompressionLevel` 参数默认为 `3`（速度约为 `9` 的 3 倍，体积约 +4%～8%）；需要最小发布包时传 `-CompressionLevel 9`（`pnpm package:max`）；只重新打包不改代码时可加 `-SkipBuild`（`pnpm package:quick`）；`-CompressionLevel 0` 使用不压缩模式（`pnpm package:store`），会同时关闭差分更新信息，速度最快但安装包接近 `win-unpacked` 大小，仅建议本地测试。
Windows 免安装目录位于 `release/win-unpacked`。

Windows ARM64 安装包可通过以下命令生成：

```powershell
pnpm package:arm64
```

ARM64 包使用原生 ARM64 Electron、node-pty 和 ConPTY；当前内置编译器、
Python 与 JDK 仍使用 Windows ARM64 的 x64 模拟层。原生 ARM64 工具链
仍属于后续升级项。

如需签名，先创建仅当前用户信任的本地开发证书，再执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/create-dev-cert.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sign-release.ps1 -RequireTrustedPublisher
```

本地自签名只适合本机测试；对外分发仍需购买 CA 代码签名证书。

## 本地覆盖升级

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-upgrade.ps1
```

升级脚本会关闭旧进程、将最新安装包覆盖到
`D:\新建文件夹 C\CraftC Pro`，并刷新桌面 `CraftC Pro` 快捷方式。

## 运行时

运行时位于 `runtime/`，安装包构建时复制到应用资源目录：

- `runtime/mingw64/w64devkit`
- `runtime/jdk`
- `runtime/python`（含 turtle、tkinter、Tcl/Tk 运行时文件）

应用会优先使用这些内置运行时；用户也可以在设置中指定其他路径。
