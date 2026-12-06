# OpenViking × Graphify 知识图谱增强代码检索 SKILL 技术白皮书

本文对应 OpenCode SKILL `openviking-graphify-code-retrieval` 正式版 `v5.3.5`。五仓三轮端到端数据来自候选版 `v5.3.5-rc.4`。正式版额外的参数过滤与提示修改由离线回归验证。安装支持 Windows 和 Linux。[安装说明](README.md) · [发布说明](RELEASE-NOTES-V5.3.5.zh-CN.md)

## 验收结果概览

| 验收场景 | 实证结果 | 适用范围 |
|---|---|---|
| 五仓 10 题 × 3 轮盲评 | 两组均为 **42.33 / 46**。候选版输入 Token **−16.9%**、工具调用 **−18.8%**、端到端耗时 **+3.8%** | 总分持平，架构题均分略降、局部题均分略升，4 道题均分下降 |
| AC-01 模糊语义检索 | 两组均命中 **24 / 24**，引用精确度均为 **24 / 24**。SKILL 输入 Token **−20.0%**、工具调用 **−25.4%** | 六对配对试验验证了给定样本的省量效果，样本召回率持平 |
| AC-02 增量更新与坏文件隔离 | 19 组扩展名或语言场景的合法与损坏样本均按预期处理，3,326 个实仓文件预检中观察到 0 次误报 | 增量场景分别核对新增、修改、删除、坏文件隔离和未变节点 ID |

## 1. 综述

大型代码库探索的主要成本往往不在阅读具体函数，而在于快速判定哪些文件、声明、被调实现、调用方与测试值得阅读。若 Agent 仅依赖目录遍历与逐轮 `grep/read` 试探，通常会面对三大瓶颈：

1. **线索失焦**：关键字命中散落在测试、脚手架、注释与别名定义之间，难以分辨核心主链与辅助包装层。
2. **轮次与 Token 膨胀**：在千文件级仓库反复盲搜或重复读取同一区域，持续拉高上下文负载与延迟。
3. **跨模块断链与幻觉风险**：只读调用包装函数却未跟读被调 `import` 目标，或缺少完整仓相对路径与行号锚点。

SKILL 按任务选择检索路径。输入可以是行为描述、已知符号、指定组件或精确文件位置。工具返回候选实体、仓库相对路径、行号范围、已读取的源码片段，以及需要补读的具体缺口。Agent 根据任务组织答案，报告是可选产物。

- **Graphify 导航层（可选）**：通过源码结构提取和静态分析构建实体、导入、调用与社区拓扑，生成持久化 `graphify-out/graph.json`，提供候选邻接与子系统锚点。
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
| **本 SKILL 控制与解析层** | 统一懒加载门面、只读授权保护、多语言 AST 候选与状态收敛 | 按查询类型控制证据范围，并为缺失证据提供定点跟读线索 | 不替代单元测试运行与动态反射/运行时派发验证 |

Graphify 中标为 `INFERRED` 的边为多态、同名方法等情形提供候选位置。源码可证实某行是否存在调用和传了哪些实参，运行时目标仍可能需要类型信息、配置或运行证据。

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

### 3.2 图谱存储与源码坐标

`graphify-out/graph.json` 使用节点与边的 JSON 结构。节点通过 `id` 标识，可包含名称、类型、`source_file` 与 `source_location`。边通过 `source` 和 `target` 关联节点，可提供关系类型、抽取或推断的置信信息，以及调用位置。读取层兼容 `links` 与 `edges` 字段，并把可用的源码位置转换为相对路径及起止行。相邻的 `meta.json` 可用 `base_commit` 记录快照基线。

构图把一部分跨文件关系计算提前到索引阶段。检索先挑选候选节点及邻域，再打开有限源码窗口。实际成本包含图谱读取、新鲜度检查、候选匹配和源码读取，随图谱、命中范围与存储状态变化。

---

## 4. 核心工作流与控制契约

