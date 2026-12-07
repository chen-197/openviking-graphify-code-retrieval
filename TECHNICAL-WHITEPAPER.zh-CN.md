# OpenViking × Graphify 知识图谱驱动代码检索 SKILL 技术白皮书

> **版本**：`v5.3.7 universal` · **正式 ID**：`openviking-graphify-code-retrieval` · **支持平台**：Windows / Linux
> **数据口径**：`v5.3.7` 保持 `SKILL.md` `5,044` 字符甜点区正文不变，合入 `ls` HTTP 直连、`(mtimeMs, size)` + 并发去重图谱缓存、`ov_call` 内部阶段并行化及大仓（`>= 400` 文件）首跳密度扩容，已完成 **`v5.3.7` 全量五仓 10 题 × 3 轮三臂同池盲评**（共 60 次新 SKILL 运行：`30` 次 `ondemand` + `30` 次 `preload`，与 30 次 `Native` 基线进入同一 `C1..C9` 90 份盲评池），`preload` 盲评均值 **`42.83 / 46 (93.12%)`** 反超 `Native`（`42.00 / 46`），`ondemand` 实现极差仅 `1.5` 与 `Arch-5` Tokens **`-19.6%`**，全部 60 次新运行 `arch_aux_windows = 0`、`upstream_failures = 0`；另有 `15/15` 离线单测与 `v5.3.6` 隔离命名空间验证；早先 `v5.3.5`、`v5.3.0` 与 `v4.59` 微基准单独标明，不混淆口径。

## 核心亮点与实测一览

| 验收维度 | 核心机制 | 实测指标 |
|---|---|---|
| **五仓 10 题 × 3 轮三臂盲评 (`v5.3.7`)** | HTTP 直连 + `(mtimeMs, size)` 缓存 + 内部并行 + 大仓首跳扩容 + `instructions` 可选预加载 | **`preload` 均分 `42.83 / 46 (93.12%) > Native 42.00`**（`Local-5` `19.67 > 18.67`、`30/30` 首请求注入、`24/30` 零 `skill()`）；**`ondemand` 极差 `1.5`**、总 Token **`-12.8%`**（`Arch-5` **`-19.6%`**）、调用 **`-17.5%`**；`60/60` `arch_aux_windows = 0` |
| **AC-01 语义模糊检索** | `ov_retrieve_concept_context` 一步语义发现与概念页缓存 | 双臂召回与精确率 **`24 / 24 (100%, 0 幻觉)`**；总 Token **`-20.0%`**，大仓节省 **`30.3%–72.0%`** |
| **AC-02 跨语言增量隔离** | Python `ast` + 13 族 Tree-sitter + Vue/Svelte SFC + CUDA 平衡预检 | **19/19** 合法/损坏语种全拦；**`0 / 3,326`** 实仓文件误报；0 悬空边 |
| **结构导航与零依赖** | `structural_map.py` Tree-sitter AST 优先 + 无语法包词法自动回退 | 覆盖 30+ 扩展名（含 `.vue/.svelte/.proto/.sql/.tf`），300 窗上限内亚秒响应 |
| **安全授权与精简打包** | `confirm_repository_write` 只读构图契约 + `validate-release.py` 校验 | 普通分析零隐式写盘；通用发行 ZIP 精简至 **48** 文件，自动排除旧版发布说明 |

> **术语速览（给首次阅读的读者）**：
> - **`ov_call` 懒门面（`lazy` 懒加载）**：启动时不把 23 个 `ov_*` 工具的全部参数说明书（JSON Schema）塞进每一轮大模型提示词，只暴露一个统一总开关 `ov_call`；只有模型需要查参数时才调用 `ov_describe` 按需加载，从而显著节省每轮输入 Token。
> - **2 跳入桥 & 薄包装委托**：普通 1 跳调用链经常只停在中间辅助函数（“1 跳断链”）或薄壳转发函数（“壳方法提前收束”）。`v5.3.2` 会自动再往上游追 1 跳到达真正的 API/CLI 入口，或自动把壳函数实际调用的底层实现源码窗一并带上。
> - **AC-01 语义模糊 & AC-02 跨语言增量隔离**：`AC-01` 指“提问里完全不提文件名和函数名，只描述功能行为”的跨仓搜索基准；`AC-02` 指“在增量更新代码图谱前先按语言做语法预检，把写坏的文件隔离出来，防止图谱被残缺节点污染”的机制。
> - **同步 A/B & 源码锚点**：所有对照臂在同一天、同一模型下交替串行跑完同一批固定题目；“源码锚点（177 处）”指回答中必须精确对应到的 `文件路径:行号` 证据位置。

---

## 1. 综述

大型代码库探索的主要成本往往不在阅读具体函数，而在于快速判定哪些文件、声明、被调实现、调用方与测试值得阅读。若 Agent 仅依赖目录遍历与逐轮 `grep/read` 试探，通常会面对三大瓶颈：

1. **线索失焦**：关键字命中散落在测试、脚手架、注释与别名定义之间，难以分辨核心主链与辅助包装层。
2. **轮次与 Token 膨胀**：在千文件级仓库反复盲搜或重复读取同一区域，持续拉高上下文负载与延迟。
3. **跨模块断链与幻觉风险**：只读调用包装函数却未跟读被调 `import` 目标，或缺少完整仓相对路径与行号锚点。

本 SKILL 将代码检索拆分为职责互补的两层，并在二者之间构建确定性的路由、静态解析与证据闸门：

- **Graphify 导航层（可选）**：基于源码 **AST**（抽象语法树，能按语法结构识别函数、类与调用关系，比纯文本关键字搜索更准）离线构建实体、导入、调用、引用与社区拓扑，生成持久化 `graphify-out/graph.json`，提供候选邻接与子系统锚点。
- **OpenViking 证据层**：维护 `viking://` 源码索引，提供向量语义发现、字面量定位与**有界源码窗口**读取（每次只截取与问题相关的几十行代码，而不是把整文件硬塞进上下文，并在需要时经 `ov_verify` 在当前 **worktree**——即你磁盘上正在编辑的工作目录——本地复核）。
- **工具控制层（`ov.ts` 等）**：结合查询形状（query shape，例如提问是否已含文件路径、已知函数名还是纯功能描述）、工作区当前最新提交 **HEAD** 与索引记录是否一致、只读写入边界与会话预算，将图谱/语义线索转化为最小源码读取计划，并在证据闭合或到达发现边界时引导原生精准收口。

---

## 2. 方案选型对比：为何组合 OpenViking 与 Graphify

| 方案 | 适用场景 | 核心优势 | 独立使用时的边界 |
|---|---|---|---|
| **原生 `rg` / `grep` / `read`** | 明确路径、精确行号、已知字面量、小仓单点定位 | 本地零预热、启动快、所见即所得 | 缺少跨模块关系拓扑；大仓模糊语义任务易陷入多轮盲搜 |
| **LSP 语言服务** | 单语言编辑器内跳转定义与类型推导 | 编译器/类型级精确解析 | 异构多语言仓库、未启动服务或全局架构视角受限 |
| **OpenViking** | 跨语言资源索引、行为概念向量搜索与有界窗口读取 | 通过 `ov_retrieve_concept_context` 一步定位陌生术语对应文件 | 不维护持久化调用边与社区聚类图谱 |
| **Graphify（可选）** | 跨文件调用链、子系统社区划分、中心节点排序 | 给出跨文件跳转路径与架构组件候选 | 静态边非编译器证明（尤其 `INFERRED` 边）；损坏源码文件易因错误恢复污染图谱 |
| **本 SKILL 控制与解析层** | 统一懒加载门面、只读授权保护、多语言 AST 候选与状态收敛 | 兼顾大仓省量与事实完整性；按证据范围约束检索，效果见第 6 节 | 不替代单元测试运行与动态反射/运行时派发验证 |

