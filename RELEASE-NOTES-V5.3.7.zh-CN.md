# v5.3.7 发布说明

## 升级概览

`v5.3.7` 在保持定稿 `SKILL.md` 甜点区正文（`5,044` 字符，保留全部 4 个内联 JSON 模板）零改动的前提下，集中合入两批经实证的高性价比工程提效升级与文档补充：

1. **纯工程零 Token 提速链路（[ov-read-transport.ts](openviking-graphify-code-retrieval/scripts/ov-read-transport.ts) & [ov.ts](openviking-graphify-code-retrieval/scripts/ov.ts)）**：
   - **补齐 `ls` HTTP 直连**：`mapReadCommand()` 将标准 `ov ls <viking://...> -o json` 映射至 `GET /api/v1/fs/ls?uri=...&node_limit=256`，实测复合检索全程 **`ov_cli_spawns = 0`**，消除 `ov_begin`/`ov_map` 拉起子进程的冷启延迟（HTTP `4.7–43.8 ms` vs CLI `134.0 ms`）。
   - **升级 `graph.json` 内存缓存为 `(mtimeMs, size)` + 并发去重（`graphInFlight`）**：同一文件同尺寸/同修改时间并发加载只解析 1 次，且 `graphCommitMetadata()` 直接复用已缓存 commit 元数据。实测 `jiuwenswarm`（`58,439` 节点）图谱冷解析 **`935.65 ms`** → 热命中 **`0.264 ms`**（~**3,544×**），`Lumen`（`3,661` 节点）`102.59 ms → 0.311 ms`。
   - **`ov_call` 内部无依赖阶段并行化**：`graphPreflight()` 并行获取 commit 元数据与 `git status --porcelain`；`ov_architecture_context` 预启动 `buildRepositoryLayout()` 与 `begin.execute()` 重叠执行，并通过 `Promise.all` 并行等待布局扫描、`graphPreflight()`、`resolveGraphPath()` 及多阶段选种（`mandatory_stages`）。

2. **大仓首跳 `ov_architecture_context` 自适应信息密度扩容（[ov.ts](openviking-graphify-code-retrieval/scripts/ov.ts)）**：
   - 当图谱覆盖源码文件数 `graph.sourceFiles.size >= 400` 且未显式指定预算/锚点数时，自动将 `max_anchors` 由 `6` 提升至 `8`，输出上限由 `8` 窗 × `40` 行 / `12,000` 字符自适应扩展为 **`12` 窗 × `28` 行 / `18,000` 字符**，并在 `PARTIAL_FINAL` directive 中提示并发补读剩余缺口；小仓（`< 400` 文件）保持原 `8 / 40 / 12,000` 轻量配置不变。
   - 在 **1,593 文件超大型仓库 `jiuwenswarm-architecture` A/B 实测**中，直接使：
     - **耗时由 `106.3s` 降至 `60.3s`（`-43.3%`，`-46.0s`）**，显著快于无 SKILL 基线均值（`80.5s`）；
     - **LLM 请求轮次由 `32` 降至 `16`（`-50.0%`）**，工具总调用由 `61` 降至 `31`（`-49.2%`）；
     - **Input Tokens 由 `1,991.6k` 降至 `540.8k`（`-72.8%`，单次省下 145 万 Tokens）**；
     - 回答完整覆盖全部 `5/5` 项 Oracle 架构要点与事实/推断区分（`0` 工具报错）。

3. **可选 `opencode.jsonc` `instructions` 预加载指南（[README.md](README.md) & [TECHNICAL-WHITEPAPER.zh-CN.md](TECHNICAL-WHITEPAPER.zh-CN.md)）**：
   - 为高频分析大仓/整体架构的用户补充可选 `"instructions": ["~/.config/opencode/skills/openviking-graphify-code-retrieval/SKILL.md"]` 配置示例及实测权衡（12 次隔离实测含 Windows `~/` 原样路径端到端验证通过：`skill_body_in_req1=true`、`skill_calls=0`、`Lumen-architecture` 耗时 `-40.6%` / Tokens `-55.6%`；同时明确提示强触发或显式点名时仍可能回退调一次 `skill()`，且**勿**叠加 `permission.skill.<name>: "deny"`）。

---

## 实测验证结果（2026-12-07）