### 4.1 路由决策边界
1. **显式图谱请求优先**。用户要求使用图谱时，先由检索工具检查图谱是否可用、是否新鲜。`lazy` 模式经 `ov_call` 调用。
2. **原生短路径直达**：已明确文件名、精确行范围、单文件字面量或单个子系统内有界追踪时，直接使用原生 `grep/glob/read`，不强制启动索引或图谱。
3. **概念与未知入口（`ov_retrieve_concept_context`）**：面对不包含目标符号或文件名的行为描述，一步串联语义检索、概念页缓存、`ov_graph_repository` 只读检视与首批验证窗口生成。
4. **已知符号追踪（`ov_retrieve_symbol_context`）与 `v5.3.2` 自动桥接**：
   - 严格区分 `direction: "incoming"`（只查“谁调用了我”，返回调用方清单 `caller_inventory`）与 `direction: "both"`（既看自身实现也往下游扩展“我调用了谁”），支持 `relationship_scope: "cross-file"`（跨文件追踪）。
   - **有限的上游追踪**。直接调用方仍是中间函数时，可从新鲜图谱再查一跳。工具为找到的上游入口返回可核验的源码窗口。
   - **跟进简单转发**。短包装方法如果转发到可确定的实现，工具可把底层实现窗口和直接调用信息一并返回。
5. **仓库总体架构与多组件拓扑（`ov_architecture_context`）**：
   - 支持传 `components`（允许未知文件路径时仅传 `symbol`；`v5.3.2` 起 `focus` 改为可选并自动从 `query`/组件信息兜底；`v5.3.3` 起在 C++ 重载符号落空或声明偏移时，若传了合法 `requestedPath` 会自动回退到文件级 focus 定位；`v5.3.4` 起当宽架构查询传了 `pyproject.toml`/`README.md` 等非代码路径且命中 0 窗口时，自动回落至 Graphify 种子检索，消除空窗口短路）。
   - 若提问明确指向普通命令行/CLI/主入口（而非性能压测工具）且 `components` 未包含 `main`/`cli` 入口，系统会自动基于工作树图谱挂载规范主入口（如 `src/main.rs`），防止模型被性能基准文件 `*_bench.*` 抢走注意力。
   - 对仅传自然语言 `query` 且其中包含 `>= 2` 个唯一图谱符号的请求，`deriveComponentsFromQuery()` 会自动把问题拆成组件路径导航，并将图谱尚未覆盖到的语义子句明确写进 `recovery_scope`（待补证缺口清单）；纯图谱选种统一记为 `graph_status.use = "graph-seed-navigation"`（`seed_algorithm: 10`，`v5.3.4` 起优先利用已知锚点路径执行单文件级 `ov_symbols` grep，显著压低延迟）。
   - 通过共享 `isAuxiliaryArchitectureWindowPath()`、`isUiPresentationPath()` 与 `isSecondarySubsystemPath()`（`v5.3.4` 拆细）仅剔除 `bench/`、`example/`、`docs/`、`tests/`、`mock/`、`vendor/` 等纯辅助噪声（`spdlog-architecture` 保持纯净且 3 轮全满分），而将 `frontend/`、`tui/`、`tools/`、`integrations/`、`deploy/` 改为温和次级排序（提问涉及前端/端侧/子系统/边界/技术栈时免除惩罚）；架构单窗上限保留 **`40 行 / 12,000 字符`**。
   - **跨文件优先窗排序与参数容错（`v5.3.5`）**：`prioritizeArchitectureEvidenceWindows` 在填充证据窗时优先确保不同核心文件各占至少 1 窗，减少同一文件占满窗口预算的情况。`ov_verify` 支持 `{path}` 单字段简写、严格互斥 union 分支、`items <= 8` 平滑截断与 `balanced`/`broad` 双次 `verify` 额度；`ov_retrieve_symbol_context` 平滑截断 `symbols <= 4` 与 `per_node_limit <= 6`；`ov_resolve_symbol_context` 省略 `root` 自动复用会话根；`ov_architecture_context.components` 放宽至 16 并截断前 8，且静默过滤缺 `symbol`/`path` 条目。
   - **全栈布局、入口感知与 HTTP 直连提速（`v5.3.4`）**：`buildRepositoryLayout` 有界 BFS 子工程清单与 `entry_files` 交付 + 默认 HTTP 只读直连 + 2s Git TTL 缓存 + 单文件锚点 `ov_symbols` grep。