> **如何理解 Graphify 的 `INFERRED` 边？**：静态扫代码时，像多态接口调用、同名方法匹配或动态字符串拼接这类连接并不是编译器严格推导出来的，而是工具按名字与上下文**启发式猜出来**的，Graphify 会将其标为 `INFERRED`。因此图谱连线**只作“往哪找”的线索**，不能直接当成事实结论，必须读到对应源码行后才能写入回答。

---

## 3. 系统架构与工具分发形态

```mermaid
flowchart LR
    Q["用户代码问题"] --> R["SKILL 路由与懒入口 (SKILL.md / ov_call)"]
    R -->|"精确路径或局部追踪"| N["原生 grep / glob / read"]
    R -->|"行为概念 / 架构 / 跨文件关系"| OV["OpenViking 语义与源码窗口"]
    R -->|"可选新鲜图谱快照"| GF["Graphify 图谱与 AC-02 隔离"]
    GF -->|"Tree-Sitter AST / 结构候选"| P["有界源码验证计划"]
    P --> OV
    OV --> V["已验证源码窗口与恢复域 (PARTIAL_FINAL / CONTEXT_READY)"]
    V --> A["完整仓路径与行号支撑的严谨回答"]
```

### 3.1 `lazy` 与 `retrieval` 双工具模式
- **懒加载入口（`lazy` profile，实测推荐：`-ToolProfile lazy` / `OPENVIKING_TOOL_PROFILE=lazy`）**：
  - **它“懒加载”的是什么？** 延迟交付的是**工具参数说明书（Tool JSON Schema）**，而不是延迟加载底层检索代码。在传统 `retrieval` 模式下，OpenCode 启动后会把全部 23 个 `ov_*` 工具的名称、说明与参数 Schema 一次性塞进每一轮对话上下文，哪怕某轮用不到也持续消耗大量输入 Token、还会分散模型路由注意力。
  - **具体如何运行？** 开启 `-ToolProfile lazy` 后，安装器通过 `opencode-lazy-tools.ts` 与 `lazy-tool-runtime.ts` 只向 OpenCode 暴露外层统一门面 **`ov_call`**（并内置按需查参子操作 **`ov_describe`**），23 项底层检索能力全部折叠为 `ov_call({ operation: "ov_xxx", input: { ... } })`。只有当模型不清楚某个操作有哪些参数时，才调用 `ov_describe` 零副作用地拉取该操作的 JSON Schema；若模型直接调用 `ov_call` 传了未声明字段，`.strict()` 校验会直接报错并附带 `INVALID_OPERATION_INPUT` 及完整的 `declared_operation` Schema，让模型一次自愈纠偏。
  - **权限、去重与组合限制**：外层包裹不会绕过权限控制，执行前仍会按具体 `operation`（如 `ov_architecture_context`）请求 OpenCode 单操作权限（`context.ask`）；对 `ov_retrieve_symbol_context` 的输出还会自动执行 `deduplicateVerifiedRelationshipPacket` 去重压缩以进一步省 Token；同时 `lazy` 仅用于纯检索，不支持与 `-EnableAuditTools`、`artifact_mode` 或 `OPENVIKING_AGENT_GUARDS=1` 组合使用。
- **传统独立入口（`retrieval` profile，默认兼容）**：独立暴露全部 23 个 `ov_*` 工具，兼容既有脚本与模型探针。
- **可选轻量守卫（`openviking-budget.ts` / `agent-guards.ts`）**：自 v5.3 起默认关闭，仅在显式设置 `OPENVIKING_AGENT_GUARDS=1` 时生效（且与 `lazy` profile 互斥），不再误拦常规原生短路径。

---

### 3.2 图谱存储与源码坐标

`graphify-out/graph.json` 使用节点与边的 JSON 结构。节点通过 `id` 标识，可包含名称、类型、`source_file` 与 `source_location`。边通过 `source` 和 `target` 关联节点，可提供关系类型、抽取或推断的置信信息，以及调用位置。读取层兼容 `links` 与 `edges` 字段，并把可用的源码位置转换为相对路径及起止行。相邻的 `meta.json` 可用 `base_commit` 记录快照基线。

构图把一部分跨文件关系计算提前到索引阶段。检索先挑选候选节点及邻域，再打开有限源码窗口。实际成本包含图谱读取、新鲜度检查、候选匹配和源码读取，随图谱、命中范围与存储状态变化。

---

## 4. 核心工作流与控制契约

### 4.1 路由决策边界
1. **显式图谱请求优先**：只要用户提示明确提及代码图谱（含“可用时使用”“用可用的代码图谱”），无论是否提供已知符号，一律先走 `ov_call`，确保图谱新鲜度与可用性被正确评估。
2. **原生短路径直达**：已明确文件名、精确行范围、单文件字面量或单个子系统内有界追踪时，直接使用原生 `grep/glob/read`，不强制启动索引或图谱。
3. **概念与未知入口（`ov_retrieve_concept_context`）**：面对不包含目标符号或文件名的行为描述，一步串联语义检索、概念页缓存、`ov_graph_repository` 只读检视与首批验证窗口生成。
4. **已知符号追踪（`ov_retrieve_symbol_context`）与 `v5.3.2` 自动桥接**：
   - 严格区分 `direction: "incoming"`（只查“谁调用了我”，返回调用方清单 `caller_inventory`）与 `direction: "both"`（既看自身实现也往下游扩展“我调用了谁”），支持 `relationship_scope: "cross-file"`（跨文件追踪）。
   - **受控 2 跳调用入桥（`secondHopIncomingCallersBridge`）**：*通俗来说就是防止“1 跳断链”*。例如在 `agent-insight` 仓追踪底层解析函数 `parseCallStats` 时，第 1 跳只命中中间工具函数 `aggregateFleetReliability`（它并不是对外 HTTP API）；此时工具会自动沿新鲜 Graphify 图谱再往上多追 1 跳，锁定真正的路由文件 `reliability/route.ts` 并验证调用行号，随同返回至多 2 个 `second-hop-caller-window` 源码窗，避免模型猜错同级接口（如误选 `breakdowns/route.ts`）。
   - **薄包装委托展开（`thinWrapperDelegateBridge`）**：*通俗来说就是防止“看到壳就以为看完了”*。当 `both`/`outgoing` 命中的公开方法只有 ≤30 行，实质上只是转发给同文件私有函数或另一模块的辅助方法时，工具会自动把真正干活的底层实现窗（`delegate-implementation-window`）和下游调用清单（`delegate_callees`）一并带出。