1. **五仓 10 题 × 3 轮同池盲评（`deepseek-v4.1-flash-1017`、`-ToolProfile lazy`、`60` 次新运行 + `30` 次 Native 基线进入同一 `90` 份 `C1..C9` 盲评池）**：

| 评测范围（3 轮均值） | 对照组 | 盲评事实总分（均值 / 极差） | 平均 Input Tokens（vs Native） | 平均工具调用 (`skill`/`ov`) | 平均耗时 | `ov_call` 报错 |
|---|---|---:|---:|---:|---:|---:|
| **全量 10 题**（满分 46） | `Native（无 SKILL）` | `42.00` (`91.30%`，`range 3.0`) | `505,138` (`5,051,382`) | `28.00` (`0`/`0`) | **`39.51s`** | — |
| | **`v5.3.7 ondemand`** | `41.67` (`90.58%`，**`range 1.5`**) | **`440,396` (`-12.8%`)** | **`23.10` (`-17.5%`, `1.00`/`1.03`)** | `44.70s` | **`1 / 30`** |
| | **`v5.3.7 preload`** | **`42.83` (`93.12%`，`+0.83`)** | `522,985` (`+3.5%`) | `24.80` (`-11.4%`, `0.20`/`1.70`) | `45.17s` | `8 / 30` |
| **架构 5 题**（满分 25） | `Native（无 SKILL）` | **`23.33`** (`93.33%`) | `908,496` | `46.00` | **`56.99s`** | — |
| | **`v5.3.7 ondemand`** | `22.67` (`90.67%`) | **`730,488` (`-19.6%`)** | **`35.60` (`-22.6%`)** | `59.96s` | `1 / 15` |
| | **`v5.3.7 preload`** | `23.17` (`92.67%`) | `893,557` (`-1.6%`) | `40.60` (`-11.7%`) | `61.45s` | `6 / 15` |
| **局部 5 题**（满分 21） | `Native（无 SKILL）` | `18.67` (`88.89%`，`min 17.0`) | **`101,780`** | `10.00` | **`22.04s`** | — |
| | **`v5.3.7 ondemand`** | `19.00` (`90.48%`，**`range 1.0`**) | `150,304` | `10.60` | `29.44s` | **`0 / 15`** |
| | **`v5.3.7 preload`** | **`19.67` (`93.65%`，`+4.76 pp`)** | `152,413` | **`9.00` (`-10.0%`)** | `28.88s` | `2 / 15` |

   - **选型建议与如实边界**：全部 `60` 次新运行实现 `60/60` 完整退出、`0` 上游失败、`arch_aux_windows = 0`。追求**最高准确率**推荐 `preload`（`30/30` 首请求注入 SKILL、`24/30` 零 `skill()` 往返，全量 `93.12%`、`Local-5` `93.65%` 反超原生、`rich-local` 与 `jiuwenswarm-local` 3 轮全满分）；追求**极差最稳与架构省流**推荐 `ondemand`（极差仅 `1.5`、`Arch-5` 省 `19.6%` Token、`ov_call` 仅 `1/30` 报错）。平均耗时仍慢于原生约 `5s`，主要受 `deepseek-v4.1-flash-1017` 在超大仓长尾轮次、简单局部题固定流程开销与 Windows 下 OpenCode 并发 `ripgrep` 报错（`ondemand 41` / `preload 46` 次 `ripgrep execution failed`）拖累。

2. **离线单元测试（`test-v537-release.mjs`，0 模型消耗）**：**`15 / 15 PASS`**（完整保留 `v5.3.5` / `v5.3.6` 全部 11 项功能/防错/命名空间隔离单测 + 新增 `ls` HTTP 映射、`loadGraph` `(mtimeMs, size)` 与并发去重、并行化 `ov_architecture_context` 及 `>= 400` 文件 `18,000` 字符大仓自适应密度阈值测试）。
3. **全局 OpenCode 同步（`-ToolProfile lazy`）与基线验证**：实机安装校验一致（`GLOBAL_V537_VERIFY=OK`）；继承 `v5.3.6` 实机 `Lumen` 命名空间跳转（`LIVE_LUMEN_SMOKE=PASS`）、AC-01（`24/24`，0 幻觉）与 `19/19` 多语言语法预检保持不变。