### 4.2 安全授权与证据收敛
- **索引创建授权**：`ov_index_repository` 仅在显式授权或设置 `OPENVIKING_AUTO_INDEX=1` 后导入源码索引，避免未经用户确认将本地源码发往外部 embedding（向量化）模型厂商。
- **只读构图契约（沿用 v5.2.1）**：`ov_graph_repository inspect|status` 始终保持只读；`create|update` 必须由用户显式要求并传 `confirm_repository_write=true`，否则返回 `GRAPH_CREATE_CONFIRMATION_REQUIRED` / `GRAPH_UPDATE_CONFIRMATION_REQUIRED` 并安全降级至 `graph_mode=off`——保证普通“问代码”永远不会偷偷往用户仓库里写 `graphify-out/` 文件。
- **软收口状态 `PARTIAL_FINAL`、缺口清单 `recovery_scope` 与参数防错（`v5.3.3`）**：当工具发现“关键模块已经找到一部分，但还有几项细节尚未读到”时，不会假装已经全部完成，也不会让模型继续漫无目的地重搜整个仓库，而是返回 `PARTIAL_FINAL`（或 `baseline_recovery_required=true`）。它的含义是：**立刻锁止冗余的广撒网检索，保留手里已经交付的源码窗口，只对照 `recovery_scope` 列出的缺口清单**，用作用域内的原生 `grep/read` 或有界 `ov_verify`（单次至多 8 项，`balanced` 与 `broad` 会话最多两次，字面量模式的 `context_lines` 为 0–12 行）把缺失几处读实；自 `v5.3.3` 起，`ov_verify` 对越界 `context_lines`（>12）与 `limit`（>6）执行安全钳制、`ov_grep` 在省略 `root` 时自动复用活跃会话根目录，避免无意义的格式报错。
- **跨模块跟读与锁外等待核验原则**：遇到服务层/包装方法通过 `import` 调用同级模块或外部 helper（如构建、检查点、持久化、初始化）时，必须顺着 `import` 打开被调模块源码核对；分析并发锁行为时，不能只看进入锁的那几行，还要读过 `async with` / `try...finally` 退出块之外的“**锁外等待作用域**”，确认慢速 `await` 或 I/O 到底是在持锁期间还是释放锁之后执行，才下结论。

### 4.3 调用追踪实例

Agent Insight 回归中，任务是追踪 `parseCallStats` 的上游。

1. 以符号为锚点执行入向调用检索。Graphify 先提供候选关系，工具读取直接调用方 `aggregateFleetReliability` 的源码片段。
2. 为定位入口，从中间函数再向上检查一跳。工具找到 `src/app/api/fleet/reliability/route.ts:47` 并读取对应调用行。这一步的候选范围由已有调用关系限定。
3. Agent 可以基于两个已读取的调用位置说明这条入口链。如果还需确定全部受影响入口，可以针对缺失的调用方做定点核验。当前链条本身不足以证明调用方已穷尽。

---

## 5. 多语言解析与跨语言增量隔离机制（v5.3.1）

结构导航优先使用可用的语法解析器，并为未安装语法包的环境提供词法回落。增量更新时再用按语言选择的预检识别损坏文件。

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
- **Tree-Sitter-First + 零依赖自动回退**：*通俗来说，就是“环境装了专业语法树就用精确语法树，缺少语法包时用词法规则给出候选”*。`ov.ts` 优先使用 `graphifyPython()` 调度 `structural_map.py`；若当前机器未部署 Graphify 或缺少 `tree_sitter` 语法包，会自动回退到系统自带 Python 执行纯正则词法扫描，无需额外安装编译工具链。
- **语言与格式扩展**：
  - **Tree-Sitter AST 家族**：JavaScript/TypeScript（`.js/.jsx/.mjs/.cjs/.ts/.tsx/.mts/.cts`）、Rust（`.rs`）、Go（`.go`）、Java（`.java`）、Kotlin（`.kt/.kts`）、C#（`.cs`）、PHP（`.php`）、Ruby（`.rb`）、Swift（`.swift`）、Scala（`.scala`）、Lua（`.lua`）、C/C++/CUDA（`.c/.h/.cc/.cpp/.cxx/.hh/.hpp/.cu/.cuh`，`.h` 默认路由 `tree_sitter_cpp` 并对宏报错行启用词法定义兜底），以及 Vue/Svelte 单文件组件（SFC）。针对 `.vue`/`.svelte` 中同时包含 HTML 模板、JS 脚本与 CSS 样式的特点，`_mask_sfc_to_script()` 采用“行号保留掩码”：只保留 `<script>` 代码块，把其余模板/样式行替换成等行数的空白符，这样既能让 TS/JS 解析器顺利解析脚本，又保证输出行号与原始文件 100% 一致，不会错行。
  - **合约、数据库与脚本格式（词法模式）**：`.proto`、`.sql`、`.graphql`/`.gql`、`.sh`/`.bash`、`.ps1`、`.tf`。