5. **仓库总体架构与多组件拓扑（`ov_architecture_context`）**：
   - 支持传 `components`（允许未知文件路径时仅传 `symbol`；`v5.3.2` 起 `focus` 改为可选并自动从 `query`/组件信息兜底；`v5.3.3` 起在 C++ 重载符号落空或声明偏移时，若传了合法 `requestedPath` 会自动回退到文件级 focus 定位；`v5.3.4` 起当宽架构查询传了 `pyproject.toml`/`README.md` 等非代码路径且命中 0 窗口时，自动回落至 Graphify 种子检索，消除空窗口短路）。
   - 若提问明确指向普通命令行/CLI/主入口（而非性能压测工具）且 `components` 未包含 `main`/`cli` 入口，系统会自动基于工作树图谱挂载规范主入口（如 `src/main.rs`），防止模型被性能基准文件 `*_bench.*` 抢走注意力。
   - 对仅传自然语言 `query` 且其中包含 `>= 2` 个唯一图谱符号的请求，`deriveComponentsFromQuery()` 会自动把问题拆成组件路径导航，并将图谱尚未覆盖到的语义子句明确写进 `recovery_scope`（待补证缺口清单）；纯图谱选种统一记为 `graph_status.use = "graph-seed-navigation"`（`seed_algorithm: 10`，`v5.3.4` 起优先利用已知锚点路径执行单文件级 `ov_symbols` grep，显著压低延迟）。
   - 通过共享 `isAuxiliaryArchitectureWindowPath()`、`isUiPresentationPath()` 与 `isSecondarySubsystemPath()`（`v5.3.4` 拆细）仅剔除 `bench/`、`example/`、`docs/`、`tests/`、`mock/`、`vendor/` 等纯辅助噪声（`spdlog-architecture` 保持纯净且 3 轮全满分），而将 `frontend/`、`tui/`、`tools/`、`integrations/`、`deploy/` 改为温和次级排序（提问涉及前端/端侧/子系统/边界/技术栈时免除惩罚）；架构单窗上限保留 **`40 行 / 12,000 字符`**。
   - **跨文件优先窗排序与参数防错清零（`v5.3.5`）**：`prioritizeArchitectureEvidenceWindows` 在填充证据窗时优先确保不同核心文件各占至少 1 窗（清除单文件连占多窗引起的早停低分）；`ov_verify` 支持 `{path}` 单字段简写、严格互斥 union 分支、`items <= 8` 平滑截断与 `balanced`/`broad` 双次 `verify` 额度；`ov_retrieve_symbol_context` 平滑截断 `symbols <= 4` 与 `per_node_limit <= 6`；`ov_resolve_symbol_context` 省略 `root` 自动复用会话根；`ov_architecture_context.components` 放宽至 16 并截断前 8，且静默过滤缺 `symbol`/`path` 条目。
   - **HTTP 全路径提速、并发缓存与大仓首跳扩容（`v5.3.7`）**：`ov-read-transport.ts` 补齐 `ls` 直连 HTTP（复合调用 `ov_cli_spawns = 0`）；`loadGraph()` 升级 `(mtimeMs, size)` 校验与并发去重，实测 `jiuwenswarm` `58,439` 节点图谱热命中 **`935.65 ms → 0.264 ms`**；`graphPreflight()`、`buildRepositoryLayout()` 与 `mandatory_stages` 内部阶段改为 `Promise.all` 并行；当 `graph.sourceFiles.size >= 400` 时，`ov_architecture_context` 自适应扩容至 **`max_anchors = 8`、`12` 窗 × `28` 行 / `18,000` 字符**（小仓保持 `8 / 40 / 12,000` 不变），在 `jiuwenswarm-architecture` 上将端到端耗时由 `106.3s` 压低至 **`60.3s`（`-43.3%`）**、LLM 请求 **`-50.0%`**、Input Tokens **`-72.8%`**。
   - **全栈布局、入口感知与 HTTP 直连提速（`v5.3.4`）**：`buildRepositoryLayout` 有界 BFS 子工程清单与 `entry_files` 交付 + 默认 HTTP 只读直连 + 2s Git TTL 缓存 + 单文件锚点 `ov_symbols` grep。

### 4.2 安全授权与证据收敛
- **索引创建授权与按仓隔离命名空间（`v5.3.6`）**：`ov_index_repository` 先检查传统公共根 `viking://resources/code-source`（若存在且匹配当前工作树则向后兼容复用）；当传统默认根不存在或属于其他工作树且未强制 `OPENVIKING_SOURCE_ROOT` 时，自动探测确定性隔离命名空间 `repositoryNamespaceRoot(repository)`（`viking://resources/code-sources/<slug>-<hash>`），命中匹配即返回 `INDEX_PRESENT`（`reason: "DEFAULT_ROOT_REDIRECTED"`），避免多仓共享服务端误报“索引不存在”。若双根均未建库，则确认提案（`INDEX_CREATION_CONFIRMATION_REQUIRED` / `INDEX_MISSING`）与 `action="create"` 导入流程均默认在按仓隔离命名空间建立，并严格要求显式授权或 `OPENVIKING_AUTO_INDEX=1` 预授权，避免未经确认外发源码或污染公共默认根。
- **只读构图契约（沿用 v5.2.1）**：`ov_graph_repository inspect|status` 始终保持只读；`create|update` 必须由用户显式要求并传 `confirm_repository_write=true`，否则返回 `GRAPH_CREATE_CONFIRMATION_REQUIRED` / `GRAPH_UPDATE_CONFIRMATION_REQUIRED` 并安全降级至 `graph_mode=off`——保证普通“问代码”永远不会偷偷往用户仓库里写 `graphify-out/` 文件。
- **软收口状态 `PARTIAL_FINAL`、缺口清单 `recovery_scope` 与参数防错（`v5.3.3`）**：当工具发现“关键模块已经找到一部分，但还有几项细节尚未读到”时，不会假装已经全部完成，也不会让模型继续漫无目的地重搜整个仓库，而是返回 `PARTIAL_FINAL`（或 `baseline_recovery_required=true`）。它的含义是：**立刻锁止冗余的广撒网检索，保留手里已经交付的源码窗口，只对照 `recovery_scope` 列出的缺口清单**，用作用域内的原生 `grep/read` 或单次 `ov_verify`（单次至多 8 项，`balanced` 和 `broad` 会话各允许两次复核，字面量模式的 `context_lines` 为 0–12 行）把缺失几处读实；自 `v5.3.3` 起，`ov_verify` 对越界 `context_lines`（>12）与 `limit`（>6）执行安全钳制、`ov_grep` 在省略 `root` 时自动复用活跃会话根目录，避免无意义的格式报错。
- **跨模块跟读与锁外等待核验原则**：遇到服务层/包装方法通过 `import` 调用同级模块或外部 helper（如构建、检查点、持久化、初始化）时，必须顺着 `import` 打开被调模块源码核对；分析并发锁行为时，不能只看进入锁的那几行，还要读过 `async with` / `try...finally` 退出块之外的“**锁外等待作用域**”，确认慢速 `await` 或 I/O 到底是在持锁期间还是释放锁之后执行，才下结论。

---

### 4.3 调用追踪实例

Agent Insight 回归中，任务是追踪 `parseCallStats` 的上游。

