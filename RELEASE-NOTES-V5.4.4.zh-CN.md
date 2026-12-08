# v5.4.4 发布说明

## 升级概览

`v5.4.4` 聚焦架构零 I/O 深度线索、长委托函数头尾共览与脏工作区实时热覆盖三大能力，在保持 `SKILL.md` 正文 `5,035` 字符不变与零仓库硬编码的前提下，实现全量 10 题 `ondemand` 与 `preload` 两种模式盲评均分 **双双超越 Native** 且 **`0 / 60` `ov_call` 报错**（[ov.ts](openviking-graphify-code-retrieval/scripts/ov.ts)、[lazy-tool-runtime.ts](openviking-graphify-code-retrieval/scripts/lazy-tool-runtime.ts)、[SKILL.md](openviking-graphify-code-retrieval/SKILL.md)）：

1. **P0 · `ov_architecture_context` 零 I/O 长文件核心方法大纲（`buildArchitectureFileOutlines`）**：
   - 复用了内存 `graph.json`，为已交付长源码窗（跨度 `> 120` 行的单文件，如 `rich/console.py`、`rich/table.py`、`rich/live.py`、`rich/progress.py`）生成最多 `5` 个核心方法/函数行号大纲（`answer_packet.file_method_outlines`），帮助模型零额外磁盘 I/O 直接定位关键入口并消除漏读。
   - **双分支与压缩窗范围兼容**：同时在 `ov_architecture_context` 主分支与早退组件分支挂载 `file_method_outlines`，并支持紧凑窗口结构 `returned_range: { start, end }`，触发率由 `1/6` 提升至 `6/6`。
   - **数据容器类降权与核心方法保送**：通过 `OUTLINE_DATA_CONTAINER_SUFFIX`（`Options|Dimensions|Capture|State|Config` 等）及 `outDeg < 2` 抑制策略，避免纯数据容器类挤占前 5 名槽位，最多保留 1 个行为类槽位并优先保送至少 4 个高出度核心方法/函数（如 `rich/console.py` 的 `Console@581`、`Console.print@1652`、`Console._collect_renderables@1500`、`Console.log@1947`、`Console.render_lines@1345`）。
2. **P1a · 长委托函数头尾双窗共览（`computeDelegateHeadTailPlan`）与 `ov_verify` `220` 行上限**：
   - 在 `ov_retrieve_symbol_context` 穿透同级薄封装函数且目标委托超过 `100` 行时，替代原有单段前 80 行截断，自动切分为 **65 行头部 + 35 行尾部** 双窗并标注精确中间未读区 `unread_range`（例如 `jiuwenswarm/symphony/build.py:SymphonyGraphBuilder.build` 交付头部 `259-323`、尾部 `500-534`，明确提示中间未读区间 `324-499` 共 `176` 行）。
   - 将 `ov_verify` 单项读取上限由 `160` 行提升至 `220` 行（保留单次调用 `400` 行总上限），并同步更新 `lazy-tool-runtime.ts` 工具描述（`caps at 220 lines/item`）。
3. **P1b · 脏工作区部分热覆盖机制（`partial_overlay`）**：
   - 新增导出 `graphPreflight`、`isGraphUsableForNavigation` 与 `getStaleOverlayFileSet`：当 `.graphify_root` 匹配、无不安全路径、且本地脏源码文件为 `1..10` 个且陈旧比例 `<= 25%` 时启用 `partial_overlay`。
   - `ov_graph_repository(inspect)` 对严格一致检查仍如实返回 `GRAPH_STALE` 与 `eligible_changed_paths`；而检索主链路复用未改动文件的稳定图谱关系，对脏文件强制改走磁盘实时读取 `readWorktreeSource`（标记 `worktree_overlay: "live-disk-dirty-file"` 并从 `file_method_outlines` 剔除脏文件行号），同时在 `directive` 与 `graph_status` 中明确披露 `partial_overlay`。

---

## 实测验证结果（2026-12-08）

1. **全量离线 & 真仓单元测试（`test-v544-release.mjs`）**：**`49 / 49 PASS`**
   - 完整继承 `v5.4.3` 全 `42` 项单测，并新增 `PASS 43–49` 覆盖 P0 `buildArchitectureFileOutlines` 主分支与早退组件分支、`returned_range` 区间识别、DTO 数据容器类降权（`Console` / `Table` / `Live` / `Progress` 核心方法优先）、P1a `computeDelegateHeadTailPlan` 65+35 头尾双段、P1a `ov_verify` `220` 行上限以及 P1b `partial_overlay` 脏工作区实时磁盘覆盖。
2. **两阶段定向实机回归（共 `18` 场：`12` 场 P0+P1 + `6` 场 `rich` 早退补齐）**：
   - 12 场 `rich-architecture` + `jiuwenswarm-local`：`0 / 12` `ov_errors`；`jiuwenswarm-local preload` 盲评由 `3.50` 升至 **`4.00`（打平 Native）**，真实源码锚点 **`24/36 → 30/36`**。
   - 6 场 `rich-architecture` 早退补齐重跑：`6/6` 成功触发 `file_method_outlines`，`0/6` 报错，`ondemand` 耗时 **`37.73s (-37.6%)`** / Tokens **`-66.8%`**，`preload` 耗时 **`34.91s (-42.2%)`** / Tokens **`-74.6%`**、盲评 `4.50`。