- **结构精度与性能**：准确输出跨行起止区间 `line..end_line`、外层容器名 `container`（例如某个方法属于哪个类/模块）与 AST 节点类型 `node_kind`，通过语法节点减少注释与字面量误命中，并在 AST 解析前执行词法预筛。相关耗时以第 6.3 节的样本测量为准。

### 5.2 跨语言增量图谱更新与坏文件隔离（`scripts/graphify_incremental.py`）
- **为什么需要预检隔离？** 原生 `graphify.extract` 底层使用 Tree-sitter。因为 Tree-sitter 最初是为编辑器实时高亮设计的，遇到括号不闭合等语法残缺文件时不会报错停止，而是执行**静默错误恢复（error recovery）**——硬拼出一棵残缺的语法树，结果把损坏节点悄悄写进 `graph.json` 且没有任何告警。
- v5.3.1 的增量包装层通过三重预检与原子隔离守住图谱一致性：
  1. **Python 预检**：`tokenize.open` + Python 原生 `ast.parse`。
  2. **13 族 Tree-Sitter + SFC 预检**：涵盖 `.ts/.mts/.cts/.tsx/.js/.jsx/.mjs/.cjs/.rs/.go/.java/.cs/.kt/.kts/.php/.rb/.swift/.scala/.lua` 与 `.vue/.svelte`；解析前对 `\x00` 字节中和以免触发误报，且**仅在 AST 真正产生 `ERROR` 或 `is_missing` 节点时拦截**（消除 `tree_sitter_kotlin` 对合法单行类体的误报）。
  3. **C/C++/CUDA 括号平衡预检**：C/C++ 文件里常有 `SPDLOG_API` 等未展开的导出宏，直接套严格编译器语法树极易把正常代码误判成语法错。因此改用词法级扫描：跳过单双引号字面量、`//`、`/*...*/` 注释与 C++ `R"delim(...)delim"` 原始字符串后检查 `()` / `[]` / `{}` 是否配对，用于拦截括号不平衡等残缺结构，并保留 Graphify stderr 匹配兜底。
  4. **隔离与悬空边清理（`dangling_links_pruned`）**。Graphify 按变更路径处理新增、修改、删除文件，包装层检查未变更文件原有节点 ID 是否全部保留。若丢失，恢复上一份图谱并报告失败。解析失败文件的节点和相关边从查询图中移除，失效边被清理，错误记入 `graphify-out/update-errors.jsonl`。

---

## 6. 实测验证矩阵与量化分析

### 6.1 五仓 10 题 × 3 轮盲评

`Lumen`、`rich`、`spdlog`、`agent-insight` 与 `jiuwenswarm` 各选 1 道局部追踪题和 1 道架构题。SKILL 组用 `v5.3.5-rc.4` 的 `lazy` 配置和 `deepseek-v4.1-flash-1017` 生成 30 份答案，检索侧使用 `qwen3.7-text-embedding` 的历史索引。无 SKILL 组复用此前同模型、同任务的 30 份对照答案。两组在同一盲评池评分，生成阶段分属不同批次。

| 评测范围 | 版本 | 事实得分 | 输入 Token | 工具调用 | 端到端耗时 |
|---|---|---:|---:|---:|---:|
| 全量 10 题 / 46 分 | 无 SKILL | 42.33 | 5,051,382 | 280.0 | 395.1 s |
| | `v5.3.5-rc.4` | 42.33 | 4,197,993 | 227.3 | 410.3 s |
| 架构 5 题 / 25 分 | 无 SKILL | 23.50 | 4,542,482 | 230.0 | 284.9 s |
| | `v5.3.5-rc.4` | 23.00 | 3,597,334 | 184.7 | 286.2 s |
| 局部 5 题 / 21 分 | 无 SKILL | 18.83 | 508,900 | 50.0 | 110.2 s |
| | `v5.3.5-rc.4` | 19.33 | 600,659 | 42.7 | 124.1 s |