1. 以符号为锚点执行入向调用检索。Graphify 先提供候选关系，工具读取直接调用方 `aggregateFleetReliability` 的源码片段。
2. 为定位入口，从中间函数再向上检查一跳。工具找到 `src/app/api/fleet/reliability/route.ts:47` 并读取对应调用行。这一步的候选范围由已有调用关系限定。
3. Agent 可以基于两个已读取的调用位置说明这条入口链。如果还需确定全部受影响入口，可以针对缺失的调用方做定点核验。当前链条本身不足以证明调用方已穷尽。

---

## 5. 多语言解析与跨语言增量隔离机制（v5.3.1）

v5.3.1 在零新增外部运行依赖的前提下，将多语言静态解析与增量图谱保护打通为统一的三层体系：

```mermaid
flowchart TD
    S["仓库源码文件"] --> PY{"Python (.py / .pyw)"}
    S --> TSG{"13 族 Tree-Sitter 语言及 .vue / .svelte"}
    S --> CPP{"C / C++ / CUDA"}
    S --> LEX{".proto / .sql / .graphql / .sh / .ps1 / .tf"}

    PY -->|"python_ast_map.py"| PYAST["Python ast.parse 精确 AST 与单测清单"]
    PY -->|"graphify_incremental.py"| PYERR["ast.parse 增量语法预检"]

    TSG -->|"structural_map.py (AST 优先)"| TSAST["统一 AST: 精确 line..end_line、container、去注释与字面量引用"]
    TSG -->|"graphify_incremental.py"| TSERR["root_node.has_error + ERROR/missing 实节点检查"]

    CPP -->|"structural_map.py"| CPPAST["tree_sitter_cpp AST + 宏报错行词法兜底"]
    CPP -->|"graphify_incremental.py"| CPPBAL["忽略注释/字面量/R-string 括号平衡检查"]

    LEX -->|"structural_map.py"| LEXOUT["无依赖正则词法候选"]
    TSG -.->|"无 tree_sitter 运行时自动回退"| LEXOUT
```

### 5.1 内置结构导航器升级（`scripts/structural_map.py`）
- **Tree-Sitter-First + 零依赖自动回退**：*通俗来说，就是“环境装了专业语法树就用精确语法树，没装也能无缝降级用轻量正则顶上，永不报错卡死”*。`ov.ts` 优先使用 `graphifyPython()` 调度 `structural_map.py`；若当前机器未部署 Graphify 或缺少 `tree_sitter` 语法包，会自动回退到系统自带 Python 执行纯正则词法扫描，无需额外安装编译工具链。
- **语言与格式扩展**：
  - **Tree-Sitter AST 家族**：JavaScript/TypeScript（`.js/.jsx/.mjs/.cjs/.ts/.tsx/.mts/.cts`）、Rust（`.rs`）、Go（`.go`）、Java（`.java`）、Kotlin（`.kt/.kts`）、C#（`.cs`）、PHP（`.php`）、Ruby（`.rb`）、Swift（`.swift`）、Scala（`.scala`）、Lua（`.lua`）、C/C++/CUDA（`.c/.h/.cc/.cpp/.cxx/.hh/.hpp/.cu/.cuh`，`.h` 默认路由 `tree_sitter_cpp` 并对宏报错行启用词法定义兜底），以及 Vue/Svelte 单文件组件（SFC）。针对 `.vue`/`.svelte` 中同时包含 HTML 模板、JS 脚本与 CSS 样式的特点，`_mask_sfc_to_script()` 采用“行号保留掩码”：只保留 `<script>` 代码块，把其余模板/样式行替换成等行数的空白符，这样既能让 TS/JS 解析器顺利解析脚本，又保证输出行号与原始文件 100% 一致，不会错行。
  - **合约、数据库与脚本格式（词法模式）**：`.proto`、`.sql`、`.graphql`/`.gql`、`.sh`/`.bash`、`.ps1`、`.tf`。
- **结构精度与性能**：准确输出跨行起止区间 `line..end_line`、外层容器名 `container`（例如某个方法属于哪个类/模块）与 AST 节点类型 `node_kind`，彻底排除注释与字符串常量误命中；并在进入 AST 解析前对未包含任何目标符号的文件执行快速词筛，确保 300 文件预算内亚秒级完成。

### 5.2 跨语言增量图谱更新与坏文件隔离（`scripts/graphify_incremental.py`）
- **为什么需要预检隔离？** 原生 `graphify.extract` 底层使用 Tree-sitter。因为 Tree-sitter 最初是为编辑器实时高亮设计的，遇到括号不闭合等语法残缺文件时不会报错停止，而是执行**静默错误恢复（error recovery）**——硬拼出一棵残缺的语法树，结果把损坏节点悄悄写进 `graph.json` 且没有任何告警。
- v5.3.1 的增量包装层通过三重预检与原子隔离守住图谱一致性：
  1. **Python 预检**：`tokenize.open` + Python 原生 `ast.parse`。
  2. **13 族 Tree-Sitter + SFC 预检**：涵盖 `.ts/.mts/.cts/.tsx/.js/.jsx/.mjs/.cjs/.rs/.go/.java/.cs/.kt/.kts/.php/.rb/.swift/.scala/.lua` 与 `.vue/.svelte`；解析前对 `\x00` 字节中和以免触发误报，且**仅在 AST 真正产生 `ERROR` 或 `is_missing` 节点时拦截**（消除 `tree_sitter_kotlin` 对合法单行类体的误报）。
  3. **C/C++/CUDA 括号平衡预检**：C/C++ 文件里常有 `SPDLOG_API` 等未展开的导出宏，直接套严格编译器语法树极易把正常代码误判成语法错。因此改用词法级扫描：跳过单双引号字面量、`//`、`/*...*/` 注释与 C++ `R"delim(...)delim"` 原始字符串后检查 `()` / `[]` / `{}` 是否配对，既能拦截残缺语法又保证 0 误杀，并保留 Graphify stderr 匹配兜底。
  4. **原子剔除与悬空边清理（`dangling_links_pruned`）**：损坏文件与已删文件的节点、入出边以及 `manifest.json` 对应项被原子移除；如果图谱里还有指向这些被删节点的旧连线（即**悬空边**），会被一并裁剪干净，结构化详情写入 `graphify-out/update-errors.jsonl` 方便审计，并严格断言未改动文件的节点 ID 100% 保持不变。

---

## 6. 实测验证矩阵与量化分析

### 6.1 五仓 10 题 × 3 轮三臂同池盲评（`Native` vs `v5.3.7 ondemand` vs `v5.3.7 preload`，`deepseek-v4.1-flash-1017`）

覆盖 `Lumen`（Rust）、`rich`（Python）、`spdlog`（C++）、`agent-insight`（Next.js/React/TS）与 `jiuwenswarm`（大型 Python 多智能体）各 1 题局部追踪（`local`）+ 1 题仓库架构（`arch`），每题 3 轮重复运行（`v5.3.7 ondemand` 30 次 + `v5.3.7 preload` 30 次 = **60 次新运行**），与此前同模型、同任务的 `Native` 30 份基线答案共同进入同一只读盲评池（每题 `C1..C9`，共 **90 份答案**）由独立盲评子代理对照真实源码按 **46 项冻结 oracle facts** 客观评分：

