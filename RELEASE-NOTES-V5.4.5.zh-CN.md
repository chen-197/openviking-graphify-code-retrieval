# v5.4.5 发布说明（修复版本）

## 升级概览

`v5.4.5` 为 **跨平台安装、卸载、整机部署与服务启动 BUG 修复及文档升级版本**。核心检索引擎（[ov.ts](openviking-graphify-code-retrieval/scripts/ov.ts)、[lazy-tool-runtime.ts](openviking-graphify-code-retrieval/scripts/lazy-tool-runtime.ts)）与 [SKILL.md](openviking-graphify-code-retrieval/SKILL.md) 正文（`5,035` 字符）与已全量验证通过的 `v5.4.4` 完全一致（0 新增模型消耗，完整继承 `v5.4.4` 的 60 场全量对照盲评结果），重点解决 Windows 与 Linux 下安装、卸载、启动边界 BUG，并新增中英文双语 README 全景文档：

### 一、Windows / Linux 安装、卸载与启动 BUG 修复（7 项）

1. **移除 Windows 通用启动器硬编码历史路径**（[runtime/opencode-openviking.ps1](runtime/opencode-openviking.ps1)）：
   - 移除对本机实验目录和专用脚本的硬编码引用；改为先调同目录 `openviking-ready.ps1`，再注入 `OPENVIKING_CLI` / `ovcli.conf`、剥离 `OPENVIKING_ARK_API_KEY` 后调用本机 `opencode.exe`，与 Linux 版 [runtime/opencode-openviking](runtime/opencode-openviking) 行为完全一致。
2. **修复 Windows PowerShell 5.1 `NativeCommandError` 冷启动与告警误中断**：
   - 在 [runtime/openviking-ready.ps1](runtime/openviking-ready.ps1)、[deploy-windows.ps1](deploy-windows.ps1)、[verify-windows-deployment.ps1](verify-windows-deployment.ps1) 与 [runtime/openviking-code-runtime.ps1](runtime/openviking-code-runtime.ps1) 中，对外部可执行文件（`ov.exe`、`pip`、`npm`、`opencode.exe`、`openviking-server.exe`、`wsl.exe`）的探测与调用统一临时切换 `$ErrorActionPreference = "Continue"` 并严格依据 `$LASTEXITCODE` 判错，避免服务未启动或工具向 `stderr` 输出常规提示时在 PowerShell 5.1 下直接抛出终止异常。