表中数据按各题三次试跑均值加总。事实分从逐轮原始分数聚合，再统一保留两位小数。两组全量原始分均为 **127 / 138**。候选版五道架构题的最低单次得分均至少为 4 分。局部组事实得分提高 0.50 分，同时输入 Token 增加 18.0%、耗时增加 12.6%。架构组输入 Token 减少 20.8%，耗时增加 0.5%。JiuwenSwarm 局部题均分从 4.33 降到 3.83，架构题平均耗时从 80.5 秒增至 108.9 秒。候选版有 1 次 `ov_call` 参数错误，正式版对应边界已由离线测试覆盖。

#### 评分规则

- 冻结 46 个源码事实要点，其中架构题 25 个、局部题 21 个。证据和结论吻合记 1 分，部分覆盖记 0.5 分，缺失或错误记 0 分。
- 各题的 6 份答案打乱并移除外层组别标签。评审按同一清单和源码位置评分，解盲后汇总均值、最低分和极差。
- 输入 Token 与端到端耗时分别记录。减少工具调用或 Token 能降低上下文负担，耗时还会受模型生成、检索和服务状态影响。

### 6.2 AC-01 跨仓语义模糊检索配对基准（6 对 12 次）

6 道提示词刻意不出现目标文件名与符号名的任务，双臂交替串行对比：

- **召回与引用精确度**：`native` 与 `skill` 双臂均覆盖 **24 / 24** 个预设锚点，引用精确度均为 **24 / 24**。这批样本测得同等召回，输入成本低 20.0%。
- **整体省量与规模分层**：`skill` 臂总 Input Tokens **`450,313`**（vs Native `562,796`，**`-20.0%`**），总调用 **`44` 次**（vs `59` 次，**`-25.4%`**）。为什么大仓省而小仓反而更高？因为开启 SKILL 时首轮需要附带一次规范说明（固定开销约几十 k tokens）：在大型仓库（`agent-insight` 1,320 文件、`jiuwenswarm` 1,593 文件）里，`ov_retrieve_concept_context` 首跳精准命中就能省下大量多轮盲搜，净节省 **`30.3%`、`57.0%` 与 `72.0%`** tokens；而在小型仓库（`Lumen` 48 文件、`rich` 213 文件）里原生 `grep` 仅 5–6 步即可看完，加了首轮 SKILL 固定开销后反而不如原生轻量——这也是本 SKILL 在明确窄范围小仓直接推荐原生短路径的原因。

### 6.3 AC-02 与 `v5.3.1–v5.3.5` 离线机制专项验证（零模型 Token）

- **19 组语法预检**：`.py/.ts/.mts/.tsx/.js/.rs/.go/.java/.cs/.kt/.php/.rb/.swift/.scala/.lua/.vue/.svelte/.cpp/.cu` 合法样本 19/19 无误报、损坏样本 19/19 准确拦截（`.vue` 与 `.svelte` 精确保持原始行号）。
- **五仓真实源码全扫**：遍历 5 仓库共计 **3,326** 个代码文件（`agent-insight` 1,320、`Lumen` 48、`spdlog` 152、`rich` 213、`jiuwenswarm` 1,593），**`0` 误报**。
- **结构导航、增量端到端与收敛/防错/加速单测**：`structural_map.py` AST 混合模式（`138.1 ms`）、纯词法回退（`112.3 ms`）及实仓三库全部通过；Python/TypeScript/Rust/C++ 与 `.vue+.ts` 端到端增量更新保持未改节点 ID 100% 稳定、0 悬空边；`v5.3.5` 正式封版离线单测（`test-v535-release.mjs`，涵盖 `ov_verify` `{path}`/strict union/双次额度与截断、`ov_resolve_symbol_context` 复用会话根、`ov_architecture_context` 超 8 项截断与空 `symbol/path` 静默丢弃、跨文件窗去重、`SKILL.md` `5,044` 字符 4 模板、五仓 `buildRepositoryLayout` 与 HTTP/Git 缓存）**`9/9 PASS`**。

### 6.4 历史 `v4.59` 并发窗口微基准（独立参考）
在早先受控窗口工具测试中，并发执行新鲜度检查与 `ov_read_windows` 将 1 / 2 / 5 窗口的中位等待时间由 `87.4 / 93.9 / 106.7 ms` 降至 `49.4 / 58.1 / 70.8 ms`。该结果仅反映单次读取工具的延迟改进，不与上文 `v5.3.x` 端到端基准合并统计。

---

### 6.5 局限与后续验证