| 评测范围（3 轮均值） | 对照组 | 盲评均值 (Min–Max / 极差) | 平均 Input Tokens | 平均工具调用 (`skill`/`ov`) | 平均 Wall Time | `ov_call` 报错 |
|---|---|---:|---:|---:|---:|---:|
| **全量 10 题**（满分 46） | `Native（无 SKILL）` | `42.00` (`40.0–43.0`, `range 3.0`) | `505,138` (`5,051,382`) | `28.00` (`0`/`0`) | **`39.51 s`** | — |
| | **`v5.3.7 ondemand`** | `41.67` (`41.0–42.5`, **`range 1.5`**) | **`440,396` (`-12.8%`)** | **`23.10` (`-17.5%`, `1.00`/`1.03`)** | `44.70 s` | **`1 / 30`** |
| | **`v5.3.7 preload`** | **`42.83` (`93.12%`, `40.5–44.5`)** | `522,985` (`+3.5%`) | `24.80` (`-11.4%`, `0.20`/`1.70`) | `45.17 s` | `8 / 30` |
| **架构 5 题**（满分 25） | `Native（无 SKILL）` | **`23.33`** (`93.33%`) | `908,496` | `46.00` | **`56.99 s`** | — |
| | **`v5.3.7 ondemand`** | `22.67` (`90.67%`) | **`730,488` (`-19.6%`)** | **`35.60` (`-22.6%`)** | `59.96 s` | `1 / 15` |
| | **`v5.3.7 preload`** | `23.17` (`92.67%`) | `893,557` (`-1.6%`) | `40.60` (`-11.7%`) | `61.45 s` | `6 / 15` |
| **局部 5 题**（满分 21） | `Native（无 SKILL）` | `18.67` (`88.89%`, `min 17.0`) | **`101,780`** | `10.00` | **`22.04 s`** | — |
| | **`v5.3.7 ondemand`** | `19.00` (`90.48%`, **`range 1.0`**) | `150,304` | `10.60` | `29.44 s` | **`0 / 15`** |
| | **`v5.3.7 preload`** | **`19.67` (`93.65%`, `+4.76 pp`)** | `152,413` | **`9.00` (`-10.0%`)** | `28.88 s` | `2 / 15` |

- **准确率、稳定性与速度如实边界**：全部 `60` 次 `v5.3.7` 运行实现 `60/60` 完整退出、`0` 上游失败、`arch_aux_windows = 0`。`preload` 实现 **`30/30` 首请求注入 SKILL**、`24/30` 零 `skill()` 调用（均值 `0.20`），盲评均分 **`42.83/46 (93.12%)`** 超越 Native（`91.30%`），在 `Local-5` 领先 Native `+4.76` 个百分点（`rich-local` `3.00/3.00`、`jiuwenswarm-local` `5.00/5.00`、`Lumen-architecture` `4.50/5.00`）；`ondemand` 保持最紧极差（`1.5`）且在 `Arch-5` 节省 **`19.6%`** Input Tokens（全量 `-12.8%`、`ov_call` 仅 `1/30` 报错）。全量平均耗时仍高出原生约 `5s`，日志记录到 `deepseek-v4.1-flash-1017` 在超大仓长尾轮次、简单局部题固定流程开销与 Windows 下 OpenCode 并发 `ripgrep` 报错重试（`ondemand 41` / `preload 46` 次）及 `preload` 下 4 次 `ov_verify` `2/2` 预算触顶。（此前 `v5.3.5-rc.4` 同核心 30 次双盲基线得分为 `42.33 vs Native 42.33`、`Tokens -16.9%`。）

#### 评分规则与盲评协议（`46` 项 Oracle Facts）
1. **分值构成（满分 46 分）**：每道题对照预先冻结的 `oracle.json` 标准事实要点清单评分（每条要点 `1` 分）。局部 5 题共 `21` 分（`Lumen-local` `3`、`rich-local` `3`、`spdlog-local` `5`、`agent-insight-local` `5`、`jiuwenswarm-local` `5`）；架构 5 题各 `5` 分共 `25` 分。
2. **单条三档给分（`1` / `0.5` / `0`）**：`1.0` 分 = 明确陈述机制或调用链，且路径、符号与源码行为吻合；`0.5` 分 = 仅覆盖部分要点或遗漏关键分支开关/路径行号；`0.0` 分 = 缺失、结论错误或张冠李戴（如虚构路径或将同级函数行号误归给目标方法）。
3. **三臂同池打乱与源码实查**：每道题将「无 SKILL（Native）3 轮」、「`v5.3.7 ondemand` 3 轮」与「`v5.3.7 preload` 3 轮」共 **9 份**答案去掉外层组别标识并按确定性随机种子打乱编号为 `C1..C9`（`blind-key.json` 严格隔离）。两位独立只读盲评子代理必须对照真实仓库源码核实引用与行号后再按要点逐条打分，解盲后汇总 3 轮均值、最低分 `min` 与极差 `range`。
4. **只读沙箱与资源计量**：所有运行均禁用 `bash/edit/write`，强制校验 `exit=0`、`upstream_failures=0` 及工作树/图谱零改动；Input Tokens 按每轮 API 请求的 `input + cache.read` 累加，Wall Time 为完整端到端真实执行耗时。

### 6.2 AC-01 跨仓语义模糊检索配对基准（6 对 12 次）

6 道提示词刻意不出现目标文件名与符号名的任务，双臂交替串行对比：

- **召回与引用精确度**：`native` 与 `skill` 双臂均取得 **`24 / 24 (100%)`** 靶点覆盖与 **`24 / 24 (100%, 0 幻觉)`** 人工逐行复核精确度。
- **整体省量与规模分层**：`skill` 臂总 Input Tokens **`450,313`**（vs Native `562,796`，**`-20.0%`**），总调用 **`44` 次**（vs `59` 次，**`-25.4%`**）。为什么大仓省而小仓反而更高？因为开启 SKILL 时首轮需要附带一次规范说明（固定开销约几十 k tokens）：在大型仓库（`agent-insight` 1,320 文件、`jiuwenswarm` 1,593 文件）里，`ov_retrieve_concept_context` 首跳精准命中就能省下大量多轮盲搜，净节省 **`30.3%`、`57.0%` 与 `72.0%`** tokens；而在小型仓库（`Lumen` 48 文件、`rich` 213 文件）里原生 `grep` 仅 5–6 步即可看完，加了首轮 SKILL 固定开销后反而不如原生轻量——这也是本 SKILL 在明确窄范围小仓直接推荐原生短路径的原因。

### 6.3 AC-02 与 `v5.3.1–v5.3.7` 离线及实机机制验证（零模型 Token / 定向增效实验）