3. **修复 Windows 卸载虚拟环境文件锁与残留进程**（[uninstall-windows.ps1](uninstall-windows.ps1)）：
   - `-RemoveRuntime` 停止 `openviking.pid` 对应进程后新增 `Wait-Process -Timeout 10` 等待句柄释放，并额外扫描并停止所有源自 `$HOME\.local\share\openviking-venv\` 的 `openviking-server.exe` 进程后再删除虚拟环境；同时为 `$packageRoot` 补充 `$PSScriptRoot` 回退。
4. **修复先删 SKILL 目录后共享工具无法清理的漏洞**：
   - [uninstall-opencode-tools.ps1](openviking-graphify-code-retrieval/scripts/uninstall-opencode-tools.ps1) 与 [uninstall-opencode-tools.sh](openviking-graphify-code-retrieval/scripts/uninstall-opencode-tools.sh) 将卸载脚本自带源目录同步加入哈希归属比对候选列表；即使用户提前手动删除了已安装的 `skills/openviking-graphify-code-retrieval/` 目录，未改动的 8 个共享工具与插件文件仍能被正确识别并移除，用户自主修改过的文件仍保持 `PRESERVED_MODIFIED_OR_SHARED` 不误删。
5. **完善 Linux 部署前置校验与版本覆盖支持**（[deploy-linux.sh](deploy-linux.sh)）：
   - 在下载依赖前提前检查 `$HOME` 是否包含空格以及 `systemctl --user show-environment` 是否可用（未启用 systemd 的 WSL2 环境将提前给出明确指引）；支持通过 `OPENCODE_SHA512` 环境变量配合 `OPENCODE_VERSION` 覆盖升级；修正未配置 `ov.conf` 时的末尾状态提示文案。
6. **修复同 1 秒内连续重装导致的备份目录撞名**（[install-opencode-tools.ps1](openviking-graphify-code-retrieval/scripts/install-opencode-tools.ps1)、[install-opencode-tools.sh](openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh)、[deploy-windows.ps1](deploy-windows.ps1)、[deploy-linux.sh](deploy-linux.sh)）：
   - 在生成 `skill-backups/<name>-<timestamp>` 备份目录时增加重名序号递增后缀（`-1`, `-2`, ...），确保高频自动化安装不冲突。

7. **部署依赖锁定（主分支更新，2026-12-12）**。整机部署保存与 OpenCode 版本匹配的 `@opencode-ai/plugin`，生成并检查 `package-lock.json`。部署自检也会核对锁文件中的依赖条目，并按实际 OpenCode 配置目录识别工具配置。[Linux 部署](deploy-linux.sh) · [Windows 部署](deploy-windows.ps1)

### 二、文档与可视化升级

- 全面升级 [README.md](README.md) 并新增简体中文版 [README_zh_CN.md](README_zh_CN.md)，同时将原独立白皮书 `TECHNICAL-WHITEPAPER.zh-CN.md` 的全部技术章节整合进双语 README 并移除独立白皮书文件：
  - 加入方案选型对比与 `INFERRED` 边解读、`lazy` 懒加载机制详解、跨模块与锁边界核验契约、`AC-02` 多语言隔离图与 16 项白话术语速查表；
  - 加入与网页版白皮书同步的 **A/B 实测数据可视化图表、46 项盲评评分细则与全 27 项工具汇总表**；
  - 新增 **运行架构图**、**SKILL 构成说明**（`29` 个 SKILL 文件 / `46` 个发行归档文件）以及 **「目前问题与未来展望」**（如实列出极小仓库固定开销、动态派发与热覆盖上限等客观边界与演进方向）；README 中不再堆砌 ChangeLog（版本变更详情统一收口于本发布说明）。
- 发行包包含 46 个文件和 MIT 许可证。可用 GitHub Release 随附的 `SHA256SUMS` 校验 ZIP。

---

## 实测验证结果（2026-12-11 · 0 新模型 Token）

1. **脚本语法、换行与沙箱回归测试**：
   - Windows PowerShell AST 语法解析：**`8 / 8 PASS`**（`deploy-windows.ps1`、`verify-windows-deployment.ps1`、`uninstall-windows.ps1`、`runtime/openviking-ready.ps1`、`runtime/opencode-openviking.ps1`、`runtime/openviking-code-runtime.ps1`、`install-opencode-tools.ps1`、`uninstall-opencode-tools.ps1`）；
   - Linux Shell 换行与语法检查：**`10 / 10` 纯 LF 零 CRLF**，Git Bash `bash -n` **`10 / 10 PASS`**；
   - Windows 独立临时目录安装/备份/卸载实测：**全部通过**（含同秒多次重装生成多份独立备份、先删 SKILL 后清理全 8 项工具、改动 `tools/ov.ts` 保留防误删、`-WhatIf` 预览及 `-PurgeData` 双确认拦截）；
   - Windows 服务启动器实测：`& "$HOME\.local\bin\openviking-ready.ps1"` 在 PowerShell 5.1 下成功拉起本地服务并输出 **`OPENVIKING_READY`**。
2. **全量离线 & 真仓单元测试（`test-v544-release.mjs`）**：**`49 / 49 PASS`**（`PASS 6` 已更新校验 `5.4.5` 与 `5,035` 字符模板）。
3. **全局同步、真机部署自检与发行校验**：
   - `install-opencode-tools.ps1 -ToolProfile lazy` 同步成功，全局 `SKILL.md` SHA-256 校验一致；
   - `verify-windows-deployment.ps1` 实机输出 `openviking_health=pass` → `opencode_config=pass` → `skill_load=pass` → `tool_profile=lazy` → `opencode_ov_call=pass` → **`DEPLOYMENT_VERIFIED`**；
   - 发行包通过文件清单、凭据扫描和归档完整性检查。
4. **核心检索基准结果（继承自 `v5.4.4` · 未改动核心检索引擎）**：
   - 五仓 10 题 × 3 轮全量三组对照盲评（`deepseek-v4.1-flash-1017` · `-ToolProfile lazy` · 60 场新跑 + 30 场原生）：按需加载 **`43.33 / 46`（`-49.6%` Tokens，`Local-5` 5 题全部领先原生、源码锚点 `97.78%`）** 与预加载 **`42.67 / 46`（`36.06s -8.7%`、`-53.5%` Tokens、`Arch-5 24.33`）** 均高于原生基线（`42.00`），三轮分差 `0.5`，**`0 / 60` `ov_call` 报错**。