- 语言覆盖分为语法解析、词法回落和图谱关系提取。动态派发、反射、宏展开、生成代码和跨语言调用体系仍可能留下缺口。
- 候选版测得总体省量、平均事实分持平。端到端耗时和逐题质量还有差距。正式版在其他模型、向量索引和任务分布上的效果需单独验证。
- OpenViking 已配置时可直接安装 SKILL。首次创建源码索引需要遵循授权约定。Graphify 缺失或图谱不适用时仍可用原生查询与可用的 OpenViking 路径。

## 7. 安装、校验与安全卸载

### 7.1 安装方式选择

| 使用场景 | 推荐操作 | 行为边界 |
|---|---|---|
| 已有 OpenViking 与 OpenCode | 运行 SKILL 安装器（推荐 `-ToolProfile lazy`） | 复制 SKILL、多语言工具与可选插件；旧安装自动备份至 `<config>/skill-backups/`（支持随时回滚） |
| 新建 Linux / WSL 环境 | `bash deploy-linux.sh` + `openviking-server init` | 安装运行时、OpenCode 与用户级服务，保留既有 `ov.conf` 与用户代理模型 |
| 新建原生 Windows 环境 | `.\deploy-windows.ps1` + `openviking-server.exe init` | 部署本地虚拟环境、OpenCode 与启动器，绝不写入或覆盖用户 `opencode.jsonc`（可选方舟 Key 走 Windows 内置当前用户级加密接口 DPAPI 保存，不明文落盘） |

### 7.2 仅安装或升级至 `v5.3.5`（推荐 `lazy` 模式）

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

### 7.3 发布包校验与安全卸载
在仓库根目录运行以下命令，核对发布清单中的文件哈希、凭据扫描和部署约定。

```text
python validate-release.py --skill-source openviking-graphify-code-retrieval --universal . --zip dist/openviking-graphify-code-retrieval-v5.3.5.zip
```

在解压后的发布包中运行时，可省略 `--zip` 参数。下载的 ZIP 用同版本的 `SHA256SUMS` 校验。

- 执行 `uninstall-linux.sh` / `uninstall-windows.ps1` 默认只移除 SKILL 并比对共享副本哈希，安全保留仓库源码、`.knowledge-graph`、OpenViking 索引与 `skill-backups/`；移除虚拟环境需显式加 `--remove-runtime` / `-RemoveRuntime`，清理数据与凭据需双确认 `--purge-data --yes` / `-PurgeData -Yes`。

---

## 8. 术语速查表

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
| **Tree-sitter AST vs 零依赖词法回退** | `structural_map.py` 优先用语法树解析函数起止行号并剔除注释误命中；无语法包时自动退回正则扫描 | 在已装 13 族语言包的环境给出精确区间；纯系统 Python 环境可提供词法候选 |
| **Vue/Svelte SFC 行号掩码 (`_mask_sfc_to_script`)** | 把 `.vue`/`.svelte` 里的 HTML 模板和 CSS 样式替换为等行数空白，只保留 `<script>` 给 AST 解析 | 既避免模板标签把 JS 解析器弄晕，又确保解析出的行号与原文件完全一致 |
| **Tree-sitter 错误恢复 & AC-02 预检** | 编辑器语法树遇到坏代码会强行拼残缺节点；AC-02 预检提前拦下坏文件并记入 `update-errors.jsonl` | 涵盖 Python AST、13 族 `ERROR/is_missing` 检查与 C/C++/CUDA 括号平衡（忽略未展开宏），实仓 3,326 文件 0 误报 |
| **悬空边 (`dangling_links_pruned`)** | 被删文件或被隔离坏文件移出图谱后，原本连向它们的无效边 | 增量更新时自动裁剪所有悬空边，保持 `graph.json` 健康可查且未改文件节点 ID 100% 稳定 |
| **Oracle Facts / 源码锚点 / 交替串行** | 事先人工核实的固定标准答案要点（46 项）与对应 `文件:行号` 证据（177 处），答案打乱后在同一评审池按冻结事实评分 | 避免测试顺位、模型缓存或“只看字数不看对错”导致评测结果失真 |
| **AC-01 语义模糊基准** | 在提问中刻意隐藏所有文件名和符号名，只描述功能行为的跨仓检索测试 | 验证语义向量首跳命中能力：双臂 24/24 零幻觉，千文件级大仓最高可省 **72.0%** 输入 Token |

## 9. 许可

本仓库的代码和文档采用 MIT 许可。OpenCode、OpenViking、Graphify 等依赖沿用各自许可。[MIT 许可证](LICENSE)