- **19/19 语种语法预检**：`.py/.ts/.mts/.tsx/.js/.rs/.go/.java/.cs/.kt/.php/.rb/.swift/.scala/.lua/.vue/.svelte/.cpp/.cu` 合法样本 19/19 无误报、损坏样本 19/19 准确拦截（`.vue` 与 `.svelte` 精确保持原始行号）。
- **五仓真实源码全扫**：遍历 5 仓库共计 **3,326** 个代码文件（`agent-insight` 1,320、`Lumen` 48、`spdlog` 152、`rich` 213、`jiuwenswarm` 1,593），**`0` 误报**。
- **结构导航、增量端到端与收敛/防错/加速/命名空间单测**：`structural_map.py` AST 混合模式（`138.1 ms`）、纯词法回退（`112.3 ms`）及实仓三库全部通过；Python/TypeScript/Rust/C++ 与 `.vue+.ts` 端到端增量更新保持未改节点 ID 100% 稳定、0 悬空边；`v5.3.7` 离线全量单测（`test-v537-release.mjs`，汇总 `v5.3.5` 参数防错 + `v5.3.6` 隔离命名空间自动发现/建库 + `v5.3.7` HTTP `ls`/图谱尺寸缓存与去重/内部并行/`>= 400` 文件 `18,000` 字符大仓扩容）**`15/15 PASS`**；在本地实机工具测速中，`jiuwenswarm` 图谱 `loadGraph` 由 `935.65 ms` 降至 `0.264 ms`、`Lumen` `ov_architecture_context` 冷/暖 `806.5 / 383.6 ms` 且 **`ov_cli_spawns = 0`**；`jiuwenswarm-architecture` A/B 中大仓扩容将耗时从 `106.3s` 降至 **`60.3s (-43.3%)`**、请求 `32 → 16 (-50.0%)`、Input Tokens **`-72.8%`**（`5/5` 要点全覆盖，`0` 报错）。

### 6.4 历史 `v4.59` 并发窗口微基准（独立参考）
在早先受控窗口工具测试中，并发执行新鲜度检查与 `ov_read_windows` 将 1 / 2 / 5 窗口的中位等待时间由 `87.4 / 93.9 / 106.7 ms` 降至 `49.4 / 58.1 / 70.8 ms`。该结果仅反映单次读取工具的延迟改进，不与上文 `v5.3.x` 端到端基准合并统计。

---

## 7. 安装、校验与安全卸载

### 7.1 安装方式选择

| 使用场景 | 推荐操作 | 行为边界 |
|---|---|---|
| 已有 OpenViking 与 OpenCode | 运行 SKILL 安装器（推荐 `-ToolProfile lazy`） | 复制 SKILL、多语言工具与可选插件；旧安装自动备份至 `<config>/skill-backups/`（支持随时回滚） |
| 新建 Linux / WSL 环境 | `bash deploy-linux.sh` + `openviking-server init` | 安装运行时、OpenCode 与用户级服务，保留既有 `ov.conf` 与用户代理模型 |
| 新建原生 Windows 环境 | `.\deploy-windows.ps1` + `openviking-server.exe init` | 部署本地虚拟环境、OpenCode 与启动器，绝不写入或覆盖用户 `opencode.jsonc`（可选方舟 Key 走 Windows 内置当前用户级加密接口 DPAPI 保存，不明文落盘） |

### 7.2 仅安装或升级至 `v5.3.7`（推荐 `lazy` 模式）

Windows PowerShell：

```powershell
powershell.exe -NoProfile -NonInteractive -File .\openviking-graphify-code-retrieval\scripts\install-opencode-tools.ps1 `
  -SkillSource .\openviking-graphify-code-retrieval -ToolProfile lazy
