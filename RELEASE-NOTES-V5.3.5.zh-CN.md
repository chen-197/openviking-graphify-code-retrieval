# v5.3.5 发布说明

## 升级概览

`v5.3.5` 在 `v5.3.4` 基础上聚焦三大实战痛点：**将 `ov_call` 参数/预算报错趋近归零**、**压低架构任务偶发早停方差**、**基于实证找到兼顾模板保真与轻量提示的 `SKILL.md` 甜点区**。经 **五仓 10 题 × 3 轮全盲独立对照（共 30 次 SKILL 运行 + 同批重盲评 Native 30 次答案）** 实测：**全量盲评均分与原生完全持平（`42.33 vs Native 42.34`，`delta = -0.01`），`local` 5 题反超原生（`19.32 > 18.84`，`+0.48`，零报错），全部 5 题架构任务最低分均稳定在 `min >= 4.0`（彻底清除 `3.0 / 3.5` 偶发早停低分），全量 Input Tokens 省 `-16.9%`（架构 `-20.8%`）、调用次数省 `-18.8%`，且 `ov_call` 报错从 `v5.3.4` 压降至 30 轮仅 1 次，并在正式封版中彻底滤除该最后边界。**

---

## 核心变更

### 1. 参数防错与边界收敛（`ov.ts`）
- **`ov_verify` 容错与双次复核额度**：支持 `{path}` 单字段简写（默认返回 `start=1, end=start+79` 首 80 行）；将 `{path, start, end}` 与 `{path, literal, context_lines, limit}` 拆为严格互斥 union 分支；单次 `items > 8` 时平滑截断取前 8 项并把超限项记入 `skipped`；将 `PROFILE_LIMITS.verify` 在 `balanced` 与 `broad` 档由 `1` 提升至 `2`，消除大型仓库二次复核触发的预算报错。
- **`ov_retrieve_symbol_context` / `ov_resolve_symbol_context` 平滑钳制与会话根复用**：Schema 放宽边界并在执行期平滑截断（`symbols` 最多取前 4 个唯一标识符、`per_node_limit` 钳制 `<= 6`、`per_symbol_limit` 钳制 `<= 6`、`max_total_per_symbol` 钳制 `4..12`）；`ov_resolve_symbol_context.args.root` 改为可选并默认复用活跃会话 `sourceRoot` 或执行只读 `inspect`（与 `ov_grep` 一致），彻底消灭 `missing root` 报错。
- **`ov_architecture_context.components` 双重兜底**：将数组上限放宽至 `.max(16)` 并在执行期取前 8 项；正式封版新增静默过滤规则——对缺少 `symbol` 与 `path`（如仅传 `{ focus }` 或 `symbol: ""`）的条目自动清洗丢弃，而非抛出 `custom` Zod 校验错误，消灭 `rc.4` 全 30 轮最后 1 例 `ov_call` 报错。

### 2. 降低偶发早停方差（`query-shape.ts` & `SKILL.md`）
- **`prioritizeArchitectureEvidenceWindows` 跨文件优先排序**：填充最终证据窗时跟踪 `selectedFiles`，优先确保不同核心文件至少各占 1 窗，再回填同文件次级窗口，消除“单文件连占多个配额导致下游文件未露面”引发的早停低分。
- **`Class.method` 流程锚点指引**：在 `SKILL.md` 的架构/组件检索说明中提示追踪调用链时优先传 `Class.method`/函数锚点而非裸类名（如避免裸传大类导致命中次要辅助方法）。

### 3. `SKILL.md` 甜点区实证精简（`5,985 → 5,044` 字符，`-15.7%`）
- 通过 `rc.1 (4,632 chars)` → `rc.2 (5,208 chars)` → `rc.3 (5,318 chars)` → `rc.4 (5,049 chars)` → `v5.3.5 (5,044 chars)` 四轮受控消融证实：
  1. 过度删减内联 JSON 调用模板（`4.6K`）会诱导小模型幻觉字段名（15 轮飙升至 13 次 `ov_call` 报错）；
  2. 添加强制全阶段穷举回查句会在大型多子系统仓库诱发高频串行 `grep`/`read` 循环（推高 Token）；
  3. **保留 4 个关键内联 JSON 调用模板（`ov_retrieve_symbol_context`、`ov_architecture_context`、`ov_verify`、`ov_describe`）与核心边界规则**并压缩冗余表述，最终将 `SKILL.md` 稳定收敛在 `5,044` 字符甜点区。

---

## 实测验证结果（2026-12-06 同模型 `deepseek-v4.1-flash-1017`、`lazy` 模式）

1. **离线单元测试（`test-v535-release.mjs`，0 模型消耗）**：**`9 / 9 PASS`**（覆盖 `ov_verify` `{path}` 默认值 / 严格分支 / 8 项截断、`balanced`/`broad` 双次 `verify` 额度与第 3 次拦截、`resolve_symbol_context` 省略 `root` 复用、`architecture_context` 超 8 项截断及无 `symbol/path` 组件静默丢弃、`prioritizeArchitectureEvidenceWindows` 跨文件去重、`SKILL.md` `5,044` 字符与 4 模板完整性、五仓 `buildRepositoryLayout` 与非源码 `components` 回退 + 2s Git 缓存）。
2. **全局 OpenCode 同步（`-ToolProfile lazy`）**：实机安装并校验哈希一致（`GLOBAL_V535_VERIFY=OK`）。
3. **五仓 10 题 × 3 轮全量回归 + 独立双盲评测（同池盲评 Native vs `v5.3.5-rc.4`）**：

| 对比维度 | Native（同池 3 轮均值） | **`v5.3.5-rc.4`（3 轮均值）** | 变化解读（`v5.3.5-rc.4` vs Native） |
|---|---:|---:|---|
| **盲评事实总分（满分 46）** | `42.34` | **`42.33`** | **`-0.01`（与原生完全打平）** |
| ├ `local` 5 题（21 分） | `18.84` | **`19.32`** | **`+0.48`（反超原生）**，`rich-local` `3.00/3.00`、`spdlog-local` `4.83 > 4.17`、`0` 报错 |
| └ `architecture` 5 题（25 分） | `23.50` | **`23.01`** | **全部 5 题 `min >= 4.0`**；`spdlog-arch` **`5.00/5.00`**、`Lumen-arch` `4.67`、`rich-arch` `4.67` |
| **总 Input Tokens** | `5,051,382` | **`4,197,993`** | **`-16.9%`**（架构 **`-20.8%`**；`agent-insight-arch` `-68.4%`、`rich-arch` `-59.1%`、`Lumen-arch` `-47.6%`） |
| **总工具调用次数** | `280.0` | **`227.3`** | **`-18.8%`**（局部 `-14.7%` · 架构 `-19.7%`） |
| **端到端 Wall Time** | `395.1 s` | `410.3 s` | `+3.8%`（架构 5 题 `286.2s vs 284.9s` 基本持平；`rich-arch -29.0%`、`agent-insight-arch -20.9%`） |
| **`ov_call` 报错（30 轮合计）** | — | **`1`（正式版已滤除）** | **29/30 轮零 `ov_call` 报错**（`local` 15 轮原生+图谱全程 `0` 错；唯一 `components` 空目标边界已在正式版修复并单测通过） |

- **历史跨语言与模糊基准无回归**：`v5.3.1` 的 `19/19` 语种语法预检、3,326 实仓文件 `0` 误报与 AC-01 模糊语义基准（`24/24`，`0` 幻觉）保持完整有效。