3. **五仓 10 题 × 3 轮全量三组对照盲评（`deepseek-v4.1-flash-1017` · `-ToolProfile lazy` · `60` 场新跑 + `30` 场 `Native` 同池 `90` 份答案）**：

| 评测范围（3 轮均值） | 对照组 | 盲评均值 (高低分差) | 平均 Input Tokens (vs Native) | 平均工具调用 | 平均 Wall Time (vs Native) | 真实源码锚点 | `ov_call` 报错 |
|---|---|---:|---:|---:|---:|---:|---:|
| **全量 10 题**（满分 46） | `Native（无 SKILL）` | `42.00` (`91.30%`, `分差 4.0`) | `505,138` | `28.00` | `39.51s` | `487/531` (`91.71%`) | — |
| | **`v5.4.4 ondemand`** | **`43.33`** (`94.20%`, **`+1.33 > Native`**, **`分差 0.5`**) | **`254,698` (`-49.6%`)** | `16.93` (`-39.5%`) | **`39.39s` (`-0.3%`)** | `476/531` (`89.64%`) | **`0 / 30`** |
| | **`v5.4.4 preload`** | **`42.67`** (`92.75%`, **`+0.67 > Native`**, **`分差 0.5`**) | **`234,861` (`-53.5%`)** | `17.70` (`-36.8%`) | **`36.06s` (`-8.7%`)** | `480/531` (`90.40%`) | **`0 / 30`** |
| **架构 5 题**（满分 25） | `Native（无 SKILL）` | `24.00` (`96.00%`, `分差 0.0`) | `908,496` | `46.00` | `56.99s` | `237/261` (`90.80%`) | — |
| | **`v5.4.4 ondemand`** | `23.83` (`95.33%`, `分差 0.5`) | **`427,583` (`-52.9%`)** | `27.00` | **`51.61s` (`-9.4%`)** | `212/261` (`81.23%`) | **`0 / 15`** |
| | **`v5.4.4 preload`** | **`24.33`** (`97.33%`, **`+0.33 > Native`**, `分差 0.5`) | **`395,344` (`-56.5%`)** | `29.00` | **`49.81s` (`-12.6%`)** | `216/261` (`82.76%`) | **`0 / 15`** |
| **局部 5 题**（满分 21） | `Native（无 SKILL）` | `18.00` (`85.71%`, `分差 4.0`) | `101,780` | `10.00` | **`22.04s`** | `250/270` (`92.59%`) | — |
| | **`v5.4.4 ondemand`** | **`19.50`** (`92.86%`, **`+1.50 > Native`**, `分差 1.0`, **5 题全超 Native**) | **`81,813` (`-19.6%`)** | `6.87` | `27.17s` | **`264/270` (`97.78% > Native`)** | **`0 / 15`** |
| | **`v5.4.4 preload`** | **`18.33`** (`87.30%`, **`+0.33 > Native`**, `分差 1.0`) | **`74,377` (`-26.9%`)** | **`6.40`** | `22.32s` (`+1.3%`) | **`264/270` (`97.78% > Native`)** | **`0 / 15`** |

   - **核心亮点**：
     - **全量平均事实得分与波动**：`ondemand`（`43.33`）与 `preload`（`42.67`）在 `All-10` 盲评均值上首次**双双超越 Native（`42.00`）**，且 3 轮高低分差双双从 Native 的 `4.0` 收敛至 **`0.5`**，**`0 / 60` `ov_call` 报错**、`0` `arg_errors`、`Arch-5` **`0` 辅助噪声窗**（`ondemand` 交付 `56` 次 / `preload` 交付 `61` 次 `file_method_outlines`）。
     - **架构题 3 仓三轮全满分**：`rich-architecture preload` **`5.00 [5, 5, 5]`**（`44.01s -27.2%`，`-66.3%` Tokens）、`agent-insight-architecture ondemand` **`5.00 [5, 5, 5]`**（`42.93s -34.9%`，`-86.0%` Tokens）、`jiuwenswarm-architecture preload` **`5.00 [5, 5, 5]`**（`75.08s`，`-50.5%` Tokens）；`Lumen-architecture` 两组均 `4.67 > Native 4.33`。
     - **局部题高锚点反超**：`ondemand` 在全部 5 道局部题上均优于 Native（`19.50 > 18.00`），`jiuwenswarm-local ondemand` **`4.67 [4.5, 5, 4.5] > Native 4.50`**（Tokens `-43.5%`、`31/36` 锚点），`Lumen-local ondemand` `2.83`（`30/30` vs Native `18/30`），`spdlog-local` 两组 `4.67 > Native 4.17`（`84/84`），`agent-insight-local ondemand` `4.50 > Native 4.33`。`Local-5` 两组真实源码锚点均达 **`264/270 (97.78% > Native 92.59%)`** 且 `0 / 30` 全工具报错。
4. **全局部署与发行校验**：
   - `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "openviking-graphify-code-retrieval/scripts/install-opencode-tools.ps1" -ToolProfile lazy` 同步至全局 OpenCode 环境，SHA-256 校验一致；
   - `verify-windows-deployment.ps1` 实机输出 `tool_profile=lazy` → `opencode_ov_call=pass` → `DEPLOYMENT_VERIFIED`；
   - `validate-release.py` 通过 `48` 个归档文件校验、零凭据扫描与部署契约检查，0 错误。