```

Linux / WSL：

```bash
OPENVIKING_TOOL_PROFILE=lazy bash ./openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh
```

安装器写入 `<OPENCODE_CONFIG_DIR>`（默认 `~/.config/opencode/`）：

```text
<config>/skills/openviking-graphify-code-retrieval/   # SKILL.md、references/（9篇）、scripts/（19个）
<config>/tools/ov.ts                                 # 按 profile 安装懒门面或全量入口
<config>/tools/ov-read-transport.ts
<config>/tools/concept-pages.ts
<config>/tools/query-shape.ts
<config>/tools/openviking-python-ast.py
<config>/tools/openviking-structural-map.py          # v5.3.1 Tree-sitter-first AST + 词法回退
<config>/tools/graphify-incremental.py               # v5.3.1 跨语言增量预检与坏文件隔离
<config>/plugins/openviking-budget.ts                # 默认禁用；仅在 OPENVIKING_AGENT_GUARDS=1 时生效
```

> **可选性能优化（`opencode.jsonc` 预加载 `SKILL.md`）**：若高频分析大型仓库/整体架构、希望跳过默认首轮 `skill()` 往返并追求最高准确率，可在 `~/.config/opencode/opencode.jsonc` 加入 `"instructions": ["~/.config/opencode/skills/openviking-graphify-code-retrieval/SKILL.md"]`。`v5.3.7` 完整 60 轮三臂盲评实测：`preload` 达成 **`30/30` 首请求注入、`24/30` 零 `skill()` 调用（均值 `0.20`）**，All-10 盲评均值 **`42.83/46 (93.12%)`** 超越 Native（`91.30%`）、`Local-5` 达 **`93.65%`**；但每轮固定常驻约 `5 KB` 指令，且在弱模型上更容易多次触发 `ov_call` / 撞 `ov_verify` 2/2 预算，因此若更看重**最小极差（`1.5`）与 `Arch-5` 省 Token（`-19.6%`）**建议保留默认 `ondemand` 按需加载。**勿**叠加 `permission.skill.<name>: "deny"`，否则显式点名时会触发权限拒绝报错。

### 7.3 发布包校验与安全卸载
- 执行 `python validate-release.py --skill-source openviking-graphify-code-retrieval --universal . [--zip dist/openviking-graphify-code-retrieval-v5.3.7.zip]`，核对发布清单的 SHA-256、零凭据扫描、部署契约与“仅含当前版本发布说明（48 归档项）”规则。
- 执行 `uninstall-linux.sh` / `uninstall-windows.ps1` 默认只移除 SKILL 并比对共享副本哈希，安全保留仓库源码、`.knowledge-graph`、OpenViking 索引与 `skill-backups/`；移除虚拟环境需显式加 `--remove-runtime` / `-RemoveRuntime`，清理数据与凭据需双确认 `--purge-data --yes` / `-PurgeData -Yes`。

### 7.4 SKILL 与部署/安装脚本全景文件解读（47 项发行文件）

发行归档共包含 **47 个文件**（`SKILL` 本体 29 个 + 根目录文档/整机部署 11 个 + `runtime/` 运行控制 7 个），职责分工如下：

#### (1) SKILL 主规范与参考手册（`10` 项）
| 文件路径 | 定位与职责 |
|---|---|
| `openviking-graphify-code-retrieval/SKILL.md` | Agent 主提示规范（定稿 `5,044` 字符甜点区）：界定原生快路径 vs `ov_call` 路由，内联 4 个核心 JSON 调用模板、`Class.method` 锚点提示、`repository_layout` 边界及 `CONTEXT_READY`/`PARTIAL_FINAL` 收口要求。 |
| `openviking-graphify-code-retrieval/references/routing-boundary.md` | 细化混合请求、未知入口与已知符号在不同参数开关下的路由判定边界。 |
| `openviking-graphify-code-retrieval/references/platform-support.md` | 跨平台运行时与 OpenViking/Graphify 初始化、索引创建授权及增量更新协议。 |
| `openviking-graphify-code-retrieval/references/language-support.md` | Python AST、13 族 Tree-sitter + `.vue/.svelte` SFC 及 C/C++/CUDA 预检支持范围清单。 |
| `openviking-graphify-code-retrieval/references/native-search.md` | 只读原生 `grep`/`read` 的作用域隔离、目录与文件后缀分离及排除生成物规范。 |
| `openviking-graphify-code-retrieval/references/result-states.md` | `CONTEXT_READY`、`PARTIAL_FINAL`、`FINALIZE_NOW` 与 `discovery_locked` 状态流转说明。 |
| `openviking-graphify-code-retrieval/references/evidence-paging.md` | `EVIDENCE_PAGE` 与 `ov_continue_concept_evidence` 分页参数原样续传指南。 |
| `openviking-graphify-code-retrieval/references/retrieval-details.md` | `caller_inventory`、`relationship_scope`、`per_node_limit` 钳制及产物审计字段参考。 |
| `openviking-graphify-code-retrieval/references/budget-calibration.md` | `compact`/`balanced`/`broad` 配额说明与大/小仓速度及 Token 校准协议。 |
| `openviking-graphify-code-retrieval/references/validation-strategy.md` | 只读沙箱、Oracle Facts、源码锚点、盲评防泄漏与发布验证策略。 |

#### (2) SKILL 核心运行时与多语言解析脚本（`15` 项）
| 文件路径 | 定位与职责 |
|---|---|
| `openviking-graphify-code-retrieval/scripts/ov.ts` | 核心检索引擎：实现全部 `ov_*` 复合与基础工具、按仓隔离命名空间自动发现/默认建库、大仓 `>=400` 文件 `18,000` 字符首跳扩容、`(mtimeMs, size)` 图谱缓存与阶段并行、2s Git 缓存、2 跳入桥、薄包装展开及参数平滑钳制/过滤。 |
| `openviking-graphify-code-retrieval/scripts/query-shape.ts` | 辅助路径分层过滤器（`isAuxiliaryArchitectureWindowPath` / `isSecondarySubsystemPath`）、`prioritizeArchitectureEvidenceWindows` 跨文件优先排序与 grep 误路由诊断。 |
| `openviking-graphify-code-retrieval/scripts/lazy-tool-runtime.ts` | `lazy` 模式调度内核：集中托管所有操作 Schema，实现 `ov_call` 统一调用分发与 `ov_describe` 按需自描述。 |
| `openviking-graphify-code-retrieval/scripts/opencode-lazy-tools.ts` | `lazy` 入口薄壳（177B）：推荐模式下安装为 `<config>/tools/ov.ts`，仅暴露 `ov_call` 与 `ov_describe`。 |
| `openviking-graphify-code-retrieval/scripts/opencode-retrieval-tools.ts` | `retrieval` 全量入口：需要直接暴露各独立 `ov_*` 工具给模型时安装为 `<config>/tools/ov.ts`。 |
| `openviking-graphify-code-retrieval/scripts/opencode-audit-tools.ts` | `retrieval+audit` 扩展入口：额外开放 `ov_validate_report`、`ov_submit_report`、`ov_budget` 等审计工具。 |
| `openviking-graphify-code-retrieval/scripts/ov-read-transport.ts` | 只读传输封装：覆盖 `status`/`stat`/`read`/`grep`/`find`/`ls` 全部直连本地 OpenViking HTTP 服务（复合检索零 CLI 子进程），设 `OPENVIKING_READ_TRANSPORT=cli` 可回退 `ov` CLI。 |
| `openviking-graphify-code-retrieval/scripts/concept-pages.ts` | 概念检索候选页缓存管理器，保存跨页命中结果供后续 `ov_continue_concept_evidence` 续传使用。 |
| `openviking-graphify-code-retrieval/scripts/agent-guards.ts` | 会话门控、严格引用守卫、`recovery_scope` 缺口生成与预算阻断提示模板。 |
| `openviking-graphify-code-retrieval/scripts/openviking-budget.ts` | 可选预算守卫插件（默认静默，仅 `OPENVIKING_AGENT_GUARDS=1` 且非 `lazy` 时启用），拦截锁定后的盲搜漂移。 |
| `openviking-graphify-code-retrieval/scripts/python_ast_map.py` | Python `ast.parse` 结构与函数调用提取器，服务于 `ov_python_ast` 与精准单测清单。 |
| `openviking-graphify-code-retrieval/scripts/structural_map.py` | Tree-sitter 优先多语言结构导航（13 族 + `.vue/.svelte` 行号保留掩码），缺失语法包自动回退词法正则。 |
| `openviking-graphify-code-retrieval/scripts/graphify_incremental.py` | AC-02 跨语言增量预检与原子更新器：拦截坏语法文件写入 `update-errors.jsonl` 并裁剪悬空边。 |
| `openviking-graphify-code-retrieval/scripts/ov-code-context.ps1` | Windows 下用于 CLI 直连调试或独立注入 OpenViking 会话源码根的辅助脚本。 |
| `openviking-graphify-code-retrieval/scripts/ov-code-context.sh` | Linux/WSL 下与 `.ps1` 对等的命令行上下文调试脚本。 |

#### (3) SKILL 安装卸载与整机部署/校验脚本（`11` 项）
| 文件路径 | 定位与职责 |
|---|---|
| `openviking-graphify-code-retrieval/scripts/install-opencode-tools.ps1` | Windows SKILL 安装器：自动备份旧版/同名目录到 `skill-backups/`，拷贝 29 项文件并按 `-ToolProfile lazy|retrieval` 注册工具与插件。 |
| `openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh` | Linux/WSL 对等安装器：按 `OPENVIKING_TOOL_PROFILE` 注册工具与多语言辅助脚本，支持备份回滚。 |
| `openviking-graphify-code-retrieval/scripts/uninstall-opencode-tools.ps1` | Windows 仅卸载本 SKILL 脚本：对比共享副本哈希后安全移除配置中工具注册，保留仓与索引。 |
| `openviking-graphify-code-retrieval/scripts/uninstall-opencode-tools.sh` | Linux/WSL 仅卸载本 SKILL 脚本：安全移除工具与备份受保护副本。 |
| `deploy-windows.ps1` | 原生 Windows x64 整机部署：镜像安装依赖/OpenViking/OpenCode/SKILL，不覆盖已有 `ov.conf`/`opencode.jsonc`，可选方舟 Key 走 DPAPI 加密储存。 |
| `deploy-linux.sh` | Linux x86_64 整机部署：配置虚拟环境、用户服务及 SKILL，保留既有厂商设定与 Agent 模型。 |
| `verify-windows-deployment.ps1` | Windows 部署冒烟检查：无模型消耗验证服务健康、工具注册与 SKILL 可发现性。 |
| `verify-linux-deployment.sh` | Linux 部署冒烟检查：等价于 Windows 版的零 Token 链路核验脚本。 |
| `uninstall-windows.ps1` | Windows 整机分级卸载：默认只卸 SKILL；`-RemoveRuntime` 卸运行环境；`-PurgeData -Yes` 双确认清索引与凭据。 |
| `uninstall-linux.sh` | Linux 整机分级卸载：等价于 `--remove-runtime` 与 `--purge-data --yes` 安全删减策略。 |
| `validate-release.py` | 发版合规校验器：校对 31 项文件 SHA-256、凭据正则零命中、脚本契约及 47 文件归档白名单（拦截旧版发布说明）。 |

#### (4) 常驻运行控制 `runtime/`（`7` 项）与根目录文档（`4` 项）
| 文件路径 | 定位与职责 |
|---|---|
| `runtime/openviking-ready` / `runtime/openviking-ready.ps1` | Linux 与 Windows 服务就绪探针：拉起服务并连续两次探测本地健康端点，防止冷启动竞争。 |
| `runtime/opencode-openviking` / `runtime/opencode-openviking.ps1` | Linux 与 Windows 联动启动器：确认 OpenViking 就绪后拉起用户配置好的 OpenCode，不泄漏底层凭据变量。 |
| `runtime/openviking-code-runtime` / `runtime/openviking-code-runtime.ps1` | Linux 服务控制器（`start`/`status`/`stop`）及 Windows 下的 WSL2 Hidden 后台持久化管理脚本（不写开机自启）。 |
| `runtime/openviking-code-keepalive` | 轻量休眠心跳脚本：配合 WSL2 控制器在终端关闭后保持后台服务不随会话退出。 |
| `README.md` | 英文总览文档：快速介绍能力矩阵、无 SKILL vs 最新 SKILL A/B 结果、预算档位表及迁移边界。 |
| `RELEASE-NOTES-V5.3.7.zh-CN.md` | `v5.3.7` 中文发行说明（ZIP 唯一允许携带的发行说明文件）。 |
| `RELEASE-MANIFEST.json` | 发行版元信息清单：记录当前版本、`31` 项源码精确 SHA-256 哈希与全量验收摘要。 |
| `TECHNICAL-WHITEPAPER.zh-CN.md` | 本中文全景技术白皮书，汇总架构原理、A/B 实测、评分规则、部署边界、术语解读与全 47 文件说明。 |

---

## 8. 核心术语与机制白话速查表

| 术语 / 机制 | 一句话白话解释 | 解决什么问题 / 典型例子 |
|---|---|---|
| **`lazy` 懒加载 / `ov_call` / `ov_describe`** | 启动时只注册一个统一入口 `ov_call`，各工具参数 Schema 等需要时再用 `ov_describe` 按需拉取 | 传统 `retrieval` 每轮塞 23 份工具说明书太费 Token；传错参数时 `.strict()` 也会返回 `declared_operation` 帮助自愈 |
| **Graphify 与 `INFERRED` 边** | 离线解析代码结构生成的关系图；`INFERRED` 是静态扫描按命名/上下文猜出来的可能调用线 | 负责“指路”定位跨文件关联与子系统社区，但非编译器证明，结论前必须回归源码核实 |
| **OpenViking / 有界源码窗口** | 维护 `viking://` 语义索引，并按 `start..end` 只截取相关几十行代码的工具层 | 避免把动辄上千行的整文件塞满上下文；配合 `ov_retrieve_concept_context` 按功能描述直达文件 |
| **`worktree` / `HEAD` 新鲜度** | 比对索引构建时的 commit 与你当前磁盘代码目录（worktree）及 Git `HEAD` 是否一致 | 防止用户刚改过本地代码而检索工具却还在引用旧版本提交里的旧行号 |
| **`PARTIAL_FINAL` / `CONTEXT_READY`** | 工具返回给 Agent 的状态信号：`CONTEXT_READY` 表示证据齐备；`PARTIAL_FINAL` 表示锁止盲搜、仅补缺口 | 防止工具拿不全数据时模型重头盲搜浪费轮次，也防止模型对残缺结果直接“脑补交差” |
| **`recovery_scope`** | 随着 `PARTIAL_FINAL` 一起返回的“精确待补证缺口清单” | 例如架构查询没命中前端框架或某条语义子句时，明确列出需要再查哪些文件/主题 |
| **2 跳入桥 (`secondHopIncomingCallersBridge`)** | 被调符号第 1 跳只命中中间库函数时，自动沿着图谱再向上追第 2 跳到达路由/API/CLI 入口 | `parseCallStats` → 中间函数 `aggregateFleetReliability` → 真正入口 `reliability/route.ts:47` |
| **薄包装委托 (`thinWrapperDelegateBridge`)** | 公开函数体 ≤30 行且只是简单转发给私有或同级模块函数时，自动一并带出真正干活的源码窗 | 防止 Agent 只看完十几行外层包装函数就提前停止，漏掉底层构建或状态更新逻辑 |
| **辅助路径降权 / `graph-seed-navigation`** | 通过 `isAuxiliaryArchitecturePath()` 降低测试、压测、脚本、文档目录权重，直接从图谱核心种子起步读源码 | 例如问 Rust 仓库常规 CLI 主链路时自动绑定 `src/main.rs`，避免被 `*_bench.rs` 干扰 |
| **只读构图契约 (`confirm_repository_write`)** | 图谱查看（`inspect`/`status`）永远只读；创建或修改图谱（`create`/`update`）必须显式传 `true` | 确保用户正常问一个代码问题时，不会在仓库里偷偷生成或改写 `graphify-out/` 产物 |
| **Tree-sitter AST vs 零依赖词法回退** | `structural_map.py` 优先用语法树解析函数起止行号并剔除注释误命中；无语法包时自动退回正则扫描 | 在已装 13 族语言包的环境给出精确区间；在纯系统 Python 轻量环境也零报错可用 |
| **Vue/Svelte SFC 行号掩码 (`_mask_sfc_to_script`)** | 把 `.vue`/`.svelte` 里的 HTML 模板和 CSS 样式替换为等行数空白，只保留 `<script>` 给 AST 解析 | 既避免模板标签把 JS 解析器弄晕，又确保解析出的行号与原文件完全一致 |
| **Tree-sitter 错误恢复 & AC-02 预检** | 编辑器语法树遇到坏代码会强行拼残缺节点；AC-02 预检提前拦下坏文件并记入 `update-errors.jsonl` | 涵盖 Python AST、13 族 `ERROR/is_missing` 检查与 C/C++/CUDA 括号平衡（忽略未展开宏），实仓 3,326 文件 0 误报 |
| **悬空边 (`dangling_links_pruned`)** | 被删文件或被隔离坏文件移出图谱后，原本连向它们的无效边 | 增量更新时自动裁剪所有悬空边，保持 `graph.json` 健康可查且未改文件节点 ID 100% 稳定 |
| **Oracle Facts / 源码锚点 / 交替串行** | 事先人工核实的固定标准答案要点（46 项）与对应 `文件:行号` 证据（177 处），两臂同日交替串行测试 | 避免测试顺位、模型缓存或“只看字数不看对错”导致评测结果失真 |
| **AC-01 语义模糊基准** | 在提问中刻意隐藏所有文件名和符号名，只描述功能行为的跨仓检索测试 | 验证语义向量首跳命中能力：双臂 24/24 零幻觉，千文件级大仓最高可省 **72.0%** 输入 Token |

## 许可

本仓库代码与文档采用 [MIT 许可](LICENSE)。OpenCode、OpenViking、Graphify 等依赖沿用各自许可。
